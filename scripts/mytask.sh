#!/usr/bin/env sh
# Runs myTask on a Linux server: UAT and PRD as two separate copies behind one https nginx.
# By hand today, by GitLab CI later: both call this same file. Guide: docs/คู่มือ-ขึ้น-production.md
#
#   init <prd|uat> <domain>      write <home>/<copy>.env with new random keys (never overwrites)
#   build <version>              build the api, web and edge images from this checkout
#   deploy <prd|uat> <version>   back up, migrate, start, check; goes back by itself when it fails
#   rollback <prd|uat>           back to the version before (--with-database when it had migrations)
#   backup <prd|uat>             one dump now
#   restore <prd|uat> <file>     load a .dump or .sql.gz; the current database is kept under another name
#   rotate-keys <prd|uat>        re-encrypt stored tokens after changing TOKEN_ENC_KEY
#   edge                         start or refresh the https nginx (also after renewing a certificate)
#   stop <uat|prd> | start <uat|prd>
#   offsite                      copy the backups to OFFSITE_TARGET (server.env)
#   status
#
# Everything that must not be in git lives in MYTASK_HOME (default /opt/mytask):
#   prd.env  uat.env  server.env  certs/  backups/<copy>/  state/
set -eu
umask 077

APP=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
HOME_DIR=${MYTASK_HOME:-/opt/mytask}
STATE="$HOME_DIR/state"
CERTS="$HOME_DIR/certs"
SERVER_ENV="$HOME_DIR/server.env"
WAIT_SECONDS=${WAIT_SECONDS:-240}

say() { printf '%s\n' "$*"; }
warn() { printf 'WARNING: %s\n' "$*" >&2; }
die() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }
usage() { sed -n '2,/^set -eu/{/^set -eu/d;s/^# \{0,1\}//;p;}' "$0"; exit 2; }
random() { LC_ALL=C tr -dc 'A-Za-z0-9' < /dev/urandom | head -c "$1"; }

# Value of KEY in an env file, without running the file as a script.
value() {
  [ -f "$1" ] || return 0
  sed -n "s/^$2=//p" "$1" | tail -n 1 | tr -d '\r'
}

server_value() { value "$SERVER_ENV" "$1"; }

# A domain (not an address) is answered by the company's own proxy first when FRONT_PROXY is set.
behind_proxy() {
  [ -n "$(server_value FRONT_PROXY)" ] || return 1
  case "$1" in *[!0-9.]*) return 0 ;; *) return 1 ;; esac
}

lock() {
  mkdir -p "$STATE"
  exec 9> "$STATE/lock"
  flock -n 9 || die "another mytask.sh is running"
}

confirm() { # question, word to type
  [ "$YES" = 1 ] && return 0
  [ -t 0 ] || die "$1 Run it again with --yes."
  printf '%s Type "%s" to continue: ' "$1" "$2"
  read -r answer
  [ "$answer" = "$2" ] || die "cancelled"
}

# --- One copy (prd or uat) -------------------------------------------------------------------

use_copy() {
  case "${1:-}" in prd | uat) ;; *) usage ;; esac
  COPY=$1
  STACK="mytask-$COPY"
  ENV_FILE="$HOME_DIR/$COPY.env"
  BACKUPS="$HOME_DIR/backups/$COPY"
  [ -f "$ENV_FILE" ] || die "$ENV_FILE is missing: run 'init $COPY <domain>' first"
  [ "$(value "$ENV_FILE" STACK_NAME)" = "$STACK" ] || die "STACK_NAME in $ENV_FILE must be $STACK"
  for key in APP_URL POSTGRES_PASSWORD APP_DATABASE_URL TOKEN_ENC_KEY; do
    [ -n "$(value "$ENV_FILE" "$key")" ] || die "$key is empty in $ENV_FILE"
  done
  if [ "$COPY" = uat ]; then
    # A test copy may read myProject but never writes to it, whatever its env file says.
    export OPENPROJECT_WRITEBACK=false TEAMS_WEBHOOK_URL=
  fi
  export IMAGE_PREFIX="$(server_value IMAGE_PREFIX)"
  export BACKUP_DIR="$BACKUPS"
  mkdir -p "$BACKUPS/releases" "$STATE"
}

