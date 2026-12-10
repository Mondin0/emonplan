#!/bin/sh
set -eu
root=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/scripts" "$tmp/bin"
cp "$root/levantar.sh" "$root/limpiar.sh" "$root/cargar-ejemplos.sh" "$tmp/"
cp "$root/scripts/setup.sh" "$root/scripts/test-e2e.sh" "$tmp/scripts/"
cp "$root/scripts/ejemplos.sql" "$tmp/scripts/"
printf 'process.exit(0);\n' > "$tmp/scripts/test-e2e.mjs"
cat > "$tmp/bin/docker" <<'EOF'
#!/bin/sh
printf '%s\n' "$*" >> "$TEST_LOG"
case "$*" in
  *" port "*) printf '127.0.0.1:8080\n' ;;
esac
if [ -n "${DOCKER_FAIL_ON:-}" ]; then
  case "$*" in
    *" $DOCKER_FAIL_ON "*) exit 1 ;;
  esac
fi
exit "${DOCKER_EXIT:-0}"
EOF
chmod +x "$tmp/bin/docker"
export PATH="$tmp/bin:$PATH" TEST_LOG="$tmp/docker.log"
printf 'existing\n' > "$tmp/.env"
(cd / && sh "$tmp/levantar.sh")
grep -q 'compose -p cuentapropia -f compose.yaml up -d --build' "$TEST_LOG"
(cd / && sh "$tmp/cargar-ejemplos.sh")
grep -q 'compose -p cuentapropia -f compose.yaml exec -T db psql -v ON_ERROR_STOP=1 -U cuentapropia -d cuentapropia' "$TEST_LOG"
if DOCKER_EXIT=1 sh "$tmp/cargar-ejemplos.sh"; then exit 1; fi
printf 'no\n' | sh "$tmp/limpiar.sh"
test -f "$tmp/.env"
if printf 'BORRAR\n' | DOCKER_EXIT=1 sh "$tmp/limpiar.sh"; then exit 1; fi
test -f "$tmp/.env"
printf 'BORRAR\n' | sh "$tmp/limpiar.sh"
test ! -e "$tmp/.env"
grep -q 'down --volumes --rmi local --remove-orphans' "$TEST_LOG"

: > "$TEST_LOG"
sh "$tmp/scripts/test-e2e.sh"
grep -q 'down --volumes --rmi local --remove-orphans' "$TEST_LOG"

: > "$TEST_LOG"
if DOCKER_FAIL_ON=up E2E_URL= node "$root/scripts/audit-ux.mjs" >/dev/null 2>&1; then exit 1; fi
grep -q 'down --volumes --rmi local --remove-orphans' "$TEST_LOG"

grep -q '\${BIND_ADDR:-0\.0\.0\.0}:\${PORT:-8080}:8080' "$root/compose.yaml"
grep -q 'export BIND_ADDR=127\.0\.0\.1' "$root/scripts/test-e2e.sh"
grep -q "BIND_ADDR: '127\.0\.0\.1'" "$root/scripts/audit-ux.mjs"

# Prueba de scripts/test-all.sh (ejecución paralela + stack único reutilizado)
all_tmp="$tmp/all"
mkdir -p "$all_tmp/scripts" "$all_tmp/backend" "$all_tmp/frontend" "$all_tmp/bin"
cp "$root/scripts/test-all.sh" "$all_tmp/scripts/"
cp "$root/compose.ci.yaml" "$all_tmp/"
for tool in sh dirname mktemp cat rm; do
  ln -s "$(command -v "$tool")" "$all_tmp/bin/$tool"
done
cat > "$all_tmp/scripts/test-lifecycle.sh" <<'EOF'
#!/bin/sh
echo "lifecycle" >> "$ALL_LOG"
EOF
cat > "$all_tmp/scripts/test-doctor.sh" <<'EOF'
#!/bin/sh
echo "doctor" >> "$ALL_LOG"
EOF
: > "$all_tmp/scripts/audit-ux.mjs"
: > "$all_tmp/scripts/test-e2e.mjs"
cat > "$all_tmp/bin/docker" <<'EOF'
#!/bin/sh
echo "docker $*" >> "$ALL_LOG"
case "$*" in
  *" port "*) printf '127.0.0.1:8080\n' ;;
