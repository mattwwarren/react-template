// Acceptance: the checked-in snapshot builds offline; generation defaults to the bundled spec;
// checking is read-only and detects snapshot drift; explicit local exports work without fallback.
import assert from "node:assert/strict";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { tempDir } from "./fixture.mjs";

const PROJECT = resolve(import.meta.dirname, "../..");
const SNAPSHOT = join(PROJECT, "src/api/generated/types.ts");
const SPEC = join(PROJECT, "tests/fixtures/openapi-stub.json");
const SCRIPT = join(PROJECT, "scripts/generate-types.sh");
const GENERATOR = join(PROJECT, "node_modules/.bin/openapi-typescript");

function makeProject(snapshot) {
  const parent = tempDir("generate-types-");
  const project = join(parent, "project");
  mkdirSync(join(project, "scripts"), { recursive: true });
  mkdirSync(join(project, "tests/fixtures"), { recursive: true });
  mkdirSync(join(project, "node_modules/.bin"), { recursive: true });
  copyFileSync(SCRIPT, join(project, "scripts/generate-types.sh"));
  copyFileSync(SPEC, join(project, "tests/fixtures/openapi-stub.json"));
  symlinkSync(GENERATOR, join(project, "node_modules/.bin/openapi-typescript"));
  if (snapshot !== undefined) {
    mkdirSync(join(project, "src/api/generated"), { recursive: true });
    writeFileSync(join(project, "src/api/generated/types.ts"), snapshot);
  }
  return project;
}

function run(project, args = [], openapiFile) {
  const env = { ...process.env };
  delete env.OPENAPI_FILE;
  if (openapiFile !== undefined) env.OPENAPI_FILE = openapiFile;
  return spawnSync("bash", [join(project, "scripts/generate-types.sh"), ...args], {
    cwd: project,
    encoding: "utf8",
    env,
  });
}

function succeeds(result, message) {
  assert.equal(result.status, 0, `${message}\n${result.stdout}\n${result.stderr}`);
}

function fails(result, message) {
  assert.notEqual(result.status, 0, `${message}\n${result.stdout}\n${result.stderr}`);
}

function changedSpec(specPath) {
  const document = JSON.parse(readFileSync(specPath, "utf8"));
  document.components.schemas.MembershipRole.enum.push("auditor");
  return JSON.stringify(document, null, 2) + "\n";
}

test("generate and check the OpenAPI type snapshot safely", () => {
  // Assert the shipped artifact before using it as the fixture in the isolated project.
  const shippedSnapshot = existsSync(SNAPSHOT) ? readFileSync(SNAPSHOT) : null;
  assert.ok(shippedSnapshot?.length, "expected a nonempty checked-in src/api/generated/types.ts snapshot");

  const project = makeProject(shippedSnapshot);
  const fixturePath = join(project, "tests/fixtures/openapi-stub.json");
  const originalSpec = readFileSync(fixturePath);
  mkdirSync(join(project, "..", "specs"), { recursive: true });
  writeFileSync(join(project, "..", "specs/openapi.json"), "not the standalone input");
  succeeds(run(project, ["--check"]), "default check should use the bundled fixture");
  assert.deepEqual(readFileSync(fixturePath), originalSpec, "default check must not modify its spec");

  const snapshotPath = join(project, "src/api/generated/types.ts");
  const originalSnapshot = readFileSync(snapshotPath);
  succeeds(run(project), "default generation should succeed");
  assert.deepEqual(readFileSync(snapshotPath), originalSnapshot, "default generation should be reproducible");
  succeeds(run(project), "second default generation should succeed");
  assert.deepEqual(readFileSync(snapshotPath), originalSnapshot, "repeated generation should keep identical bytes");
  assert.deepEqual(readFileSync(fixturePath), originalSpec, "default generation must not modify its spec");

  writeFileSync(fixturePath, changedSpec(fixturePath));
  const changedSpecBytes = readFileSync(fixturePath);
  const drift = run(project, ["--check"]);
  fails(drift, "changed schema output should fail the read-only check");
  assert.match(`${drift.stdout}${drift.stderr}`, /stale|different|drift/i);
  assert.deepEqual(readFileSync(snapshotPath), originalSnapshot, "check must preserve a stale snapshot");
  succeeds(run(project), "explicit regeneration should update the snapshot");
  succeeds(run(project, ["--check"]), "regenerated output should pass checking");
  assert.deepEqual(readFileSync(fixturePath), changedSpecBytes, "generation must not change its spec");

  const updatedSnapshot = readFileSync(snapshotPath);
  writeFileSync(snapshotPath, Buffer.concat([updatedSnapshot, Buffer.from("\n// local edit\n")]));
  const editedSnapshot = readFileSync(snapshotPath);
  fails(run(project, ["--check"]), "snapshot-only edits should fail checking");
  assert.deepEqual(readFileSync(snapshotPath), editedSnapshot, "check must preserve snapshot-only drift");
  writeFileSync(snapshotPath, updatedSnapshot);

  rmSync(snapshotPath);
  fails(run(project, ["--check"]), "a missing snapshot should fail checking");
  assert.equal(existsSync(snapshotPath), false, "check must not create a missing snapshot");
  writeFileSync(snapshotPath, updatedSnapshot);

  for (const mode of [[], ["--check"]]) {
    const before = readFileSync(snapshotPath);
    fails(run(project, mode, "specs/missing.json"), "a missing configured spec must fail without fallback");
    fails(run(project, mode, ""), "an empty configured spec must fail without fallback");
    assert.deepEqual(readFileSync(snapshotPath), before, "invalid inputs must preserve an existing snapshot");
  }

  const invalidPath = join(project, "specs-invalid.json");
  writeFileSync(invalidPath, "{");
  const beforeFailedGeneration = readFileSync(snapshotPath);
  fails(run(project, [], invalidPath), "generator errors should propagate");
  assert.deepEqual(readFileSync(snapshotPath), beforeFailedGeneration, "failed generation must preserve the snapshot");
  fails(run(project, ["--check"], invalidPath), "check must propagate generator errors");

  const overridePath = join(project, "spec exports", "backend export.json");
  mkdirSync(join(project, "spec exports"), { recursive: true });
  const overrideDocument = JSON.parse(readFileSync(fixturePath, "utf8"));
  overrideDocument.components.schemas.MembershipRole.enum = ["guest"];
  writeFileSync(overridePath, JSON.stringify(overrideDocument, null, 2) + "\n");
  const overrideBytes = readFileSync(overridePath);
  const relativeOverride = "spec exports/backend export.json";
  succeeds(run(project, [], relativeOverride), "relative OPENAPI_FILE with spaces should generate");
  succeeds(run(project, ["--check"], relativeOverride), "relative OPENAPI_FILE with spaces should check");
  const overrideSnapshot = readFileSync(snapshotPath);
  assert.notDeepEqual(overrideSnapshot, updatedSnapshot, "configured input should determine generated output");
  succeeds(run(project, [], overridePath), "absolute OPENAPI_FILE should generate");
  succeeds(run(project, ["--check"], overridePath), "absolute OPENAPI_FILE should check");
  assert.deepEqual(readFileSync(overridePath), overrideBytes, "generation and checking must not change an override spec");
});