dc() {
  docker compose -p "$STACK" --project-directory "$APP" --env-file "$ENV_FILE" \
    -f "$APP/docker-compose.yml" -f "$APP/docker-compose.prod.yml" "$@"
}

current_tag() { [ -f "$STATE/$COPY.tag" ] && cat "$STATE/$COPY.tag" || true; }
need_tag() {
  MANDAY_TAG=$(current_tag)
  [ -n "$MANDAY_TAG" ] || die "$COPY has not been deployed yet"
  export MANDAY_TAG
}

running() { [ "$(docker inspect -f '{{.State.Running}}' "$1" 2>/dev/null || true)" = true ]; }
sql() { docker exec -i "$STACK-db" sh -c 'psql -v ON_ERROR_STOP=1 -q -tA -U "$POSTGRES_USER" -d "${1:-$POSTGRES_DB}"' _ "$@"; }
migrations() { printf 'SELECT count(*) FROM schema_migrations' | sql 2>/dev/null || echo 0; }
network() { docker network inspect "$1" >/dev/null 2>&1 || docker network create "$1" >/dev/null; }

# Waits until every named container reports healthy. Fails early when one stops.
wait_healthy() {
  end=$(($(date +%s) + WAIT_SECONDS))
  for name in "$@"; do
    while :; do
      state=$(docker inspect -f '{{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{end}}' "$STACK-$name" 2>/dev/null || echo missing)
      case "$state" in
        "running healthy") break ;;
        exited* | dead* | restarting* | missing | *unhealthy)
          warn "$STACK-$name: $state"
          docker logs --tail 40 "$STACK-$name" >&2 2>&1 || true
          return 1
          ;;
      esac
      if [ "$(date +%s)" -ge "$end" ]; then
        warn "$STACK-$name is still '$state' after ${WAIT_SECONDS}s"
        docker logs --tail 40 "$STACK-$name" >&2 2>&1 || true
        return 1
      fi
      sleep 2
    done
  done
}

# Reads a dump's table of contents. The rest of the file is read too: hanging up early makes docker fail.
dump_is_readable() {
  docker exec -i "$STACK-db" sh -c 'pg_restore -l > /dev/null; code=$?; cat > /dev/null; exit $code' < "$1"
}

dump_to() {
  docker exec "$STACK-db" sh -c 'pg_dump -Fc -U "$POSTGRES_USER" -d "$POSTGRES_DB"' > "$1.part" || { rm -f "$1.part"; return 1; }
  dump_is_readable "$1.part" || { rm -f "$1.part"; return 1; }
  mv "$1.part" "$1"
}

# The API and worker use a role that cannot change tables or rewrite the audit log.
apply_app_role() {
  password=$(value "$ENV_FILE" APP_DATABASE_URL | sed 's#^[^:]*://[^:]*:\([^@]*\)@.*#\1#')
  docker exec -i "$STACK-db" sh -c 'read -r password; exec psql -v ON_ERROR_STOP=1 -q -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v app_password="$password" -f -' > /dev/null <<EOF
$password
$(cat "$APP/scripts/db-create-app-role.sql")
EOF
}

start_copy() { # MANDAY_TAG is set
  network "$STACK-net"
  dc up -d --no-build db redis && wait_healthy db redis || return 1
  dc run --rm --no-deps -T migrate < /dev/null || return 1
  apply_app_role || return 1
  dc up -d --no-build --remove-orphans || return 1
  wait_healthy api web worker || return 1
}

