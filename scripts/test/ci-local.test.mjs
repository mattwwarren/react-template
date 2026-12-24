import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fixture, LINT_CALLS, SDK_MANIFEST_CHECK, TYPE_SUPPORT_CALLS } from "./ci-local-fixture.mjs";

function assertSuccess(result) {
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(result.stderr, "");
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
    ["npm", "run", "test:coverage"],
    ["npm", "run", "test:e2e"],
    SDK_MANIFEST_CHECK,
    ["npm", "run", "test:e2e:ory"],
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
    "==> unit tests and coverage",
    "==> e2e: playwright",
    "==> e2e: playwright Ory flows",
  ];
  let previous = -1;
  for (const label of labels) {
    const index = result.stdout.indexOf(label, previous + 1);
    assert.ok(index > previous, `missing or out-of-order label: ${label}`);
    previous = index;
  }
  assert.equal((result.stdout.match(/^GATE PASSED$/gm) ?? []).length, 1);
});

test("types runs API checks and project type build only", () => {
  const env = fixture();
  const result = env.run("types");

  assertSuccess(result);
  assert.deepEqual(env.calls(), [
    ["npm", "ci"],
    ...TYPE_SUPPORT_CALLS,
    ["npx", "tsc", "-b"],
  ]);
  assert.match(result.stdout, /GATE PARTS PASSED: types/);
  assert.doesNotMatch(result.stdout, /^GATE PASSED$/m);
});

test("SDK-free demos retain API and TypeScript gates without running Ory SDK checks", () => {
  const types = fixture({ withOrySdk: false });
  const typeResult = types.run("types");

  assertSuccess(typeResult);
  assert.deepEqual(types.calls(), [
    ["npm", "ci"],
    ["node", "--test", "scripts/test/generate-types.test.mjs"],
    ["npm", "run", "check:types"],
    SDK_MANIFEST_CHECK,
    ["npx", "tsc", "-b"],
  ]);
  assert.match(typeResult.stdout, /SDK-free profile; skipped/);

  const e2e = fixture({ withOrySdk: false });
  const e2eResult = e2e.run("e2e");

  assertSuccess(e2eResult);
  assert.deepEqual(e2e.calls(), [
    ["npm", "ci"],
    ["npm", "run", "test:e2e"],
    SDK_MANIFEST_CHECK,
  ]);
  assert.match(e2eResult.stdout, /Ory flows \(SDK-free profile; skipped\)/);
});

test("build keeps API checks, smoke startup and production build in order", () => {
  const env = fixture();
  const result = env.run("build");

  assertSuccess(result);
  assert.deepEqual(env.calls(), [
    ["npm", "ci"],
    ...TYPE_SUPPORT_CALLS,
    ["npx", "playwright", "test", "--config", "playwright.smoke.config.ts"],
    ["node", "--test", "scripts/test/playwright-server.test.mjs"],
    ["node", "--test", "scripts/test/playwright-server-identity.test.mjs"],
    ["node", "--test", "scripts/test/playwright-server-ports.test.mjs"],
    ["npm", "run", "build"],
  ]);
  assert.match(result.stdout, /GATE PARTS PASSED: build/);
});

