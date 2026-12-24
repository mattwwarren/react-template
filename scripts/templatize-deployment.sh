# shellcheck shell=bash
# templatize-deployment.sh - Template deployment defaults and manifests.
# Sourced by templatize.sh, which provides assert_templated and color variables.

# One DNS-safe form of project_slug, shared by the cluster and namespace names.
# 32 is k3d's cluster name limit.
DNS_LABEL='{{ project_slug | lower | replace("_", "-") | replace(".", "-") | select("in", "abcdefghijklmnopqrstuvwxyz0123456789-") | join | trim("-") | truncate(32, true, "", 0) | trim("-") }}'

assert_key_default() {
    local file="$1" key="$2" expected="$3"
    if ! grep -A1 -Fx "  ${key}:" "${file}" | grep -qFx "    default: \"${expected}\""; then
        echo -e "${RED}ERROR: expected ${key} default '${expected}' in ${file} after templating (source drifted?)${NC}"
        exit 1
    fi
}

# Replace deployment defaults by key, assignment or table row. Must run before
# the generic slug substitutions. $1 is the source-relative name, $2 the path.
template_deployment_defaults() {
    local name="$1" file="$2" expected_cluster expected_namespace

    case "${name}" in
        package.json)
            sed -i \
                -e 's|docker run -p 5173:5173|docker run -p {{ port }}:{{ port }}|' \
                "${file}"
            assert_templated "${file}" 'docker run -p {{ port }}:{{ port }}'
            ;;
        docker/Dockerfile)
            sed -i 's/^EXPOSE 5173$/EXPOSE {{ port }}/' "${file}"
            assert_templated "${file}" 'EXPOSE {{ port }}'
            ;;
        devspace.yaml)
            sed -i \
                -e "/^  CLUSTER_NAME:/,/^  NAMESPACE:/ s@react-template@${DNS_LABEL}@" \
                -e "/^  NAMESPACE:/,/^  IMAGE_NAME:/ s@react-template@${DNS_LABEL}@" \
                -e '/^  API_URL:/,/^localRegistry:/ s@http://fastapi-template.react-template.svc.cluster.local@{{ api_url }}@' \
                -e 's@kubectl port-forward svc/devspace-app 5173:80@kubectl port-forward svc/devspace-app {{ port }}:80@' \
                -e 's@FRONTEND_URL=http://localhost:5173@FRONTEND_URL=http://localhost:{{ port }}@' \
                -e 's@- port: "5173"@- port: "{{ port }}"@' \
                -e 's@containerPort: 5173@containerPort: {{ port }}@' \
                -e 's@port: 5173@port: {{ port }}@g' \
                -e 's@targetPort: 5173@targetPort: {{ port }}@' \
                "${file}"
            assert_key_default "${file}" CLUSTER_NAME "${DNS_LABEL}"
            assert_key_default "${file}" NAMESPACE "${DNS_LABEL}"
            assert_templated "${file}" "default: \"${DNS_LABEL}\""
            assert_templated "${file}" 'default: "{{ api_url }}"'
            assert_templated "${file}" 'kubectl port-forward svc/devspace-app {{ port }}:80'
            assert_templated "${file}" 'FRONTEND_URL=http://localhost:{{ port }}'
            assert_templated "${file}" '- port: "{{ port }}"'
            assert_templated "${file}" 'containerPort: {{ port }}'
            assert_templated "${file}" 'targetPort: {{ port }}'
            # Only the VITE_USE_MOCKS value is Copier-owned; preserve API_URL env overrides.
            python3 - "${file}" <<'PY'
from pathlib import Path
import sys

path = Path(sys.argv[1])
lines = path.read_text(encoding="utf-8").splitlines()
matches = 0
for index, line in enumerate(lines[:-1]):
    if line.strip() == "- name: VITE_USE_MOCKS":
        value = lines[index + 1]
        if value.strip() != 'value: "false"':
            raise SystemExit("VITE_USE_MOCKS default drifted before templating")
        lines[index + 1] = '                value: "{{ \'true\' if use_mocks else \'false\' }}"'
        matches += 1
if matches != 1:
    raise SystemExit(f"expected one VITE_USE_MOCKS entry, found {matches}")
path.write_text("\n".join(lines) + "\n", encoding="utf-8")
PY
            assert_templated "${file}" "value: \"{{ 'true' if use_mocks else 'false' }}\""
            ;;
        scripts/k3d-up.sh)
            sed -i \
                -e "/^cluster_name=/ s@react-template@${DNS_LABEL}@" \
                -e "/^namespace=/ s@react-template@${DNS_LABEL}@" \
                "${file}"
            printf -v expected_cluster 'cluster_name="${CLUSTER_NAME:-%s}"' "${DNS_LABEL}"
            printf -v expected_namespace 'namespace="${NAMESPACE:-%s}"' "${DNS_LABEL}"
            assert_templated "${file}" "${expected_cluster}"
            assert_templated "${file}" "${expected_namespace}"
            ;;
        scripts/k3d-down.sh)
            sed -i "/^cluster_name=/ s@react-template@${DNS_LABEL}@" "${file}"
            printf -v expected_cluster 'cluster_name="${CLUSTER_NAME:-%s}"' "${DNS_LABEL}"
            assert_templated "${file}" "${expected_cluster}"
            ;;
        README.md)
            sed -i \
                -e "/^|.*CLUSTER_NAME.*|/ s@react-template@${DNS_LABEL}@" \
                -e "/^|.*NAMESPACE.*|/ s@react-template@${DNS_LABEL}@" \
                -e 's@http://localhost:5173@http://localhost:{{ port }}@g' \
                -e 's@docker run -p 5173:5173@docker run -p {{ port }}:{{ port }}@g' \
                "${file}"
            assert_templated "${file}" "CLUSTER_NAME"
            assert_templated "${file}" "${DNS_LABEL}"
            ;;
    esac

    if [[ "${name}" == "playwright.integration.config.ts" ]]; then
        sed -i "s@http://localhost:5173@http://localhost:{{ port }}@g" "${file}"
        assert_templated "${file}" "http://localhost:{{ port }}"
    fi

    if [[ "${name}" == "tests/playwright-server.ts" ]]; then
        sed -i \
            -e 's@reuse ? 5173@reuse ? {{ port }}@' \
            -e 's@reuse ? port : 5173@reuse ? port : {{ port }}@' \
            "${file}"
        assert_templated "${file}" "reuse ? {{ port }}"
    fi
}

# Render project references in Kubernetes manifests after source files have
# been copied to the templatized output directory.
template_deployment_manifests() {
    local output_dir="$1" slug="$2" slug_underscore="$3"
    local deploy_count=0 file

    if [[ -d "${output_dir}/deployment" ]]; then
        while IFS= read -r -d '' file; do
            if grep -qE "react-template|react_template" "$file" 2>/dev/null; then
                sed -i "s/react-template/${slug}/g" "$file"
                sed -i "s/react_template/${slug_underscore}/g" "$file"
                # Rename so copier renders the Jinja above; otherwise the Jinja
                # would ship verbatim.
                mv "$file" "${file}.jinja"
                ((deploy_count++)) || true
            fi
        done < <(find "${output_dir}/deployment" -type f \( -name "*.yaml" -o -name "*.yml" \) -print0 2>/dev/null)
        echo "  Templated ${deploy_count} files in deployment/ (.jinja)"
    fi
}