# Loads a file into a fresh database. The one in use is renamed, not dropped.
load_database() {
  file=$1
  KEPT="manday_before_$(date +%Y%m%d_%H%M%S)"
  db=$(docker exec "$STACK-db" printenv POSTGRES_DB)
  case "$file" in
    *.sql.gz) gunzip -t "$file" || return 1 ;;
    *.dump) dump_is_readable "$file" || return 1 ;;
    *) warn "expected a .dump or .sql.gz file"; return 1 ;;
  esac
  dc stop api worker web db-backup || return 1
  sql postgres <<EOF || return 1
SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '$db' \g /dev/null
ALTER DATABASE "$db" RENAME TO "$KEPT";
CREATE DATABASE "$db";
SELECT 'CREATE ROLE manday_app NOLOGIN' WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'manday_app') \gexec
EOF
  ok=1
  case "$file" in
    *.sql.gz) gunzip -c "$file" | sql > /dev/null || ok=0 ;;
    *.dump) docker exec -i "$STACK-db" sh -c 'pg_restore --no-owner --no-acl --exit-on-error --single-transaction -U "$POSTGRES_USER" -d "$POSTGRES_DB"' < "$file" || ok=0 ;;
  esac
  if [ "$ok" = 0 ]; then
    warn "the file could not be loaded; putting the database back"
    sql postgres <<EOF
DROP DATABASE "$db" WITH (FORCE);
ALTER DATABASE "$KEPT" RENAME TO "$db";
EOF
    return 1
  fi
  say "the previous database is kept as $KEPT"
}

rotate() {
  dc run --rm --no-deps -T migrate node dist/server/src/db/rotate-keys-cli.js < /dev/null
}

image_ids() { docker image inspect -f '{{.Id}}' "${IMAGE_PREFIX}manday-api:$1" "${IMAGE_PREFIX}manday-web:$1" 2>/dev/null | tr '\n' ' '; }

# --- Commands --------------------------------------------------------------------------------

cmd_init() {
  COPY=${1:-}
  domain=${2:-}
  case "$COPY" in prd | uat) ;; *) usage ;; esac
  [ -n "$domain" ] || usage
  file="$HOME_DIR/$COPY.env"
  [ ! -e "$file" ] || die "$file already exists (its keys open the database, so it is never overwritten)"
  mkdir -p "$HOME_DIR/backups/$COPY" "$CERTS" "$STATE"
  chmod 755 "$HOME_DIR" "$CERTS"
  app_password=$(random 32)
  cat > "$file" <<EOF
# myTask $COPY. Secret: chmod 600, never in git. Keep a copy off this server: without TOKEN_ENC_KEY
# the tokens stored in the database cannot be read.
STACK_NAME=mytask-$COPY
APP_ENV=$COPY
APP_URL=https://$domain

POSTGRES_PASSWORD=$(random 32)
APP_DATABASE_URL=postgres://manday_app:$app_password@db:5432/manday
TOKEN_ENC_KEY=$(random 48)
# Old key(s) while moving a database here or changing the key; empty again after rotate-keys.
TOKEN_ENC_KEY_PREV=
METRICS_TOKEN=$(random 32)

# Microsoft sign-in. Redirect URI to add in Entra: https://$domain/api/auth/oidc/callback
OIDC_ISSUER_URL=
OIDC_CLIENT_ID=
OIDC_CLIENT_SECRET=
OIDC_ALLOWED_EMAIL_DOMAINS=
OIDC_BOOTSTRAP_ADMIN_EMAILS=

# myProject. UAT never writes back: mytask.sh forces it off.
OPENPROJECT_URL=
OPENPROJECT_API_TOKEN=
OPENPROJECT_WRITEBACK=false
# rd = only the R&D teams (how the first server ran) · all = every team. Used when people are synced.
OPENPROJECT_TEAM_STAGING=rd

GITLAB_URL=
GITLAB_API_TOKEN=
GITLAB_PROJECT_IDS=
GITLAB_WEBHOOK_SECRET=
HRPLUS_TOKEN=
TEAMS_WEBHOOK_URL=
EOF
  if [ "$COPY" = uat ]; then
    cat >> "$file" <<'EOF'

