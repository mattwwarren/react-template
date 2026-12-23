#!/usr/bin/env bash
# Generate or verify the TypeScript snapshot from the bundled OpenAPI subset or OPENAPI_FILE.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(dirname "$SCRIPT_DIR")"
DEFAULT_OPENAPI_FILE="${PROJECT_DIR}/tests/fixtures/openapi-stub.json"
OUTPUT_DIR="${PROJECT_DIR}/src/api/generated"
SNAPSHOT_FILE="${OUTPUT_DIR}/types.ts"
GENERATOR="${PROJECT_DIR}/node_modules/.bin/openapi-typescript"
CHECK=false

if (($# > 1)) || { (($# == 1)) && [[ "$1" != "--check" ]]; }; then
  printf 'Usage: %s [--check]\n' "$0" >&2
  exit 2
fi
if (($# == 1)); then
  CHECK=true
fi

if [[ ${OPENAPI_FILE+x} ]]; then
  if [[ -z "$OPENAPI_FILE" ]]; then
    printf 'Error: OPENAPI_FILE is set but empty. Set it to a readable OpenAPI JSON file.\n' >&2
    exit 1
  fi
  if [[ "$OPENAPI_FILE" = /* ]]; then
    SELECTED_SPEC="$OPENAPI_FILE"
  else
    SELECTED_SPEC="${PROJECT_DIR}/${OPENAPI_FILE}"
  fi
  REGENERATION_COMMAND="OPENAPI_FILE=$(printf '%q' "$OPENAPI_FILE") npm run generate:types"
else
  SELECTED_SPEC="$DEFAULT_OPENAPI_FILE"
  REGENERATION_COMMAND="npm run generate:types"
fi

if [[ ! -f "$SELECTED_SPEC" ]]; then
  printf 'Error: OpenAPI spec not found at %s\n' "$SELECTED_SPEC" >&2
  exit 1
fi
if [[ ! -r "$SELECTED_SPEC" ]]; then
  printf 'Error: OpenAPI spec is not readable at %s\n' "$SELECTED_SPEC" >&2
  exit 1
fi
if [[ ! -x "$GENERATOR" ]]; then
  printf 'Error: local openapi-typescript executable not found at %s; install project dependencies first.\n' "$GENERATOR" >&2
  exit 1
fi

TEMP_DIR="$(mktemp -d "${PROJECT_DIR}/.generate-types.XXXXXX")"
trap 'rm -rf "$TEMP_DIR"' EXIT
GENERATED_FILE="${TEMP_DIR}/types.ts"

printf 'OpenAPI spec: %s\n' "$SELECTED_SPEC"
printf 'Snapshot: %s\n' "$SNAPSHOT_FILE"
"$GENERATOR" "$SELECTED_SPEC" -o "$GENERATED_FILE"

if [[ "$CHECK" == true ]]; then
  if [[ ! -f "$SNAPSHOT_FILE" ]]; then
    printf 'Error: generated types snapshot is missing.\n' >&2
    printf 'Regenerate it with: %s\n' "$REGENERATION_COMMAND" >&2
    exit 1
  fi
  if ! cmp -s "$GENERATED_FILE" "$SNAPSHOT_FILE"; then
    printf 'Error: generated types snapshot is stale or differs from the selected spec.\n' >&2
    printf 'Regenerate it with: %s\n' "$REGENERATION_COMMAND" >&2
    exit 1
  fi
  printf 'Generated types snapshot matches the selected spec.\n'
  exit 0
fi

mkdir -p "$OUTPUT_DIR"
mv -f "$GENERATED_FILE" "$SNAPSHOT_FILE"
printf 'Types generated at %s\n' "$SNAPSHOT_FILE"
