#!/bin/sh
set -eu
cd "$(dirname "$0")"
docker compose -p cuentapropia -f compose.yaml exec -T db \
  psql -v ON_ERROR_STOP=1 -U cuentapropia -d cuentapropia < scripts/ejemplos.sql
echo 'Datos de ejemplo cargados o ya existentes.'