# Limits, so testing cannot slow PRD down on the same machine.
API_MEMORY=768m
WORKER_MEMORY=768m
DB_MEMORY=1g
STACK_CPUS=1
BACKUP_SCHEDULE=@daily

# Only while Microsoft sign-in is not ready here: a password (12+ characters) that lets its holder sign
# in as anyone. Empty = off.
AUTH_TEST_PASSWORD=
EOF
  fi
  chmod 600 "$file"
  if [ ! -e "$SERVER_ENV" ]; then
    cat > "$SERVER_ENV" <<'EOF'
# This server, shared by every copy.
SYNCFUSION_LICENSE=
# Where backups are copied by `mytask.sh offsite`: another machine (user@host:/path) or a mounted share.
OFFSITE_TARGET=
# Registry path ending with /, once GitLab builds the images. Empty = images built on this server.
IMAGE_PREFIX=
EDGE_HTTP_PORT=80
EDGE_HTTPS_PORT=443
# Address of a company proxy that ends https for our domains and passes them to port 80 here.
# Empty = people reach this server directly.
FRONT_PROXY=
EOF
  fi
  say "wrote $file"
  say "next: fill in the empty values, then put $CERTS/$domain.crt and $CERTS/$domain.key"
}

cmd_build() {
  tag=${1:-}
  [ -n "$tag" ] || usage
  prefix=$(server_value IMAGE_PREFIX)
  license=${SYNCFUSION_LICENSE:-$(server_value SYNCFUSION_LICENSE)}
  [ -n "$license" ] || warn "SYNCFUSION_LICENSE is empty: the screens will show a trial banner"
  revision=$(git -C "$APP" rev-parse HEAD 2>/dev/null || echo unknown)
  if [ -n "$(git -C "$APP" status --porcelain --untracked-files=no 2>/dev/null)" ]; then
    warn "this checkout has uncommitted changes; they go into the images"
  fi
  label="org.opencontainers.image.revision=$revision"
  docker build -f "$APP/docker/Dockerfile.api" --label "$label" -t "${prefix}manday-api:$tag" "$APP"
  SYNCFUSION_LICENSE=$license docker build -f "$APP/docker/Dockerfile.web" --build-arg SYNCFUSION_LICENSE --label "$label" -t "${prefix}manday-web:$tag" "$APP"
  docker build -f "$APP/docker/Dockerfile.edge" --label "$label" -t "${prefix}manday-edge:$tag" "$APP"
  docker tag "${prefix}manday-edge:$tag" "${prefix}manday-edge:local"
  say "built $tag"
}

