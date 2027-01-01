#!/bin/sh
set -eu

export HOME=/home/node
export DSH_HOME=/home/node/.dsh
mkdir -p /home/node/workspace
cd /home/node/workspace

if [ ! -d "$DSH_HOME/profiles/web/node_modules/@haitang/dsh-memory" ]; then
  dsh plugin --profile web add "@haitang/dsh-memory@0.6.2"
fi

BIND_IP="$(hostname -i | awk '{print $1}')"
PORT="${PORT:-3080}"
if [ -z "$BIND_IP" ]; then
  echo "Could not determine container bind IP" >&2
  exit 1
fi

if [ -n "${RAILWAY_PUBLIC_DOMAIN:-}" ]; then
  exec dsh --profile web --no-open --host "$BIND_IP" --port "$PORT" \
    --public-url "https://${RAILWAY_PUBLIC_DOMAIN}/" \
    --trusted-host "${RAILWAY_PUBLIC_DOMAIN}"
fi

exec dsh --profile web --no-open --host "$BIND_IP" --port "$PORT"
