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
| `CORS_ORIGINS` | Comma-separated browser origins allowed to call the API and WebSocket from another origin | `http://localhost:5173,http://localhost:3000` |
| `TRUST_PROXY` | Trust forwarded client-IP/protocol headers from a reverse proxy | `false` |
| `DATABASE_PATH` | SQLite database file path | `data/mcdb.db` |
| `CREDENTIAL_KEY_PATH` | Optional path for the generated bot-credential encryption key | Defaults to `<DATABASE_PATH>.key` |

When the hosting environment supplies `PORT`, it takes precedence as the backend HTTP listener port. The legacy `.env` `PORT` value remains the default Minecraft server port; `SERVER_PORT` is the local HTTP listener setting. Set `HOST` and `SERVER_PORT` explicitly for self-hosted deployments.

## Local development

The default setup uses Vite at `http://localhost:5173` and the backend at `http://localhost:8081`. Vite proxies `/api` and `/ws` to the backend. To change the development backend target, set `VITE_DEV_BACKEND_ORIGIN` in the shell before starting Vite. Do not configure browser code to call `localhost`; the proxy keeps browser-facing requests relative to the frontend origin.

`CORS_ORIGINS` is needed only when a browser client calls the API from a different origin. Use full origins (scheme and port, no path), comma-separated. Keep the list restricted to origins you control. The same configured origins are used to validate WebSocket connections.

## Secret handling and encryption

Bot account passwords are encrypted at rest using AES-256-GCM. The application generates a random 32-byte key file on first use, defaults to `data/mcdb.db.key`, and restricts its permissions to the current OS user where supported. Existing plaintext bot credentials are encrypted during database initialization. Do not copy a database without its matching key file.

The key is intentionally separate from SQLite. Back up the database and key as one recovery set, store backups securely, and test restoring both together. If a key is missing or invalid, decryption fails closed; the application will not silently create a replacement key while trying to decrypt existing ciphertext. `CREDENTIAL_KEY_PATH` can place the key in a protected location outside the repository.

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

SQLite is the only database adapter implemented by this project. `DATABASE_URL` does not switch the application to another database. PostgreSQL/Neon, MySQL, and MongoDB require distinct schemas/adapters, migrations, transaction and concurrency tests, and a deployment/session design; see [Architecture](ARCHITECTURE.md) and [Plans](PLANS.md) for the current scope assessment.

The default SQLite database uses WAL mode. A missing parent directory is created for a configured `DATABASE_PATH`, but the directory's ownership and permissions remain the operator's responsibility. Stop the backend before copying the database and sidecars, or use SQLite's online backup facilities. Keep production data outside the Git checkout; this repository currently tracks an existing database snapshot and its WAL sidecars for project compatibility.

## Dependency audit status

As of 2026-12-06, the root `npm audit` reports seven moderate package findings along one transitive advisory path: Mineflayer's Minecraft protocol and authentication dependencies include `uuid` versions below 11.1.1. The current upstream package ranges provide no semver-compatible fix, so this project does not force a cross-major override without validating Minecraft authentication behavior. The frontend dependency audit is clear. Re-run both audits when upgrading the backend dependency chain and reassess this note once compatible upstream releases are available.