cmd_deploy() {
  use_copy "${1:-}"
  tag=${2:-}
  [ -n "$tag" ] || usage
  lock
  if [ -n "$IMAGE_PREFIX" ]; then
    docker pull -q "${IMAGE_PREFIX}manday-api:$tag"
    docker pull -q "${IMAGE_PREFIX}manday-web:$tag"
  fi
  ids=$(image_ids "$tag")
  [ "$(printf '%s' "$ids" | wc -w)" -eq 2 ] || die "images for $tag are not on this server: run 'build $tag'"
  # PRD only gets the very images that ran on UAT, not a rebuild with the same name.
  if [ "$COPY" = prd ] && [ "$SKIP_UAT" = 0 ] && ! grep -qxF "$tag $ids" "$STATE/uat.passed" 2>/dev/null; then
    die "$tag has not run on UAT (or was rebuilt since). Deploy it to uat first, or add --skip-uat"
  fi
  previous=$(current_tag)
  before=0
  saved=
  if [ -n "$previous" ] && ! running "$STACK-db"; then
    # Switched off, not new: start its database, or there would be nothing to go back to.
    export MANDAY_TAG="$previous"
    network "$STACK-net"
    dc up -d --no-build db && wait_healthy db || die "the database did not start; nothing was changed"
  fi
  if running "$STACK-db"; then
    before=$(migrations)
    saved="$BACKUPS/releases/$(date +%Y%m%d-%H%M%S)-before-$tag.dump"
    say "backing up to $saved"
    dump_to "$saved" || die "backup failed; nothing was changed"
  fi
  say "deploying $tag to $COPY (running: ${previous:-nothing})"
  export MANDAY_TAG="$tag"
  if start_copy; then
    printf '%s\n' "$tag" > "$STATE/$COPY.tag"
    # The same version again (new settings, say) keeps what rollback needs: the way back to the one before.
    if [ "$previous" != "$tag" ]; then
      printf '%s\n' "$previous" > "$STATE/$COPY.previous"
      printf '%s %s %s %s\n' "$(date +%Y-%m-%dT%H:%M:%S)" "$tag" "$before" "${saved:--}" >> "$STATE/$COPY.log"
    fi
    if [ "$COPY" = uat ]; then printf '%s %s\n' "$tag" "$ids" >> "$STATE/uat.passed"; fi
    check_front
    say "OK: $COPY runs $tag"
    return 0
  fi
  dc logs --no-log-prefix --tail 30 api worker >&2 || true
  [ -n "$previous" ] || die "$tag did not start on $COPY. There is no earlier version to go back to"
  warn "$tag did not start; going back to $previous"
  after=$(migrations)
  export MANDAY_TAG="$previous"
  if [ "$after" != "$before" ]; then
    warn "$tag had already changed the database ($before -> $after migrations); loading the backup"
    load_database "$saved" || die "could not load $saved. The copy is stopped; see docs/คู่มือ-สำรองและกู้คืน.md"
  fi
  start_copy || die "$previous did not come back either; see the log above"
  die "$tag failed. $COPY is back on $previous"
}

# Through nginx and https, the way people come in. A problem here is not the release's fault.
check_front() {
  running mytask-edge || { warn "the https nginx is not running yet: run 'edge'"; return 0; }
  command -v curl > /dev/null 2>&1 || return 0
  host=$(value "$ENV_FILE" APP_URL | sed 's#^https://##; s#[:/].*##')
  if behind_proxy "$host"; then
    curl -fsS --max-time 15 "https://$host/api/health" > /dev/null ||
      warn "$COPY is healthy but https://$host did not answer through $(server_value FRONT_PROXY): check that proxy and 'docker logs mytask-edge'"
    return 0
  fi
  port=$(server_value EDGE_HTTPS_PORT)
  curl -fsSk --max-time 15 --resolve "$host:${port:-443}:${EDGE_ADDRESS:-127.0.0.1}" "https://$host:${port:-443}/api/health" > /dev/null ||
    warn "$COPY is healthy but https://$host did not answer: check 'docker logs mytask-edge'"
}

cmd_rollback() {
  use_copy "${1:-}"
  lock
  need_tag
  now=$MANDAY_TAG
  previous=$(cat "$STATE/$COPY.previous" 2>/dev/null || true)
  [ -n "$previous" ] || die "no earlier version is recorded for $COPY"
  line=$(tail -n 1 "$STATE/$COPY.log")
  before=$(printf '%s' "$line" | cut -d' ' -f3)
  saved=$(printf '%s' "$line" | cut -d' ' -f4)
  export MANDAY_TAG="$previous"
  if [ "$(migrations)" != "$before" ]; then
    [ "$WITH_DATABASE" = 1 ] || die "$now changed the database, so $previous needs the backup from before it. Everything entered since then would be lost. If that is right: rollback $COPY --with-database"
    confirm "Go back to $previous with the data of $saved?" "$COPY"
    dump_to "$BACKUPS/releases/$(date +%Y%m%d-%H%M%S)-before-rollback.dump" || die "backup failed; nothing was changed"
    load_database "$saved" || die "could not load $saved"
  fi
  start_copy || die "$previous did not start; see the log above"
  printf '%s\n' "$previous" > "$STATE/$COPY.tag"
  rm -f "$STATE/$COPY.previous"
  say "OK: $COPY is back on $previous"
}

