import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { tempDir, write } from "./fixture.mjs";

const PROJECT = resolve(import.meta.dirname, "../..");
const PLAYWRIGHT_CLI = join(PROJECT, "node_modules/playwright/cli.js");
const VITE_CLI = join(PROJECT, "node_modules/vite/bin/vite.js");
const SERVER_HELPER = join(PROJECT, "tests/playwright-server.ts");
const REUSABLE_ID = "e2e-reusable-mock";

function makeProject(marker) {
  const root = tempDir("playwright-server-");
  mkdirSync(join(root, "tests/e2e"), { recursive: true });
  mkdirSync(join(root, "tests/smoke"), { recursive: true });
  copyFileSync(join(PROJECT, "package.json"), join(root, "package.json"));
  copyFileSync(join(PROJECT, "vite.config.ts"), join(root, "vite.config.ts"));
  copyFileSync(join(PROJECT, "playwright.config.ts"), join(root, "playwright.config.ts"));
  copyFileSync(join(PROJECT, "playwright.smoke.config.ts"), join(root, "playwright.smoke.config.ts"));
  if (existsSync(SERVER_HELPER)) {
    mkdirSync(join(root, "tests"), { recursive: true });
    copyFileSync(SERVER_HELPER, join(root, "tests/playwright-server.ts"));
  }
  mkdirSync(join(root, "node_modules"));
  for (const entry of readdirSync(join(PROJECT, "node_modules"))) {
    if (entry.startsWith(".")) continue;
    const source = join(PROJECT, "node_modules", entry);
    if (statSync(source).isDirectory()) symlinkSync(source, join(root, "node_modules", entry), "dir");
  }
  symlinkSync(join(PROJECT, "node_modules/.bin"), join(root, "node_modules/.bin"), "dir");
  write(root, "index.html", `<!doctype html><html><body><main>${marker}</main></body></html>\n`);
  write(root, "tests/e2e/server.spec.ts", serverSpec(marker));
  write(root, "tests/smoke/server.spec.ts", serverSpec(marker));
  return root;
}

function serverSpec(marker) {
  return `import assert from 'node:assert/strict'\n` +
    `import { readFileSync, writeFileSync } from 'node:fs'\n` +
    `import { join } from 'node:path'\n` +
    `import { test } from '@playwright/test'\n` +
    `test('serves this checkout at its owned origin', async ({ request, baseURL }) => {\n` +
    `  if (process.env.E2E_TEST_BODY_SENTINEL) writeFileSync(process.env.E2E_TEST_BODY_SENTINEL, 'ran')\n` +
    `  assert.ok(baseURL, 'global setup must assign a verified baseURL')\n` +
    `  const response = await request.get('/')\n` +
    `  assert.equal(response.status(), 200)\n` +
    `  const body = await response.text()\n` +
    `  if (process.env.E2E_TEST_RESULT) writeFileSync(process.env.E2E_TEST_RESULT, JSON.stringify({ origin: baseURL, body }))\n` +
    `  assert.match(body, new RegExp(${JSON.stringify(marker)}))\n` +
    `  const peer = process.env.E2E_BARRIER_PEER\n` +
    `  if (peer) {\n` +
    `    const started = Date.now()\n` +
    `    while (Date.now() - started < 15000) {\n` +
    `      try { if (readFileSync(peer, 'utf8')) break } catch {}\n` +
    `      await new Promise((resolve) => setTimeout(resolve, 50))\n` +
    `    }\n` +
    `    assert.ok(readFileSync(peer, 'utf8'), 'concurrent checkout did not reach the barrier')\n` +
    `  }\n` +
    `})\n`;
}

function cleanEnv(overrides = {}) {
  const env = { ...process.env };
  for (const key of [
    "CI",
    "E2E_PORT",
    "E2E_REUSE_SERVER",
    "E2E_SERVER_ID",
    "E2E_TEST_BODY_SENTINEL",
    "E2E_TEST_RESULT",
    "E2E_RETRY_RESULT_DIR",
    "E2E_BARRIER_PEER",
    "PLAYWRIGHT_TEST_BASE_URL",
    "E2E_EXPECTED_SERVER_ID",
    "E2E_EXPECTED_SERVER_MOCK",
    "E2E_EXPECTED_ROOT_SHA256",
    "E2E_BOUND_PORT",
  ]) delete env[key];
  env.VITE_API_URL = "http://127.0.0.1:8000";
  return { ...env, ...overrides };
}

