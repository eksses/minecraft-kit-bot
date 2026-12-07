#!/usr/bin/env bash

# Thin convenience wrapper around the supported npm scripts.
set -euo pipefail

PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$PROJECT_ROOT"

require_node_22() {
  if ! command -v node >/dev/null 2>&1 || ! command -v npm >/dev/null 2>&1; then
    echo "Node.js 22.12+ and npm are required. See README.md for setup." >&2
    exit 1
  fi

  local version
  version="$(node -p 'process.versions.node')"
  if ! node -e 'const [major, minor] = process.argv[1].split(".").map(Number); process.exit(major > 22 || (major === 22 && minor >= 12) ? 0 : 1)' "$version"; then
    echo "Node.js 22.12 or newer is required (found v${version})." >&2
    exit 1
  fi
}

require_env_file() {
  if [[ ! -f "$PROJECT_ROOT/.env" ]]; then
    echo "Missing .env. Copy .env.example to .env and set UI_PASSWORD first." >&2
    exit 1
  fi
}

show_help() {
  cat <<'HELP'
MinecraftKit development and runtime shortcuts

Usage: ./start.sh <command>

Commands:
  install       Install root and frontend dependencies
  dev           Run backend and frontend in development mode
  prod          Build the frontend and start the production backend
  backend       Start the backend only (serves the production build)
  backend-dev   Start the backend in watch mode
  frontend      Start the Vite development server only
  help          Show this help

The npm scripts are canonical; this wrapper adds basic environment checks.
HELP
}

command="${1:-help}"
case "$command" in
  install)
    require_node_22
    npm run install:all
    ;;
  dev)
    require_node_22
    require_env_file
    npm run dev
    ;;
  prod)
    require_node_22
    require_env_file
    npm run build
    NODE_ENV=production npm start
    ;;
  backend)
    require_node_22
    require_env_file
    npm start
    ;;
  backend-dev)
    require_node_22
    require_env_file
    npm run dev:backend
    ;;
  frontend)
    require_node_22
    npm --prefix frontend run dev -- --host 0.0.0.0
    ;;
  help|-h|--help)
    show_help
    ;;
  *)
    echo "Unknown command: $command" >&2
    show_help >&2
    exit 2
    ;;
esac
