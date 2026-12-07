#!/usr/bin/env bash
set -euo pipefail

PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$PROJECT_ROOT"

minimum_node="22.12.0"
if ! command -v node >/dev/null 2>&1 || ! command -v npm >/dev/null 2>&1; then
  echo "Node.js ${minimum_node} or newer and npm are required. Install Node.js first." >&2
  exit 1
fi

node_version="$(node -p 'process.versions.node')"
if ! node -e 'const [major, minor, patch] = process.argv[1].split(".").map(Number); process.exit(major > 22 || (major === 22 && (minor > 12 || (minor === 12 && patch >= 0))) ? 0 : 1)' "$node_version"; then
  echo "Node.js ${minimum_node} or newer is required (found v${node_version})." >&2
  exit 1
fi

if [[ ! -f "$PROJECT_ROOT/.env" ]]; then
  cp "$PROJECT_ROOT/.env.example" "$PROJECT_ROOT/.env"
  chmod 600 "$PROJECT_ROOT/.env"
  echo "Created .env from .env.example. Replace the UI_PASSWORD placeholder before starting the application."
else
  echo "Keeping the existing .env file unchanged."
fi

echo "Installing locked root dependencies..."
npm ci
echo "Installing locked frontend dependencies..."
npm --prefix frontend ci

echo "Installation complete. Configure .env, then run ./start.sh dev (or ./start.sh prod)."
