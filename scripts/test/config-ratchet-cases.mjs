// Shared by the gate-*config*.test.mjs files; not itself a test (the *.test.mjs glob does not match it).
// harness.config.json is itself a ratchet: a PR that loosens it must fail every gate that compares ratchet
// files with the merge base, whichever of them is run.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { join } from "node:path";
import { test } from "node:test";
import { commitAll, makeRepo, runScript, write } from "./fixture.mjs";

const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8" });
const CONFIG_FILE = "harness.config.json";

// The head config is the gate's base config with `change` merged over it, section by section.
const merged = (base, change) => {
  const out = { ...base };
  for (const [key, value] of Object.entries(change))
    out[key] = value !== null && typeof value === "object" && !Array.isArray(value) ? { ...base[key], ...value } : value;
  return out;
};

function runScriptWithMutation(dir, script, mutationArgs) {
  const instrumented = `
import childProcess from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { pathToFileURL } from "node:url";

const originalExecFileSync = childProcess.execFileSync;
const scriptPath = process.argv[1];
const gitArgs = JSON.parse(process.argv[2]);
const fixtureDir = process.argv[3];
let mutated = false;
childProcess.execFileSync = (...args) => {
  const result = originalExecFileSync(...args);
  const [command, commandArgs = []] = args;
  if (!mutated && command === "git" && commandArgs[0] === "show" && /^[0-9a-f]{40,64}:/.test(commandArgs[1] ?? "")) {
    mutated = true;
    originalExecFileSync("git", gitArgs, { cwd: fixtureDir, encoding: "utf8" });
    console.error("TEST_MUTATION_RAN");
  }
  return result;
};
syncBuiltinESMExports();
await import(pathToFileURL(scriptPath).href);
`;
  const r = spawnSync(
    "node",
    ["--input-type=module", "-e", instrumented, join(dir, "scripts", script), JSON.stringify(mutationArgs), dir],
    { cwd: dir, encoding: "utf8" },
  );
  return { status: r.status, out: r.stdout, err: r.stderr };
}

/** A repo whose merge base holds the gate's config, plus one commit that changes the config as `change` says. */
function pr(gate, change, extraFiles = {}) {
  const dir = makeRepo(gate.config, gate.files);
  git(dir, "update-ref", "refs/remotes/origin/other", "HEAD");
  write(dir, CONFIG_FILE, JSON.stringify(merged(gate.config, change)));
  for (const [path, text] of Object.entries(extraFiles)) write(dir, path, text);
  commitAll(dir);
  return dir;
}

/**
 * @param {{name: string, script: string, config: object, files: Record<string, string>}} gate
 *   `files` must include a file at "other-allowlist.json" (an existing second path for axe.allowlist)
 */
