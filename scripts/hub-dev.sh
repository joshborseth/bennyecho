#!/bin/bash
# Runs the hub from this checkout on Josh's dev box, for trying things out, and connects the page on this Mac to it.
# It is not a service: it stops when that machine restarts. Everything it uses is in ~/benny-dev/hub there.
# BENNY_BOX says where that is: export BENNY_BOX=user@host
#   scripts/hub-dev.sh            copy, restart, connect
#   scripts/hub-dev.sh key FILE   store the Anthropic API key in FILE there, then the same
#   scripts/hub-dev.sh logs | stop
set -euo pipefail
cd "$(dirname "$0")/.."
box=${BENNY_BOX:?Set BENNY_BOX to user@host of the machine that runs the hub.}
there() { ssh -o BatchMode=yes "$box" "$@"; }
case ${1:-} in
  logs) exec ssh "$box" 'tail -n 40 -f ~/benny-dev/hub/hub.log' ;;
  stop) there 'cd ~/benny-dev/hub && [ -f hub.pid ] && kill "$(cat hub.pid)" && rm hub.pid'; exit ;;
  key) { printf 'ANTHROPIC_API_KEY='; tr -d '[:space:]' < "$2"; echo; } | there 'umask 077; mkdir -p ~/benny-dev/hub; cat > ~/benny-dev/hub/key' ;;
esac
rsync -a --delete --exclude node_modules --exclude '.env*' --include '/apps/' --include '/apps/hub/***' --include '/apps/face/' --include '/apps/face/package.json' \
  --include '/packages/***' --include '/package.json' --include '/bun.lock' --exclude '*' ./ "$box:benny-dev/hub/src/"
there 'bash -s' <<'BOX'
set -euo pipefail
umask 077
cd ~/benny-dev/hub
(cd src && bun install --silent)
if [ ! -f env ]; then
  printf 'BENNY_DEVICES=browser:%s,echo:%s\nBENNY_HOST=127.0.0.1\nBENNY_PORT=5210\nBENNY_DATA_DIR=%s\nBENNY_VOICE_URL=http://127.0.0.1:5211\n' \
    "$(openssl rand -hex 32)" "$(openssl rand -hex 32)" "$PWD/data" > env
fi
if [ -f hub.pid ]; then kill "$(cat hub.pid)" 2>/dev/null || true; sleep 1; fi
set -a; . ./env; if [ -f key ]; then . ./key; fi; set +a
cd src/apps/hub
nohup bun src/index.ts >> ../../../hub.log 2>&1 < /dev/null &
echo $! > ../../../hub.pid
sleep 2
curl -sf http://127.0.0.1:5210/health || { tail -5 ../../../hub.log; exit 1; }
echo
BOX
# The page in development reads these (src/device.ts). Never part of a build.
umask 077
token=$(there 'sed -n "s/^BENNY_DEVICES=browser:\([0-9a-f]*\).*/\1/p" ~/benny-dev/hub/env')
printf 'VITE_HUB=ws://127.0.0.1:5210\nVITE_TOKEN=%s\n' "$token" > apps/face/.env.development.local
if ! curl -s -m 3 -o /dev/null http://127.0.0.1:5210/health; then
  nohup ssh -N -o BatchMode=yes -o ExitOnForwardFailure=yes -o ServerAliveInterval=30 -L 5210:127.0.0.1:5210 "$box" > /dev/null 2>&1 &
  sleep 2
fi
curl -sf -m 4 -o /dev/null http://127.0.0.1:5210/health && echo "Connected. Open http://127.0.0.1:5199"
