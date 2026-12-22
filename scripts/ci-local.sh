#!/usr/bin/env bash
# The merge gate. Runs every check in order, fails fast, names the step that failed.
# CI runs this same script, so local and CI cannot drift. Written by the maintainer's global
# agentic-ui-harness skill: edit the project steps freely, never loosen a harness step.
set -euo pipefail
cd "$(dirname "$0")/.."


for tool in node npm git; do
  command -v "$tool" >/dev/null 2>&1 || {
    printf 'missing required tool: %s\n' "$tool" >&2
    exit 1
  }
done


run() {
  local name="$1"
  shift
  printf '\n==> %s\n' "$name"
  if ! "$@"; then
    printf '\nGATE FAILED at: %s\n' "$name" >&2
    exit 1
  fi
}

run_timed() {
  local name="$1"
  shift
  local started=$SECONDS
  local status=0
  printf '\n==> %s\n' "$name"
  if "$@"; then
    status=0
  else
    status=$?
  fi
  printf 'E2E elapsed: %ss (Playwright limit: 1800s)\n' "$((SECONDS - started))"
  if (( status != 0 )); then
    printf '\nGATE FAILED at: %s\n' "$name" >&2
    return "$status"
  fi
}

# Install from the lockfiles first so a local run cannot pass against stale dependencies.
run 'install: node deps (lockfile)' npm ci

# --- harness gates (cheap, so they fail first) ---
run 'no suppression comments' scripts/check-no-suppressions.sh
run 'size budget (shrink-only ratchet)' node scripts/check-size-budget.mjs
run layering node scripts/check-layering.mjs
run 'import cycles (shrink-only ratchet)' node scripts/check-import-cycles.mjs
run 'design tokens (raw values only in the token file)' node scripts/check-design-tokens.mjs
run 'ratchets (axe allowlist may only shrink)' node scripts/check-ratchets.mjs
run 'harness gate tests' node scripts/run-harness-tests.mjs

# --- project steps ---
run 'biome: lint + format (warnings are errors)' npx biome check --error-on-warnings .
run 'API type generation tests' node --test scripts/test/generate-types.test.mjs
run 'API type snapshot drift (bundled spec)' env -u OPENAPI_FILE npm run check:types
run 'smoke: cold dev startup' npx playwright test --config playwright.smoke.config.ts
run 'Playwright server lifecycle tests' node --test scripts/test/playwright-server.test.mjs
run 'Playwright server identity tests' node --test scripts/test/playwright-server-identity.test.mjs
run 'Playwright server port tests' node --test scripts/test/playwright-server-ports.test.mjs
run 'build: tsc -b is the real type gate' npm run build
run 'unit tests' npx vitest run
run_timed 'e2e: playwright' npm run test:e2e

printf '\nGATE PASSED\n'
