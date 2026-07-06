#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────────────
# FaciliPro — Start Script
# Usage:
#   ./start.sh           # starts both frontend (dev) and backend
#   ./start.sh backend   # starts backend only
#   ./start.sh frontend  # starts frontend only
# ─────────────────────────────────────────────────────────────────────────────
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BACKEND_DIR="$SCRIPT_DIR/backend"
FRONTEND_DIR="$SCRIPT_DIR/frontend"

# ── Load DATABASE_URL from backend/.env if not set ───────────────────────────
if [[ -z "${DATABASE_URL:-}" && -f "$BACKEND_DIR/.env" ]]; then
  DATABASE_URL=$(grep -E "^DATABASE_URL=" "$BACKEND_DIR/.env" | cut -d'=' -f2-)
  DATABASE_URL="${DATABASE_URL#\"}"
  DATABASE_URL="${DATABASE_URL%\"}"
  DATABASE_URL="${DATABASE_URL#\'}"
  DATABASE_URL="${DATABASE_URL%\'}"
  export DATABASE_URL
fi

# ── Guard: DATABASE_URL must be set ──────────────────────────────────────────
if [[ -z "${DATABASE_URL:-}" ]]; then
  echo "❌  ERROR: DATABASE_URL environment variable is not set."
  echo "    Export it before running this script:"
  echo "    export DATABASE_URL=postgresql://user:pass@host:5432/facilipro"
  exit 1
fi

# ── Guard: node_modules must exist ───────────────────────────────────────────
if [[ ! -d "$BACKEND_DIR/node_modules" ]]; then
  echo "⚙️   Installing backend dependencies…"
  (cd "$BACKEND_DIR" && npm install)
fi

if [[ ! -d "$FRONTEND_DIR/node_modules" ]]; then
  echo "⚙️   Installing frontend dependencies…"
  (cd "$FRONTEND_DIR" && npm install)
fi

start_backend() {
  echo "🚀  Starting backend on port ${PORT:-5000}…"
  (cd "$BACKEND_DIR" && npm run dev)
}

start_frontend() {
  echo "🌐  Starting frontend dev server…"
  (cd "$FRONTEND_DIR" && npm run dev)
}

MODE="${1:-both}"

case "$MODE" in
  backend)
    start_backend
    ;;
  frontend)
    start_frontend
    ;;
  both|"")
    start_backend &
    BACKEND_PID=$!
    start_frontend &
    FRONTEND_PID=$!

    # Forward SIGINT/SIGTERM to child processes
    trap "kill $BACKEND_PID $FRONTEND_PID 2>/dev/null; exit 0" SIGINT SIGTERM

    wait $BACKEND_PID $FRONTEND_PID
    ;;
  *)
    echo "Usage: $0 [backend|frontend|both]"
    exit 1
    ;;
esac
