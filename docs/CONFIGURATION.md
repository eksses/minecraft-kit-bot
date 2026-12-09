# Configuration

The backend reads the process environment first and then the project-root `.env` file. Copy `.env.example` to `.env` for local development and replace the dashboard password before starting:

```sh
cp .env.example .env
```

`./install.sh` can create the example file for you when `.env` does not yet exist. It never overwrites an existing `.env` and does not require root privileges. Do not commit `.env`, credential keys, database files, or production data.

## Environment variables

| Variable | Purpose | Example / default |
|---|---|---|
| `IP` | Default Minecraft server host | `6b6t.org` |
| `PORT` | Default Minecraft server port when supplied through `.env` | `25565` |
| `VERSION` | Default Minecraft protocol version | `1.17` |
| `BOTNAME` | Legacy shared bot account name | Placeholder |
| `PASSWORD` | Legacy shared bot account password; treat as a secret | Placeholder |
| `HOST` | Address the backend HTTP server binds to | `0.0.0.0` |
| `SERVER_PORT` | HTTP, REST, static frontend, and WebSocket port | `8081` |
| `UI_USER` | Bootstrap administrator username | `admin` |
| `UI_PASSWORD` | Bootstrap administrator password | Set a unique password; production requires at least 16 characters |
| `MICROSOFT_CLIENT_ID` | Optional Entra web-app registration client ID for dashboard sign-in | Disabled when unset |
| `MICROSOFT_CLIENT_SECRET` | Secret for the Entra web-app registration; never returned by public config endpoints | Disabled when unset |
| `MICROSOFT_TENANT_ID` | Entra tenant ID or `common`, `organizations`, or `consumers` | `common` |
| `MICROSOFT_REDIRECT_URI` | Exact registered callback URL ending in `/api/auth/microsoft/callback` | Disabled when unset |
| `FRONTEND_URL` | Optional frontend origin used after Microsoft sign-in when frontend and API are on different origins | Same origin as the API |
| `CORS_ORIGINS` | Comma-separated browser origins allowed to call the API and WebSocket from another origin | `http://localhost:5173,http://localhost:3000` |
| `TRUST_PROXY` | Trust forwarded client-IP/protocol headers from a reverse proxy | `false` |
| `DB_TYPE` (`DATABASE_TYPE` alias) | Select `sqlite` (default), `postgres`/`postgresql`/`neon`, or `mongodb`/`mongo` | `sqlite` |
| `DATABASE_PATH` | SQLite database file path; used only for SQLite | `data/mcdb.db` |
| `NEON_DATABASE_URL` / `DATABASE_URL` | PostgreSQL or Neon connection string when `DB_TYPE=postgres` | Required for PostgreSQL |
| `MONGODB_URI` / `DATABASE_URL` | MongoDB connection string when `DB_TYPE=mongodb` | Required for MongoDB |
| `MONGODB_DATABASE` | Optional MongoDB database name; otherwise the URI database is used | From URI |
| `PGSSLMODE` | Set to `require` to enable TLS for a non-Neon PostgreSQL host | TLS enabled automatically for Neon hosts |
| `PGPOOL_MAX` | Maximum PostgreSQL pool connections | `10` |
| `MONGODB_MAX_POOL_SIZE` | Maximum MongoDB pool connections | `10` |
| `CREDENTIAL_KEY_PATH` | Optional path for the generated bot-credential encryption key | Defaults to `<DATABASE_PATH>.key` (`data/mcdb.db.key`) |

When the hosting environment supplies `PORT`, it takes precedence as the backend HTTP listener port. The legacy `.env` `PORT` value remains the default Minecraft server port; `SERVER_PORT` is the local HTTP listener setting. Set `HOST` and `SERVER_PORT` explicitly for self-hosted deployments.

## Local development

The default setup uses Vite at `http://localhost:5173` and the backend at `http://localhost:8081`. Vite proxies `/api` and `/ws` to the backend. To change the development backend target, set `VITE_DEV_BACKEND_ORIGIN` in the shell before starting Vite. Do not configure browser code to call `localhost`; the proxy keeps browser-facing requests relative to the frontend origin.

`CORS_ORIGINS` is needed only when a browser client calls the API from a different origin. Use full origins (scheme and port, no path), comma-separated. Keep the list restricted to origins you control. The same configured origins are used to validate WebSocket connections.

## Optional Microsoft dashboard sign-in

Microsoft sign-in is disabled unless `MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET`, and `MICROSOFT_REDIRECT_URI` are all configured. Register a **web** application in Microsoft Entra and add the exact callback URL to its redirect URIs:

```text
https://your-api.example.com/api/auth/microsoft/callback
```

Production callbacks must use HTTPS. For local development only, an HTTP callback on `localhost`, `127.0.0.1`, or `::1` is accepted. The callback path is fixed; do not add a query string or fragment. `MICROSOFT_TENANT_ID` defaults to `common`; use a tenant GUID or `organizations`/`consumers` when you want to limit who can authenticate.