esac
EOF
cat > "$all_tmp/bin/npm" <<'EOF'
#!/bin/sh
echo "npm $*" >> "$ALL_LOG"
EOF
cat > "$all_tmp/bin/node" <<'EOF'
#!/bin/sh
echo "node $*" >> "$ALL_LOG"
EOF
chmod +x "$all_tmp/scripts/test-lifecycle.sh" "$all_tmp/scripts/test-doctor.sh" \
  "$all_tmp/bin/docker" "$all_tmp/bin/npm" "$all_tmp/bin/node"

ALL_LOG="$all_tmp/run.log"
: > "$ALL_LOG"
PATH="$all_tmp/bin" ALL_LOG="$ALL_LOG" /bin/sh "$all_tmp/scripts/test-all.sh" >/dev/null
grep -q '^lifecycle$' "$ALL_LOG"
grep -q '^doctor$' "$ALL_LOG"
grep -q '^docker run --rm .*golang:1\.27-alpine@sha256:.* go test -mod=vendor \./\.\.\.$' "$ALL_LOG"
grep -q '^docker run --rm --network .*TestUsersPostgresIsolationAndLifecycle' "$ALL_LOG"
grep -q '^npm test -- --run$' "$ALL_LOG"
grep -q '^npm run build$' "$ALL_LOG"
grep -q '^docker compose -f compose\.yaml -f compose\.ci\.yaml --env-file /dev/null up -d --build --wait' "$ALL_LOG"
grep -q '^node scripts/audit-ux\.mjs$' "$ALL_LOG"
grep -q '^node scripts/test-e2e\.mjs$' "$ALL_LOG"
grep -q '^docker compose -f compose\.yaml -f compose\.ci\.yaml --env-file /dev/null down --volumes --rmi local --remove-orphans$' "$ALL_LOG"
[ "$(grep -c 'up -d --build' "$ALL_LOG")" -eq 1 ]

# Regresiones de hardening (Opción A): sin chi/gofpdf, runtime scratch, digests pineados e --ignore-scripts
if grep -qE 'go-chi/chi|gofpdf' "$root/backend/go.mod"; then
  echo "ERROR: backend/go.mod no debe incluir chi ni gofpdf" >&2
  exit 1
fi
test -f "$root/backend/vendor/modules.txt"
grep -q '^FROM scratch$' "$root/Dockerfile"
grep -q 'npm ci --ignore-scripts' "$root/Dockerfile"
grep -q 'go build -mod=vendor' "$root/Dockerfile"
grep -q 'postgres:17-alpine@sha256:' "$root/compose.yaml"
grep -q 'read_only: true' "$root/compose.yaml"

# Prueba de extracción PDF nativa en Node (scripts/pdf-text.mjs, sin pdftotext)
node --input-type=module - "$root/scripts/pdf-text.mjs" <<'EOF'
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import { pathToFileURL } from 'node:url';

const { extractPdfText } = await import(pathToFileURL(process.argv[2]).href);
const content = Buffer.from(
  'BT /F1 10 Tf (Gabriel Electricidad \\(AR\\)) Tj (Presupuesto #1 - versi\xf3n 2 \\267 20 d\xedas) Tj [(Cliente: ) -10 (Mart\xedn)] TJ ET',
  'latin1',
);
const compressed = deflateSync(content);
const pdf = Buffer.concat([
  Buffer.from('%PDF-1.3\n1 0 obj\n<< /Filter /FlateDecode /Length ' + compressed.length + ' >>\nstream\n', 'latin1'),
  compressed,
  Buffer.from('\nendstream\nendobj\n%%EOF\n', 'latin1'),
]);
const text = extractPdfText(pdf);
assert.ok(text.includes('Gabriel Electricidad (AR)'), text);
assert.ok(text.includes('Presupuesto #1 - versión 2 · 20 días'), text);
assert.ok(text.includes('Cliente: Martín'), text);
assert.throws(() => extractPdfText(Buffer.from('no-es-pdf')));
EOF
