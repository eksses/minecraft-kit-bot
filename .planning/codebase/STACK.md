# Current technology stack

**Reviewed:** 2026-12-06. The maintained dependency overview is [`docs/TECH_STACK.md`](../../docs/TECH_STACK.md).

- **Runtime:** Node.js 22.12+ and JavaScript ES modules; Node.js 26.14.0 is verified on Linux x64.
- **Backend:** Hono, `@hono/node-server`, and `ws` for REST, static assets, and realtime.
- **Frontend:** React 18, React Router, Vite, Tailwind CSS v4, Lucide icons, and a PWA service worker.
- **Persistence:** SQLite through `better-sqlite3` and Drizzle ORM; startup migrations are maintained in `backend/src/db/index.js`.
- **Game automation:** Mineflayer and pathfinding packages, managed through worker threads.
- **Authentication:** HTTP-only session cookie, bcrypt hashes for user-created accounts, and role/ownership checks.
- **Tests/build:** Node's built-in test runner and Vite production build.

There is no active Express/EJS frontend, no separate WebSocket port, and no configured TypeScript or frontend ESLint build.