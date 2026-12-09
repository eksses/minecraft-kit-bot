# MinecraftKit

MinecraftKit is a self-hosted control panel and service for running Minecraft Java Edition bots with Mineflayer. It brings bot and server management, storage scanning, kit deliveries, task scheduling, and live status into one web application.

## What it does

- Manage Minecraft servers and bot accounts; start, stop, inspect, and send commands to bots.
- Group bots and queue delivery tasks, with nearest, least-busy, and round-robin task assignment.
- Scan and manage storage locations, with player roles, limits, and cooldowns.
- Follow bot and task activity over an authenticated WebSocket connection.
- Manage users and roles, and extend the application through its plugin system; plugin mutations are administrator-only.
- Optionally sign in or link an account with Microsoft Entra, while keeping password login available.
- Review privacy-minimized action analytics and a coarse click heatmap (administrators only).
- Choose a persistent light or dark theme, and use the responsive web dashboard as an installable PWA.

## How the application is organized

The backend owns authentication, persistence, bot lifecycles, task coordination, and plugin loading. Each bot runs in a worker thread. The React frontend talks to the backend through one API client and subscribes to live updates through `/ws`.

```text
backend/src/
  app.js                    Hono app factory, middleware, and route mounts
  index.js                  Database, services, HTTP server, and WebSocket startup
  db/                       SQLite, PostgreSQL/Neon, and MongoDB persistence adapters
  middleware/               Session and role checks
  routes/                   Authentication, analytics, management, storage scans, plugins
  services/                 Bot lifecycle, delivery, group coordination, realtime
  workers/                  Isolated Mineflayer and scanner workers

frontend/src/
  app/                      Route definitions and canonical paths
  components/layout/        Shared desktop and mobile navigation
  components/ui/            Reusable controls and status components
  features/                 Pages grouped by product area, including analytics
  hooks/                    Shared React hooks
  services/apiClient.js     HTTP and WebSocket clients
  context/                  Authentication, theme, and plugin UI state

docs/                       Architecture, configuration, API, and integration guides
```

