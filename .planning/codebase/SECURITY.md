# Current security facts and constraints

**Reviewed:** 2026-12-06. This is a code-oriented summary, not a security certification. See [`docs/CONFIGURATION.md`](../../docs/CONFIGURATION.md) for deployment guidance.

## Implemented controls

- Bootstrap dashboard login uses `UI_USER` / `UI_PASSWORD`; there is no `admin` / `admin` fallback. Production startup requires configured credentials and rejects short/example passwords.
- User-created dashboard accounts store bcrypt password hashes.
- Sessions use an HTTP-only, SameSite=Lax cookie and are marked Secure in production. Server-side session records are in an in-process `Map` with a seven-day expiry.
- Authenticated routes apply role and owner checks. WebSocket subscriptions authenticate from the session and verify resource ownership.
- Login attempts are rate-limited per client address. Forwarded client headers are trusted only when `TRUST_PROXY=true`.
- HTTP responses receive common security headers; API responses are marked private/no-store. Cross-origin HTTP and WebSocket access is restricted by configured origins and same-origin checks.
- Bot credentials are encrypted at rest with AES-256-GCM. The encryption key is separate, file-backed, and owner-only where supported; decryption fails closed if the key is missing or invalid.
- Legacy plaintext bot credentials are encrypted during database initialization, and secret settings are not exposed by the public settings response.

## Known limits

- Session state and rate limits are process-local: restarts clear them, and multiple backend instances do not share state.
- The credential key and SQLite database must be backed up together. Key rotation is not implemented.
- Plugins execute in the application process and must be treated as trusted executable code.
- SQLite is the only implemented database adapter. Other databases and horizontally scaled hosting need a separate adapter and shared session/realtime design.
- Public deployments require HTTPS at the backend or reverse proxy. Keep the backend port private when a reverse proxy is the intended public entry point.
- The current root `npm audit` reports seven moderate findings through one `uuid <11.1.1` advisory in Mineflayer's protocol/authentication dependency chain. The current upstream ranges have no semver-compatible fix; the frontend audit is clear. Recheck before production releases and avoid a forced major override until Minecraft authentication compatibility is covered by tests.

Re-check the implementation and tests when changing authentication, credential storage, plugins, realtime, dependency versions, or deployment architecture.