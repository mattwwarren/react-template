#!/bin/sh
set -e

# Resolve one concrete upstream origin before the restricted substitution.
API_URL="${API_URL:-http://localhost:8000}"
API_URL="${API_URL%/}"
export API_URL

# Substitute environment variables in nginx config
envsubst '${API_URL} ${ORY_SDK_ORIGIN}' < /etc/nginx/conf.d/default.conf.template > /etc/nginx/conf.d/default.conf

# Start nginx (pid file configured in nginx-main.conf)
exec nginx -g 'daemon off;'
