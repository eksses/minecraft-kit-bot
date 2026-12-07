# Current integrations and external boundaries

**Reviewed:** 2026-12-06. This replaces the old Express/JSON-file integrations audit.

## Runtime integrations

- **Minecraft Java servers:** Mineflayer connects through bot worker threads; protocol/server values come from per-bot or server records and optional environment defaults.
- **SQLite:** `better-sqlite3` with Drizzle stores users, servers, bots, storage, tasks, plugin metadata, and settings. The default database file is `data/mcdb.db`.
- **Browser realtime:** The authenticated WebSocket endpoint is `/ws` on the backend's `SERVER_PORT`; it is not a separate listener.
- **Plugin system:** Plugins are loaded by the backend and can register routes and UI metadata. Treat plugin code as executable application code.
- **External plugin repositories:** The plugin store can fetch repository catalogues and plugin packages when the user configures them.

`discord.js` remains in the root dependency list, but the current application does not mount an active Discord integration. Telegram handlers and a generic webhook receiver are not implemented. Do not describe these as available features without implementation and tests.

## Configuration and trust boundaries

The project-root `.env` can define `IP`, `PORT`, `VERSION`, `BOTNAME`, `PASSWORD`, `HOST`, `SERVER_PORT`, `UI_USER`, `UI_PASSWORD`, `CORS_ORIGINS`, and optional `DATABASE_PATH`. The current reference is `.env.example` and [`docs/CONFIGURATION.md`](../../docs/CONFIGURATION.md).

The browser calls the same-origin `/api` and `/ws` paths in development; Vite proxies those paths to the backend. In production the backend serves the built frontend, API, and WebSocket endpoint from one listener. Configure HTTPS and origin allowlists at deployment boundaries.