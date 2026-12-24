# shellcheck shell=bash
# templatize-markdown.sh - Template-only block removal and documentation templating.
# Sourced by templatize.sh, which provides template_deployment_defaults and color variables.

strip_template_only_blocks() {
    local markdown_file="$1" temporary_file
    grep -qE '^[[:space:]]*<!-- template-only:(start|end) -->[[:space:]]*$' "${markdown_file}" || return 0
    temporary_file="$(mktemp "${markdown_file}.tmp.XXXXXX")"
    if awk -v file="${markdown_file}" '
        /^[[:space:]]*<!-- template-only:start -->[[:space:]]*$/ { if (inside) fail("nested template-only block"); inside=1; next }
        /^[[:space:]]*<!-- template-only:end -->[[:space:]]*$/ { if (!inside) fail("unmatched template-only end marker"); inside=0; next }
        !inside { print }
        function fail(message) { printf "ERROR: %s in %s\n", message, file > "/dev/stderr"; invalid=1; exit 1 }
        END { if (invalid) exit 1; if (inside) { printf "ERROR: unterminated template-only block in %s\n", file > "/dev/stderr"; exit 1 } }
    ' "${markdown_file}" > "${temporary_file}"; then
        chmod --reference="${markdown_file}" "${temporary_file}"
        mv "${temporary_file}" "${markdown_file}"
    else
        rm -f "${temporary_file}"
        return 1
    fi
}

# Source documents are plain Markdown describing the runnable demo. Profile
# variants are HTML comments, turned into Jinja here:
#   <!-- profile:demo -->    demo text, visible in the source checkout
#   <!-- profile:minimal     optional; minimal text stays hidden in the source
#   -->
#   <!-- profile:end -->
# A line ending in <!-- demo-row --> (a table row) is demo-only.
convert_profile_markers() {
    local markdown_file="$1"
    grep -qE '<!-- (profile:|demo-row)' "${markdown_file}" || return 0
    python3 - "${markdown_file}" <<'PY'
import sys
from pathlib import Path

path = Path(sys.argv[1])
row_marker = " <!-- demo-row -->"
demo_if = "{% if profile == 'demo' %}"
output, pending, state = [], "", None


def fail(number, message):
    raise SystemExit(f"ERROR: {message} at {path}:{number}")


# Tags prefix the next content line, so they never add blank lines to the output.
for number, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
    marker = line.strip()
    if marker == "<!-- profile:demo -->":
        if state is not None:
            fail(number, "nested profile block")
        state, pending = "demo", pending + demo_if
    elif marker == "<!-- profile:minimal":
        if state != "demo":
            fail(number, "minimal block without a demo block")
        state, pending = "minimal", pending + "{% else %}"
    elif marker == "-->" and state == "minimal":
        state = "closed"
    elif marker == "<!-- profile:end -->":
        if state not in ("demo", "closed"):
            fail(number, "unmatched profile end marker")
        state, pending = None, pending + "{% endif %}"
    elif state == "closed":
        fail(number, "text between a minimal block and its end marker")
    elif line.endswith(row_marker):
        output.append(pending + demo_if + line.removesuffix(row_marker))
        pending = "{% endif %}"
    else:
        output.append(pending + line)
        pending = ""

if state is not None:
    fail("end", "unterminated profile block")

# When a block ends the file, its closing tag follows the last newline, so
# neither profile renders an extra blank line.
path.write_text("\n".join(output) + "\n" + pending, encoding="utf-8")
PY
}

# Root documents state the source defaults; point each one at its Copier answer.
template_document_answers() {
    local name="$1" file="$2"
    sed -i \
        -e 's@\b5173\b@{{ port }}@g' \
        -e 's@http://localhost:8000@{{ api_url }}@g' \
        "${file}"
    case "${name}" in
        CONFIGURATION-GUIDE.md)
            sed -i \
                -e "/| \`VITE_USE_MOCKS\` |/ s@\`true\`@\`{{ 'true' if use_mocks else 'false' }}\`@" \
                -e '/| `VITE_AUTH_PROVIDER` |/ s@`mock`@`{{ auth_provider }}`@' \
                -e "/| \`VITE_ORY_HOSTED_UI\` |/ s@\`true\`@\`{{ 'false' if auth_provider == 'ory' and not ory_hosted_ui else 'true' }}\`@" \
                "${file}"
            assert_templated "${file}" "| \`{{ 'true' if use_mocks else 'false' }}\` |"
            assert_templated "${file}" '| `{{ auth_provider }}` |'
            assert_templated "${file}" "| \`{{ 'false' if auth_provider == 'ory' and not ory_hosted_ui else 'true' }}\` |"
            ;;
        QUICKSTART.md)
            sed -i "s@\`VITE_USE_MOCKS=true\`\\.@\`VITE_USE_MOCKS={{ 'true' if use_mocks else 'false' }}\`.@" "${file}"
            assert_templated "${file}" "VITE_USE_MOCKS={{ 'true' if use_mocks else 'false' }}"
            ;;
    esac
}

# $1 is the output directory, $2 and $3 the sed replacements for slug and name.
template_documentation() {
    local OUTPUT_DIR="$1" SED_SLUG="$2" SED_NAME="$3"
    local mdfile file MD_COUNT CLAUDE_COUNT

    while IFS= read -r -d '' mdfile; do
        strip_template_only_blocks "${mdfile}"
    done < <(find "${OUTPUT_DIR}" -type f -name '*.md' -print0)

    MD_COUNT=0
    for mdfile in "${OUTPUT_DIR}"/*.md; do
        if [[ -f "$mdfile" ]]; then
            template_deployment_defaults "$(basename "$mdfile")" "$mdfile"
            convert_profile_markers "$mdfile"
            template_document_answers "$(basename "$mdfile")" "$mdfile"
            # Check for any Jinja2 or project references
            if grep -qE "react-template|React Template|\{\{|\{%" "$mdfile" 2>/dev/null; then
                sed -i "s/react-template/${SED_SLUG}/g" "$mdfile"
                sed -i "s/React Template/${SED_NAME}/g" "$mdfile"
                mv "$mdfile" "${mdfile}.jinja"
                ((MD_COUNT++)) || true
                echo "  Templated: $(basename "$mdfile") -> $(basename "$mdfile").jinja"
            fi
        fi
    done
    echo "  Updated ${MD_COUNT} markdown files at root"

    # .claude/ directory - agent definitions, skills, shared configs
    if [[ -d "${OUTPUT_DIR}/.claude" ]]; then
        CLAUDE_COUNT=0
        while IFS= read -r -d '' file; do
            if grep -qE "react-template|React Template|5173" "$file" 2>/dev/null; then
                sed -i "s/react-template/${SED_SLUG}/g" "$file"
                sed -i "s/React Template/${SED_NAME}/g" "$file"
                sed -i \
                    -e 's@http://localhost:5173@http://localhost:{{ port }}@g' \
                    -e 's@http://127.0.0.1:5173@http://127.0.0.1:{{ port }}@g' \
                    -e 's@--port 5173@--port {{ port }}@g' \
                    -e 's@-p 5173:5173@-p {{ port }}:{{ port }}@g' \
                    "$file"
                mv "$file" "${file}.jinja"
                ((CLAUDE_COUNT++)) || true
            fi
        done < <(find "${OUTPUT_DIR}/.claude" -type f \( -name "*.md" -o -name "*.yaml" -o -name "*.yml" \) -print0 2>/dev/null)
        echo "  Updated ${CLAUDE_COUNT} files in .claude/"
    fi
}
