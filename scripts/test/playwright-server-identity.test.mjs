import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import {
  REUSABLE_ID,
  SERVER_HELPER,
  VITE_CLI,
  cleanEnv,
  closeHttp,
  freePort,
  identity,
  makeProject,
  runAsync,
  sentinelPath,
  startHttp,
  startProcess,
  startVite,
  stopProcess,
} from "./playwright-server-fixture.mjs";

test("identity probe rejects unverified reusable servers before a test body", {
  timeout: 60000,
  skip: !existsSync(SERVER_HELPER),
}, async () => {
  const project = makeProject("reuse-checkout");
  const bodySentinel = sentinelPath(project);
  const rootSha256 = identity(project).rootSha256;
  const json = (value) => (_req, res) => {
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(value));
  };
  const mismatch = "server identity did not match this run";
  const variants = [
    { name: "server absent", reason: "request did not complete" },
    { name: "missing endpoint", reason: "expected HTTP 200, received 404", respond: (_req, res) => { res.writeHead(404).end(); } },
    { name: "redirect", reason: "expected HTTP 200, received 302", respond: (_req, res) => { res.writeHead(302, { location: "/" }).end(); } },
    { name: "HTML response", reason: "response was not JSON", respond: (_req, res) => { res.writeHead(200, { "content-type": "text/html" }).end("<html />"); } },
    { name: "wrong token", reason: mismatch, respond: json({ id: "other-run", mock: true, rootSha256 }) },
    { name: "wrong mode", reason: mismatch, respond: json({ id: REUSABLE_ID, mock: false, rootSha256 }) },
    { name: "other root", reason: mismatch, respond: json({ id: REUSABLE_ID, mock: true, rootSha256: "0".repeat(64) }) },
  ];
  for (const variant of variants) {
    const listener = variant.respond ? await startHttp(0, variant.respond) : undefined;
    const port = listener ? listener.address().port : await freePort();
    try {
      const result = await runAsync(project, "playwright.config.ts", ["--project=chromium", "--workers=1"], {
        E2E_REUSE_SERVER: "1",
        E2E_PORT: String(port),
        E2E_TEST_BODY_SENTINEL: bodySentinel,
      });
      const output = `${result.stdout}\n${result.stderr}`;
      assert.notEqual(result.status, 0, `${variant.name} must be rejected\n${output}`);
      const failure = `identity probe failed at http://127.0.0.1:${port}: ${variant.reason}`;
      assert.ok(output.includes(failure), `${variant.name} must fail with "${failure}"\n${output}`);
      assert.equal(existsSync(bodySentinel), false, `${variant.name} reached the test body`);
      if (listener) assert.equal(listener.listening, true, `${variant.name} listener was stopped by Playwright`);
    } finally {
      if (listener) await closeHttp(listener);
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
    const result = await runAsync(project, "playwright.config.ts", ["--project=chromium", "--workers=1"], {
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
  const smokeResult = await runAsync(smoke, "playwright.smoke.config.ts", ["--project=chromium", "--workers=1"], {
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
