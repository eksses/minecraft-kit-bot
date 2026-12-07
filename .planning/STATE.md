# Current project state

**Reviewed:** 2026-12-06. This replaces the old state note that still listed the multi-user platform as pending. Historical phase plans remain under `.planning/phases/`; their unchecked steps are not a current task queue.

## Current source of truth

- [README](../README.md): product, setup, development, and operations.
- [Architecture](../docs/ARCHITECTURE.md): runtime and source boundaries.
- [API](../docs/API.md): HTTP and WebSocket contracts.
- [Configuration](../docs/CONFIGURATION.md): environment and deployment settings.
- [Contributing](../CONTRIBUTING.md): implementation and verification workflow.
- [TODO](../TODO.md) and [Roadmap](../ROADMAP.md): current maintenance notes and potential work.

## Implemented baseline

- Hono API and React/Vite PWA with authenticated, owner-scoped management routes and legacy aliases.
- SQLite persistence through Drizzle and safe startup initialization/migrations.
- AES-256-GCM encryption for bot credentials, with a separate protected key file and fail-closed missing-key handling.
- Login rate limiting, security headers, safe public settings, and proxy-aware client address handling.
- Mineflayer bot lifecycle and storage scanning isolated in worker threads.
- Bot-group task coordination, delivery behavior, authenticated realtime updates, and plugin management.
- The latest frozen root and frontend installs passed sequentially on Node.js 26.14.0. The 38-test suite and production Vite build pass under Node.js 22.22.3 and 26.14.0; the CI matrix covers Node 22, 24, and 26, but remote CI has not run. It includes backend/frontend audit gates for high-severity findings.
- Frontend `npm audit` reports no findings. Root `npm audit` reports seven moderate transitive findings from the `uuid <11.1.1` advisory in Mineflayer's protocol/authentication chain; upstream ranges currently provide no semver-compatible fix. See [security notes](codebase/SECURITY.md).

## Naming and compatibility boundary

Use `management`, `group`, and `groupId` for new user-facing work and kebab-case backend module filenames. Keep `/api/fleet`, `/swarms`, `swarmId`, and both legacy `swarm:*` realtime event aliases for compatibility until a versioned migration is designed and tested.

## Operational limits

SQLite is the only implemented database adapter; PostgreSQL/Neon, MySQL, and MongoDB require schema/adapter/migration work. Vercel support covers the static frontend only; the API, WebSocket service, workers, and persistent storage need a separate host. Session and rate-limit state remain process-local, and plugin code runs in the backend process.
