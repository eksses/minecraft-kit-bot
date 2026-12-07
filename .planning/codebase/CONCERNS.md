# Current maintenance concerns

**Reviewed:** 2026-12-06. The older list described the removed monolithic Express application and is superseded.

- **Session topology:** Sessions live in an in-process map and expire after seven days. Restarts log users out; multiple backend instances do not share sessions.
- **Credential-key recovery:** Bot passwords are encrypted at rest, but the key is a separate local file. Backups and restore drills must include the matching key; key rotation is not implemented.
- **Plugin trust:** Plugins execute in the application environment. Only install and enable code that has been reviewed.
- **Compatibility debt:** `/api/fleet`, `/swarms`, `swarmId`, and `swarm:*` remain as compatibility surfaces. Add aliases or a versioned migration before removing them.
- **Database migration model:** Schema setup and safe additive migrations run during initialization; there is no separate migration runner.
- **Database adapters:** SQLite is the only supported persistence adapter. PostgreSQL/Neon, MySQL, and MongoDB require explicit schema/adapter/migration work; `DATABASE_URL` is not an adapter toggle.
- **Deployment topology:** Vercel support covers the static frontend only. The API, WebSockets, workers, and persistent storage need a separate long-running Node host.
- **Verification scope:** Node tests and a production frontend build are available, but there is no configured browser E2E runner or enforced coverage threshold.

For current code structure and security details, see [`docs/ARCHITECTURE.md`](../../docs/ARCHITECTURE.md), [`docs/CONFIGURATION.md`](../../docs/CONFIGURATION.md), and [`docs/INTEGRATION.md`](../../docs/INTEGRATION.md).