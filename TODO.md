# Maintainer follow-ups

This file is a short maintenance note, not a release schedule. Use the [README](README.md) for supported setup and the [Roadmap](ROADMAP.md) for potential longer-term work. The issue tracker is the source of truth for currently assigned tasks.

## Current constraints to keep visible

- Bot credentials are encrypted with AES-256-GCM, but the separate key file must be backed up and restored with the matching SQLite database; key rotation is not implemented.
- Sessions and login-rate-limit state are process-local; sessions expire after seven days and are not shared between backend instances.
- Plugin modules are dynamically imported into the backend process; install only trusted code.
- SQLite initialization and safe additive migrations run in `backend/src/db/index.js`; there is no separate migration runner.
- SQLite is the only implemented persistence adapter. PostgreSQL/Neon, MySQL, and MongoDB require adapter/migration work.
- Vercel support covers the static frontend only; the API, WebSocket server, Mineflayer workers, and persistent storage need a separate host.
- The frontend has a production build and the backend has Node tests, but no configured browser E2E runner or enforced coverage threshold.

## Checklist for changes

- [ ] Keep new UI, API, and service names on `dashboard`, `management`, and `group` terminology where safe.
- [ ] Preserve the `/api/fleet`, `/swarms`, `swarmId`, and `swarm:*` compatibility surfaces until an explicit migration is approved.
- [ ] Add tests for changed route contracts, ownership checks, and legacy aliases.
- [ ] Test database changes with a temporary `DATABASE_PATH` and an existing-schema fixture where relevant.
- [ ] Run `npm test`, `npm run build`, and `git diff --check` before submitting.