cmd_backup() {
  use_copy "${1:-}"
  lock
  file="$BACKUPS/releases/$(date +%Y%m%d-%H%M%S)-manual.dump"
  dump_to "$file" || die "backup failed"
  say "$file"
}

cmd_restore() {
  use_copy "${1:-}"
  file=${2:-}
  [ -n "$file" ] && [ -f "$file" ] || die "file not found: ${file:-(none given)}"
  lock
  need_tag
  confirm "Replace the $COPY database with $file?" "$COPY"
  load_database "$file" || die "nothing was changed. Start the copy again with 'start $COPY'"
  dc run --rm --no-deps -T migrate < /dev/null || die "migration failed; the previous database is $KEPT"
  apply_app_role || die "could not set up the app role; the previous database is $KEPT"
  if [ "$COPY" = uat ]; then
    # Real data, test copy: nothing here may message people, and nobody stays signed in.
    sql <<'EOF' || die "could not remove sign-ins and webhooks, so UAT stays off; the previous database is $KEPT"
DELETE FROM sessions;
DELETE FROM connections WHERE id = 'teams';
UPDATE teams SET teams_webhook_enc = NULL WHERE teams_webhook_enc IS NOT NULL;
DELETE FROM outbound_messages WHERE sent_at IS NULL;
EOF
  fi
  rotate || warn "stored tokens could not be read with this copy's key. Put the old key in TOKEN_ENC_KEY_PREV ($ENV_FILE), then run 'rotate-keys $COPY'"
  start_copy || die "the copy did not start; the previous database is $KEPT"
  say "OK: $COPY runs with $file"
}

cmd_rotate() {
  use_copy "${1:-}"
  lock
  need_tag
  rotate
  start_copy || die "the copy did not start"
  say "OK. Empty TOKEN_ENC_KEY_PREV in $ENV_FILE and run 'start $COPY'"
}

cmd_stop() {
  use_copy "${1:-}"
  lock
  need_tag
  [ "$COPY" = uat ] || confirm "Stop the real system?" prd
  dc stop
  say "stopped $COPY; its data stays"
}

cmd_start() {
  use_copy "${1:-}"
  lock
  need_tag
  start_copy || die "$COPY did not start"
  say "OK: $COPY runs $MANDAY_TAG"
}

cmd_edge() {
  lock
  export IMAGE_PREFIX="$(server_value IMAGE_PREFIX)" CERT_DIR="$CERTS" PRD_DOMAIN= UAT_DOMAIN=
  export EDGE_HTTP_PORT="$(server_value EDGE_HTTP_PORT)" EDGE_HTTPS_PORT="$(server_value EDGE_HTTPS_PORT)"
  export FRONT_PROXY="$(server_value FRONT_PROXY)"
  image="${IMAGE_PREFIX}manday-edge:local"
  docker image inspect "$image" > /dev/null 2>&1 || die "$image is not on this server: run 'build <version>'"
  for copy in prd uat; do
    network "mytask-$copy-net"
    host=$(value "$HOME_DIR/$copy.env" APP_URL | sed 's#^https://##; s#[:/].*##')
    [ -n "$host" ] || continue
    if behind_proxy "$host"; then
      : # that proxy has the certificate
    elif [ ! -f "$CERTS/$host.crt" ] || [ ! -f "$CERTS/$host.key" ]; then
      # A real system that is already running must not lose its https because of a misplaced file.
      [ "$copy" = uat ] || [ ! -f "$STATE/prd.tag" ] || die "$CERTS/$host.crt and .key are missing"
      warn "$CERTS/$host.crt or .key is missing: $host is left out"
      continue
    elif command -v openssl > /dev/null 2>&1 && ! openssl x509 -checkend 2592000 -noout -in "$CERTS/$host.crt" > /dev/null; then
      warn "the certificate of $host expires within 30 days"
    fi
    if [ "$copy" = prd ]; then PRD_DOMAIN=$host; else UAT_DOMAIN=$host; fi
  done
  [ -n "$PRD_DOMAIN$UAT_DOMAIN" ] || die "no certificate found in $CERTS"
  # nginx runs as user 101 inside the container and must be able to read the keys.
  docker run --rm --entrypoint sh -v "$CERTS:/c:ro" "$image" -c 'for f in /c/*.crt /c/*.key; do [ ! -e "$f" ] || [ -r "$f" ] || { echo "$f"; exit 1; }; done' ||
    die "nginx cannot read the certificates: sudo chown 101 $CERTS/* && sudo chmod 400 $CERTS/*.key"
  docker compose --project-directory "$APP" --env-file /dev/null -f "$APP/docker-compose.edge.yml" up -d --no-build --force-recreate
  STACK=mytask
  wait_healthy edge || die "nginx did not start"
  say "OK: https for ${PRD_DOMAIN:-(no prd)} ${UAT_DOMAIN:-(no uat)}"
}

