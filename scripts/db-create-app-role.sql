-- Creates (or re-keys) the least-privilege runtime role `manday_app` and grants it access.
-- Run as the schema owner AFTER migrations (migration 022 installs manday_apply_app_role_grants).
-- The password is passed at run time and never stored in the repo:
--
--   docker compose exec -T db psql -U manday -d manday -v ON_ERROR_STOP=1 \
--     -v app_password="$MANDAY_APP_DB_PASSWORD" < scripts/db-create-app-role.sql
--
-- Then point the API/worker at it:
--   APP_DATABASE_URL=postgres://manday_app:<password>@db:5432/manday
-- Safe to run again (rotates the password, re-applies grants).

\if :{?app_password}
\else
  \echo 'usage: psql -v app_password=... -f scripts/db-create-app-role.sql'
  \quit
\endif

SELECT 'CREATE ROLE manday_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT'
 WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'manday_app')
\gexec

SELECT format('ALTER ROLE manday_app WITH LOGIN PASSWORD %L', :'app_password')
\gexec

SELECT manday_apply_app_role_grants('manday_app') AS granted;
