# API reference

The backend serves JSON endpoints under `/api` and its authenticated WebSocket at `/ws`. Health checks, login, provider discovery, and the state-cookie-bound Microsoft authorization flow are public; other routes require a valid session cookie. Mutating bot, server, storage, task, and group routes generally require an `admin` or `operator` role; account administration, global settings, and plugin mutations require `admin`.

## Health and authentication

| Method | Endpoint | Access | Purpose |
|---|---|---|---|
| GET | `/api/health` | Public | Liveness check |
| POST | `/api/auth/login` | Public | Create a dashboard session |
| GET | `/api/auth/providers` | Public | Discover enabled dashboard sign-in methods |
| GET | `/api/auth/microsoft` | Public | Start optional Microsoft sign-in |
| GET | `/api/auth/microsoft/callback` | Public, state-cookie bound | Complete Microsoft sign-in or account linking |
| POST | `/api/auth/microsoft/link` | Signed in | Begin linking Microsoft to the current dashboard account |
| DELETE | `/api/auth/microsoft/link` | Signed in | Disconnect Microsoft if another sign-in method remains |
| GET | `/api/auth/identities` | Signed in | List the current account's linked identities |
| POST | `/api/auth/logout` | Signed in | End the current session |
| GET | `/api/auth/me` | Signed in | Read the current account |
| GET/POST | `/api/auth/users` | Admin | List or create users |
| DELETE | `/api/auth/users/:id` | Admin | Delete a user |

Login body:

```json
{
  "username": "admin",
  "password": "<value from UI_PASSWORD>"
}
```

Successful login returns `{ "success": true, "user": { "id": "...", "username": "...", "role": "admin" } }` and sets the `session_id` cookie. `/api/auth/me` returns `{ "user": { ... } }`. Microsoft login is optional and disabled until the Entra web-app credentials and exact callback URL are configured. New Microsoft-only accounts receive the `viewer` role; matching email addresses never link to existing users automatically.

## Action analytics

| Method | Endpoint | Access | Purpose |
|---|---|---|---|
| POST | `/api/analytics/actions` | Signed in | Ingest 1–25 server-allowlisted action keys with a canonical page key and 20×20 viewport cell |
| GET | `/api/analytics/actions/summary?days=30&page=%2Fdashboard` | Admin | Aggregate top actions, page totals, and heatmap cells for a 7-, 30-, or 90-day window |

The event body is limited to 8 KiB. The server validates action/page keys and cell coordinates, stores no account identifier or form contents, and excludes events older than 90 days from summaries. Old rows are pruned at most hourly when new analytics events arrive.

## Management API

New clients should use `/api/management`.

| Resource | Methods and paths |
|---|---|
| Dashboard | `GET /dashboard` — response includes canonical `groups.total` and legacy `swarms.total` counts |
| Application settings | `GET /settings`, `PUT /settings` (admin); `GET /settings/bot` (admin) |
| Servers | `GET/POST /servers`; `PUT/DELETE /servers/:id` |
| Bots | `GET/POST /bots`; `GET/DELETE /bots/:id`; `POST /bots/:id/start`, `/stop`, and `/command`; `GET /bots/:id/inventory`, `/logs`, and `/items` |
| Bot groups | `GET/POST /groups`; `PUT/DELETE /groups/:id`; `GET/POST /groups/:id/bots`; `DELETE /groups/:id/bots/:botId`; `GET/POST /groups/:id/tasks`; `GET /groups/:id/stats`; `GET/POST /groups/:id/memory`; `DELETE /groups/:id/memory/:key` |
| Tasks | `GET /tasks`; `DELETE /tasks/:id` to cancel a pending task |
| Shared storage locations | `GET/POST /chests`; `PUT/DELETE /chests/:id` |
| Delivery settings | `GET/POST /delivery-config` |
| Global player whitelist | `GET/POST /whitelist`; `PUT/DELETE /whitelist/:playerName` |
| Per-bot whitelist | `GET/POST /bots/:id/whitelist`; `PUT/DELETE /bots/:id/whitelist/:playerName`; `POST /bots/:id/whitelist/:playerName/reset-cooldown` |
| Kit trade | `POST /bots/:id/trade` |

