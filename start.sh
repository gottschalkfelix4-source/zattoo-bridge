#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js 22 oder neuer wird benötigt: https://nodejs.org/" >&2
  exit 1
fi

node_major="$(node -p "process.versions.node.split('.')[0]")"
if [ "$node_major" -lt 22 ]; then
  echo "Node.js 22 oder neuer wird benötigt (gefunden: $(node --version))." >&2
  exit 1
fi

if ! command -v ffmpeg >/dev/null 2>&1; then
  echo "Hinweis: FFmpeg wurde nicht im PATH gefunden. Sender lassen sich erst nach Installation oder korrektem FFmpeg-Pfad in den Einstellungen abspielen." >&2
fi

if [ ! -d node_modules ]; then
  echo "Installiere Abhängigkeiten ..."
  npm install --no-audit --no-fund
fi

echo "Baue Anwendung ..."
npm run build

if [ ! -f .env ]; then
  cp .env.example .env
fi

if [ "${1:-}" = "--demo" ]; then
  export TVPROXY_SOURCE=demo
  echo "Starte Zattoo Bridge im Demo-Modus. Öffne danach http://localhost:<PORT> (Standard: 8300; PORT ggf. in .env oder der Umgebung)."
else
  echo "Starte Zattoo Bridge. Öffne danach http://localhost:<PORT> (Standard: 8300; PORT ggf. in .env oder der Umgebung)."
fi

exec npm start
