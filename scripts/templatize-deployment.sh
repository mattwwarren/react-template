# shellcheck shell=bash
# templatize-deployment.sh - Template the deployment defaults (cluster,
# namespace, API URL). Sourced by templatize.sh, which provides
# assert_templated and the color variables.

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
        devspace.yaml)
            sed -i \
                -e "/^  CLUSTER_NAME:/,/^  NAMESPACE:/ s@react-template@${DNS_LABEL}@" \
                -e "/^  NAMESPACE:/,/^  IMAGE_NAME:/ s@react-template@${DNS_LABEL}@" \
                -e '/^  API_URL:/,/^localRegistry:/ s@http://fastapi-template.react-template.svc.cluster.local@{{ api_url }}@' \
                "${file}"
            assert_key_default "${file}" CLUSTER_NAME "${DNS_LABEL}"
            assert_key_default "${file}" NAMESPACE "${DNS_LABEL}"
            assert_templated "${file}" "default: \"${DNS_LABEL}\""
            assert_templated "${file}" 'default: "{{ api_url }}"'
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
                "${file}"
            assert_templated "${file}" "CLUSTER_NAME"
            assert_templated "${file}" "${DNS_LABEL}"
            ;;
    esac
}
