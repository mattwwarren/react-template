import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { test } from "node:test";
import {
  SERVER_HELPER,
  closeHttp,
  freePort,
  makeProject,
  runAsync,
  sentinelPath,
  startHttp,
} from "./playwright-server-fixture.mjs";

test("explicit occupied ports fail before tests, while an occupied starting port falls forward", {
  timeout: 60000,
  skip: !existsSync(SERVER_HELPER),
}, async () => {
  const project = makeProject("port-checkout");
  const available = await freePort();
  const freeProject = makeProject("explicit-free-port");
  const freeResult = await runAsync(freeProject, "playwright.config.ts", ["--project=chromium", "--workers=1"], {
    E2E_PORT: String(available),
    E2E_TEST_BODY_SENTINEL: sentinelPath(freeProject),
  });
  assert.equal(freeResult.status, 0, `explicit free port failed\n${freeResult.stdout}\n${freeResult.stderr}`);

  const busy = await freePort();
  const listener = await startHttp(busy, (_req, res) => res.writeHead(200).end("foreign"));
  try {
    const explicit = await runAsync(project, "playwright.config.ts", ["--project=chromium", "--workers=1"], {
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
    const fallback = await runAsync(project, "playwright.collision.config.ts", ["--project=chromium", "--workers=1"], {
      E2E_TEST_RESULT: fallbackResultPath,
      E2E_TEST_BODY_SENTINEL: join(project, "fallback-ran"),
    });
    assert.equal(fallback.status, 0, `occupied starting port did not fall forward\n${fallback.stdout}\n${fallback.stderr}`);
    const output = JSON.parse(readFileSync(fallbackResultPath, "utf8"));
    assert.notEqual(Number(new URL(output.origin).port), busy);
    assert.equal(listener.listening, true, "fallback must leave the foreign listener alive");
  } finally {
    await closeHttp(listener);
  }
});

test("--list does not launch a server", { skip: !existsSync(SERVER_HELPER) }, async () => {
  const project = makeProject("discovery");
  const port = await freePort();
  const result = await runAsync(project, "playwright.config.ts", ["--list"], { E2E_PORT: String(port) });
  assert.equal(result.status, 0, `test discovery failed\n${result.stdout}\n${result.stderr}`);
  assert.equal(existsSync(sentinelPath(project)), false, "--list must not run test bodies");
  const listener = createServer();
  const connected = await new Promise((resolve) => {
    listener.once("error", () => resolve(false));
    listener.listen(port, "127.0.0.1", () => resolve(true));
  });
  if (connected) await closeHttp(listener);
  assert.equal(connected, true, "--list must not start the configured Vite server");
});