Bot creation accepts `groupId` and retains `swarmId` as an input alias. Bot records and task records expose the clearer `groupId` alongside the legacy `swarmId`; task creation returns both identifiers as well. Group entities themselves continue to use their `id` field. Dashboard statistics expose canonical `groups.total` and retain `swarms.total` for older clients.

## Storage scans

Bot-specific storage scanning and rules are mounted under the canonical `/api/storage` prefix. The same router remains mounted at `/api/chests` as a compatibility alias. This router also supports manual storage-location creation:

| Method | Endpoint | Purpose |
|---|---|---|
| POST | `/` | Create a shared/manual storage location |
| GET/POST | `/:botId` | List or add a location for one of the user's bots |
| POST | `/:botId/scan` | Start a scan |
| GET | `/:botId/scan/status` | Read scan progress |
| POST | `/:botId/scan/abort` | Stop a scan |
| GET/PUT | `/:botId/scan/config` | Read or update scan settings |
| POST | `/:botId/rescan` | Rescan one location |
| PUT | `/:id/rules` | Update location access rules |
| POST | `/:id/reset-cooldowns` | Reset player cooldowns |

## Plugins

| Prefix | Methods and paths | Purpose |
|---|---|---|
| `/api/plugins` | `GET /`; `GET /:id`; `PUT /:id/toggle`; `GET/PUT /:id/settings` | Reads require a session; toggle, settings updates, and other mutation routes require admin. The legacy `POST /:id/install` and `DELETE /:id` routes are stubs and return `501`. |
| `/api/plugin-store` | `GET /available`, `/installed`, `/repos`; `POST /repos`; `PUT/DELETE /repos/:id`; `POST /install/:id`, `/update/:id`; `DELETE /uninstall/:id` | Reads require a session; repository and package mutations require admin. |
| `/api/plugin-ui` | `GET /registry`; `POST /nav-items`, `/routes`, `/settings-panels`, `/dashboard-widgets` | Reads require a session; registry mutations require admin. |
| `/api/plugins/:pluginId` | Plugin-defined paths | Signed-in users may call read-only `GET`/`HEAD` routes; `POST`, `PUT`, `PATCH`, and `DELETE` routes require admin. |

Review a plugin's source and permissions before installing it; plugin code is dynamically loaded into the backend process.

## Compatibility aliases

The management route module is mounted at both `/api/management` and `/api/fleet`. Bot groups use `/api/management/groups` for new clients; `/api/management/swarms`, `/api/fleet/swarms`, and the former `/api/fleet` routes remain available for compatibility. The frontend also redirects old browser paths such as `/fleet/bots` and `/chests` to their canonical pages.

The WebSocket server accepts both the canonical group subscription messages and the older `subscribe_swarm`, `unsubscribe_swarm`, and `swarmId` names. It emits both `group:task_*` events and `swarm:task_*` aliases so old clients can continue to work. Do not remove the legacy wire names without a versioned protocol migration.

## WebSocket protocol

Connect to `ws://<host>:<port>/ws` (or `wss://` behind HTTPS). The browser must use the authenticated session cookie. Origins are checked against `CORS_ORIGINS` and same-origin requests.

Subscribe to a bot:

```json
{ "type": "subscribe_bot", "botId": "<bot-id>" }
```

Unsubscribe with `unsubscribe_bot`. New clients subscribe to a bot group using:

```json
{ "type": "subscribe_group", "groupId": "<group-id>" }
```

Unsubscribe with `unsubscribe_group`. Older clients may continue using `subscribe_swarm` / `unsubscribe_swarm` with `swarmId`. The server verifies that the session owns each bot or group before accepting a subscription. Operator-level clients may send a command using `bot:command`; viewers cannot send commands. Live event types include `bot:status`, `bot:status_update`, `bot:health`, `bot:position`, `bot:inventory`, scan progress/completion events, canonical `group:task_*` messages, and legacy `swarm:task_*` aliases. Group event payloads use `groupId` or `swarmId` according to their event family.

## Error handling

Errors are returned with a non-success HTTP status and a JSON `error` field where the route has a structured error response. Common statuses are `400` for invalid input, `401` for an unauthenticated request, `403` for insufficient role, `404` for a missing or unowned resource, and `409` for a conflicting operation.