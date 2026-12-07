# Current testing workflow

**Reviewed:** 2026-12-06. This replaces the old note that no test suite existed.

## Supported checks

From the repository root:

```sh
npm test
npm run build
git diff --check
```

`npm test` runs Node's built-in test runner (`node --test`). Backend tests are colocated with modules as `*.test.js`; coverage includes schema/database initialization, authentication, storage scanning, delivery logic, realtime ownership, and group coordination. Some tests use a temporary SQLite database; new database-backed tests should set `DATABASE_PATH` to a temporary location and clean it up.

The frontend has a production build check through Vite. There is no configured browser end-to-end runner, coverage threshold, or supported frontend lint script at this time.

## Test design guidance

- Prefer tests that do not connect to a live Minecraft server. Stub bot/worker boundaries for unit tests.
- Test routes through the Hono app factory with authenticated requests when practical.
- Cover both canonical endpoints and compatibility aliases when changing route mounts or protocol behavior.
- For persistent changes, test new database initialization and initialization from an existing schema where relevant.
- Do not use the checked-in or default user database as a fixture; use a temporary path.