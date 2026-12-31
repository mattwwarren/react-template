import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { loadConfigFromFile } from "vite";
import { write } from "./fixture.mjs";
import {
  REUSABLE_ID,
  SERVER_HELPER,
  assertPortFree,
  identity,
  makeProject,
  runAsync,
  sentinelPath,
} from "./playwright-server-fixture.mjs";

test("concurrent Playwright runs keep each checkout on its own app", { timeout: 60000 }, async () => {
  const first = makeProject("checkout-alpha");
  const second = makeProject("checkout-bravo");
  const firstResult = join(first, "result.json");
  const secondResult = join(second, "result.json");
  const firstEnv = {
    E2E_TEST_RESULT: firstResult,
    E2E_TEST_BODY_SENTINEL: sentinelPath(first),
    E2E_BARRIER_PEER: secondResult,
  };
  const secondEnv = {
    E2E_TEST_RESULT: secondResult,
    E2E_TEST_BODY_SENTINEL: sentinelPath(second),
    E2E_BARRIER_PEER: firstResult,
  };
  const [a, b] = await Promise.all([
    runAsync(first, "playwright.config.ts", ["--project=chromium", "--workers=1"], firstEnv),
    runAsync(second, "playwright.config.ts", ["--project=chromium", "--workers=1"], secondEnv),
  ]);
  assert.equal(a.status, 0, `first run failed\n${a.stdout}\n${a.stderr}`);
  assert.equal(b.status, 0, `second run failed\n${b.stdout}\n${b.stderr}`);
  const firstOutput = JSON.parse(readFileSync(firstResult, "utf8"));
  const secondOutput = JSON.parse(readFileSync(secondResult, "utf8"));
  assert.notEqual(new URL(firstOutput.origin).origin, new URL(secondOutput.origin).origin);
  assert.match(firstOutput.body, /checkout-alpha/);
  assert.match(secondOutput.body, /checkout-bravo/);
  await assertPortFree(Number(new URL(firstOutput.origin).port));
  await assertPortFree(Number(new URL(secondOutput.origin).port));
});

// A SIGKILLed server leaves its lock record behind, and an unreaped zombie still passes Vite's liveness check.
// This test process stands in for that live PID.
function plantCommandLock(root) {
  const projectRoot = realpathSync(root);
  write(root, "node_modules/.vite-playwright/lock/stale.json", `${JSON.stringify({
    command: "dev",
    root: projectRoot,
    configFile: join(projectRoot, "vite.config.ts"),
    mode: "development",
    pid: process.pid,
    urls: null,
  })}\n`);
}

for (const config of ["playwright.config.ts", "playwright.smoke.config.ts"]) {
  test(`${config} starts its server despite a live Vite command lock`, { timeout: 60000 }, async () => {
    const project = makeProject("locked-checkout");
    plantCommandLock(project);
    const result = await runAsync(project, config, ["--project=chromium", "--workers=1"], {});
    assert.equal(result.status, 0, `locked run failed\n${result.stdout}\n${result.stderr}`);
  });
}

// Vite compiles the TypeScript helper, so this runs on documented Node versions without native type stripping.
// The shim is needed because loading the helper itself would call its default export (global setup) as a config.
async function loadServerHelper(root) {
  write(root, "load-helper.config.ts", `import { createPlaywrightConfig } from './tests/playwright-server.ts'\n` +
    `export default { createPlaywrightConfig }\n`);
  const loaded = await loadConfigFromFile(
    { command: "serve", mode: "development" },
    join(root, "load-helper.config.ts"),
    root,
  );
  return loaded.config;
}

