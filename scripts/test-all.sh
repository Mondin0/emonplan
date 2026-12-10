#!/bin/sh
set -u

root=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
cd "$root"

GO_IMAGE="golang:1.27-alpine@sha256:70bd7ddea8b6cbe5d6943cde279d6b67feb10cc924fb9100d1d8757c1575b280"
failed=0
summary=""
logdir=$(mktemp -d)
stack_started=0
compose_files="-f compose.yaml"
if [ -f "$root/compose.ci.yaml" ]; then
  compose_files="$compose_files -f compose.ci.yaml"
fi

cleanup() {
  if [ "$stack_started" -eq 1 ]; then
    docker compose $compose_files --env-file /dev/null down --volumes --rmi local --remove-orphans >/dev/null 2>&1 || true
  fi
  rm -rf "$logdir"
}
trap cleanup EXIT HUP INT TERM

add_summary() {
  line="$1"
  if [ -z "$summary" ]; then
    summary="$line"
  else
    summary=$(printf '%s\n%s' "$summary" "$line")
  fi
}

finish_bg() {
  pid="$1"
  label="$2"
  logfile="$3"
  if wait "$pid"; then
    printf '\n==> %s\n' "$label"
    cat "$logfile"
    add_summary "[OK]    $label"
  else
    printf '\n==> %s\n' "$label"
    cat "$logfile"
    add_summary "[FALLO] $label"
    failed=$((failed + 1))
  fi
}

run_step() {
  label="$1"
  shift
  printf '\n==> %s\n' "$label"
  if "$@"; then
    add_summary "[OK]    $label"
  else
    add_summary "[FALLO] $label"
    failed=$((failed + 1))
  fi
}

run_backend_tests() {
  if command -v go >/dev/null 2>&1; then
    (cd "$root/backend" && go test -mod=vendor ./...)
  else
    docker run --rm -e GOCACHE=/tmp/go-build -v "$root/backend:/src:ro" -w /src \
      "$GO_IMAGE" go test -mod=vendor ./...
  fi
}

run_frontend_tests() {
  (cd "$root/frontend" && npm test -- --run && npm run build)
}

run_pg_integration() {
  net="${COMPOSE_PROJECT_NAME}_default"
  db_url="postgres://cuentapropia:${POSTGRES_PASSWORD}@db:5432/cuentapropia?sslmode=disable"
  docker run --rm --network "$net" \
    -e GOCACHE=/tmp/go-build \
    -e TEST_DATABASE_URL="$db_url" \
    -v "$root:/repo:ro" -w /repo/backend \
    "$GO_IMAGE" \
    go test -mod=vendor ./... -run 'TestPlanImagePostgres|TestUnifilarPostgres|TestUsersPostgresIsolationAndLifecycle' -count=1
}

# Fase 1: chequeos rápidos en paralelo (lifecycle, doctor, backend unit, frontend vitest+build)
if command -v go >/dev/null 2>&1; then
  backend_label="backend (go test ./...)"
else
  backend_label="backend (go test vía Docker golang:1.27-alpine)"
fi

sh scripts/test-lifecycle.sh >"$logdir/lifecycle.log" 2>&1 & pid_lifecycle=$!
sh scripts/test-doctor.sh    >"$logdir/doctor.log"    2>&1 & pid_doctor=$!
run_backend_tests            >"$logdir/backend.log"   2>&1 & pid_backend=$!
run_frontend_tests           >"$logdir/frontend.log"  2>&1 & pid_frontend=$!

finish_bg "$pid_lifecycle" "lifecycle (scripts/test-lifecycle.sh)" "$logdir/lifecycle.log"
finish_bg "$pid_doctor"    "doctor (scripts/test-doctor.sh)"       "$logdir/doctor.log"
finish_bg "$pid_backend"   "$backend_label"                        "$logdir/backend.log"
finish_bg "$pid_frontend"  "frontend (vitest + build)"             "$logdir/frontend.log"

# Fase 2: una única instancia Docker Compose efímera reutilizada por pg-integration, audit-ux (4 viewports en paralelo) y test-e2e
rand_hex() {
  if command -v openssl >/dev/null 2>&1; then
    openssl rand -hex "$1"
  else
    printf 'ci%s' "$$"
  fi
}

export COMPOSE_PROJECT_NAME="cuentapropia-all-$(rand_hex 8)"
export POSTGRES_PASSWORD="$(rand_hex 24)"
export OWNER_EMAIL="e2e@example.invalid"
export OWNER_PASSWORD="$(rand_hex 24)"
export PORT=0
export BIND_ADDR=127.0.0.1

printf '\n==> docker stack (build + up único)\n'
if docker compose $compose_files --env-file /dev/null up -d --build --wait --wait-timeout 180; then
  stack_started=1
  E2E_ADDRESS="$(docker compose $compose_files --env-file /dev/null port app 8080)"
  export E2E_URL="http://$E2E_ADDRESS"

  # audit-ux (4 viewports en paralelo) + integración Postgres en paralelo sobre el mismo stack
  node scripts/audit-ux.mjs >"$logdir/audit-ux.log" 2>&1 & pid_ux=$!
  run_pg_integration        >"$logdir/pg-int.log"   2>&1 & pid_pg=$!

  finish_bg "$pid_pg" "postgres-integration (go test Postgres)" "$logdir/pg-int.log"
  finish_bg "$pid_ux" "audit-ux (4 viewports en paralelo)"      "$logdir/audit-ux.log"

  # E2E completo (incluye reinicio del contenedor para persistencia) sobre el mismo stack
  run_step "test-e2e (Docker E2E)" node scripts/test-e2e.mjs
else
  add_summary "[FALLO] docker stack (build + up único)"
  failed=$((failed + 1))
fi

printf '\n=== Resumen de pruebas ===\n%s\n' "$summary"
[ "$failed" -eq 0 ]
