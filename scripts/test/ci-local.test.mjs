import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { tempDir, write } from "./fixture.mjs";

const SCRIPT_SOURCE = join(import.meta.dirname, "..", "ci-local.sh");
const GENERATED_TYPES = "src/api/generated/types.ts";

function commandStub(name, body = "") {
  return `#!/bin/sh
printf '%s\\0' '${name}' "$@" >> "$CI_LOCAL_TRACE"
printf '\\n' >> "$CI_LOCAL_TRACE"
${body}
invocation='${name}'
for arg do invocation="$invocation $arg"; done
if [ "\${CI_LOCAL_FAIL:-}" = "$invocation" ]; then exit 1; fi
exit 0
`;
}

function fixture({ fail = "", withGeneratedTypes = true, generatorMode = "success" } = {}) {
  const root = tempDir("ci-local-test-");
  const bin = join(root, "bin");
  const trace = join(root, "trace");
  const scriptPath = join(root, "scripts", "ci-local.sh");

  write(root, "scripts/ci-local.sh", readFileSync(SCRIPT_SOURCE, "utf8"));
  chmodSync(scriptPath, 0o755);
  write(
    root,
    "scripts/check-no-suppressions.sh",
    commandStub("suppression"),
  );
  chmodSync(join(root, "scripts/check-no-suppressions.sh"), 0o755);

  if (withGeneratedTypes) {
    write(root, GENERATED_TYPES, "developer-generated-types\n");
  }

  const nodeStub = commandStub(
    "node",
    'if [ "${1-}" = "-e" ]; then exec "$CI_LOCAL_REAL_NODE" "$@"; fi',
  );
  const npxStub = commandStub(
    "npx",
    `if [ "\${1-}" = "openapi-typescript" ]; then
  output=""
  expect_output=false
  for arg do
    if [ "$expect_output" = true ]; then output="$arg"; expect_output=false
    elif [ "$arg" = "-o" ]; then expect_output=true
    fi
  done
  [ -n "$output" ] || exit 65
  case "\${CI_LOCAL_GENERATOR_MODE:-success}" in
    concurrent)
      mkdir -p src/api/generated
      printf 'developer-generated-types\\n' > src/api/generated/types.ts
      printf 'stub-generated-types\\n' > "$output"
      ;;
    directory)
      mkdir -p src/api/generated/types.ts
      printf 'stub-generated-types\\n' > "$output"
      ;;
    empty)
      : > "$output"
      ;;
    partial-failure)
      printf 'partial-stub\\n' > "$output"
      exit 7
      ;;
    *)
      printf 'stub-generated-types\\n' > "$output"
      ;;
  esac
fi`,
  );
  const stubs = {
    git: commandStub("git"),
    node: nodeStub,
    npm: commandStub("npm"),
    npx: npxStub,
  };
  for (const [name, content] of Object.entries(stubs)) {
    write(root, `bin/${name}`, content);
    chmodSync(join(bin, name), 0o755);
  }

  return {
    root,
    trace,
    scriptPath,
    run(...args) {
      const result = spawnSync("/bin/bash", [scriptPath, ...args], {
        cwd: root,
        encoding: "utf8",
        env: {
          CI_LOCAL_FAIL: fail,
          CI_LOCAL_GENERATOR_MODE: generatorMode,
          CI_LOCAL_REAL_NODE: process.execPath,
          CI_LOCAL_TRACE: trace,
          PATH: `${bin}:/usr/bin:/bin`,
        },
      });
      return result;
    },
    calls() {
      if (!existsSync(trace)) return [];
      return readFileSync(trace, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((line) => line.split("\0").slice(0, -1));
    },
  };
}

const LINT_CALLS = [
  ["suppression"],
  ["node", "scripts/check-size-budget.mjs"],
  ["node", "scripts/check-layering.mjs"],
  ["node", "scripts/check-import-cycles.mjs"],
  ["node", "scripts/check-design-tokens.mjs"],
  ["node", "scripts/check-ratchets.mjs"],
  ["node", "scripts/run-harness-tests.mjs"],
  ["npx", "biome", "check", "--error-on-warnings", "."],
];

const TYPE_SUPPORT_CALLS = [
  ["node", "--test", "scripts/test/generate-types.test.mjs"],
  ["npm", "run", "check:types"],
];

function assertSuccess(result) {
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(result.stderr, "");
}

function assertTypePublication(env, calls, generationIndex) {
  const generation = calls[generationIndex];
  assert.deepEqual(generation.slice(0, 4), [
    "npx",
    "openapi-typescript",
    "tests/fixtures/openapi-stub.json",
    "-o",
  ]);
  const temporary = generation[4];
  assert.ok(temporary.startsWith(`${GENERATED_TYPES}.tmp.`));
  assert.notEqual(temporary, GENERATED_TYPES);

  const publication = calls[generationIndex + 1];
  assert.equal(publication[0], "node");
  assert.equal(publication[1], "-e");
  assert.equal(publication[3], temporary);
  assert.equal(publication[4], GENERATED_TYPES);
  assert.match(publication[2], /linkSync\(source,destination\)/);
  assert.deepEqual(readdirSync(join(env.root, "src/api/generated")), ["types.ts"]);
  return generationIndex + 2;
}

test("the default gate keeps every check in its current order", () => {
  const env = fixture();
  const result = env.run();

  assertSuccess(result);
  assert.deepEqual(env.calls(), [
    ["npm", "ci"],
    ...LINT_CALLS,
    ...TYPE_SUPPORT_CALLS,
    ["npx", "playwright", "test", "--config", "playwright.smoke.config.ts"],
    ["node", "--test", "scripts/test/playwright-server.test.mjs"],
    ["node", "--test", "scripts/test/playwright-server-identity.test.mjs"],
    ["node", "--test", "scripts/test/playwright-server-ports.test.mjs"],
    ["npm", "run", "build"],
    ["npx", "vitest", "run"],
    ["npm", "run", "test:e2e"],
  ]);
  const labels = [
    "==> install: node deps (lockfile)",
    "==> no suppression comments",
    "==> size budget (shrink-only ratchet)",
    "==> layering",
    "==> import cycles (shrink-only ratchet)",
    "==> design tokens (raw values only in the token file)",
    "==> ratchets (axe allowlist may only shrink)",
    "==> harness gate tests",
    "==> biome: lint + format (warnings are errors)",
    "==> API type generation tests",
    "==> API type snapshot drift (bundled spec)",
    "==> smoke: cold dev startup",
    "==> Playwright server lifecycle tests",
    "==> Playwright server identity tests",
    "==> Playwright server port tests",
    "==> build: tsc -b is the real type gate",
    "==> unit tests",
    "==> e2e: playwright",
  ];
  let previous = -1;
  for (const label of labels) {
    const index = result.stdout.indexOf(label, previous + 1);
    assert.ok(index > previous, `missing or out-of-order label: ${label}`);
    previous = index;
  }
  assert.equal((result.stdout.match(/^GATE PASSED$/gm) ?? []).length, 1);
  assert.equal(
    readFileSync(join(env.root, GENERATED_TYPES), "utf8"),
    "developer-generated-types\n",
  );
});

test("types prepares stub types, runs API checks and project type build only", () => {
  const env = fixture({ withGeneratedTypes: false });
  const result = env.run("types");

  assertSuccess(result);
  const calls = env.calls();
  assert.deepEqual(calls[0], ["npm", "ci"]);
  const nextCall = assertTypePublication(env, calls, 1);
  assert.deepEqual(calls.slice(nextCall), [
    ...TYPE_SUPPORT_CALLS,
    ["npx", "tsc", "-b"],
  ]);
  const generatedFiles = readdirSync(join(env.root, "src/api/generated"));
  assert.deepEqual(generatedFiles, ["types.ts"]);
  assert.equal(readFileSync(join(env.root, GENERATED_TYPES), "utf8"), "stub-generated-types\n");
  assert.match(result.stdout, /GATE PARTS PASSED: types/);
  assert.doesNotMatch(result.stdout, /^GATE PASSED$/m);
});

test("build prepares stub types and keeps API checks, smoke startup and production build in order", () => {
  const env = fixture({ withGeneratedTypes: false });
  const result = env.run("build");

  assertSuccess(result);
  const calls = env.calls();
  assert.deepEqual(calls[0], ["npm", "ci"]);
  const nextCall = assertTypePublication(env, calls, 1);
  assert.deepEqual(calls.slice(nextCall), [
    ...TYPE_SUPPORT_CALLS,
    ["npx", "playwright", "test", "--config", "playwright.smoke.config.ts"],
    ["node", "--test", "scripts/test/playwright-server.test.mjs"],
    ["node", "--test", "scripts/test/playwright-server-identity.test.mjs"],
    ["node", "--test", "scripts/test/playwright-server-ports.test.mjs"],
    ["npm", "run", "build"],
  ]);
  assert.equal(readFileSync(join(env.root, GENERATED_TYPES), "utf8"), "stub-generated-types\n");
  assert.match(result.stdout, /GATE PARTS PASSED: build/);
});

test("parts run in caller order and share one dependency install", () => {
  const env = fixture();
  const result = env.run("unit", "lint");

  assertSuccess(result);
  assert.deepEqual(env.calls(), [
    ["npm", "ci"],
    ["npx", "vitest", "run"],
    ...LINT_CALLS,
  ]);
  assert.equal(env.calls().filter(([command, ...args]) => command === "npm" && args[0] === "ci").length, 1);
  assert.match(result.stdout, /GATE PARTS PASSED: unit, lint/);
});

test("types followed by build runs both parts after one install", () => {
  const env = fixture();
  const result = env.run("types", "build");

  assertSuccess(result);
  assert.deepEqual(env.calls(), [
    ["npm", "ci"],
    ...TYPE_SUPPORT_CALLS,
    ["npx", "tsc", "-b"],
    ...TYPE_SUPPORT_CALLS,
    ["npx", "playwright", "test", "--config", "playwright.smoke.config.ts"],
    ["node", "--test", "scripts/test/playwright-server.test.mjs"],
    ["node", "--test", "scripts/test/playwright-server-identity.test.mjs"],
    ["node", "--test", "scripts/test/playwright-server-ports.test.mjs"],
    ["npm", "run", "build"],
  ]);
});

test("types then build preserves concurrently generated developer types", () => {
  const env = fixture({ withGeneratedTypes: false, generatorMode: "concurrent" });
  const result = env.run("types", "build");

  assertSuccess(result);
  const calls = env.calls();
  assert.equal(calls.filter(([command, ...args]) => command === "npm" && args[0] === "ci").length, 1);
  assert.equal(calls.filter(([command, ...args]) => command === "npx" && args[0] === "openapi-typescript").length, 1);
  assert.equal(calls.filter(([command, ...args]) => command === "node" && args[0] === "-e").length, 1);
  assert.ok(calls.some(([command, ...args]) => command === "npx" && args[0] === "tsc" && args[1] === "-b"));
  assert.ok(calls.some(([command, ...args]) => command === "npm" && args[0] === "run" && args[1] === "build"));
  assert.equal(readFileSync(join(env.root, GENERATED_TYPES), "utf8"), "developer-generated-types\n");
  assert.deepEqual(readdirSync(join(env.root, "src/api/generated")), ["types.ts"]);
});

test("failed or unsafe type generation stops before compilation and cleans temporary output", () => {
  const failed = fixture({ withGeneratedTypes: false, generatorMode: "partial-failure" });
  const failedResult = failed.run("types");
  assert.equal(failedResult.status, 1);
  assert.match(failedResult.stderr, /GATE FAILED at: generate API types from the stub when absent/);
  assert.deepEqual(failed.calls().map(([command, ...args]) => [command, ...args.slice(0, 3)]), [
    ["npm", "ci"],
    ["npx", "openapi-typescript", "tests/fixtures/openapi-stub.json", "-o"],
  ]);
  assert.equal(existsSync(join(failed.root, GENERATED_TYPES)), false);
  assert.deepEqual(readdirSync(join(failed.root, "src/api/generated")), []);
  assert.ok(!failed.calls().some(([command, ...args]) => command === "npx" && args[0] === "tsc"));

  const empty = fixture({ withGeneratedTypes: false, generatorMode: "empty" });
  const emptyResult = empty.run("types");
  assert.equal(emptyResult.status, 1);
  assert.match(emptyResult.stderr, /generated API type stub is empty/);
  assert.equal(existsSync(join(empty.root, GENERATED_TYPES)), false);
  assert.deepEqual(readdirSync(join(empty.root, "src/api/generated")), []);
  assert.ok(!empty.calls().some(([command, ...args]) => command === "npx" && args[0] === "tsc"));

  const directory = fixture({ withGeneratedTypes: false, generatorMode: "directory" });
  const directoryResult = directory.run("types");
  assert.equal(directoryResult.status, 1);
  assert.match(directoryResult.stderr, /GATE FAILED at: generate API types from the stub when absent/);
  assert.equal(statSync(join(directory.root, GENERATED_TYPES)).isDirectory(), true);
  assert.deepEqual(readdirSync(join(directory.root, GENERATED_TYPES)), []);
  assert.deepEqual(readdirSync(join(directory.root, "src/api/generated")), ["types.ts"]);
  assert.ok(!directory.calls().some(([command, ...args]) => command === "npx" && args[0] === "tsc"));
});

test("plain and sharded e2e forward only their own Playwright arguments", () => {
  const plain = fixture();
  const plainResult = plain.run("e2e");
  assertSuccess(plainResult);
  assert.deepEqual(plain.calls(), [
    ["npm", "ci"],
    ["npm", "run", "test:e2e"],
  ]);

  const shard = fixture();
  const shardResult = shard.run("e2e", "shard", "1/2");
  assertSuccess(shardResult);
  assert.deepEqual(shard.calls(), [
    ["npm", "ci"],
    ["npm", "run", "test:e2e", "--", "--shard=1/2"],
  ]);
  assert.match(shardResult.stdout, /e2e shard 1\/2/);
  assert.match(shardResult.stdout, /E2E elapsed: \d+s \(Playwright limit: 1800s\)/);
});

test("shards compose with other parts in the exact caller order", () => {
  const env = fixture();
  const result = env.run(
    "e2e",
    "shard",
    "1/2",
    "unit",
    "e2e",
    "shard",
    "2/2",
  );

  assertSuccess(result);
  assert.deepEqual(env.calls(), [
    ["npm", "ci"],
    ["npm", "run", "test:e2e", "--", "--shard=1/2"],
    ["npx", "vitest", "run"],
    ["npm", "run", "test:e2e", "--", "--shard=2/2"],
  ]);
  assert.match(result.stdout, /GATE PARTS PASSED: e2e shard 1\/2, unit, e2e shard 2\/2/);
  assert.equal((result.stdout.match(/E2E elapsed: \d+s \(Playwright limit: 1800s\)/g) ?? []).length, 2);
});

test("invalid part lists fail before installing or running any command", () => {
  const invalid = [
    ["lint", "unknown"],
    ["shard"],
    ["e2e", "shard"],
    ["e2e", "shard", "1"],
    ["e2e", "shard", "1/"],
    ["e2e", "shard", "/2"],
    ["e2e", "shard", "1/2/3"],
    ["e2e", "shard", "one/2"],
    ["e2e", "shard", "1.5/2"],
    ["e2e", "shard", "0/2"],
    ["e2e", "shard", "1/0"],
    ["e2e", "shard", "-1/2"],
    ["e2e", "shard", "1/-2"],
    ["e2e", "shard", "2/1"],
    ["e2e", "shard", "1/2", "shard", "2/2"],
    ["lint", "shard", "1/2"],
    ["e2e", "1/2"],
  ];

  for (const args of invalid) {
    const env = fixture();
    const result = env.run(...args);
    assert.equal(result.status, 2, `${args.join(" ")}\n${result.stdout}${result.stderr}`);
    assert.match(result.stderr, /Usage:/, args.join(" "));
    assert.deepEqual(env.calls(), [], args.join(" "));
  }
});

test("install, lint and shard failures name the failed step and stop", () => {
  const install = fixture({ fail: "npm ci" });
  const installResult = install.run("unit", "lint");
  assert.equal(installResult.status, 1);
  assert.match(installResult.stderr, /GATE FAILED at: install: node deps \(lockfile\)/);
  assert.deepEqual(install.calls(), [["npm", "ci"]]);

  const lint = fixture({ fail: "node scripts/check-layering.mjs" });
  const lintResult = lint.run("lint", "unit");
  assert.equal(lintResult.status, 1);
  assert.match(lintResult.stderr, /GATE FAILED at: layering/);
  assert.ok(!lint.calls().some(([command, ...args]) => command === "npx" && args[0] === "biome"));

  const shard = fixture({ fail: "npm run test:e2e -- --shard=1/2" });
  const shardResult = shard.run("e2e", "shard", "1/2", "unit");
  assert.equal(shardResult.status, 1);
  assert.match(shardResult.stderr, /GATE FAILED at: e2e: playwright shard 1\/2/);
  assert.deepEqual(shard.calls(), [
    ["npm", "ci"],
    ["npm", "run", "test:e2e", "--", "--shard=1/2"],
  ]);
  for (const result of [installResult, lintResult, shardResult]) {
    assert.doesNotMatch(result.stdout, /^GATE PASSED$/m);
  }
});
