# shellcheck shell=bash
# Build minimal as a fresh, explicitly selected subset of the shared demo staging tree.

template_demo_optional_auth_sdk_fallback() {
    local config_path="$1"
    python3 - "${config_path}" <<'PY'
import sys
from pathlib import Path

path = Path(sys.argv[1])
text = path.read_text(encoding="utf-8")
anchor = "function getDevApiTarget(apiUrl: string | undefined): string {"
plugin = r'''const optionalAuthSdkPrefix = '\0react-template-optional-auth:'
const optionalAuthSdkFallback: import('vite').Plugin = {
  name: 'react-template-optional-auth-sdk-fallback',
  enforce: 'pre',
  apply: 'serve',
  async resolveId(source, importer) {
    if (!optionalAuthSdks.includes(source)) return null
    const resolved = await this.resolve(source, importer, { skipSelf: true })
    return resolved ?? `${optionalAuthSdkPrefix}${source}`
  },
  load(id) {
    if (!id.startsWith(optionalAuthSdkPrefix)) return null
    const specifier = id.slice(optionalAuthSdkPrefix.length)
    // The providers match "Cannot find module" to show their install instructions.
    return `throw new Error(${JSON.stringify(`Cannot find module '${specifier}' (optional auth SDK is not installed)`)})`
  },
}

'''
if text.count(anchor) != 1 or text.count("      react(),\n") != 1:
    raise SystemExit("expected one Vite config plugin insertion point")
if "react-template-optional-auth-sdk-fallback" in text:
    raise SystemExit("optional auth SDK fallback already exists in Vite config")
text = text.replace(anchor, plugin + anchor)
text = text.replace("    plugins: [\n      react(),\n", "    plugins: [\n      optionalAuthSdkFallback,\n      react(),\n")
path.write_text(text, encoding="utf-8")
PY
}

prepare_profile_root() {
    local project_root="$1" output_root="$2" config="${2}/copier.yaml"
    cp "${project_root}/copier.yaml" "${config}"
    cp "${project_root}/_post_copy.py" "${output_root}/_post_copy.py"
    python3 - "${config}" <<'PY'
import sys
from pathlib import Path

config = Path(sys.argv[1])
text = config.read_text(encoding="utf-8")
old_subdirectory = '_subdirectory: "."\n'
new_subdirectory = '_subdirectory: "{{ profile }}"\n'
if text.count(old_subdirectory) != 1:
    raise SystemExit("expected source-only Copier subdirectory in copier.yaml")
text = text.replace(old_subdirectory, new_subdirectory)
guard = (
    'validator: "This checkout is the runnable React app. Generate from the published template '
    'with --vcs-ref copier, or run ./scripts/templatize.sh and use .templatized/ as the Copier source."'
)
if text.count(guard) != 1:
    raise SystemExit("expected one source-only Copier validator")
config.write_text(
    text.replace(guard, 'validator: "{% if not project_name %}Required{% endif %}"'), encoding="utf-8"
)
PY
}