function run(project, config = "playwright.config.ts", args = [], env = {}, timeout = 45000) {
  return spawnSync(process.execPath, [PLAYWRIGHT_CLI, "test", "--config", config, ...args], {
    cwd: project,
    encoding: "utf8",
    env: cleanEnv(env),
    timeout,
  });
}

function runAsync(project, config, args, env, timeout = 45000) {
  const child = spawn(process.execPath, [PLAYWRIGHT_CLI, "test", "--config", config, ...args], {
    cwd: project,
    env: cleanEnv(env),
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stdout = "";
  let stderr = "";
  child.stdout.setEncoding("utf8").on("data", (data) => { stdout += data; });
  child.stderr.setEncoding("utf8").on("data", (data) => { stderr += data; });
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => child.kill("SIGTERM"), timeout);
    child.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once("close", (status, signal) => {
      clearTimeout(timer);
      resolve({ status, signal, stdout, stderr });
    });
  });
}

async function freePort() {
  const server = createServer();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const port = server.address().port;
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  return port;
}

async function assertPortFree(port) {
  const server = createServer();
  let available = true;
  await new Promise((resolve) => {
    server.once("error", () => { available = false; resolve(); });
    server.listen(port, "127.0.0.1", resolve);
  });
  if (available) await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  assert.equal(available, true, `owned server still listens on ${port}`);
}

async function startHttp(port, handler) {
  const server = createServer(handler);
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
  return server;
}

async function startProcess(project, command, args, port, env, readyPath) {
  const child = spawn(command, args, {
    cwd: project,
    env: cleanEnv(env),
    stdio: ["ignore", "ignore", "ignore"],
  });
  const deadline = Date.now() + 10000;
  let listening = false;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`fixture Vite exited before readiness: ${child.exitCode}`);
    try {
      const response = await fetch(`http://127.0.0.1:${port}${readyPath}`, { signal: AbortSignal.timeout(250) });
      if (response.status === 200) {
        listening = true;
        break;
      }
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  if (!listening) {
    child.kill("SIGTERM");
    throw new Error(`fixture Vite did not become ready on ${port}`);
  }
  return child;
}

async function startVite(project, port, env) {
  return startProcess(
    project,
    process.execPath,
    [VITE_CLI, "--host", "127.0.0.1", "--port", String(port), "--strictPort"],
    port,
    env,
    "/__e2e/identity",
  );
}

async function stopProcess(child) {
  if (child.exitCode !== null) return;
  await new Promise((resolve) => {
    child.once("close", resolve);
    child.kill("SIGTERM");
  });
}

function identity(root, id = REUSABLE_ID, mock = true) {
  return {
    id,
    mock,
    rootSha256: createHash("sha256").update(realpathSync(root)).digest("hex"),
  };
}

function sentinelPath(root) {
  return join(root, "test-body-ran");
}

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

test("shared config enforces ownership, identity and bounded CI policy", {
  skip: !existsSync(SERVER_HELPER),
}, async () => {
  const { createPlaywrightConfig } = await import(pathToFileURL(SERVER_HELPER).href);
  const root = makeProject("config");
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
  const result = run(project, "playwright.config.ts", [], { CI: "1", E2E_RETRY_RESULT_DIR: resultDir });
  assert.equal(result.status, 0, `CI retries failed\n${result.stdout}\n${result.stderr}`);
  assert.match(result.stdout, /Running 6 tests using 2 workers/);
  for (const projectName of ["chromium", "firefox", "webkit"]) {
    assert.ok(existsSync(join(resultDir, projectName)), `missing retry origin for ${projectName}`);
  }
});

