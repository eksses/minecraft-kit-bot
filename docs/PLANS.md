# Architecture notes and future options

This file records implemented constraints and options for later, separately scoped work. It is not a committed roadmap; confirm current issues, tests, and operational requirements before starting an item.

## Current choices

### Node.js and frontend tooling

The repository requires Node.js 22.12 or newer because Vite 8 is part of the production build. Node.js 26.14.0 has been checked on Linux x64 with the project test suite and frontend build. Re-run these checks for other operating systems and when changing native dependencies such as `better-sqlite3`.

### Persistence adapters and Drizzle

SQLite remains the default adapter and uses its existing schema and safe startup migrations. PostgreSQL/Neon and MongoDB adapters are also selectable through `DB_TYPE`; PostgreSQL uses a dialect-specific Drizzle schema and startup DDL, while MongoDB uses a compatibility query adapter, indexes, and relationship-aware deletes. External adapters are covered by offline tests, not live service tests. Switching stores does not automatically migrate SQLite data. The app remains single-process oriented; changing only the database will not make sessions, task execution, bot workers, or realtime events multi-instance safe.

### Bot connections and delivery coordination

Each bot connection runs in a worker thread managed by `botLifecycleManager`. Bot-group task coordination and delivery state live in backend services. Worker threads reduce event-loop blocking and isolate lifecycle errors, but they are not a security sandbox for untrusted code.

### Sessions, credentials, and realtime

Dashboard sessions use an HTTP-only cookie and an in-process session map. Bot authentication credentials use AES-256-GCM with a separate local key file. Back up that key with its matching database; missing keys fail closed. WebSocket connections authenticate from the session cookie and verify resource ownership before subscribing. The current session store and realtime server are single-instance only.

### Naming and compatibility

New product and service code uses `management`, `bot group`, and `groupId`. Existing API prefixes, persisted SQLite identifiers, and wire formats retain `/api/fleet`, `/swarms`, `swarmId`, and `swarm:*` aliases during migration. The server currently emits both group and swarm task event families; do not remove the legacy family until a versioned migration is planned and tested.

## Database support assessment

| Target | Current support | Remaining validation / operations |
|---|---|---|
| SQLite | Implemented and default | Keep the database on persistent local storage; test migrations and backups. Not a shared database for multiple app instances. |
| PostgreSQL / Neon | Implemented with a Drizzle schema, startup table/index initialization, pool lifecycle, and offline schema/query tests | Exercise live TLS/network/authentication, existing-schema upgrades, task concurrency, and backup/restore against the target provider before production. |
| MongoDB | Implemented with a compatibility adapter, collection/index initialization, delete relationships, and offline fake-database tests | Exercise live Atlas/replica-set and standalone behavior, indexes, task concurrency, and backup/restore before production. |
| MySQL | Not implemented | Add a MySQL Drizzle schema/adapter, dialect-specific migrations, and integration tests for constraints, transactions, and task locking. |

Set `DB_TYPE` explicitly; `DATABASE_URL` alone leaves the default SQLite adapter selected. Changing `DB_TYPE` chooses a separate store and does not automatically import or migrate SQLite data.

## Vercel hosting assessment

`frontend/vercel.json` supports hosting the Vite frontend as a static site when the Vercel project root is `frontend`. Set `VITE_API_BASE_URL` at build time to an HTTPS backend origin, configure backend `CORS_ORIGINS`, and use same-site custom domains for the frontend and API so cookie authentication works. The backend itself is a long-running Node service with WebSockets, Mineflayer worker threads, and persistent storage; this repository does not provide a Vercel serverless backend adapter or database/session topology. No deployment has been attempted.

## Potential follow-up work

- Design key rotation and a restore drill that includes database, credential key, and session recovery expectations.
- Move sessions and rate-limit state to shared durable storage before supporting multiple backend instances.
- Add a formal migration runner if startup migrations become hard to review or deploy safely.
- Add browser end-to-end tests for login, bot management, storage scans, realtime updates, and delivery scheduling.
- Version the realtime protocol before considering removal of `swarm:*` message aliases.
- Add deployment monitoring and an automated SQLite backup/restore check.
