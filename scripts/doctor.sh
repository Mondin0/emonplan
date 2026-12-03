#!/bin/sh
set -eu

strict=0
for arg in "$@"; do
  case "$arg" in
    --strict) strict=1 ;;
    -h|--help)
      printf 'Uso: sh scripts/doctor.sh [--strict]\n'
      printf 'Verifica en solo lectura el entorno local y la salud de EmonPlan.\n'
      printf 'Con --strict devuelve código != 0 si falta cualquier herramienta de tests/E2E.\n'
      exit 0
      ;;
    *)
      printf 'Opción desconocida: %s\n' "$arg" >&2
      exit 2
      ;;
  esac
done

script_dir="${0%/*}"
if [ "$script_dir" = "$0" ]; then script_dir="."; fi
root=$(CDPATH= cd -- "$script_dir/.." && pwd)
cd "$root"

ok_line() { printf '  [OK]       %-22s %s\n' "$1" "$2"; }
warn_line() { printf '  [AVISO]    %-22s %s\n' "$1" "$2"; }
miss_line() { printf '  [FALTA]    %-22s %s\n' "$1" "$2"; }
err_line() { printf '  [ERROR]    %-22s %s\n' "$1" "$2"; }

has_env_key() {
  key="$1"
  found=0
  while IFS= read -r line || [ -n "$line" ]; do
    case "$line" in
      "${key}="*)
        val="${line#*=}"
        if [ -n "$val" ]; then found=1; fi
        ;;
    esac
  done < "$root/.env"
  [ "$found" -eq 1 ]
}

http_get() {
  url="$1"
  if command -v curl >/dev/null 2>&1; then
    curl -fsS --max-time 3 "$url" 2>/dev/null
  elif command -v wget >/dev/null 2>&1; then
    wget -qO- -T 3 "$url" 2>/dev/null
  elif command -v node >/dev/null 2>&1; then
    node -e "fetch(process.argv[1]).then(async r=>{if(!r.ok)process.exit(1);process.stdout.write(await r.text())}).catch(()=>process.exit(1))" "$url" 2>/dev/null
  else
    return 127
  fi
}

docker_ok=0
compose_ok=0
openssl_ok=0
node_ok=0
npm_ok=0
go_ok=0
pdftotext_ok=0
node_modules_ok=0
chromium_ok=0
env_ok=0
missing_dev=0
runtime_fail=0

printf 'EmonPlan Doctor (solo lectura)\n'
printf '==============================\n\n'

printf '1. Entorno y prerequisitos\n'
if command -v docker >/dev/null 2>&1; then
  if docker info >/dev/null 2>&1; then
    docker_ok=1
    ok_line 'docker' 'daemon accesible (levantar.sh, make up, make test-e2e)'
  else
    err_line 'docker' 'binario encontrado pero daemon inaccesible o sin permisos'
  fi
else
  miss_line 'docker' 'requerido por ./levantar.sh, make up y make test-e2e'
fi

if [ "$docker_ok" -eq 1 ] && docker compose version >/dev/null 2>&1; then
  compose_ok=1
  ok_line 'docker compose' 'disponible (levantar.sh, make up, make test-e2e)'
else
  miss_line 'docker compose' 'requerido por ./levantar.sh, make up y make test-e2e'
fi

if command -v openssl >/dev/null 2>&1; then
  openssl_ok=1
  ok_line 'openssl' 'disponible (make setup, make test-e2e)'
else
  missing_dev=1
  miss_line 'openssl' 'requerido por make setup y make test-e2e'
fi

if command -v node >/dev/null 2>&1; then
  node_ok=1
  node_ver=$(node -v 2>/dev/null || printf 'ok')
  ok_line 'node' "$node_ver (make test, make test-e2e)"
else
  missing_dev=1
  miss_line 'node' 'requerido por make test y make test-e2e'
fi

if command -v npm >/dev/null 2>&1; then
  npm_ok=1
  ok_line 'npm' 'disponible (make test, frontend build)'
