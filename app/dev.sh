#!/usr/bin/env bash
# Docker dev: all services in Docker with hot-reload. Only frontend + BFF exposed to host.
# Usage: ./dev.sh [--no-seed] [--build] [--reset-db]
#   --reset-db  drop the Postgres + Redis volumes before starting (fresh DB).
#               Use after a migration-journal mismatch (42710) or to wipe state.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
NO_SEED=false
BUILD_FLAG=""
RESET_DB=false

for arg in "$@"; do
  case $arg in
    --no-seed)  NO_SEED=true ;;
    --build)    BUILD_FLAG="--build" ;;
    --reset-db) RESET_DB=true ;;
  esac
done

GREEN='\033[0;32m'; NC='\033[0m'
info() { echo -e "${GREEN}[dev]${NC} $*"; }

command -v docker >/dev/null 2>&1 || { echo "docker not found"; exit 1; }

# Preflight: free ports 1025/8025 if an orphan mailpit container (not part of
# this compose stack) is holding them. Compose's own container is named
# `app-mailpit-1`; anything else binding those ports must yield.
preflight_mailpit() {
  local orphans
  orphans=$(docker ps --format '{{.Names}}\t{{.Ports}}' 2>/dev/null \
    | awk -F'\t' '$2 ~ /:(1025|8025)->/ && $1 != "app-mailpit-1" {print $1}')
  [ -z "$orphans" ] && return 0
  for name in $orphans; do
    info "Stopping orphan container '$name' holding mailpit ports (1025/8025)..."
    docker stop "$name" >/dev/null
    docker rm "$name" >/dev/null 2>&1 || true
  done
}
preflight_mailpit

cleanup() {
  info "Stopping..."
  docker compose -f "$ROOT/docker-compose.dev.yml" -f "$ROOT/docker-compose.override.yml" down
}
trap cleanup EXIT INT TERM

if [ "$RESET_DB" = true ]; then
  info "Resetting database — dropping volumes..."
  docker compose -f "$ROOT/docker-compose.dev.yml" -f "$ROOT/docker-compose.override.yml" down -v
fi

info "Starting all services in Docker..."
docker compose -f "$ROOT/docker-compose.dev.yml" -f "$ROOT/docker-compose.override.yml" up -d $BUILD_FLAG

info "Waiting for postgres..."
until docker compose -f "$ROOT/docker-compose.dev.yml" -f "$ROOT/docker-compose.override.yml" exec -T postgres \
    pg_isready -U postgres -q 2>/dev/null; do
  sleep 1
done

# Apply DB schema before seeding. A fresh pgdata volume has no tables, so the
# seed (and the services themselves) fail with `relation "users" does not exist`
# until migrations run. Both services ship committed .sql migrations under
# drizzle/, so we only ever APPLY them — never `db:generate` at runtime, which
# would mint a fresh non-deterministic migration that conflicts with the
# recorded journal (42710 "type already exists").
#
# Containers may still be warming up when we get here (esp. on Windows/WSL2),
# so a single `exec` can fail with "container restarting" / connection errors.
# Retry each migrate until it succeeds, and fail LOUDLY if it never does —
# never silently skip, or the app boots against an empty schema.
migrate_with_retry() {
  local svc="$1" tries=0 max=20
  until docker compose -f "$ROOT/docker-compose.dev.yml" -f "$ROOT/docker-compose.override.yml" \
      exec -T "$svc" yarn db:migrate; do
    tries=$((tries + 1))
    if [ "$tries" -ge "$max" ]; then
      info "!!! $svc db:migrate FAILED after $max attempts — schema NOT applied."
      info "!!! Run manually:  docker compose -f docker-compose.dev.yml -f docker-compose.override.yml exec -T $svc yarn db:migrate"
      return 1
    fi
    info "  $svc migrate attempt $tries/$max failed (container warming up?) — retry in 3s..."
    sleep 3
  done
  info "$svc migrations applied."
}

info "Applying database migrations..."
migrate_with_retry auth-service || true
migrate_with_retry backend || true

if [ "$NO_SEED" = false ]; then
  info "Seeding database..."
  docker compose -f "$ROOT/docker-compose.dev.yml" -f "$ROOT/docker-compose.override.yml" exec -T auth-service \
    yarn workspace @app/auth-service seed || \
  info "Seed skipped (service may still be starting)"
fi

if [ "$NO_SEED" = false ]; then
  info "Seeding demo rooms..."
  docker compose -f "$ROOT/docker-compose.dev.yml" -f "$ROOT/docker-compose.override.yml" exec -T backend \
    yarn workspace @app/backend seed:demo || \
  info "Demo-room seed skipped (backend may still be starting)"
fi

echo ""
info "Dev environment running."
echo ""
echo "  Frontend  →  http://localhost:3007"
echo "  BFF API   →  http://localhost:3006/api/v1"
echo "  Mailpit   →  http://localhost:8025  (SMTP capture + search + REST API)"
echo "  Dozzle    →  http://localhost:9999  (container logs)"
echo ""
echo "  Test users:"
echo "    admin@example.com  /  Admin123!  (admin)"
echo "    user@example.com   /  User1234!  (user)"
echo ""
echo "  Logs:  docker compose -f docker-compose.dev.yml logs -f [service]"
info "Press Ctrl+C to stop."

docker compose -f "$ROOT/docker-compose.dev.yml" -f "$ROOT/docker-compose.override.yml" logs -f