test("shared config enforces ownership, identity and bounded CI policy", {
  skip: !existsSync(SERVER_HELPER),
}, async () => {
  const root = makeProject("config");
  const { createPlaywrightConfig } = await loadServerHelper(root);
  const base = { env: {}, root, startingPort: 52000 };
  const local = createPlaywrightConfig("mock", base);
  assert.equal(local.webServer.reuseExistingServer, false);
  assert.equal(local.webServer.url, undefined);
  assert.equal(local.use.baseURL, undefined);
  assert.match(local.webServer.command, /--host 127\.0\.0\.1/);
  assert.match(local.webServer.command, /--port 52000(?!\d)/);
  assert.doesNotMatch(local.webServer.command, /--strictPort/);
  assert.equal(local.webServer.wait.stdout.source, "E2E_SERVER_READY port=(?<boundPort>\\d+)\\n");
  assert.equal(local.metadata.e2eServer.mock, true);
  assert.equal(local.webServer.env.VITE_AUTH_PROVIDER, "mock");
  assert.match(local.metadata.e2eServer.id, /^[0-9a-f-]{36}$/);
  assert.equal(local.metadata.e2eServer.rootSha256, identity(root, "fresh-id").rootSha256);
  assert.equal(REUSABLE_ID, "e2e-reusable-mock");
  assert.deepEqual(Object.keys(identity(root)).sort(), ["id", "mock", "rootSha256"]);
  assert.match(identity(root).rootSha256, /^[0-9a-f]{64}$/);
  assert.equal(local.workers, undefined);
  assert.equal(local.globalTimeout, undefined);

  const explicit = createPlaywrightConfig("mock", { ...base, env: { E2E_PORT: "62001" } });
  assert.match(explicit.webServer.command, /--port 62001 --strictPort/);
  for (const invalid of ["", "0", "65536", "12x", " 5173"]) {
    assert.throws(() => createPlaywrightConfig("mock", { ...base, env: { E2E_PORT: invalid } }), /E2E_PORT/);
  }

  const reuse = createPlaywrightConfig("mock", {
    ...base,
    env: { E2E_REUSE_SERVER: "1", E2E_PORT: "62002" },
  });
  assert.equal(reuse.webServer, undefined);
  const nearReuse = createPlaywrightConfig("mock", { ...base, env: { E2E_REUSE_SERVER: "true" } });
  assert.equal(nearReuse.webServer.reuseExistingServer, false);
  const ci = createPlaywrightConfig("mock", { ...base, env: { CI: "1", E2E_REUSE_SERVER: "1" } });
  assert.equal(ci.webServer.reuseExistingServer, false);
  assert.equal(ci.workers, 2);
  assert.equal(ci.globalTimeout, 30 * 60 * 1000);
  assert.equal(ci.retries, 2);
  assert.deepEqual(ci.projects.map(({ name }) => name), ["chromium", "firefox", "webkit"]);
  const smoke = createPlaywrightConfig("smoke", { ...base, env: { E2E_REUSE_SERVER: "1" } });
  assert.equal(smoke.webServer.reuseExistingServer, false);
  assert.equal(smoke.retries, 0);
  assert.equal(smoke.webServer.env.VITE_USE_MOCKS, "false");
  assert.equal(smoke.webServer.env.VITE_AUTH_PROVIDER, "mock");
});

test("CI retries keep the verified origin stable across workers", { timeout: 60000 }, async () => {
  const project = makeProject("retry-checkout");
  const resultDir = join(project, "retry-results");
  mkdirSync(resultDir);
  write(project, "tests/e2e/retry.spec.ts", `import assert from 'node:assert/strict'\n` +
    `import { readFileSync, writeFileSync } from 'node:fs'\n` +
    `import { join } from 'node:path'\n` +
    `import { test } from '@playwright/test'\n` +
    `test('keeps one verified origin for this project across retries', async ({ request, baseURL }) => {\n` +
    `  assert.ok(baseURL)\n` +
    `  assert.equal((await request.get('/')).status(), 200)\n` +
    `  const result = join(process.env.E2E_RETRY_RESULT_DIR, test.info().project.name)\n` +
    `  if (test.info().retry === 0) { writeFileSync(result, baseURL); throw new Error('exercise configured retry') }\n` +
    `  assert.equal(readFileSync(result, 'utf8'), baseURL)\n` +
    `})\n`);
  const result = await runAsync(project, "playwright.config.ts", [], { CI: "1", E2E_RETRY_RESULT_DIR: resultDir });
  assert.equal(result.status, 0, `CI retries failed\n${result.stdout}\n${result.stderr}`);
  assert.match(result.stdout, /Running 6 tests using 2 workers/);
  for (const projectName of ["chromium", "firefox", "webkit"]) {
    assert.ok(existsSync(join(resultDir, projectName)), `missing retry origin for ${projectName}`);
  }
});
