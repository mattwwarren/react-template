#!/usr/bin/env bash
# The merge gate. Select named parts while preserving the full no-argument gate.
# CI runs this same script, so local and CI cannot drift. Written by the maintainer's global
# agentic-ui-harness skill: edit the project steps freely, never loosen a harness step.
set -euo pipefail

usage() {
  printf '%s\n' \
    'Usage: scripts/ci-local.sh [lint|types|unit|build|e2e ...]' \
    'With no parts, runs lint, build, unit and e2e.' \
    'Select a Playwright shard with: e2e shard N/M (1 <= N <= M).' >&2
}

invalid_usage() {
  usage
  exit 2
}

normalize_decimal() {
  local value="$1"
  while [[ ${#value} -gt 1 && "$value" == 0* ]]; do
    value="${value#0}"
  done
  printf '%s' "$value"
}

decimal_greater() {
  local left="$1"
  local right="$2"

  if ((${#left} > ${#right})); then
    return 0
  fi
  if ((${#left} < ${#right})); then
    return 1
  fi
  [[ "$left" > "$right" ]]
}

FULL_GATE=false
PARTS=()
if (($# == 0)); then
  FULL_GATE=true
  PARTS=(lint build unit e2e)
else
  while (($# > 0)); do
    part="$1"
    shift

    case "$part" in
      lint | types | unit | build)
        PARTS+=("$part")
        ;;
      e2e)
        PARTS+=(e2e)
        if (($# > 0)) && [[ "${1-}" == shard ]]; then
          shift
          (($# > 0)) || invalid_usage
          fraction="$1"
          shift

          if [[ ! "$fraction" =~ ^([0-9]+)/([0-9]+)$ ]]; then
            invalid_usage
          fi
          numerator="$(normalize_decimal "${BASH_REMATCH[1]}")"
          denominator="$(normalize_decimal "${BASH_REMATCH[2]}")"
          if [[ "$numerator" == 0 || "$denominator" == 0 ]] || decimal_greater "$numerator" "$denominator"; then
            invalid_usage
          fi
          PARTS[${#PARTS[@]}-1]="e2e-shard:$fraction"
        fi
        ;;
      *)
        invalid_usage
        ;;
    esac
  done
fi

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

has_ory_sdk_dependency() {
  node -e 'const p=require("./package.json");const has=o=>o&&Object.hasOwn(o,"@ory/client-fetch");if(!p.dependencies||!p.devDependencies){process.stderr.write("package.json must declare dependency objects for SDK resolution.\n");process.exit(2)}process.exit(has(p.dependencies)||has(p.devDependencies)?0:1)'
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

run_lint() {
  # Keep the harness gates and strict Biome check together in their existing order.
  run 'no suppression comments' scripts/check-no-suppressions.sh
  run 'size budget (shrink-only ratchet)' node scripts/check-size-budget.mjs
  run layering node scripts/check-layering.mjs
  run 'import cycles (shrink-only ratchet)' node scripts/check-import-cycles.mjs
  run 'design tokens (raw values only in the token file)' node scripts/check-design-tokens.mjs
  run 'ratchets (axe allowlist may only shrink)' node scripts/check-ratchets.mjs
  run 'harness gate tests' node scripts/run-harness-tests.mjs
  run 'biome: lint + format (warnings are errors)' npx biome check --error-on-warnings .
}

run_type_checks() {
  run 'API type generation tests' node --test scripts/test/generate-types.test.mjs
  run 'API type snapshot drift (bundled spec)' env -u OPENAPI_FILE npm run check:types
  if has_ory_sdk_dependency; then
    run 'Ory SDK type snapshot and consumer contract' npm run check:ory-sdk-types
  else
    local status=$?
    if ((status != 1)); then return "$status"; fi
    printf '\n==> Ory SDK type snapshot and consumer contract (SDK-free profile; skipped)\n'
  fi
}

run_types() {
  run_type_checks
  run 'types: TypeScript project build' npx tsc -b
}

run_build() {
  run_type_checks
  run 'smoke: cold dev startup' npx playwright test --config playwright.smoke.config.ts
  run 'Playwright server lifecycle tests' node --test scripts/test/playwright-server.test.mjs
  run 'Playwright server identity tests' node --test scripts/test/playwright-server-identity.test.mjs
  run 'Playwright server port tests' node --test scripts/test/playwright-server-ports.test.mjs
  run 'build: tsc -b is the real type gate' npm run build
}

run_e2e() {
  local shard="$1"
  if [[ -n "$shard" ]]; then
    run_timed "e2e: playwright shard $shard" npm run test:e2e -- "--shard=$shard"
    if [[ "$shard" == 1/* ]]; then
      if has_ory_sdk_dependency; then
        run_timed 'e2e: playwright Ory flows' npm run test:e2e:ory
      else
        local status=$?
        if ((status != 1)); then return "$status"; fi
        printf '\n==> e2e: playwright Ory flows (SDK-free profile; skipped)\n'
      fi
    fi
  else
    run_timed 'e2e: playwright' npm run test:e2e
    if has_ory_sdk_dependency; then
      run_timed 'e2e: playwright Ory flows' npm run test:e2e:ory
    else
      local status=$?
      if ((status != 1)); then return "$status"; fi
      printf '\n==> e2e: playwright Ory flows (SDK-free profile; skipped)\n'
    fi
  fi
}

# Install from the lockfiles once so every selected part uses the same dependencies.
run 'install: node deps (lockfile)' npm ci

for part in "${PARTS[@]}"; do
  case "$part" in
    lint)
      run_lint
      ;;
    types)
      run_types
      ;;
    unit)
      run 'unit tests and coverage' npm run test:coverage
      ;;
    build)
      run_build
      ;;
    e2e)
      run_e2e ''
      ;;
    e2e-shard:*)
      run_e2e "${part#e2e-shard:}"
      ;;
  esac
done

if [[ "$FULL_GATE" == true ]]; then
  printf '\nGATE PASSED\n'
else
  summary=''
  for part in "${PARTS[@]}"; do
    case "$part" in
      e2e-shard:*) selected_part="e2e shard ${part#e2e-shard:}" ;;
      *) selected_part="$part" ;;
    esac
    if [[ -n "$summary" ]]; then summary+=", "; fi
    summary+="$selected_part"
  done
  printf '\nGATE PARTS PASSED: %s\n' "$summary"
fi
