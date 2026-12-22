// Fixture projects and process helpers shared by the Playwright server lifecycle tests.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  realpathSync,
  statSync,
  symlinkSync,
} from "node:fs";
import { createServer } from "node:http";
import { join, resolve } from "node:path";
import { tempDir, write } from "./fixture.mjs";

const PROJECT = resolve(import.meta.dirname, "../..");
const PLAYWRIGHT_CLI = join(PROJECT, "node_modules/playwright/cli.js");
export const VITE_CLI = join(PROJECT, "node_modules/vite/bin/vite.js");
export const SERVER_HELPER = join(PROJECT, "tests/playwright-server.ts");
export const REUSABLE_ID = "e2e-reusable-mock";

export function makeProject(marker) {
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

export function cleanEnv(overrides = {}) {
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

export function run(project, config = "playwright.config.ts", args = [], env = {}, timeout = 45000) {
  return spawnSync(process.execPath, [PLAYWRIGHT_CLI, "test", "--config", config, ...args], {
    cwd: project,
    encoding: "utf8",
    env: cleanEnv(env),
    timeout,
  });
}

export function runAsync(project, config, args, env, timeout = 45000) {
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

export async function freePort() {
  const server = createServer();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const port = server.address().port;
  await closeHttp(server);
  return port;
}

export async function assertPortFree(port) {
  const server = createServer();
  let available = true;
  await new Promise((resolve) => {
    server.once("error", () => { available = false; resolve(); });
    server.listen(port, "127.0.0.1", resolve);
  });
  if (available) await closeHttp(server);
  assert.equal(available, true, `owned server still listens on ${port}`);
}

export async function startHttp(port, handler) {
  const server = createServer(handler);
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
  return server;
}

export async function closeHttp(server) {
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
}

export async function startProcess(project, command, args, port, env, readyPath) {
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

export async function startVite(project, port, env) {
  return startProcess(
    project,
    process.execPath,
    [VITE_CLI, "--host", "127.0.0.1", "--port", String(port), "--strictPort"],
    port,
    env,
    "/__e2e/identity",
  );
}

export async function stopProcess(child) {
  if (child.exitCode !== null) return;
  await new Promise((resolve) => {
    child.once("close", resolve);
    child.kill("SIGTERM");
  });
}

export function identity(root, id = REUSABLE_ID, mock = true) {
  return {
    id,
    mock,
    rootSha256: createHash("sha256").update(realpathSync(root)).digest("hex"),
  };
}

export function sentinelPath(root) {
  return join(root, "test-body-ran");
}
