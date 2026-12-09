# Feature and integration guide

Use the existing boundaries when adding behavior so validation, persistence, authorization, bot control, and UI state remain easy to test independently.

## Add a frontend feature

1. Create the page in `frontend/src/features/<area>/` with a clear, product-oriented name.
2. Add the canonical URL to `frontend/src/app/paths.js` and register it in `frontend/src/app/App.jsx` under the authenticated `AppShell` route.
3. Add navigation in `frontend/src/components/layout/navigationItems.js` if the page is a primary destination.
4. Put API calls in `frontend/src/services/apiClient.js`; use the exported `api` objects from the page or a feature hook.
5. Reuse shared controls from `frontend/src/components/ui/`. Keep feature-only components near the feature until a second area needs them.
6. Preserve any route or query-string aliases that users may have bookmarked.

The frontend uses the `@/` alias for `frontend/src/`. Route constants should be imported from `@/app/paths` rather than repeated as string literals.

## Add an HTTP endpoint

Place the route in the router that owns the domain, or add a small router for a new domain and mount it from `backend/src/app.js`. Keep handlers thin: authenticate, validate, enforce ownership and role, call a service, and return the response.

```js
import { Hono } from 'hono';
import { and, eq } from 'drizzle-orm';
import { requireAuth, requireOperator } from '../middleware/session.js';
import { db, schema } from '../db/index.js';

export const exampleRoutes = new Hono();

exampleRoutes.post('/', requireAuth, requireOperator, async (c) => {
  const user = c.get('session');
  let body;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid request body.' }, 400);
  }

  const botId = typeof body?.botId === 'string' ? body.botId : '';
  if (!botId) return c.json({ error: 'A bot ID is required.' }, 400);
  const ownedBot = await db.select({ id: schema.bots.id })
    .from(schema.bots)
    .where(and(eq(schema.bots.id, botId), eq(schema.bots.userId, user.id)))
    .limit(1);
  if (ownedBot.length === 0) return c.json({ error: 'Bot not found.' }, 404);

  return c.json({ success: true });
});
```

The example demonstrates route shape only; real handlers should query the domain table and verify resource ownership. `requireAuth` and `requireOperator` read the session established by `sessionMiddleware`. The database is imported from `backend/src/db/index.js`; it is not injected into the request context.

Before adding new URL names, check [API compatibility](API.md#compatibility-aliases). New management routes should use `/api/management` and clear resource names. Keep old prefixes as aliases when deployed clients might still call them.

## Add or update business logic

Put behavior with reuse or state transitions in `backend/src/services/`. Avoid placing task scheduling, inventory rules, or worker lifecycle code directly in a route. Add validation near the boundary and test service behavior without a live Minecraft server where possible.

To control bots, use `botLifecycleManager` from `backend/src/services/bot-lifecycle.js`. Do not create worker threads from route handlers. Worker communication and cleanup belong to the lifecycle manager or the relevant service.

## Change the database

1. Update the canonical definition in `backend/src/db/schema.js` and the PostgreSQL/MongoDB mapping when required.
2. Keep SQLite migrations idempotent in `backend/src/db/index.js`; update PostgreSQL initialization in `backend/src/db/postgres-database.js` and MongoDB indexes/adapter behavior in `backend/src/db/mongo.js` as needed.
3. Test SQLite with a temporary `DATABASE_PATH` and add offline schema/adapter coverage for external databases; use live integration checks for the target service before production.
4. Back up production data and the matching credential key before deploying. Startup migrations are code-driven; there is no separate migration command.

Keep physical `swarms`, `swarm_memory`, and `swarm_id` SQLite identifiers until a separately designed migration is included. Use the JavaScript schema properties and application-facing names `botGroups`, `groupMemory`, and `groupId` for new code.

## Add a realtime event

- Implement the event at its source service or worker boundary.
- Forward it through `backend/src/services/realtime.js`.
- Include the owning user or resource ID so the server can broadcast only to authorized subscribers.
- Keep payloads small and avoid sending passwords, tokens, or other secrets.
- Update `frontend/src/services/apiClient.js` and the relevant hook/feature to subscribe and unsubscribe cleanly.
- Emit the canonical `group:task_*` event and its matching `swarm:task_*` alias from the realtime server until a versioned protocol migration is planned. Accept both canonical `groupId` subscriptions and legacy `swarmId` subscriptions.

## UI conventions

Use canonical labels such as **Bot groups**, **Storage**, and **Deliveries**. Keep user-visible copy plain and specific. Use the shared color and spacing tokens in `frontend/src/index.css`; avoid duplicating navigation lists because desktop and mobile both consume `navigationItems.js`.

## Verify a change

From the repository root:

```sh
npm test
npm run build
```

For user-visible changes, start `npm run dev` and check the relevant flow at mobile and desktop widths. For bot behavior, run a separate manual check against a test server and avoid using production account credentials.