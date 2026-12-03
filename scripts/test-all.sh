#!/bin/sh
set -u

root=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
cd "$root"

failed=0
summary=""

add_summary() {
  line="$1"
  if [ -z "$summary" ]; then
    summary="$line"
  else
    summary=$(printf '%s\n%s' "$summary" "$line")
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
    (cd backend && go test -mod=vendor ./...)
  else
    docker run --rm -e GOCACHE=/tmp/go-build -v "$root/backend:/src:ro" -w /src \
      golang:1.27-alpine@sha256:70bd7ddea8b6cbe5d6943cde279d6b67feb10cc924fb9100d1d8757c1575b280 \
      go test -mod=vendor ./...
  fi
}

run_frontend_tests() {
  (cd frontend && npm test -- --run && npm run build)
}

run_step "lifecycle (scripts/test-lifecycle.sh)" sh scripts/test-lifecycle.sh
run_step "doctor (scripts/test-doctor.sh)" sh scripts/test-doctor.sh
if command -v go >/dev/null 2>&1; then
  run_step "backend (go test ./...)" run_backend_tests
else
  run_step "backend (go test vía Docker golang:1.27-alpine)" run_backend_tests
fi
run_step "frontend (vitest + build)" run_frontend_tests
run_step "audit-ux (4 viewports)" node scripts/audit-ux.mjs
run_step "test-e2e (Docker E2E)" sh scripts/test-e2e.sh

printf '\n=== Resumen de pruebas ===\n%s\n' "$summary"
[ "$failed" -eq 0 ]