template_minimal_profile() {
    local project_root="$1" output_root="$2" demo="${2}/demo" minimal="${2}/minimal"
    local rel source target

    mkdir -p "${minimal}"

    copy_required() {
        rel="$1"
        source="${demo}/${rel}"
        target="${minimal}/${rel}"
        if [[ ! -e "${source}" ]]; then
            echo "ERROR: required shared profile input missing: ${source}" >&2
            return 1
        fi
        mkdir -p "$(dirname "${target}")"
        cp -a "${source}" "${target}"
    }

    copy_source_input() {
        local input="$1" output="$2"
        source="${project_root}/${input}"
        target="${minimal}/${output}"
        if [[ ! -f "${source}" ]]; then
            echo "ERROR: required minimal profile input missing: ${source}" >&2
            return 1
        fi
        mkdir -p "$(dirname "${target}")"
        cp "${source}" "${target}"
    }

    copy_document() {
        local document="$1"
        if [[ -f "${demo}/${document}.jinja" ]]; then
            rel="${document}.jinja"
        else
            rel="${document}"
        fi
        copy_required "${rel}"
    }

    # Project metadata and the shared development/test harness.
    for rel in \
        .claude \
        .env.development.jinja .env.example.jinja .env.production \
        .github/workflows/ci.yml .gitignore .husky/pre-commit .nvmrc \
        LICENSE \
        docs/ux-baseline.md \
        UX-CONVENTIONS.md biome.json components.json harness.config.json harness.lock \
        index.html.jinja package.json.jinja playwright.config.ts.jinja playwright.smoke.config.ts \
        postcss.config.js tsconfig.json tsconfig.app.json tsconfig.node.json \
        vite.config.ts.jinja vitest.config.ts public/mockServiceWorker.js \
        scripts tests/playwright-server.ts.jinja tests/smoke/dev-start.spec.ts tests/fixtures/openapi-stub.json \
        tests/e2e/axe-allowlist.json tests/e2e/support/axe.mjs tests/e2e/support/contrast.ts; do
        copy_required "${rel}"
    done
    for rel in AGENTS.md ARCHITECTURE.md CLAUDE.md CONFIGURATION-GUIDE.md \
        GETTING-STARTED.md QUICKSTART.md TESTING_GUIDE.md; do
        copy_document "${rel}"
    done

    # Keep only app modules named by the profile contract.
    for rel in \
        src/main.tsx src/index.css \
        src/components/ui \
        src/components/shared/ErrorBoundary.tsx \
        src/components/shared/__tests__/ErrorBoundary.test.tsx \
        src/api/generated/types.ts \
        src/lib/utils.ts src/lib/pagination.ts \
        src/test/setup.ts src/test/env; do
        copy_required "${rel}"
    done
    copy_required src/mocks/browser.ts

    # Local inputs use .in to keep them out of ordinary copies and to avoid Jinja parsing TSX.
    copy_source_input scripts/profiles/minimal/src/App.tsx.in src/App.tsx
    copy_source_input scripts/profiles/minimal/src/App.test.tsx.in src/App.test.tsx
    copy_source_input scripts/profiles/minimal/src/mocks/handlers/index.ts.in src/mocks/handlers/index.ts
    copy_source_input scripts/profiles/minimal/tests/e2e/home.spec.ts.in tests/e2e/home.spec.ts
    copy_source_input scripts/profiles/minimal/tests/e2e/project-identity.json.in \
        tests/e2e/project-identity.json.jinja
    copy_source_input scripts/profiles/minimal/README.md.in README.md.jinja

    rm -f "${minimal}/scripts/devspace-banner.sh" \
        "${minimal}/scripts/k3d-up.sh.jinja" "${minimal}/scripts/k3d-down.sh.jinja"

    # Remove all modules outside the explicit profile inventory. This also drops auth,
    # demo features, realtime, wrappers, factories, integrations and deployment assets.
    find "${minimal}/src" -mindepth 1 -maxdepth 1 \
        ! -name App.tsx ! -name App.test.tsx ! -name main.tsx ! -name index.css \
        ! -name api ! -name components ! -name lib ! -name mocks ! -name test \
        -exec rm -rf {} +
    find "${minimal}/src/api" -mindepth 1 -maxdepth 1 ! -name generated -exec rm -rf {} +
    find "${minimal}/src/components/shared" -mindepth 1 -maxdepth 1 \
        ! -name ErrorBoundary.tsx ! -name __tests__ -exec rm -rf {} + 2>/dev/null || true
    find "${minimal}/src/components/shared/__tests__" -mindepth 1 -maxdepth 1 \
        ! -name ErrorBoundary.test.tsx -exec rm -rf {} + 2>/dev/null || true
    find "${minimal}/src/mocks" -mindepth 1 -maxdepth 1 ! -name browser.ts ! -name handlers -exec rm -rf {} +
    find "${minimal}/src/mocks/handlers" -mindepth 1 -maxdepth 1 ! -name index.ts -exec rm -rf {} + 2>/dev/null || true
    find "${minimal}/src/test" -mindepth 1 -maxdepth 1 ! -name setup.ts ! -name env -exec rm -rf {} +

    # Profile-only runtime and dependency contract.
    python3 - "${minimal}" <<'PY'
import re
import sys
from pathlib import Path

root = Path(sys.argv[1])

def replace_once(path: str, old: str, new: str) -> None:
    file = root / path
    text = file.read_text(encoding="utf-8")
    if text.count(old) != 1:
        raise SystemExit(f"expected one profile transformation in {path}: {old[:80]!r}")
    file.write_text(text.replace(old, new), encoding="utf-8")

package = root / "package.json.jinja"
text = package.read_text(encoding="utf-8")
for name in ("test:e2e:ory", "test:integration", "docker:dev", "docker:build", "docker:prod", "docker:run:dev", "docker:run:prod"):
    text, count = re.subn(rf'^\s*"{re.escape(name)}":.*\n', "", text, flags=re.M)
    if count != 1:
        raise SystemExit(f"expected one {name} script to remove from minimal package")
for name in ("generate:ory-sdk-types", "check:ory-sdk-types"):
    text, count = re.subn(rf'^\s*"{re.escape(name)}":.*\n', "", text, flags=re.M)
    if count != 1:
        raise SystemExit(f"expected one {name} script to remove from minimal package")
text, count = re.subn(r'^\{% if [^\n]*%\}\n\s*"@ory/client-fetch":.*\n\{% endif %\}\n', "", text, flags=re.M)
if count != 1:
    raise SystemExit("expected one conditional @ory/client-fetch dependency to remove from minimal package")
for name in ("socket.io-client", "@faker-js/faker"):
    text, count = re.subn(rf'^\s*"{re.escape(name)}":.*\n', "", text, flags=re.M)
    if count != 1:
        raise SystemExit(f"expected one {name} dependency to remove from minimal package")
package.write_text(text, encoding="utf-8")

for path in (".env.development.jinja", ".env.example.jinja", ".env.production"):
    file = root / path
    lines = file.read_text(encoding="utf-8").splitlines()
    kept = [line for line in lines if not line.startswith((
        "VITE_AUTH_PROVIDER=", "VITE_ORY_HOSTED_UI=", "VITE_ORY_REGISTRATION_ENABLED=",
        "# Local Ory screens only", "VITE_WS_URL=",
    ))]
    file.write_text("\n".join(kept) + "\n", encoding="utf-8")

# Local Ory screens and their isolated E2E run are demo-only.
replace_once("src/main.tsx", "import { isLocalOryMode } from './auth/oryConfig'\n", "")
replace_once("src/main.tsx", "    quiet: isLocalOryMode(),\n", "")
gate = root / "scripts/ci-local.sh"
gate_text = gate.read_text(encoding="utf-8")
for pattern, expected_count in (
    (r"^has_ory_sdk_dependency\(\) \{\n.*?^\}\n\n", 1),
    (r"^  if has_ory_sdk_dependency; then\n    run 'Ory SDK.*?^  fi\n", 1),
    (r'^    if \[\[ "\$shard" == 1/\* \]\]; then\n      if has_ory_sdk_dependency; then\n.*?^      fi\n    fi\n', 1),
    (r"^    if has_ory_sdk_dependency; then\n      run_timed .*?^    fi\n", 1),
):
    gate_text, count = re.subn(pattern, "", gate_text, flags=re.M | re.S)
    if count != expected_count:
        raise SystemExit(f"expected {expected_count} Ory gate block(s) matching {pattern!r}, found {count}")
gate.write_text(gate_text, encoding="utf-8")
(root / "scripts/ory-sdk-types.mjs").unlink()
(root / "playwright.config.ts.jinja").write_text(
    "import { createPlaywrightConfig } from './tests/playwright-server.ts'\n\n"
    "export default createPlaywrightConfig('mock')\n",
    encoding="utf-8",
)

replace_once(
    "tsconfig.app.json",
    '"include": ["src", "tests/types/task-events.spec.ts", "tests/types/ory-sdk.spec.ts"],',
    '"include": ["src"],',
)
replace_once(
    "tsconfig.app.json",
    """      "@/*": ["./src/*"],
      "@ory/client-fetch": [
        "./node_modules/@ory/client-fetch/dist/index.d.ts",
        "./tests/types/ory-sdk-fallback.d.ts"
      ]
""",
    """      "@/*": ["./src/*"]
""",
)

vitest = root / "vitest.config.ts"
vitest_text = vitest.read_text(encoding="utf-8")
vitest_text, count = re.subn(r"^\s*'docs/examples/session-logout\.test\.tsx',\n", "", vitest_text, flags=re.M)
if count != 1:
    raise SystemExit("expected session example Vitest include to be removed")
vitest_text, count = re.subn(
    r"const optionalAuthSdkIds = new Set\(\[.*?\n\nexport default defineConfig",
    "export default defineConfig",
    vitest_text,
    count=1,
    flags=re.S,
)
if count != 1:
    raise SystemExit("expected optional auth SDK Vitest resolver declaration")
vitest_text, count = re.subn(r"^\s*optionalAuthSdkResolver,\n", "", vitest_text, flags=re.M)
if count != 1:
    raise SystemExit("expected optional auth SDK Vitest resolver plugin")
include = '''    include: [
      'src/**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts,jsx,tsx}',
    ],'''
if vitest_text.count(include) != 1:
    raise SystemExit("expected the generated source Vitest include list")
vitest_text = vitest_text.replace(
    include,
    "    include: ['src/**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts,jsx,tsx}'],",
)
vitest.write_text(vitest_text, encoding="utf-8")

vite = root / "vite.config.ts.jinja"
vite_text = vite.read_text(encoding="utf-8")
vite_text, count = re.subn(
    r"const optionalAuthSdkPrefix = .*?\nconst optionalAuthSdkFallback: import\('vite'\)\.Plugin = \{.*?\n\}\n\n",
    "",
    vite_text,
    count=1,
    flags=re.S,
)
if count != 1:
    raise SystemExit("expected optional auth SDK dev fallback declaration")
vite_text, count = re.subn(r"^\s*optionalAuthSdkFallback,\n", "", vite_text, count=1, flags=re.M)
if count != 1:
    raise SystemExit("expected optional auth SDK dev fallback plugin entry")
vite_text, count = re.subn(
    r"// These SDKs are installed only for the selected auth provider, so skip packages\n"
    r"// that may be absent during Vite's dev dependency scan and keep them external in builds\.\n"
    r"(?:const manifestValue: .*?\n)?const optionalAuthSdks = \[.*?\n\]\n\n",
    "",
    vite_text,
    count=1,
    flags=re.S,
)
if count != 1:
    raise SystemExit("expected optional auth SDK Vite declaration")
for old in (
    "    optimizeDeps: {\n      exclude: optionalAuthSdks,\n    },\n",
    "        external: optionalAuthSdks,\n",
):
    if vite_text.count(old) != 1:
        raise SystemExit(f"expected optional auth SDK Vite config: {old!r}")
    vite_text = vite_text.replace(old, "")
manifest_import = "import { readFileSync, realpathSync } from 'node:fs'\n"
if vite_text.count(manifest_import) != 1:
    raise SystemExit("expected the Vite manifest reader import")
vite_text = vite_text.replace(manifest_import, "import { realpathSync } from 'node:fs'\n")
vite.write_text(vite_text, encoding="utf-8")

ci = root / ".github/workflows/ci.yml"
ci_text = ci.read_text(encoding="utf-8")
marker = "  image-smoke:\n"
if ci_text.count(marker) != 1:
    raise SystemExit("expected one production image-smoke job to omit")
ci.write_text(ci_text[:ci_text.index(marker)].rstrip() + "\n", encoding="utf-8")

smoke = root / "tests/smoke/dev-start.spec.ts"
smoke_text = smoke.read_text(encoding="utf-8")
smoke_import = "import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises'\n"
if smoke_text.count(smoke_import) != 1:
    raise SystemExit("expected the smoke filesystem import")
smoke_text = smoke_text.replace(
    smoke_import, "import { copyFile, mkdir, rm, writeFile } from 'node:fs/promises'\n"
)
demo_tests = list(re.finditer(r"^// demo-profile:start\n.*?^// demo-profile:end\n", smoke_text, re.M | re.S))
if len(demo_tests) != 2:
    raise SystemExit("expected the demo-only login and optional-SDK smoke tests")
public_home = '''test('plain dev startup renders the public home without React runtime errors', async ({ page }) => {
  const diagnostics: string[] = []

  page.on('pageerror', (error) => {
    diagnostics.push(`pageerror: ${error.stack ?? error.message}`)
  })
  page.on('console', (message) => {
    const text = message.text()
    if (reactRuntimeDiagnostics.some((pattern) => pattern.test(text))) {
      diagnostics.push(`console ${message.type()}: ${text}`)
    }
  })

  await page.goto('/')
  await expect(page.getByRole('main')).toBeVisible()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(await page.title())
  expect.soft(diagnostics, diagnostics.join('\\n')).toEqual([])
})
'''
no_sdk_wiring = '''test('minimal Vite config has no optional authentication SDK wiring', async () => {
  const configPath = fileURLToPath(new URL('../../vite.config.ts', import.meta.url))
  const [developmentConfig, productionConfig] = await Promise.all([
    loadConfigFromFile({ command: 'serve', mode: 'development' }, configPath),
    loadConfigFromFile({ command: 'build', mode: 'production' }, configPath),
  ])

  expect(developmentConfig).not.toBeNull()
  expect(productionConfig).not.toBeNull()
  expect(developmentConfig?.config.optimizeDeps?.exclude).toBeUndefined()
  expect(productionConfig?.config.build?.rolldownOptions?.external).toBeUndefined()
})
'''
for match, replacement in reversed(list(zip(demo_tests, (public_home, no_sdk_wiring)))):
    smoke_text = smoke_text[:match.start()] + replacement + smoke_text[match.end():]
smoke.write_text(smoke_text, encoding="utf-8")

# The generated identity helper uses the selected development port when reuse is requested.
identity = root / "tests/playwright-server.ts.jinja"
identity_text = identity.read_text(encoding="utf-8")
if identity_text.count("reuse ? {{ port }}") != 2:
    raise SystemExit("could not identify Playwright reuse defaults")
identity.write_text(identity_text, encoding="utf-8")

# Ensure minimal's error recovery names its public page.
error_boundary = root / "src/components/shared/ErrorBoundary.tsx"
error_text = error_boundary.read_text(encoding="utf-8")
if error_text.count("Return to Dashboard") != 1:
    raise SystemExit("expected one dashboard recovery label")
error_boundary.write_text(error_text.replace("Return to Dashboard", "Return to Home"), encoding="utf-8")
error_test = root / "src/components/shared/__tests__/ErrorBoundary.test.tsx"
test_text = error_test.read_text(encoding="utf-8")
if test_text.count("return to dashboard") != 3:
    raise SystemExit("expected three dashboard recovery assertions")
error_test.write_text(test_text.replace("return to dashboard", "return to home"), encoding="utf-8")
PY

    # The README input contains Jinja, so retain the Copier suffix. Other .in files are copied as source.
    local answers_template="${demo}/{{ _copier_conf.answers_file }}.jinja"
    [[ -f "${answers_template}" ]] || { echo "ERROR: answers template missing from demo" >&2; return 1; }
    cp "${answers_template}" "${minimal}/{{ _copier_conf.answers_file }}.jinja"

    # The empty handler contract is deliberately small and keeps tests/browser setup importable.
    grep -qF 'export const handlers: RequestHandler[] = []' "${minimal}/src/mocks/handlers/index.ts" || {
        echo "ERROR: minimal MSW handler list is not empty and typed" >&2
        return 1
    }

    # Render empty records because all demo source files and cycles are absent.
    printf '{}\n' > "${minimal}/scripts/size-budget.json"
    printf '{}\n' > "${minimal}/scripts/import-cycles.json"

    # Inventory assertions fail loudly if forbidden modules leak into the profile.
    for rel in src/auth src/features src/realtime src/hooks src/components/layout src/api/client.ts \
        src/api/users.ts src/mocks/factories src/mocks/handlers/users.ts docker .dockerignore \
        devspace.yaml.jinja deployment scripts/k3d-up.sh scripts/k3d-down.sh scripts/devspace-banner.sh \
        playwright.integration.config.ts.jinja tests/integration tests/types docs/examples/session-logout.test.tsx \
        src/test/ory.tsx src/mocks/fixtures tests/e2e/ory.spec.ts tests/e2e/ory-rejected-login.spec.ts; do
        if [[ -e "${minimal}/${rel}" ]]; then
            echo "ERROR: forbidden minimal profile path exists: ${rel}" >&2
            return 1
        fi
    done

    [[ -f "${minimal}/src/api/generated/types.ts" ]] || { echo "ERROR: minimal API snapshot missing" >&2; return 1; }
    [[ -f "${minimal}/tests/fixtures/openapi-stub.json" ]] || { echo "ERROR: minimal schema fixture missing" >&2; return 1; }
    [[ ! -e "${minimal}/src/components/shared/DataTable.tsx" ]] || { echo "ERROR: demo table leaked into minimal" >&2; return 1; }
    [[ ! -e "${minimal}/.github/workflows/ci.yml" ]] || grep -q '^  gate:' "${minimal}/.github/workflows/ci.yml" || {
        echo "ERROR: minimal CI gate missing" >&2
        return 1
    }
    echo "  Built and inventoried minimal profile"
}