test("identity probe rejects unverified reusable servers before a test body", {
  timeout: 60000,
  skip: !existsSync(SERVER_HELPER),
}, async () => {
  const project = makeProject("reuse-checkout");
  const bodySentinel = sentinelPath(project);
  const rootSha256 = identity(project).rootSha256;
  const variants = [
    { name: "server absent", absent: true },
    { name: "missing endpoint", respond: (_req, res) => { res.writeHead(404).end(); } },
    { name: "redirect", respond: (_req, res) => { res.writeHead(302, { location: "/" }).end(); } },
    { name: "HTML response", respond: (_req, res) => { res.writeHead(200, { "content-type": "text/html" }).end("<html />"); } },
    { name: "wrong token", identity: { id: "other-run", mock: true, rootSha256 } },
    { name: "wrong mode", identity: { id: REUSABLE_ID, mock: false, rootSha256 } },
    { name: "other root", identity: { id: REUSABLE_ID, mock: true, rootSha256: "0".repeat(64) } },
  ];
  for (const variant of variants) {
    let listener;
    let port;
    if (variant.absent) port = await freePort();
    if (variant.respond) {
      listener = await startHttp(await freePort(), variant.respond);
      port = listener.address().port;
    } else {
      if (!variant.absent) {
        listener = await startHttp(await freePort(), (_req, res) => {
          res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(variant.identity));
        });
        port = listener.address().port;
      }
    }
    const result = run(project, "playwright.config.ts", ["--project=chromium", "--workers=1"], {
      E2E_REUSE_SERVER: "1",
      E2E_PORT: String(port),
      E2E_TEST_BODY_SENTINEL: bodySentinel,
    });
    assert.notEqual(result.status, 0, `${variant.name} must be rejected\n${result.stdout}\n${result.stderr}`);
    assert.equal(existsSync(bodySentinel), false, `${variant.name} reached the test body`);
    if (listener) {
      assert.equal(listener.listening, true, `${variant.name} listener was stopped by Playwright`);
      await new Promise((resolve, reject) => listener.close((error) => error ? reject(error) : resolve()));
    }
  }
});

test("same-root mock reuse stays external and smoke starts a verified plain server", {
  timeout: 60000,
  skip: !existsSync(SERVER_HELPER),
}, async () => {
  const project = makeProject("reuse-checkout");
  const port = await freePort();
  const serverProcess = await startVite(project, port, {
    VITE_USE_MOCKS: "true",
    E2E_REUSE_SERVER: "1",
  });
  try {
    const identityResponse = await fetch(`http://127.0.0.1:${port}/__e2e/identity`);
    assert.equal(identityResponse.status, 200);
    assert.deepEqual(await identityResponse.json(), identity(project));
    const result = run(project, "playwright.config.ts", ["--project=chromium", "--workers=1"], {
      E2E_REUSE_SERVER: "1",
      E2E_PORT: String(port),
      E2E_TEST_BODY_SENTINEL: sentinelPath(project),
    });
    assert.equal(result.status, 0, `same-root reuse failed\n${result.stdout}\n${result.stderr}`);
    assert.equal(serverProcess.exitCode, null, "Playwright must leave the reused server running");
  } finally {
    await stopProcess(serverProcess);
  }

  const smoke = makeProject("plain-smoke");
  const smokeResult = run(smoke, "playwright.smoke.config.ts", ["--project=chromium", "--workers=1"], {
    E2E_TEST_BODY_SENTINEL: sentinelPath(smoke),
  });
  assert.equal(smokeResult.status, 0, `smoke launch failed\n${smokeResult.stdout}\n${smokeResult.stderr}`);
});

