// Fixture for ci-local.test.mjs: a throwaway project with stubbed tools that records every command ci-local.sh runs.
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir, write } from "./fixture.mjs";

const SCRIPT_SOURCE = join(import.meta.dirname, "..", "ci-local.sh");
export const GENERATED_TYPES = "src/api/generated/types.ts";
export const SDK_MANIFEST_CHECK = [
  "node",
  "-e",
  'const p=require("./package.json");const has=o=>o&&Object.hasOwn(o,"@ory/client-fetch");if(!p.dependencies||!p.devDependencies){process.stderr.write("package.json must declare dependency objects for SDK resolution.\\n");process.exit(2)}process.exit(has(p.dependencies)||has(p.devDependencies)?0:1)',
];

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

export function fixture({ fail = "", withGeneratedTypes = true, generatorMode = "success", withOrySdk = true } = {}) {
  const root = tempDir("ci-local-test-");
  const bin = join(root, "bin");
  const trace = join(root, "trace");
  const scriptPath = join(root, "scripts", "ci-local.sh");

  write(root, "scripts/ci-local.sh", readFileSync(SCRIPT_SOURCE, "utf8"));
  write(root, "package.json", JSON.stringify({
    dependencies: withOrySdk ? { "@ory/client-fetch": "1.22.66" } : {},
    devDependencies: {},
  }));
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

export const LINT_CALLS = [
  ["suppression"],
  ["node", "scripts/check-size-budget.mjs"],
  ["node", "scripts/check-layering.mjs"],
  ["node", "scripts/check-import-cycles.mjs"],
  ["node", "scripts/check-design-tokens.mjs"],
  ["node", "scripts/check-ratchets.mjs"],
  ["node", "scripts/run-harness-tests.mjs"],
  ["npx", "biome", "check", "--error-on-warnings", "."],
];

export const TYPE_SUPPORT_CALLS = [
  ["node", "--test", "scripts/test/generate-types.test.mjs"],
  ["npm", "run", "check:types"],
  SDK_MANIFEST_CHECK,
  ["npm", "run", "check:ory-sdk-types"],
];
