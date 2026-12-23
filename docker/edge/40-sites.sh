#!/bin/sh
# Runs before nginx starts: writes one https site per domain that is set.
#   PRD_DOMAIN -> containers mytask-prd-*    UAT_DOMAIN -> containers mytask-uat-*
# Certificates: /etc/nginx/certs/<domain>.crt (full chain) and <domain>.key
set -eu

OUT=/etc/nginx/conf.d/sites.conf
: > "$OUT"

site() {
  domain=$1
  stack=$2
  [ -n "$domain" ] || return 0
  cat >> "$OUT" <<CONF
server {
  listen 8443 ssl;
  http2 on;
  server_name $domain;
  ssl_certificate /etc/nginx/certs/$domain.crt;
  ssl_certificate_key /etc/nginx/certs/$domain.key;
  set \$stack_api http://$stack-api:3000;
  set \$stack_web http://$stack-web:8080;
  include /etc/nginx/snippets/site.conf;
}
CONF
  echo "edge: https://$domain -> $stack"
}

site "${PRD_DOMAIN:-}" mytask-prd
site "${UAT_DOMAIN:-}" mytask-uat

if [ ! -s "$OUT" ]; then
  echo "edge: set PRD_DOMAIN or UAT_DOMAIN" >&2
  exit 1
fi