export function defineConfigRatchetCases(gate) {
  const reports = (change, label, re) =>
    test(`${gate.name}: ${label} fails with exit 1`, () => {
      const r = runScript(pr(gate, change), gate.script);
      assert.equal(r.status, 1, r.err);
      assert.match(r.err, re);
    });

  test(`${gate.name}: an unchanged config passes`, () => {
    const dir = pr(gate, {}, { "unrelated.txt": "x\n" });
    const r = runScript(dir, gate.script);
    assert.equal(r.status, 0, r.err);
    assert.doesNotMatch(r.err, /first-run/);
  });

  test(`${gate.name}: a remote-free first run compares config with committed HEAD`, () => {
    const dir = makeRepo(gate.config, gate.files);
    git(dir, "update-ref", "-d", "refs/remotes/origin/main");
    const clean = runScript(dir, gate.script);
    assert.equal(clean.status, 0, clean.err);
    assert.match(clean.err, /first-run.*origin\/main.*HEAD.*[0-9a-f]{40}/i);

    write(dir, CONFIG_FILE, JSON.stringify(merged(gate.config, { size: { limit: 500 } })));
    const regression = runScript(dir, gate.script);
    assert.equal(regression.status, 1, regression.err);
    assert.match(regression.err, /"size\.limit" raised from 400 to 500/);
  });

  test(`${gate.name}: a changed merge-base SHA between reads stops the gate and a fresh invocation passes`, () => {
    const dir = makeRepo(gate.config, gate.files);
    const oldSha = git(dir, "rev-parse", "refs/remotes/origin/main").trim();
    write(dir, "unrelated-baseline-move.txt", "x\n");
    commitAll(dir, "advance HEAD without advancing the tracked base");
    const newSha = git(dir, "rev-parse", "HEAD").trim();
    const r = runScriptWithMutation(dir, gate.script, ["update-ref", "refs/remotes/origin/main", "HEAD"]);
    assert.equal(r.status, 2, r.err);
    assert.match(r.err, /TEST_MUTATION_RAN/);
    assert.match(r.err, /baseline changed/);
    assert.match(r.err, new RegExp(oldSha));
    assert.match(r.err, new RegExp(newSha));
    assert.match(r.err, /merge-base/);
    assert.match(r.err, /rerun/i);
    assert.equal(r.out, "");
    assert.doesNotMatch(r.err, /first-run/);

    const fresh = runScript(dir, gate.script);
    assert.equal(fresh.status, 0, fresh.err);
  });

  test(`${gate.name}: a changed first-run SHA between reads stops the gate and a fresh invocation passes`, () => {
    const dir = makeRepo(gate.config, gate.files);
    git(dir, "update-ref", "-d", "refs/remotes/origin/main");
    const oldSha = git(dir, "rev-parse", "HEAD").trim();
    const r = runScriptWithMutation(dir, gate.script, ["commit", "--allow-empty", "-q", "-m", "move first-run baseline"]);
    const newSha = git(dir, "rev-parse", "HEAD").trim();
    assert.equal(r.status, 2, r.err);
    assert.match(r.err, /TEST_MUTATION_RAN/);
    assert.match(r.err, /baseline changed/);
    assert.match(r.err, new RegExp(oldSha));
    assert.match(r.err, new RegExp(newSha));
    assert.match(r.err, /first-run/);
    assert.match(r.err, /rerun/i);
    assert.equal(r.out, "");

    const fresh = runScript(dir, gate.script);
    assert.equal(fresh.status, 0, fresh.err);
  });

  test(`${gate.name}: a mode change at the same SHA between reads stops the gate and a fresh invocation passes`, () => {
    const dir = makeRepo(gate.config, gate.files);
    git(dir, "update-ref", "-d", "refs/remotes/origin/main");
    const sha = git(dir, "rev-parse", "HEAD").trim();
    const r = runScriptWithMutation(dir, gate.script, ["update-ref", "refs/remotes/origin/main", "HEAD"]);
    assert.equal(r.status, 2, r.err);
    assert.match(r.err, /TEST_MUTATION_RAN/);
    assert.match(r.err, /baseline changed/);
    assert.match(r.err, new RegExp(sha));
    assert.match(r.err, /first-run/);
    assert.match(r.err, /merge-base/);
    assert.match(r.err, /rerun/i);
    assert.equal(r.out, "");

    const fresh = runScript(dir, gate.script);
    assert.equal(fresh.status, 0, fresh.err);
  });

  test(`${gate.name}: baseRef HEAD is a config error (exit 2), not a way to compare files with themselves`, () => {
    const r = runScript(pr(gate, { baseRef: "HEAD" }), gate.script);
    assert.equal(r.status, 2, r.err);
    assert.match(r.err, /"baseRef"/);
    assert.match(r.err, /remote-tracking/);
  });

  test(`${gate.name}: a baseRef that is only a local branch is refused (exit 2)`, () => {
    const dir = makeRepo({ ...gate.config, baseRef: "origin/ghost" }, gate.files);
    git(dir, "branch", "origin/ghost");
    const r = runScript(dir, gate.script);
    assert.equal(r.status, 2, r.err);
    assert.match(r.err, /cannot find the merge base/);
  });

  test(`${gate.name}: a local branch named like the base ref does not shadow the remote-tracking ref`, () => {
    const dir = pr(gate, { size: { limit: 500 } });
    git(dir, "branch", "origin/main");
    const r = runScript(dir, gate.script);
    assert.equal(r.status, 1, r.err);
    assert.match(r.err, /"size.limit" raised from 400 to 500/);
  });

  reports({ baseRef: "origin/other" }, "changing baseRef in the PR", /"baseRef" changed from "origin\/main" to "origin\/other"/);
  reports({ size: { limit: 500 } }, "raising size.limit", /"size.limit" raised from 400 to 500/);
  reports(
    { size: { excludePrefixes: ["node_modules/", "src/"] } },
    "growing size.excludePrefixes",
    /"size.excludePrefixes" gained "src\/"/,
  );
  reports({ tokens: { exemptPrefixes: ["src/"] } }, "growing tokens.exemptPrefixes", /"tokens.exemptPrefixes" gained "src\/"/);
  reports({ tokens: { tokenFiles: ["src/x.css"] } }, "growing tokens.tokenFiles", /"tokens.tokenFiles" gained "src\/x.css"/);
  reports(
    { suppressions: { excludePrefixes: ["src/"] } },
    "growing suppressions.excludePrefixes",
    /"suppressions.excludePrefixes" gained "src\/"/,
  );
  reports(
    { axe: { allowlist: "other-allowlist.json" } },
    "renaming axe.allowlist",
    /"axe.allowlist" changed from "tests\/e2e\/axe-allowlist.json" to "other-allowlist.json"/,
  );

  test(`${gate.name}: a shrunk config passes`, () => {
    const dir = makeRepo(merged(gate.config, { size: { limit: 500 } }), gate.files);
    write(dir, CONFIG_FILE, JSON.stringify(gate.config));
    commitAll(dir);
    assert.equal(runScript(dir, gate.script).status, 0);
  });

  test(`${gate.name}: a config absent at the merge base is the bootstrap (exit 0)`, () => {
    const dir = makeRepo({}, gate.files);
    git(dir, "rm", "-q", CONFIG_FILE);
    git(dir, "commit", "-q", "-m", "no config yet");
    git(dir, "update-ref", "refs/remotes/origin/main", "HEAD");
    write(dir, CONFIG_FILE, JSON.stringify(merged(gate.config, { size: { limit: 9999 } })));
    commitAll(dir);
    assert.equal(runScript(dir, gate.script).status, 0);
  });

  test(`${gate.name}: a base config that is not JSON cannot run (exit 2)`, () => {
    const dir = makeRepo({}, gate.files);
    write(dir, CONFIG_FILE, "{oops");
    commitAll(dir);
    git(dir, "update-ref", "refs/remotes/origin/main", "HEAD");
    write(dir, CONFIG_FILE, JSON.stringify(gate.config));
    commitAll(dir);
    const r = runScript(dir, gate.script);
    assert.equal(r.status, 2, r.err);
    assert.match(r.err, /harness\.config\.json/);
  });

  test(`${gate.name}: a base config with the wrong shape cannot run (exit 2)`, () => {
    const dir = makeRepo({}, gate.files);
    write(dir, CONFIG_FILE, JSON.stringify({ size: { limt: 1 } }));
    commitAll(dir);
    git(dir, "update-ref", "refs/remotes/origin/main", "HEAD");
    write(dir, CONFIG_FILE, JSON.stringify(gate.config));
    commitAll(dir);
    const r = runScript(dir, gate.script);
    assert.equal(r.status, 2, r.err);
    assert.match(r.err, /at the merge base is invalid/);
  });
}
