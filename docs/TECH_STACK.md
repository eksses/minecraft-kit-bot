# Technology stack

| Area | Technology | Role in the application |
|---|---|---|
| Runtime | Node.js 22.12+ (Node.js 26.14.0 tested on Linux x64) | Backend, worker threads, and Vite build tooling |
| HTTP API | Hono with `@hono/node-server` | REST routes and production static frontend serving |
| Frontend | React 18, React Router, Vite | Responsive single-page dashboard and PWA assets |
| Styling | Tailwind CSS v4 plugin and project CSS tokens | Layout, components, theme, and responsive styles |
| Data | SQLite, `better-sqlite3`, Drizzle ORM | Local persistence and query/schema layer |
| Minecraft | Mineflayer and pathfinder packages | Bot connections, navigation, inventory, and world interactions |
| Realtime | `ws` | Authenticated bot, scan, group, and task updates at `/ws` |
| Authentication | HTTP-only session cookie, bcrypt password hashes | Dashboard login and role-based access |
| Secret storage | AES-256-GCM and a separate local key file | Bot credential encryption at rest |

## Architectural guidelines

- Keep the application as a JavaScript React SPA and Node.js backend.
- Put database schema definitions in `backend/src/db/schema.js`; update the startup initializer when adding a schema migration.
- Put reusable business logic in backend services, not in route handlers.
- Keep bot connections isolated in worker threads managed through `botLifecycleManager`.
- Use the shared API client, feature folders, navigation configuration, and UI components on the frontend.
- Treat `/api/fleet`, `/swarms`, `swarmId`, and legacy `swarm:*` realtime messages as compatibility identifiers. New application-facing names should use `management`, `group`, and `groupId`.

## Runtime, database, and deployment notes

The declared engine range is Node.js `>=22.12.0`; the Vite 8 toolchain, test suite, and production frontend build have been checked with Node.js 26.14.0 on Linux x64. Native SQLite loading should be retested when changing Node versions, operating systems, or dependency versions.

SQLite is the only database adapter implemented. PostgreSQL/Neon, MySQL, and MongoDB need separate adapters and migrations; `DATABASE_URL` does not enable them. Vercel can serve the frontend as static assets from the `frontend` root, but the persistent Node API, WebSocket service, and Mineflayer workers need a separate long-running host.

Bot authentication passwords are encrypted at rest, but the encryption key is stored separately from the database. Back up the key and database together. Session state remains process-local, so this design is single-instance oriented. See [Architecture](ARCHITECTURE.md) and [Configuration](CONFIGURATION.md) before choosing a production deployment.