The current UI and API use **bot group** and **management** terminology. Older clients and existing SQLite data still use names such as `/api/fleet`, `/swarms`, `swarmId`, and the `swarms` table. Those names remain as compatibility aliases; use the canonical names for new frontend and backend work. See [API compatibility](#api-and-route-compatibility).

## Requirements

- Node.js **22.12 or newer**. Node.js 26.14.0 has been exercised with the test suite and production frontend build on Linux x64; rerun CI when changing runtime or native dependencies.
- npm.
- A Minecraft Java Edition server and bot account for live bot testing. Unit tests do not connect to a game server.

## Quick start

```bash
git clone https://github.com/eksses/minecraft-kit-bot.git
cd minecraft-kit-bot
npm run install:all
cp .env.example .env
```

Edit `.env` before starting:

1. Replace `UI_PASSWORD` with a unique, long password. `UI_USER` is the bootstrap administrator username.
2. Set Minecraft account defaults if you use the shared bot adapter. Bot records can also be configured individually in the dashboard.
3. Set `CORS_ORIGINS` if your browser dashboard will run on a different origin from the API.

Start the backend and frontend together:

```bash
npm run dev
```

`./start.sh dev` is an optional wrapper that checks the supported Node.js version and `.env`, then delegates to the same npm scripts. `./install.sh` is a non-root convenience installer: it creates `.env` from the example if needed and installs locked dependencies. It does not install Node.js or configure system services.

Open <http://localhost:5173> and sign in using `UI_USER` and `UI_PASSWORD`. The Vite development server proxies `/api` and `/ws` to the backend on port `8081`. The backend health endpoint is <http://localhost:8081/api/health>.

Do not expose the example credentials or the development server to the public internet.

## Configuration

`.env.example` documents the supported environment values. Important settings:

| Variable | Purpose | Default in example |
|---|---|---|
| `IP`, `PORT`, `VERSION` | Default Minecraft server connection settings | `6b6t.org`, `25565`, `1.17` |
| `BOTNAME`, `PASSWORD` | Credentials for the legacy shared bot adapter; treat `PASSWORD` as a secret | Placeholder values |
| `HOST` | Backend bind address | `0.0.0.0` |
| `SERVER_PORT` | Port for the REST API, static frontend, and WebSocket | `8081` |
| `UI_USER`, `UI_PASSWORD` | Bootstrap administrator login | `admin` and a replace-me password |
| `MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET`, `MICROSOFT_TENANT_ID`, `MICROSOFT_REDIRECT_URI` | Optional Microsoft Entra dashboard sign-in; register `/api/auth/microsoft/callback` exactly | Disabled until fully configured |
| `FRONTEND_URL` | Optional frontend origin when the API and dashboard are on separate origins | Same origin as the API |
| `CORS_ORIGINS` | Comma-separated browser origins permitted for cross-origin API/WebSocket use | Local Vite origins |
| `TRUST_PROXY` | Trust forwarded client-IP/protocol headers only when a trusted reverse proxy overwrites them | `false` |
| `DB_TYPE` (`DATABASE_TYPE` alias) | Persistence adapter: `sqlite` (default), `postgres`/`neon`, or `mongodb`/`mongo` | `sqlite` |
| `DATABASE_PATH` | SQLite file path (used only for SQLite) | `data/mcdb.db` |
| `NEON_DATABASE_URL` / `DATABASE_URL` | PostgreSQL/Neon connection string when `DB_TYPE=postgres` | — |
| `MONGODB_URI` / `DATABASE_URL` | MongoDB connection string when `DB_TYPE=mongodb` | — |
| `MONGODB_DATABASE` | Optional MongoDB database name; otherwise the URI database is used | From URI |
| `PGSSLMODE`, `PGPOOL_MAX` | Optional PostgreSQL TLS setting and pool size | TLS is automatic for Neon; pool size `10` |
| `MONGODB_MAX_POOL_SIZE` | Optional MongoDB connection pool size | `10` |
| `CREDENTIAL_KEY_PATH` | Optional path for the AES-GCM bot-credential encryption key | `data/mcdb.db.key` by default |

The backend loads `.env` at startup. If you change `SERVER_PORT` while developing, update the `/api` and `/ws` proxy targets in `frontend/vite.config.js` as well. In production, the built frontend and backend API share one listener.

## Development workflow

Useful root commands:

| Command | Description |
|---|---|
| `npm run dev` | Run the backend in watch mode and the Vite frontend together |
| `npm run dev:backend` | Run only the backend in watch mode |
| `npm run dev:frontend` | Run only the Vite frontend |
| `npm test` | Run the Node.js test suite (`node --test`) |
| `npm run build` | Build the production frontend into `frontend/dist` |
| `npm start` | Start the production backend and serve the built frontend |

A typical change should follow the ownership of the behavior:

1. Put persistence and business rules in `backend/src/services/`; keep route handlers focused on HTTP validation, authentication, authorization, and responses.
2. For schema changes, update `backend/src/db/schema.js`, add an idempotent migration in `backend/src/db/index.js`, and cover it with a test using a temporary `DATABASE_PATH`.
3. Add or update the route in `backend/src/routes/` and check that every read and write is scoped to the authenticated user's resources.
4. Add frontend calls to `frontend/src/services/apiClient.js`; keep page and interaction logic inside the relevant `frontend/src/features/<area>/` feature.
5. Reuse shared UI from `frontend/src/components/ui/` and keep the desktop and mobile navigation driven by `frontend/src/components/layout/navigationItems.js`.
6. Add or update tests, then run `npm test` and `npm run build` before merging.

For a fast manual check, run `npm run dev`, open the dashboard, verify the affected page at desktop and mobile widths, and check both browser and backend logs. For API-only checks, use `/api/health`; authenticated routes require the session cookie from `/api/auth/login`.

## Production deployment

Build the frontend, then start the backend:

```bash
npm run build
NODE_ENV=production npm start
```

The backend serves the dashboard, REST API, and WebSocket endpoint (`/ws`) from `HOST` and `SERVER_PORT`. Put public deployments behind an HTTPS reverse proxy, forward WebSocket upgrades for `/ws`, and configure a restrictive `CORS_ORIGINS` list when cross-origin access is needed. Keep the backend port private when the proxy is the intended public entry point.

SQLite remains the default adapter and continues using `data/mcdb.db`; enabling PostgreSQL/Neon or MongoDB does not change or overwrite that SQLite store. This checkout tracks an existing database snapshot and its WAL sidecars; keep production data outside the repository and do not overwrite or commit real user data. Back up the SQLite database and its matching credential key together, then test restores. SQLite is opened in WAL mode: stop the backend before copying the database file and sidecars, or use SQLite's online backup facilities while it is running. The default credential key file is ignored by Git. Changing `DB_TYPE` selects a separate database and does not automatically copy/import rows from SQLite.

## Hosting and database support

- **SQLite:** Supported and remains the default. Existing SQLite files continue through the established startup migrations and keep their current data and behavior.
- **PostgreSQL / Neon:** Supported with a PostgreSQL Drizzle schema, startup table/index initialization, encrypted-credential migration, and a managed connection pool. Set `DB_TYPE=postgres` (or `neon`) plus `NEON_DATABASE_URL` or `DATABASE_URL`.
- **MongoDB:** Supported through a MongoDB persistence adapter with collection/index initialization and relationship handling. Set `DB_TYPE=mongodb` plus `MONGODB_URI` or `DATABASE_URL`; standalone MongoDB deployments fall back to non-transactional operations where MongoDB does not provide transactions.
- **Database switching:** External stores are separate from SQLite; startup does not import/copy existing data. Back up and migrate data deliberately before changing `DB_TYPE`. The adapter tests run offline; verify credentials, TLS/network access, and a backup/restore against the actual database service before production use.
- **MySQL:** Not supported. Do not point `DATABASE_PATH` or `DATABASE_URL` at a MySQL URL.
- **Scaling:** Sessions, rate limits, task coordination, bot workers, and realtime state remain process-local. Choosing a hosted database alone does not make multiple backend instances safe.
- **Vercel:** The React/Vite frontend can be hosted as a static site by setting the Vercel project root to `frontend`; `frontend/vercel.json` contains SPA fallback and static security/cache headers. Set `VITE_API_BASE_URL` at build time to the HTTPS origin of a separately hosted backend. The backend remains a long-running Node service that owns WebSockets, Mineflayer worker threads, and persistent storage; deploying the whole application as Vercel serverless functions is not supported. For cookie auth, use same-site custom domains for the frontend and API, and configure `CORS_ORIGINS` on the backend. No Vercel deployment has been performed.

## Security and operational notes

- Web-dashboard accounts use bcrypt password hashes. The bootstrap administrator password comes from `UI_PASSWORD`; there is no built-in `admin` / `admin` fallback.
- Session records are held in an in-process memory store with a seven-day expiry. A backend restart invalidates active sessions, and multiple backend instances do not share sessions.
- Bot authentication passwords are encrypted at rest with AES-256-GCM. The key is created as a separate owner-only file next to the database by default (`data/mcdb.db.key`); back up and restore it with the matching database. If the key is missing or damaged, decryption fails closed rather than generating a replacement key.
- `UI_PASSWORD`, `.env`, credential-key files, database files, and backups are secrets. Keep them out of source control and restrict file permissions.
- Production session cookies are marked `Secure` when `NODE_ENV=production`. Serve the dashboard over HTTPS in production.
- Install only trusted plugins. Plugin code runs in the application environment and should be reviewed like other executable code.
- Keep `.env`, SQLite databases, Minecraft account credentials, and user data out of source control.

These notes describe current implementation limits, not guarantees of production readiness. Review the security model before exposing the service to untrusted networks.

## API and route compatibility

New management requests use `/api/management`. Bot groups use `/api/management/groups`; bot-specific storage scanning uses `/api/storage/:botId`. The older `/api/fleet` management prefix, `/api/management/swarms` resource paths, and `/api/chests` scan prefix remain available for existing clients. The frontend uses clean page URLs such as `/dashboard`, `/bots`, `/groups`, `/deliveries`, and `/storage`, while old `/fleet/...` and `/chests` page links redirect to their canonical pages.

Legacy database fields such as `swarmId` are returned alongside the clearer `groupId` field where appropriate. Do not rename database tables or remove old route aliases without an explicit migration and a compatibility plan.

## Documentation

- [Architecture](docs/ARCHITECTURE.md) — service boundaries, request flow, and project structure.
- [Configuration](docs/CONFIGURATION.md) — environment settings and startup behavior.
- [API reference](docs/API.md) — HTTP routes, roles, and WebSocket protocol.
- [Integration guide](docs/INTEGRATION.md) — adding features, routes, services, and UI.
- [Documentation index](docs/index.md) — guide directory.
