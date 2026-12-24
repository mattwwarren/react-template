# shellcheck shell=bash
# templatize-vite.sh - Vite config additions for the staged demo tree.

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
