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
            # Check for any Jinja2 or project references
            if grep -qE "react-template|React Template|5173|\{\{|\{%" "$mdfile" 2>/dev/null; then
                sed -i "s/react-template/${SED_SLUG}/g" "$mdfile"
                sed -i "s/React Template/${SED_NAME}/g" "$mdfile"
                sed -i \
                    -e 's@http://localhost:5173@http://localhost:{{ port }}@g' \
                    -e 's@http://127.0.0.1:5173@http://127.0.0.1:{{ port }}@g' \
                    -e 's@--port 5173@--port {{ port }}@g' \
                    -e 's@-p 5173:5173@-p {{ port }}:{{ port }}@g' \
                    -e 's@5173:80@{{ port }}:80@g' \
                    -e 's@5173 for UI@{{ port }} for UI@g' \
                    "$mdfile"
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
