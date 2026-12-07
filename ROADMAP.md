# Roadmap

The repository does not publish dated release commitments. The current product scope and supported workflows are summarized in the [README](README.md); implementation plans should be tracked in GitHub issues or pull requests rather than inferred from old milestone checklists.

## Maintenance areas to evaluate

These are potential follow-ups, not promises or scheduled work:

- Add credential-key rotation and test database/key recovery procedures.
- Use a durable shared session and rate-limit store before supporting multiple backend instances.
- Add a formal SQLite migration workflow if startup migrations become difficult to maintain.
- Evaluate PostgreSQL/Neon first if a shared database becomes necessary; design MySQL and MongoDB adapters separately rather than treating them as connection-string changes.
- Add browser end-to-end tests for login, bot management, storage scans, realtime updates, and task scheduling.
- Version the WebSocket protocol before changing legacy `swarm:*` events or subscription messages.
- Add deployment monitoring and automated SQLite restore checks.

The Vercel configuration supports the static frontend only; the long-running backend and workers require a separate host. No deployment has been performed.

Current compatibility names include `/api/fleet`, `/swarms`, `swarmId`, and existing `swarm:*` WebSocket messages. Removing those requires an explicit migration plan and tests; see [API compatibility](docs/API.md#compatibility-aliases).