cmd_offsite() {
  target=$(server_value OFFSITE_TARGET)
  [ -n "$target" ] || die "set OFFSITE_TARGET in $SERVER_ENV"
  command -v rsync > /dev/null 2>&1 || die "rsync is not installed"
  # No --delete: a backup lost here must not disappear there too.
  rsync -a "$HOME_DIR/backups/" "$target/"
  date +%Y-%m-%dT%H:%M:%S > "$STATE/offsite.last"
  say "OK: backups copied to $target"
}

cmd_status() {
  for COPY in prd uat; do
    tag=$(current_tag)
    say "$COPY: ${tag:-not deployed}"
    [ -n "$tag" ] || continue
    docker ps -a --filter "label=com.docker.compose.project=mytask-$COPY" --format '  {{.Names}}  {{.Status}}' | grep -v migrate || true
    newest=$(find "$HOME_DIR/backups/$COPY" -type f \( -name '*.dump' -o -name '*.sql.gz' \) -exec ls -1t {} + 2>/dev/null | head -n 1)
    say "  newest backup: ${newest:-none}"
    if running "mytask-$COPY-db"; then
      STACK="mytask-$COPY"
      kept=$(printf "SELECT string_agg(datname, ' ' ORDER BY datname) FROM pg_database WHERE datname LIKE 'manday_before_%%'" | sql postgres 2> /dev/null || true)
      [ -z "$kept" ] || say "  databases kept from restores: $kept"
    fi
  done
  docker ps -a --filter name=mytask-edge --format 'https: {{.Status}}'
  say "copied off this server: $(cat "$STATE/offsite.last" 2>/dev/null || echo never)"
  df -h "$HOME_DIR" | tail -n 1 | awk '{print "disk: " $4 " free (" $5 " used)"}'
}

YES=0
SKIP_UAT=0
WITH_DATABASE=0
command=${1:-}
[ $# -gt 0 ] && shift
one=
two=
for arg in "$@"; do
  case "$arg" in
    --yes) YES=1 ;;
    --skip-uat) SKIP_UAT=1 ;;
    --with-database) WITH_DATABASE=1 ;;
    -*) usage ;;
    *) if [ -z "$one" ]; then one=$arg; else two=$arg; fi ;;
  esac
done

case "$command" in
  init) cmd_init "$one" "$two" ;;
  build) cmd_build "$one" ;;
  deploy) cmd_deploy "$one" "$two" ;;
  rollback) cmd_rollback "$one" ;;
  backup) cmd_backup "$one" ;;
  restore) cmd_restore "$one" "$two" ;;
  rotate-keys) cmd_rotate "$one" ;;
  stop) cmd_stop "$one" ;;
  start) cmd_start "$one" ;;
  edge) cmd_edge ;;
  offsite) cmd_offsite ;;
  status) cmd_status ;;
  *) usage ;;
esac
