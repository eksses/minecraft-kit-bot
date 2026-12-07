# API reference

The backend serves JSON endpoints under `/api` and its authenticated WebSocket at `/ws`. Except for `GET /api/health` and `POST /api/auth/login`, routes require a valid session cookie. Mutating bot, server, storage, task, and group routes generally require an `admin` or `operator` role; account administration and global settings require `admin`.

## Health and authentication

| Method | Endpoint | Access | Purpose |
|---|---|---|---|
| GET | `/api/health` | Public | Liveness check |
| POST | `/api/auth/login` | Public | Create a dashboard session |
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

Successful login returns `{ "success": true, "user": { "id": "...", "username": "...", "role": "admin" } }` and sets the `session_id` cookie. `/api/auth/me` returns `{ "user": { ... } }`.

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
| `/api/plugins` | `GET /`; `GET /:id`; `PUT /:id/toggle`; `GET/PUT /:id/settings` | List plugins, inspect one, toggle it, and read/update settings. The legacy `POST /:id/install` and `DELETE /:id` routes are stubs and return `501`. |
| `/api/plugin-store` | `GET /available`, `/installed`, `/repos`; `POST /repos`; `PUT/DELETE /repos/:id`; `POST /install/:id`, `/update/:id`; `DELETE /uninstall/:id` | Browse the store and manage repositories and installed packages. |
| `/api/plugin-ui` | `GET /registry`; `POST /nav-items`, `/routes`, `/settings-panels`, `/dashboard-widgets` | Read and register plugin UI metadata. |
| `/api/plugins/:pluginId` | Plugin-defined paths | Each mounted plugin router is protected by the dashboard session middleware. |

All listed endpoints require a valid session. Review a plugin's source and permissions before installing it; plugin code is dynamically loaded into the backend process.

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