else
  missing_dev=1
  miss_line 'npm' 'requerido por make test y build del frontend'
fi

if command -v go >/dev/null 2>&1; then
  go_ok=1
  ok_line 'go' 'disponible (make test, make test-integration)'
else
  missing_dev=1
  miss_line 'go' 'requerido por make test local (alternativa: golang en Docker)'
fi

if command -v pdftotext >/dev/null 2>&1; then
  pdftotext_ok=1
  ok_line 'pdftotext' 'disponible (verificación de PDF en make test-e2e)'
else
  missing_dev=1
  miss_line 'pdftotext' 'requerido por make test-e2e (paquete poppler-utils)'
fi

if [ -x "$root/frontend/node_modules/.bin/vitest" ]; then
  node_modules_ok=1
  ok_line 'frontend/node_modules' 'dependencias instaladas (make test, make test-e2e)'
else
  missing_dev=1
  miss_line 'frontend/node_modules' 'ejecutar: cd frontend && npm ci'
fi

pw_dir="${PLAYWRIGHT_BROWSERS_PATH:-${HOME:-}/.cache/ms-playwright}"
for entry in "$pw_dir"/chromium* "$pw_dir"/chromium_headless_shell*; do
  if [ -d "$entry" ]; then
    chromium_ok=1
    break
  fi
done
if [ "$chromium_ok" -eq 1 ]; then
  ok_line 'Playwright Chromium' 'navegador en caché (make test-e2e)'
else
  missing_dev=1
  miss_line 'Playwright Chromium' 'ejecutar: cd frontend && npx playwright install chromium'
fi

printf '\n2. Configuración local (sin leer ni mostrar valores de secretos)\n'
port="8080"
if [ -f "$root/.env" ]; then
  missing_keys=""
  for key in POSTGRES_PASSWORD OWNER_EMAIL OWNER_PASSWORD; do
    if ! has_env_key "$key"; then
      missing_keys="${missing_keys}${missing_keys:+, }${key}"
    fi
  done
  while IFS= read -r line || [ -n "$line" ]; do
    case "$line" in
      PORT=*)
        candidate="${line#PORT=}"
        case "$candidate" in
          ''|*[!0-9]*) ;;
          *) port="$candidate" ;;
        esac
        ;;
    esac
  done < "$root/.env"
  if [ -z "$missing_keys" ]; then
    env_ok=1
    ok_line '.env' "presente con claves obligatorias definidas (puerto ${port})"
  else
    warn_line '.env' "faltan claves obligatorias: ${missing_keys}"
  fi
else
  warn_line '.env' 'no existe todavía (se genera con ./levantar.sh o make setup)'
fi

if command -v df >/dev/null 2>&1; then
  disk_avail=$(df -h "$root" 2>/dev/null | awk 'NR==2 {print $4 " libres (" $5 " usado)"}' || true)
  if [ -n "$disk_avail" ]; then
    ok_line 'disco' "$disk_avail"
  fi
fi

printf '\n3. Salud de la instancia local\n'
if [ "$docker_ok" -eq 1 ] && [ "$compose_ok" -eq 1 ]; then
  ps_out=$(docker compose ps --format '{{.Service}}	{{.State}}	{{.Health}}' 2>/dev/null || true)
  if [ -z "$ps_out" ]; then
    warn_line 'stack local' 'instancia detenida (iniciá con ./levantar.sh)'
  else
    db_running=0
    frontend_running=0
    old_ifs="$IFS"
    printf '%s\n' "$ps_out" > /dev/null
    for svc in db backend frontend; do
      svc_state=""
      svc_health=""
      while IFS='	' read -r name state health; do
        if [ "$name" = "$svc" ]; then
          svc_state="$state"
          svc_health="$health"
        fi
      done <<EOF
