# Architecture

MinecraftKit is a single-process Node.js application with a React/Vite frontend, a Hono HTTP API, selectable SQLite/PostgreSQL (including Neon)/MongoDB persistence, Mineflayer worker threads, and an authenticated WebSocket server. The API and WebSocket endpoint share one listener. Development uses Vite proxies for `/api` and `/ws`; the production backend serves the built frontend from `frontend/dist`.

## Source layout

```text
backend/src/
  app.js                         Hono app factory, middleware, route mounts, SPA fallback
  index.js                       Database, configuration, services, HTTP/WebSocket startup
  config/environment.js           Process and .env configuration snapshots
  db/                             SQLite, PostgreSQL, and MongoDB persistence adapters
  middleware/                     Session, role checks, rate limits, response headers
  routes/                          Auth, management, storage scans, and plugin APIs
  security/                        Credential encryption and recovery support
  services/                        Bot lifecycle, delivery, groups, plugins, realtime
  workers/bot-worker.js            Mineflayer worker-thread entry point

frontend/src/
  app/                             Route definitions, canonical paths, and redirects
  components/layout/               Shared desktop/mobile navigation and shell
  components/ui/                   Reusable controls and status components
  features/                        Pages organized by product area
  hooks/                           Shared React hooks
  services/apiClient.js            Central HTTP and WebSocket client
  context/                         Authentication and plugin UI state
  utils/                           Shared frontend helpers

frontend/public/                   Manifest, icons, and custom service worker
docs/                              Maintainer, configuration, API, and integration guides
```

## Runtime startup

`backend/src/index.js` performs startup in this order:

1. Initialize the selected database: SQLite keeps its established startup migrations, PostgreSQL/Neon creates tables and indexes, and MongoDB connects and creates collections/indexes. Encrypt any legacy plaintext bot credentials.
2. Load non-secret persisted settings and validate required bootstrap dashboard credentials.
3. Start the bot-group task coordinator.
4. Load plugins before creating the Hono app so plugin routes can be mounted.
5. Start the HTTP server and attach WebSocket handling at `/ws`.

The production fallback rewrites clean browser paths to `index.html` but leaves `/api` and `/ws` paths intact. Vercel can host the frontend as a static site from the `frontend` project root; the long-running backend, workers, WebSockets, and persistent database still need a separate host.

## Request and data flow

```text
React feature page
   ├── HTTP /api/management/... ──> Hono route ──> service ──> selected database / bot lifecycle
   └── WebSocket /ws ─────────────> authenticated realtime subscriptions

Bot lifecycle manager ──> worker thread ──> Mineflayer connection
Task coordinator ───────> delivery queue ──> eligible bot ──> worker action
```

- Routes validate inputs, authenticate and authorize the request, enforce resource ownership, call services, and shape responses.
- Services hold business rules and coordinate database changes, bot instances, task execution, and plugins.
- Bot connections run in worker threads managed by `botLifecycleManager`; routes should not create workers directly.
- WebSocket subscriptions authenticate from the session cookie and verify resource ownership before subscribing.
- The frontend uses `frontend/src/services/apiClient.js`; feature pages should not construct ad hoc API URLs or duplicate session handling.

## Persistence and migrations

`DB_TYPE` selects SQLite (default), PostgreSQL/Neon, or MongoDB in `backend/src/db/index.js`. SQLite and PostgreSQL use Drizzle schemas; MongoDB uses a compatibility adapter for the application's query patterns, indexes, and delete relationships. SQLite keeps its established startup migrations. PostgreSQL/Neon creates tables and indexes during initialization, while MongoDB connects and creates collections/indexes. There is no separate migration runner in the current scripts.

For schema changes:

1. Update the canonical schema and the PostgreSQL/MongoDB adapter mappings as needed.
2. Add an idempotent initializer/migration for every supported dialect without changing the existing SQLite data path.
3. Test initialization against a temporary `DATABASE_PATH` for SQLite and use offline schema/adapter tests for the external dialects.
4. Back up the selected database and the matching credential key before deploying.

Selecting a different backend creates a separate store; current startup does not import SQLite data into PostgreSQL or MongoDB. The physical SQLite/PostgreSQL/MongoDB schema retains historical identifiers such as `swarms`, `swarm_memory`, and `swarm_id`. New JavaScript, UI, route, and service code uses **bot group** and `groupId`. Set `DB_TYPE` explicitly; `DATABASE_URL` alone leaves the default SQLite adapter selected. No live Postgres/Neon or MongoDB connection has been validated by these offline tests.

## Canonical naming and compatibility

- New browser paths include `/dashboard`, `/bots`, `/groups`, `/tasks`, `/deliveries`, and `/storage`.
- New management API calls use `/api/management`; bot-group resources use `/groups`.
- Bot-specific storage scan routes are mounted at `/api/storage`; `/api/chests` remains an API compatibility alias.
- `/api/fleet`, `/api/management/swarms`, and old browser `/fleet/...` paths remain available as compatibility aliases.
- Bot and task responses expose `groupId` and retain `swarmId` for old clients; the dashboard retains the `swarms.total` response key.
- New realtime clients use `subscribe_group`, `unsubscribe_group`, and `group:task_*`. The server still accepts the old `subscribe_swarm` / `unsubscribe_swarm` messages and emits `swarm:task_*` aliases for deployed clients.

Keep compatibility behavior covered by tests. Do not rename persisted tables/columns or remove route and wire aliases without a migration plan.

## Frontend boundaries

- `frontend/src/app/` owns route definitions, path helpers, and redirects.
- `frontend/src/features/<area>/` owns page-level behavior for authentication, bots, dashboard, deliveries, groups, inventory, plugins, servers, settings, and tasks.
- `frontend/src/components/layout/` owns the application shell and responsive navigation.
- `frontend/src/components/ui/` owns shared controls and status presentation.
- `frontend/src/services/apiClient.js` owns API endpoints, request options, and realtime protocol details.

Keep pages focused on composing UI and feature actions. Move behavior to a service, hook, or shared component when it has more than one real caller.

## Security and operational limits

- Bot authentication passwords are encrypted at rest with AES-256-GCM. The random 32-byte key is stored separately (by default at `data/mcdb.db.key`, including when an external database is selected), with owner-only permissions where supported. Back up the database and its key together; decryption fails closed if the key is missing or invalid.
- User password hashes use bcrypt. The bootstrap administrator password comes from `UI_PASSWORD`; production startup validates it.
- Sessions are stored in an in-process map. A process restart invalidates sessions, and multiple backend instances do not share session state.
- The login rate limiter is in-memory and should not be treated as a distributed limiter.
- Plugin code runs in the application process and must be reviewed and treated as executable code.
- SQLite, PostgreSQL/Neon, and MongoDB persistence adapters are implemented, but sessions, rate limits, bot workers, task coordination, and realtime remain process-local. A hosted database alone does not make horizontal deployment safe; shared session/rate-limit state and realtime/task coordination are still required.
