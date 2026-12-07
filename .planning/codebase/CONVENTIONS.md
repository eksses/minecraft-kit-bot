# Current coding conventions

**Reviewed:** 2026-12-06. This replaces the old CommonJS/Express/EJS conventions snapshot.

## Modules and naming

- Use JavaScript ES modules (`"type": "module"`); runtime files use `.js` and React components use `.jsx`.
- Use kebab-case for backend module filenames, camelCase for variables/functions, and PascalCase for React component filenames and names.
- Use `management`, `bot group`, and `groupId` for new application-facing names. Preserve old fleet/swarm identifiers only where they are persisted or part of public compatibility routes/protocols.
- Prefer the existing feature folders, Hono route modules, backend services, and shared frontend API client rather than adding new root-level entry points.

## Boundaries

- Route handlers validate input, authenticate/authorize, scope resources to the current user, call services, and shape HTTP responses.
- Reusable business logic belongs in `backend/src/services/`; bot workers are started and stopped through the bot lifecycle manager.
- Update `backend/src/db/schema.js` and add an idempotent startup migration in `backend/src/db/index.js` for persistent schema changes.
- Frontend pages live in `frontend/src/features/<area>/`. Use `frontend/src/app/paths.js`, `navigationItems.js`, and `frontend/src/services/apiClient.js` rather than duplicating routes or requests.
- Shared UI components belong in `frontend/src/components/` when there are multiple consumers.

## Errors, tests, and formatting

- Return structured HTTP errors with appropriate status codes; avoid logging credentials, session data, or player secrets.
- Tests use Node's built-in test runner and are named `*.test.js` near the code they cover.
- No frontend lint script or repository ESLint configuration is currently provided. Do not treat an unavailable lint command as a supported check.
- Before submitting a change, run `npm test`, `npm run build`, and `git diff --check` from the repository root.
- Follow local formatting in the edited file; no formatter is enforced by the root scripts.