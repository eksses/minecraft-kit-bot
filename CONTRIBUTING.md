# Contributing

Thanks for helping improve MinecraftKit. This guide describes the current development workflow and conventions.

## Set up a development environment

Requirements: Node.js 22.12 or newer and npm.

```bash
git clone https://github.com/eksses/minecraft-kit-bot.git
cd minecraft-kit-bot
npm run install:all
cp .env.example .env
```

Set a unique `UI_PASSWORD` in `.env`, then run:

```bash
npm run dev
```

The dashboard is served by Vite at `http://localhost:5173`; the backend defaults to port `8081`.

## Make a change

- Keep HTTP validation and authorization in route handlers, reusable business logic in services, and worker lifecycle control in `botLifecycleManager`.
- Scope every user-owned resource read and write to the authenticated user. Require the appropriate role for mutations.
- Put new frontend pages under `frontend/src/features/<area>/`. Use the canonical route helpers in `frontend/src/app/paths.js` and shared API client in `frontend/src/services/apiClient.js`.
- Prefer clear product names such as `group` and `groupId`. Existing routes, database columns, and WebSocket messages may use legacy `fleet` or `swarm` identifiers; preserve them as compatibility aliases unless a migration is planned and tested.
- Keep shared components in `frontend/src/components/` only when they serve multiple areas.
- Add tests for changed behavior. Use a temporary `DATABASE_PATH` in database-backed tests and do not require a live Minecraft server for unit tests.
- Do not commit `.env`, database files, credentials, user data, build output, or dependency directories.

## Verify before opening a pull request

From the repository root:

```bash
npm test
npm run build
npm audit --audit-level=high
npm --prefix frontend audit --audit-level=high
git diff --check
```

For frontend behavior, also run `npm run dev`, check the affected flow in a browser, and verify mobile and desktop layouts. For bot behavior, perform a manual check using a test account and a non-production Minecraft server.

## Pull request checklist

- [ ] The change has a clear, focused scope.
- [ ] Tests cover new or changed behavior.
- [ ] `npm test`, `npm run build`, and `git diff --check` pass.
- [ ] API, route, event, and database compatibility has been considered.
- [ ] Documentation and `.env.example` are updated when behavior or configuration changes.
- [ ] No credentials or user data are included.

## Reporting issues

Include the Node.js version, operating system, relevant sanitized logs, exact reproduction steps, and expected behavior. Remove passwords, session cookies, player data, server access details, and private IP addresses before sharing logs.
