import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { commitAll, makeRepo, runScript, write } from "./fixture.mjs";

const lines = (n) => "x\n".repeat(n);

test("a new file over the limit fails", () => {
  const dir = makeRepo({}, { "scripts/size-budget.json": "{}", "src/a.ts": lines(401) });
  const r = runScript(dir, "check-size-budget.mjs");
  assert.equal(r.status, 1);
  assert.match(r.err, /src\/a\.ts: 401 lines > 400/);
});

test("files within the limit pass", () => {
  const dir = makeRepo({}, { "scripts/size-budget.json": "{}", "src/a.ts": lines(400) });
  const r = runScript(dir, "check-size-budget.mjs");
  assert.equal(r.status, 0);
  assert.match(r.out, /size budget: \d+ files OK/);
});

test("a ratcheted file at its recorded size passes", () => {
  const dir = makeRepo({}, { "scripts/size-budget.json": '{"src/big.ts":450}', "src/big.ts": lines(450) });
  assert.equal(runScript(dir, "check-size-budget.mjs").status, 0);
});

test("raising a ratchet above the merge base fails", () => {
  const dir = makeRepo({}, { "scripts/size-budget.json": '{"src/big.ts":450}', "src/big.ts": lines(450) });
  write(dir, "src/big.ts", lines(500));
  write(dir, "scripts/size-budget.json", '{"src/big.ts":500}');
  commitAll(dir);
  const r = runScript(dir, "check-size-budget.mjs");
  assert.equal(r.status, 1);
  assert.match(r.err, /ratchet raised from 450 to 500/);
});

test("a nested project reads and enforces its size ratchet from the merge base", () => {
  const dir = makeRepo({}, { "scripts/size-budget.json": '{"src/big.ts":450}', "src/big.ts": lines(450) }, "apps/web");
  assert.equal(execFileSync("git", ["rev-parse", "--show-prefix"], { cwd: dir, encoding: "utf8" }).trim(), "apps/web/");

  const clean = runScript(dir, "check-size-budget.mjs");
  assert.equal(clean.status, 0, clean.err);

  write(dir, "src/big.ts", lines(500));
  write(dir, "scripts/size-budget.json", '{"src/big.ts":500}');
  commitAll(dir);
  const raised = runScript(dir, "check-size-budget.mjs");
  assert.equal(raised.status, 1, raised.err);
  assert.match(raised.err, /ratchet raised from 450 to 500/);
});

test("a missing ratchet file cannot run (exit 2, never a pass)", () => {
  const dir = makeRepo({}, { "src/a.ts": lines(3) });
  const r = runScript(dir, "check-size-budget.mjs");
  assert.equal(r.status, 2);
  assert.match(r.err, /cannot read scripts\/size-budget\.json/);
});

test("a custom limit from the config applies", () => {
  const dir = makeRepo({ size: { limit: 10 } }, { "scripts/size-budget.json": "{}", "src/a.ts": lines(11) });
  assert.match(runScript(dir, "check-size-budget.mjs").err, /11 lines > 10/);
});

test("a remote-free first run uses committed HEAD and still catches source and ratchet regressions", () => {
  const dir = makeRepo({}, { "scripts/size-budget.json": "{}", "src/a.ts": lines(400) });
  execFileSync("git", ["update-ref", "-d", "refs/remotes/origin/main"], { cwd: dir });
  const head = execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).trim();
  const clean = runScript(dir, "check-size-budget.mjs");
  assert.equal(clean.status, 0, clean.err);
  assert.match(clean.out, /size budget: \d+ files OK/);
  assert.match(clean.err, /first-run.*origin\/main.*HEAD.*[0-9a-f]{40}/i);
  assert.match(clean.err, new RegExp(head));

  write(dir, "src/a.ts", lines(401));
  const oversized = runScript(dir, "check-size-budget.mjs");
  assert.equal(oversized.status, 1, oversized.err);
  assert.match(oversized.err, /src\/a\.ts: 401 lines > 400/);

  write(dir, "scripts/size-budget.json", '{"src/a.ts":401}');
  const ratcheted = runScript(dir, "check-size-budget.mjs");
  assert.equal(ratcheted.status, 1, ratcheted.err);
  assert.match(ratcheted.err, /new ratchet entry/);
});

test("a configured remote with an unfetched base cannot use first-run mode", () => {
  const dir = makeRepo({}, { "scripts/size-budget.json": "{}", "src/a.ts": "x\n" });
  execFileSync("git", ["update-ref", "-d", "refs/remotes/origin/main"], { cwd: dir });
  execFileSync("git", ["remote", "add", "origin", "https://example.invalid/repo.git"], { cwd: dir });
  const r = runScript(dir, "check-size-budget.mjs");
  assert.equal(r.status, 2);
  assert.match(r.err, /cannot find the merge base/);
  assert.match(r.err, /fetch origin\/main/);
});

test("an existing remote-tracking ref with no merge base cannot use first-run mode", () => {
  const dir = makeRepo({}, { "scripts/size-budget.json": "{}", "src/a.ts": "x\n" });
  const tree = execFileSync("git", ["write-tree"], { cwd: dir, encoding: "utf8" }).trim();
  const unrelated = execFileSync("git", ["commit-tree", tree, "-m", "unrelated root"], {
    cwd: dir,
    encoding: "utf8",
  }).trim();
  execFileSync("git", ["update-ref", "refs/remotes/origin/main", unrelated], { cwd: dir });
  const r = runScript(dir, "check-size-budget.mjs");
  assert.equal(r.status, 2);
  assert.match(r.err, /cannot find the merge base/);
  assert.doesNotMatch(r.err, /first-run/);
});

test("a ratchet file absent at the merge base bootstraps", () => {
  const dir = makeRepo({}, { "src/big.ts": lines(450) });
  write(dir, "scripts/size-budget.json", '{"src/big.ts":450}');
  commitAll(dir);
  assert.equal(runScript(dir, "check-size-budget.mjs").status, 0);
});

test("a malformed ratchet cannot run (exit 2)", () => {
  const dir = makeRepo({}, { "scripts/size-budget.json": '{"src/big.ts":"x"}', "src/big.ts": lines(450) });
  const r = runScript(dir, "check-size-budget.mjs");
  assert.equal(r.status, 2);
  assert.match(r.err, /scripts\/size-budget\.json/);
});
