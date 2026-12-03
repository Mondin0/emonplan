#!/bin/sh
set -eu

root=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

mkdir -p "$tmp/scripts" "$tmp/frontend/node_modules/.bin" "$tmp/backend/migrations" "$tmp/bin" "$tmp/pw/chromium-1255"
cp "$root/scripts/doctor.sh" "$tmp/scripts/"
touch "$tmp/backend/migrations/001_initial.sql" "$tmp/backend/migrations/002_extra.sql"
cat > "$tmp/frontend/node_modules/.bin/vitest" <<'EOF'
#!/bin/sh
exit 0
EOF
chmod +x "$tmp/frontend/node_modules/.bin/vitest"

make_stub() {
  name="$1"
  body="$2"
  printf '#!/bin/sh\n%s\n' "$body" > "$tmp/bin/$name"
  chmod +x "$tmp/bin/$name"
}

make_stub openssl 'echo "OpenSSL 3.0.0"'
make_stub node 'echo "v24.0.0"'
make_stub npm 'echo "11.0.0"'
make_stub go 'echo "go version go1.27.0 linux/amd64"'
make_stub pdftotext 'echo "pdftotext version 24.02.0" >&2'
make_stub curl '
  url=""
  for a in "$@"; do url="$a"; done
  if [ "${HEALTH_FAIL:-0}" = "1" ] && printf "%s" "$url" | grep -q "/api/health"; then
    exit 22
  fi
  if printf "%s" "$url" | grep -q "/api/health"; then
    printf "ok"
  else
    printf "<html>EmonPlan</html>"
  fi
'
make_stub docker '
  case "$1 $2" in
    "info "*) exit "${DOCKER_DOWN:-0}" ;;
    "compose version"*) echo "Docker Compose version v2.35.0"; exit 0 ;;
    "compose ps"*)
      if [ "${STACK_STATE:-healthy}" = "stopped" ]; then
        exit 0
      fi
      printf "db\trunning\thealthy\n"
      if [ "${STACK_STATE:-healthy}" = "unhealthy" ]; then
        printf "backend\trunning\tunhealthy\n"
      else
        printf "backend\trunning\thealthy\n"
      fi
      printf "frontend\trunning\thealthy\n"
      exit 0
      ;;
    "compose exec"*)
      echo "2"
      exit 0
      ;;
  esac
  exit 0
'

cat > "$tmp/.env" <<'EOF'
POSTGRES_PASSWORD=SUPER_SECRET_DB_999
OWNER_EMAIL=admin@example.invalid
OWNER_PASSWORD=SUPER_SECRET_OWNER_999
PORT=8080
EOF

# Caso 1: entorno completo, stack sano y cero fuga de secretos.
out1=$(PATH="$tmp/bin:/usr/bin:/bin" PLAYWRIGHT_BROWSERS_PATH="$tmp/pw" sh "$tmp/scripts/doctor.sh" 2>&1)
printf '%s\n' "$out1" | grep -q '\[OK\].*docker'
printf '%s\n' "$out1" | grep -q '\[OK\].*go'
printf '%s\n' "$out1" | grep -q '\[OK\].*pdftotext'
printf '%s\n' "$out1" | grep -q '\[OK\].*Playwright Chromium'
printf '%s\n' "$out1" | grep -q '\[OK\].*/api/health'
printf '%s\n' "$out1" | grep -q '2/2'
printf '%s\n' "$out1" | grep -q '\[LISTO\].*make test-e2e'
if printf '%s\n' "$out1" | grep -q 'SUPER_SECRET'; then
  echo "ERROR: doctor.sh imprimió un secreto de .env" >&2
  exit 1
fi
PATH="$tmp/bin:/usr/bin:/bin" PLAYWRIGHT_BROWSERS_PATH="$tmp/pw" sh "$tmp/scripts/doctor.sh" --strict >/dev/null

# Caso 2: faltan go y pdftotext, sin .env y stack detenido.
rm "$tmp/bin/go" "$tmp/bin/pdftotext" "$tmp/.env"
out2=$(PATH="$tmp/bin" STACK_STATE=stopped PLAYWRIGHT_BROWSERS_PATH="$tmp/empty-pw" /bin/sh "$tmp/scripts/doctor.sh" 2>&1)
printf '%s\n' "$out2" | grep -q '\[FALTA\].*go'
printf '%s\n' "$out2" | grep -q '\[FALTA\].*pdftotext'
printf '%s\n' "$out2" | grep -q '\[FALTA\].*Playwright Chromium'
printf '%s\n' "$out2" | grep -q 'detenida'
if PATH="$tmp/bin" STACK_STATE=stopped PLAYWRIGHT_BROWSERS_PATH="$tmp/empty-pw" /bin/sh "$tmp/scripts/doctor.sh" --strict >/dev/null 2>&1; then
  echo "ERROR: --strict debía fallar cuando faltan prerequisitos" >&2
  exit 1
fi

# Caso 3: servicio unhealthy o /api/health caído debe devolver código != 0 incluso sin --strict.
if PATH="$tmp/bin:/usr/bin:/bin" STACK_STATE=unhealthy PLAYWRIGHT_BROWSERS_PATH="$tmp/pw" sh "$tmp/scripts/doctor.sh" >/dev/null 2>&1; then
  echo "ERROR: doctor.sh debía fallar con backend unhealthy" >&2
  exit 1
fi
if PATH="$tmp/bin:/usr/bin:/bin" STACK_STATE=healthy HEALTH_FAIL=1 PLAYWRIGHT_BROWSERS_PATH="$tmp/pw" sh "$tmp/scripts/doctor.sh" >/dev/null 2>&1; then
  echo "ERROR: doctor.sh debía fallar cuando /api/health falla" >&2
  exit 1
fi

echo "test-doctor.sh: OK"
