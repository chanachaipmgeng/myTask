#!/bin/sh
# Runs before nginx starts: writes one https site per domain that is set.
#   PRD_DOMAIN -> containers mytask-prd-*    UAT_DOMAIN -> containers mytask-uat-*
# Certificates: /etc/nginx/certs/<domain>.crt (full chain) and <domain>.key
# Until there is a domain, an IPv4 address works too (its certificate must name that address).
set -eu

OUT=${SITES_CONF:-/etc/nginx/conf.d/sites.conf}

is_address() {
  case "$1" in *[!0-9.]*) return 1 ;; *.*.*.*) return 0 ;; *) return 1 ;; esac
}

is_private() {
  is_address "$1" || return 1
  case "$1" in 10.* | 192.168.* | 172.1[6-9].* | 172.2[0-9].* | 172.3[01].*) return 0 ;; *) return 1 ;; esac
}

# A name nobody configured gets no answer, and no certificate either. One exception: a browser that
# opens https://<address> sends no name in the handshake, so the address's certificate is given here.
fallback='ssl_reject_handshake on;'
for domain in "${UAT_DOMAIN:-}" "${PRD_DOMAIN:-}"; do
  if is_address "$domain"; then
    fallback="ssl_certificate /etc/nginx/certs/$domain.crt;
  ssl_certificate_key /etc/nginx/certs/$domain.key;
  return 444;"
  fi
done
cat > "$OUT" <<CONF
server {
  listen 8443 ssl default_server;
  server_name _;
  $fallback
}
CONF

sites=0
site() {
  domain=$1
  stack=$2
  [ -n "$domain" ] || return 0
  sites=$((sites + 1))
  only=
  if is_private "$domain"; then
    # Port 443 may be forwarded from the internet as well; a private address is for the office only.
    only='allow 10.0.0.0/8;
  allow 172.16.0.0/12;
  allow 192.168.0.0/16;
  allow 127.0.0.0/8;
  deny all;'
  fi
  cat >> "$OUT" <<CONF
server {
  listen 8443 ssl;
  http2 on;
  server_name $domain;
  ssl_certificate /etc/nginx/certs/$domain.crt;
  ssl_certificate_key /etc/nginx/certs/$domain.key;
  set \$stack_api http://$stack-api:3000;
  set \$stack_web http://$stack-web:8080;
  $only
  include /etc/nginx/snippets/site.conf;
}
CONF
  echo "edge: https://$domain -> $stack"
}

site "${PRD_DOMAIN:-}" mytask-prd
site "${UAT_DOMAIN:-}" mytask-uat

if [ "$sites" = 0 ]; then
  echo "edge: set PRD_DOMAIN or UAT_DOMAIN" >&2
  exit 1
fi