test("parts run in caller order and share one dependency install", () => {
  const env = fixture();
  const result = env.run("unit", "lint");

  assertSuccess(result);
  assert.deepEqual(env.calls(), [
    ["npm", "ci"],
    ["npm", "run", "test:coverage"],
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

test("types and build do not recreate a missing generated type snapshot", () => {
  const types = fixture({ withGeneratedTypes: false });
  const typesResult = types.run("types");
  assertSuccess(typesResult);
  assert.ok(
    types.calls().some(([command, ...args]) => command === "npx" && args[0] === "tsc"),
  );
  assert.equal(
    types.calls().some(([command, ...args]) => command === "npx" && args[0] === "openapi-typescript"),
    false,
  );
  assert.equal(existsSync(join(types.root, "src/api/generated/types.ts")), false);

  const build = fixture({ withGeneratedTypes: false });
  const buildResult = build.run("build");
  assertSuccess(buildResult);
  assert.ok(
    build.calls().some(
      ([command, ...args]) => command === "npm" && args[0] === "run" && args[1] === "build",
    ),
  );
  assert.equal(
    build.calls().some(([command, ...args]) => command === "npx" && args[0] === "openapi-typescript"),
    false,
  );
  assert.equal(existsSync(join(build.root, "src/api/generated/types.ts")), false);
});

test("plain and sharded e2e forward only their own Playwright arguments", () => {
  const plain = fixture();
  const plainResult = plain.run("e2e");
  assertSuccess(plainResult);
  assert.deepEqual(plain.calls(), [
    ["npm", "ci"],
    ["npm", "run", "test:e2e"],
    SDK_MANIFEST_CHECK,
    ["npm", "run", "test:e2e:ory"],
  ]);

  const shard = fixture();
  const shardResult = shard.run("e2e", "shard", "1/2");
  assertSuccess(shardResult);
  assert.deepEqual(shard.calls(), [
    ["npm", "ci"],
    ["npm", "run", "test:e2e", "--", "--shard=1/2"],
    SDK_MANIFEST_CHECK,
    ["npm", "run", "test:e2e:ory"],
  ]);
  assert.match(shardResult.stdout, /e2e shard 1\/2/);
  assert.match(shardResult.stdout, /E2E elapsed: \d+s \(Playwright limit: 1800s\)/);

  const whole = fixture();
  const wholeResult = whole.run("e2e", "shard", "1/1");
  assertSuccess(wholeResult);
  assert.deepEqual(whole.calls(), [
    ["npm", "ci"],
    ["npm", "run", "test:e2e", "--", "--shard=1/1"],
    SDK_MANIFEST_CHECK,
    ["npm", "run", "test:e2e:ory"],
  ]);

  const second = fixture();
  const secondResult = second.run("e2e", "shard", "2/2");
  assertSuccess(secondResult);
  assert.deepEqual(second.calls(), [
    ["npm", "ci"],
    ["npm", "run", "test:e2e", "--", "--shard=2/2"],
  ]);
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
    SDK_MANIFEST_CHECK,
    ["npm", "run", "test:e2e:ory"],
    ["npm", "run", "test:coverage"],
    ["npm", "run", "test:e2e", "--", "--shard=2/2"],
  ]);
  assert.match(result.stdout, /GATE PARTS PASSED: e2e shard 1\/2, unit, e2e shard 2\/2/);
  assert.equal((result.stdout.match(/E2E elapsed: \d+s \(Playwright limit: 1800s\)/g) ?? []).length, 3);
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
  const ory = fixture({ fail: "npm run test:e2e:ory" });
  const oryResult = ory.run("e2e");
  assert.equal(oryResult.status, 1);
  assert.match(oryResult.stderr, /GATE FAILED at: e2e: playwright Ory flows/);
  assert.deepEqual(ory.calls(), [
    ["npm", "ci"],
    ["npm", "run", "test:e2e"],
    SDK_MANIFEST_CHECK,
    ["npm", "run", "test:e2e:ory"],
  ]);
  const full = fixture({ fail: "npm run test:coverage" });
  const fullResult = full.run();
  assert.equal(fullResult.status, 1);
  assert.match(fullResult.stderr, /GATE FAILED at: unit tests and coverage/);
  assert.ok(!full.calls().some(([command, ...args]) => command === "npm" && args.includes("test:e2e")));

  // Neither the full-gate banner nor the partial-run banner may follow a failure.
  for (const result of [installResult, lintResult, shardResult, oryResult, fullResult]) {
    assert.doesNotMatch(result.stdout, /GATE (PARTS )?PASSED/);
  }
});
