#!/usr/bin/env bash
# Prod-shaped Docker stack: production multi-stage builds, no hot-reload,
# all services + infra in Docker. Uses docker-compose.yml only (no dev overlay).
# Usage: ./prod.sh [--no-seed] [--no-build]
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
NO_SEED=false
BUILD_FLAG="--build"

for arg in "$@"; do
  case $arg in
    --no-seed)  NO_SEED=true ;;
    --no-build) BUILD_FLAG="" ;;
  esac
done

GREEN='\033[0;32m'; YELLOW='\033[1;33m'; NC='\033[0m'
info() { echo -e "${GREEN}[prod]${NC} $*"; }
warn() { echo -e "${YELLOW}[prod]${NC} $*"; }

command -v docker >/dev/null 2>&1 || { echo "docker not found"; exit 1; }

# Preflight: ensure mTLS certs exist (prod compose mounts ./secrets/internal-ca ro).
if [ ! -f "$ROOT/secrets/internal-ca/ca.crt" ]; then
  warn "secrets/internal-ca/ca.crt missing — running ./scripts/gen-certs.sh"
  "$ROOT/scripts/gen-certs.sh"
fi

# Preflight: free mailpit ports if orphan container holds them.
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
  docker compose -f "$ROOT/docker-compose.yml" down
}
trap cleanup EXIT INT TERM

info "Starting production stack..."
docker compose -f "$ROOT/docker-compose.yml" up -d $BUILD_FLAG

info "Waiting for postgres..."
until docker compose -f "$ROOT/docker-compose.yml" exec -T postgres \
    pg_isready -U postgres -q 2>/dev/null; do
  sleep 1
done

if [ "$NO_SEED" = false ]; then
  info "Seeding database..."
  docker compose -f "$ROOT/docker-compose.yml" exec -T auth-service \
    sh -c "cd /app && node dist/scripts/seed.js" 2>/dev/null || \
  warn "Seed skipped (auth-service may still be starting or seed.js absent in prod image)"
fi

echo ""
info "Production stack running."
echo ""
echo "  Frontend  →  http://localhost:3007"
echo "  BFF API   →  http://localhost:3006/api/v1"
echo "  Mailpit   →  http://localhost:8025"
echo ""
echo "  Logs:  docker compose -f docker-compose.yml logs -f [service]"
info "Press Ctrl+C to stop."

docker compose -f "$ROOT/docker-compose.yml" logs -f
