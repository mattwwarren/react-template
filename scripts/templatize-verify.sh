# shellcheck shell=bash
# templatize-verify.sh - Checks on the staged demo tree.
# Sourced by templatize.sh, which provides assert_templated and color variables.

# $1 is the source root, $2 the staged demo tree, $3 the TSX name placeholder.
verify_demo_output() {
    local PROJECT_ROOT="$1" OUTPUT_DIR="$2" PLACEHOLDER_NAME="$3"
    local JINJA_COUNT PLACEHOLDER_COUNT HARNESS_PATHS HARNESS_FAILED rel REMAINING_REFS file

    # Step 6: Verify output
    echo -e "${GREEN}[6/7] Verifying output...${NC}"

    # Check .jinja files exist
    JINJA_COUNT=$(find "${OUTPUT_DIR}" -name "*.jinja" | wc -l)
    echo "  Created ${JINJA_COUNT} .jinja template files"

    # Check placeholders in TSX files
    PLACEHOLDER_COUNT=$(grep -r "${PLACEHOLDER_NAME}" "${OUTPUT_DIR}/src" 2>/dev/null | wc -l || echo 0)
    echo "  Added ${PLACEHOLDER_COUNT} placeholder references in TSX files"

    # Verify copier source files are preserved for Copier to read and execute
    if [[ -f "${OUTPUT_DIR}/copier.yaml" ]]; then
        echo "  Preserved: copier.yaml"
    else
        echo -e "${RED}  ERROR: copier.yaml not found${NC}"
        exit 1
    fi

    # Verify _post_copy.py preserved
    [[ -f "${OUTPUT_DIR}/_post_copy.py" ]] || { echo -e "${RED}  ERROR: _post_copy.py not found${NC}"; exit 1; }
    echo "  Preserved: _post_copy.py"

    # Verify Copier's remembered answers are serialized into generated projects.
    assert_templated "${OUTPUT_DIR}/{{ _copier_conf.answers_file }}.jinja" "{{ _copier_answers | to_nice_yaml -}}"

    # Verify the harness UI files survive templatizing byte-for-byte (not renamed to .jinja, not rewritten)
    HARNESS_PATHS=(.claude/skills/ui-change/SKILL.md .claude/agents/ux-reviewer.md UX-CONVENTIONS.md docs/ux-baseline.md harness.lock harness.config.json)
    HARNESS_FAILED=0
    for rel in "${HARNESS_PATHS[@]}"; do
        if [[ -f "${OUTPUT_DIR}/${rel}" ]] && cmp -s "${PROJECT_ROOT}/${rel}" "${OUTPUT_DIR}/${rel}"; then
            echo "  Preserved: ${rel}"
        else
            echo -e "${RED}  ERROR: ${rel} missing, renamed or altered in output${NC}"
            HARNESS_FAILED=1
        fi
    done
    if [[ "${HARNESS_FAILED}" -ne 0 ]]; then
        exit 1
    fi

    # Step 7: Verify no remaining hardcoded references
    echo -e "${GREEN}[7/7] Checking for remaining react-template references...${NC}"

    # Search for remaining references in non-.jinja files (excluding expected placeholders)
    REMAINING_REFS=$(find "${OUTPUT_DIR}" -type f \
        \( -name "*.ts" -o -name "*.tsx" -o -name "*.js" -o -name "*.jsx" \
           -o -name "*.json" -o -name "*.yaml" -o -name "*.yml" \
           -o -name "*.md" -o -name "*.html" -o -name "*.css" \) \
        -not -name "*.jinja" \
        -not -path "*/.git/*" \
        -not -path "*/node_modules/*" \
        -exec grep -l -E "react-template|react_template|React Template" {} \; 2>/dev/null || true)

    if [[ -n "${REMAINING_REFS}" ]]; then
        echo -e "${RED}ERROR: Found remaining template references in:${NC}"
        echo "${REMAINING_REFS}" | while read -r file; do
            echo "  - ${file}"
            # Show the lines with references
            grep -n -E "react-template|react_template|React Template" "$file" 2>/dev/null | head -3 | sed 's/^/      /'
        done
        echo ""
        echo -e "${YELLOW}These files may need to be added to templatize.sh${NC}"
        exit 1
    else
        echo "  No remaining hardcoded references found"
    fi
}