$ps_out
EOF
      if [ -z "$svc_state" ]; then
        warn_line "servicio $svc" 'no iniciado'
        runtime_fail=1
      elif [ "$svc_state" = "running" ] && { [ "$svc_health" = "healthy" ] || [ -z "$svc_health" ]; }; then
        ok_line "servicio $svc" "${svc_state} (${svc_health:-sin healthcheck})"
        if [ "$svc" = "db" ]; then db_running=1; fi
        if [ "$svc" = "frontend" ]; then frontend_running=1; fi
      elif [ "$svc_health" = "starting" ]; then
        warn_line "servicio $svc" 'iniciando (starting)'
      else
        err_line "servicio $svc" "${svc_state} (${svc_health:-sin detalle})"
        runtime_fail=1
      fi
    done
    IFS="$old_ifs"

    if [ "$db_running" -eq 1 ]; then
      total_migrations=0
      for f in "$root"/backend/migrations/*.sql; do
        if [ -f "$f" ]; then total_migrations=$((total_migrations + 1)); fi
      done
      applied=$(docker compose exec -T db psql -At -U emonplan -d emonplan -c "SELECT count(*) FROM schema_migrations" 2>/dev/null || true)
      case "$applied" in
        ''|*[!0-9]*)
          warn_line 'migraciones DB' 'no se pudo consultar schema_migrations'
          ;;
        *)
          if [ "$applied" -ge "$total_migrations" ]; then
            ok_line 'migraciones DB' "${applied}/${total_migrations} aplicadas"
          else
            warn_line 'migraciones DB' "${applied}/${total_migrations} aplicadas"
          fi
          ;;
      esac
    fi

    if [ "$frontend_running" -eq 1 ]; then
      health_body=$(http_get "http://127.0.0.1:${port}/api/health" || true)
      if [ "$health_body" = "ok" ]; then
        ok_line '/api/health' "HTTP 200 ok en http://127.0.0.1:${port}/api/health"
      else
        err_line '/api/health' "sin respuesta 'ok' en http://127.0.0.1:${port}/api/health"
        runtime_fail=1
      fi
      if http_get "http://127.0.0.1:${port}/" >/dev/null 2>&1; then
        ok_line 'frontend HTTP' "respondiendo en http://127.0.0.1:${port}/"
      else
        err_line 'frontend HTTP' "sin respuesta en http://127.0.0.1:${port}/"
        runtime_fail=1
      fi
    fi
  fi
else
  warn_line 'stack local' 'omitido porque Docker/Compose no está disponible'
fi

printf '\n4. Resumen de comandos\n'
if [ "$docker_ok" -eq 1 ] && [ "$compose_ok" -eq 1 ] && { [ "$openssl_ok" -eq 1 ] || [ "$env_ok" -eq 1 ]; }; then
  printf '  [LISTO]    ./levantar.sh\n'
else
  printf '  [BLOQUEADO] ./levantar.sh (requiere docker, docker compose y openssl o .env)\n'
fi

if [ "$go_ok" -eq 1 ] && [ "$node_ok" -eq 1 ] && [ "$npm_ok" -eq 1 ] && [ "$node_modules_ok" -eq 1 ]; then
  printf '  [LISTO]    make test\n'
else
  printf '  [BLOQUEADO] make test (requiere go, node, npm y frontend/node_modules)\n'
fi

if [ "$docker_ok" -eq 1 ] && [ "$compose_ok" -eq 1 ] && [ "$openssl_ok" -eq 1 ] && [ "$node_ok" -eq 1 ] && [ "$node_modules_ok" -eq 1 ] && [ "$pdftotext_ok" -eq 1 ] && [ "$chromium_ok" -eq 1 ]; then
  printf '  [LISTO]    make test-e2e\n'
else
  printf '  [BLOQUEADO] make test-e2e (requiere docker, compose, openssl, node, node_modules, pdftotext y Playwright Chromium)\n'
fi

if [ "$runtime_fail" -ne 0 ] || [ "$docker_ok" -eq 0 ] || [ "$compose_ok" -eq 0 ]; then
  exit 1
fi
if [ "$strict" -eq 1 ] && [ "$missing_dev" -ne 0 ]; then
  exit 1
fi
exit 0
