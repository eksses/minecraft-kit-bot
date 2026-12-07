# Current architecture notes

**Reviewed:** 2026-12-06. The former Express/EJS and JSON-file architecture snapshot is obsolete. The maintained guide is [`docs/ARCHITECTURE.md`](../../docs/ARCHITECTURE.md).

MinecraftKit is a single-process Node.js application. Hono serves authenticated REST endpoints and the built React PWA; a WebSocket server shares the same HTTP listener at `/ws`. Drizzle accesses a local SQLite database. Mineflayer bot connections and storage scans run in worker threads managed by backend services.

```text
React feature pages ── HTTP /api/management ──> Hono routes ──> services ──> SQLite
        │                                               └────> bot lifecycle ──> workers
        └──────────── WebSocket /ws ────────────────────────> realtime service
```

The backend starts the database, loads settings and plugins, starts the bot-group task coordinator, mounts routes, and serves the app. In development Vite proxies `/api` and `/ws` to the backend. See the architecture and configuration guides for the current boundaries and deployment details.

Canonical product terminology is **management** and **bot groups**. `/api/fleet`, `/swarms`, `swarmId`, and the existing `swarm:*` WebSocket protocol are retained for compatibility with deployed clients and SQLite data; do not remove them without an explicit migration.