If the browser-facing frontend is hosted on another origin from the API, set `FRONTEND_URL` to the exact frontend origin (scheme and host, without a path) and include it in `CORS_ORIGINS`. Keep the client secret only in the backend environment; it is not a Minecraft account credential and must not be exposed in frontend build variables. OAuth state, nonce, and PKCE data remain in backend process memory for ten minutes, so a callback must reach the same process. A multi-instance deployment needs sticky routing; shared OAuth state storage is not currently implemented.

Microsoft-only accounts are provisioned with the `viewer` role. A matching email address never links an identity to an existing dashboard user automatically; users link Microsoft from Settings after authenticating to their existing account. The UI prevents disconnecting the final sign-in method. Password login remains available independently of Microsoft configuration.

## Action analytics and themes

Authenticated users send only server-allowlisted action keys, a canonical page key, and a coarse 20×20 viewport cell. No typed text, form values, button labels, IP address, or account identifier is included in stored events. Events older than 90 days are excluded from reports and pruned at most hourly when new analytics events are ingested. Only administrators can view the dashboard's action summary and heatmap. Analytics is best-effort and does not block dashboard interactions.

Light/dark theme choice is stored in the browser under `minecraft-kit-theme`; if there is no saved choice, the dashboard follows the operating-system preference. Theme preference is local to each browser and is not stored on the server.

## Secret handling and encryption

Bot account passwords are encrypted at rest using AES-256-GCM. The application generates a random 32-byte key file on first use and restricts its permissions to the current OS user where supported. The default key path is `data/mcdb.db.key`, including when PostgreSQL or MongoDB is selected; configure `CREDENTIAL_KEY_PATH` to a durable protected path for containers or hosted databases. Existing plaintext bot credentials are encrypted during database initialization. Do not copy or restore credential rows without their matching key file.

The key is intentionally separate from the database. Back up the database and key as one recovery set, store backups securely, and test restoring both together. If a key is missing or invalid, decryption fails closed; the application will not silently create a replacement key while trying to decrypt existing ciphertext.

`UI_PASSWORD`, `PASSWORD`, and credential-key contents are not returned from public configuration endpoints or copied to `app_settings`. Production startup requires configured dashboard credentials and rejects short or obvious example passwords.

## Production and reverse proxies

Build the frontend and start the backend with `NODE_ENV=production` so session cookies receive the `Secure` attribute:

```sh
npm run build
NODE_ENV=production npm start
```

Run the service behind an HTTPS reverse proxy for public access. Forward WebSocket upgrades on `/ws` and keep the backend port private if the proxy is the public entry point. Leave `TRUST_PROXY=false` unless the proxy overwrites forwarded headers; enable it only when the backend cannot be reached directly by untrusted clients. Configure `CORS_ORIGINS` with the exact browser origins needed.

For a Vercel-hosted frontend, configure the Vercel project root as `frontend`, set `VITE_API_BASE_URL` at build time to the HTTPS backend origin, and allow the frontend origin in backend `CORS_ORIGINS`. Use same-site custom domains for the frontend and API so the `SameSite=Lax` session cookie is available. Vercel hosting here covers the static frontend only; the long-running API, WebSocket server, Mineflayer workers, and persistent storage need a separate host.

## Database support

SQLite is the default adapter. PostgreSQL/Neon and MongoDB are also selectable with `DB_TYPE`; PostgreSQL accepts `NEON_DATABASE_URL` or `DATABASE_URL`, and MongoDB accepts `MONGODB_URI` or `DATABASE_URL`. Startup initializes PostgreSQL tables/indexes or MongoDB collections/indexes, and still applies SQLite startup migrations when SQLite is selected. `DATABASE_URL` by itself does not switch adapters—set `DB_TYPE` explicitly. MySQL is not supported.

Changing `DB_TYPE` selects a separate store. Startup does not copy existing SQLite records into PostgreSQL or MongoDB; plan and verify an explicit data migration before switching. PostgreSQL/Neon schema/query tests and MongoDB adapter tests use offline mocks/compiler checks. No live database connection, credentials, migration, backup, or restore has been validated here; exercise the exact deployment connection and restore path before production.

The default SQLite database uses WAL mode. A missing parent directory is created for a configured `DATABASE_PATH`, but the directory's ownership and permissions remain the operator's responsibility. Stop the backend before copying the database and sidecars, or use SQLite's online backup facilities. Keep production data outside the Git checkout; this repository currently tracks an existing database snapshot and its WAL sidecars for project compatibility.

## Dependency audit status

As of 2026-12-06, the root `npm audit` reports seven moderate package findings along one transitive advisory path: Mineflayer's Minecraft protocol and authentication dependencies include `uuid` versions below 11.1.1. The current upstream package ranges provide no semver-compatible fix, so this project does not force a cross-major override without validating Minecraft authentication behavior. The frontend dependency audit is clear. Re-run both audits when upgrading the backend dependency chain and reassess this note once compatible upstream releases are available.