test("ordinary dev, build and preview do not expose the E2E identity response", {
  timeout: 60000,
  skip: !existsSync(SERVER_HELPER),
}, async () => {
  const project = makeProject("ordinary-dev");
  const devPort = await freePort();
  const dev = await startProcess(
    project,
    process.execPath,
    [VITE_CLI, "--host", "127.0.0.1", "--port", String(devPort), "--strictPort"],
    devPort,
    { VITE_USE_MOCKS: "true" },
    "/",
  );
  try {
    const response = await fetch(`http://127.0.0.1:${devPort}/__e2e/identity`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type")?.startsWith("application/json"), false);
  } finally {
    await stopProcess(dev);
  }

  const build = spawnSync(process.execPath, [VITE_CLI, "build"], {
    cwd: project,
    encoding: "utf8",
    env: cleanEnv(),
    timeout: 30000,
  });
  assert.equal(build.status, 0, `fixture build failed\n${build.stdout}\n${build.stderr}`);
  assert.doesNotMatch(readFileSync(join(project, "dist/index.html"), "utf8"), /__e2e\/identity/);

  const previewPort = await freePort();
  const preview = await startProcess(
    project,
    process.execPath,
    [VITE_CLI, "preview", "--host", "127.0.0.1", "--port", String(previewPort), "--strictPort"],
    previewPort,
    {},
    "/",
  );
  try {
    const response = await fetch(`http://127.0.0.1:${previewPort}/__e2e/identity`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type")?.startsWith("application/json"), false);
  } finally {
    await stopProcess(preview);
  }
});

test("explicit occupied ports fail before tests, while an occupied starting port falls forward", {
  timeout: 60000,
  skip: !existsSync(SERVER_HELPER),
}, async () => {
  const project = makeProject("port-checkout");
  const available = await freePort();
  const freeProject = makeProject("explicit-free-port");
  const freeResult = run(freeProject, "playwright.config.ts", ["--project=chromium", "--workers=1"], {
    E2E_PORT: String(available),
    E2E_TEST_BODY_SENTINEL: sentinelPath(freeProject),
  });
  assert.equal(freeResult.status, 0, `explicit free port failed\n${freeResult.stdout}\n${freeResult.stderr}`);

  const busy = await freePort();
  const listener = await startHttp(busy, (_req, res) => res.writeHead(200).end("foreign"));
  try {
    const explicit = run(project, "playwright.config.ts", ["--project=chromium", "--workers=1"], {
      E2E_PORT: String(busy),
      E2E_TEST_BODY_SENTINEL: sentinelPath(project),
    });
    assert.notEqual(explicit.status, 0, "explicit busy port must fail instead of using a foreign server");
    assert.equal(existsSync(sentinelPath(project)), false);
    assert.equal(listener.listening, true);

    const generatedConfig = `import { createPlaywrightConfig } from './tests/playwright-server.ts'\n` +
      `export default createPlaywrightConfig('mock', { startingPort: ${busy} })\n`;
    writeFileSync(join(project, "playwright.collision.config.ts"), generatedConfig);
    const fallbackResultPath = join(project, "fallback.json");
    const fallback = run(project, "playwright.collision.config.ts", ["--project=chromium", "--workers=1"], {
      E2E_TEST_RESULT: fallbackResultPath,
      E2E_TEST_BODY_SENTINEL: join(project, "fallback-ran"),
    });
    assert.equal(fallback.status, 0, `occupied starting port did not fall forward\n${fallback.stdout}\n${fallback.stderr}`);
    const output = JSON.parse(readFileSync(fallbackResultPath, "utf8"));
    assert.notEqual(Number(new URL(output.origin).port), busy);
    assert.equal(listener.listening, true, "fallback must leave the foreign listener alive");
  } finally {
    await new Promise((resolve, reject) => listener.close((error) => error ? reject(error) : resolve()));
  }
});

test("--list does not launch a server", { skip: !existsSync(SERVER_HELPER) }, async () => {
  const project = makeProject("discovery");
  const port = await freePort();
  const result = run(project, "playwright.config.ts", ["--list"], { E2E_PORT: String(port) });
  assert.equal(result.status, 0, `test discovery failed\n${result.stdout}\n${result.stderr}`);
  assert.equal(existsSync(sentinelPath(project)), false, "--list must not run test bodies");
  const listener = createServer();
  const connected = await new Promise((resolve) => {
    listener.once("error", () => resolve(false));
    listener.listen(port, "127.0.0.1", () => resolve(true));
  });
  if (connected) await new Promise((resolve, reject) => listener.close((error) => error ? reject(error) : resolve()));
  assert.equal(connected, true, "--list must not start the configured Vite server");
});
