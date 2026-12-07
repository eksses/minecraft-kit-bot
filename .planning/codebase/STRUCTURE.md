# Current codebase structure

**Reviewed:** 2026-12-06. This replaces the July 2026 Express/EJS layout snapshot; use [`docs/ARCHITECTURE.md`](../../docs/ARCHITECTURE.md) as the maintained architecture guide.

```text
backend/src/
  app.js                 Hono app factory, middleware, HTTP routes, static assets
  index.js               Database/service initialization and HTTP/WebSocket startup
  db/                    Drizzle schema, SQLite connection, additive startup migrations
  middleware/            Session and role checks
  routes/                Auth, management, storage scanning, plugin endpoints
  services/              Bot lifecycle, group coordination, delivery, realtime, plugins
  workers/               Mineflayer and storage-scan worker threads

frontend/src/
  app/                   React routes, canonical path constants, aliases
  components/layout/     Shared desktop/mobile shell and navigation
  components/ui/         Reusable controls and presentation
  features/              Pages organized by product area
  hooks/                 Shared React hooks
  services/apiClient.js  HTTP and WebSocket clients
  context/               Authentication and plugin UI state
  utils/                 Frontend helpers

docs/                    Maintained user and developer guides
.planning/                Historical plans and current agent notes
```

`.env`, SQLite files, build output, and dependency directories are local/generated data. Do not document or commit them as application source. New frontend pages belong under `frontend/src/features/<area>/`; new HTTP endpoints belong in the matching `backend/src/routes/` module, with reusable behavior in `backend/src/services/`.