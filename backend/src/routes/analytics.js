import { Hono } from 'hono';
import { and, count, desc, eq, gte, lt } from 'drizzle-orm';
import { db, databaseType, isSqlite, schema } from '../db/index.js';
import { requireAdmin, requireAuth } from '../middleware/session.js';
import { randomUUID } from 'node:crypto';

export const analyticsRoutes = new Hono();

const RETENTION_DAYS = 90;
const MAX_BATCH_SIZE = 25;
const GRID_MAX = 19;
const ALLOWED_PAGES = new Set([
  '/dashboard',
  '/bots',
  '/bots/:id',
  '/deliveries',
  '/storage',
  '/groups',
  '/servers',
  '/tasks',
  '/plugin-store',
  '/plugins',
  '/settings',
]);
const ALLOWED_ACTIONS = new Set([
  'theme.toggle',
  'navigation.dashboard', 'navigation.bots', 'navigation.deliveries', 'navigation.storage',
  'navigation.groups', 'navigation.servers', 'navigation.tasks', 'navigation.plugin_store',
  'navigation.plugins', 'navigation.settings', 'navigation.more',
  'dashboard.refresh', 'dashboard.add_bot', 'dashboard.start_all', 'dashboard.stop_all',
  'dashboard.view_bots', 'dashboard.open_bot',
  'bots.add_bot', 'bots.create', 'bots.start_bot', 'bots.stop_bot', 'bots.open_details',
  'deliveries.create', 'storage.scan', 'storage.save', 'plugins.install',
  'groups.create', 'groups.queue_delivery', 'groups.start_all', 'groups.stop_all',
  'groups.open_bot', 'groups.send_broadcast',
  'settings.link_microsoft', 'settings.unlink_microsoft',
]);
let lastCleanupAt = 0;

async function readLimitedBody(request, maximumBytes) {
  const reader = request.body?.getReader();
  if (!reader) return { text: '', tooLarge: false };
  const chunks = [];
  let byteLength = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    byteLength += value.byteLength;
    if (byteLength > maximumBytes) {
      await reader.cancel().catch(() => {});
      return { text: '', tooLarge: true };
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(byteLength);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { text: new TextDecoder().decode(bytes), tooLarge: false };
}

function validateActionEvent(event) {
  if (!event || typeof event !== 'object' || Array.isArray(event)) return null;
  const action = typeof event.action === 'string' ? event.action : '';
  const page = typeof event.page === 'string' ? event.page : '';
  const gridX = event.gridX;
  const gridY = event.gridY;
  if (!ALLOWED_ACTIONS.has(action)
    || !ALLOWED_PAGES.has(page)
    || !Number.isSafeInteger(gridX) || gridX < 0 || gridX > GRID_MAX
    || !Number.isSafeInteger(gridY) || gridY < 0 || gridY > GRID_MAX) return null;
  return { action, page, gridX, gridY };
}

async function pruneOldActions(now) {
  if (now - lastCleanupAt < 60 * 60 * 1000) return;
  lastCleanupAt = now;
  const cutoff = new Date(now - RETENTION_DAYS * 24 * 60 * 60 * 1000);
  const deletion = db.delete(schema.actionEvents).where(lt(schema.actionEvents.createdAt, cutoff));
  if (isSqlite) deletion.run();
  else await deletion;
}

analyticsRoutes.post('/actions', requireAuth, async (c) => {
  const contentLengthHeader = c.req.header('content-length');
  const contentLength = Number(contentLengthHeader || 0);
  const maximumBodyBytes = 8 * 1024;
  if (Number.isFinite(contentLength) && contentLength > maximumBodyBytes) {
    return c.json({ error: 'Analytics batch is too large.' }, 413);
  }
  let body;
  try {
    const rawBody = await readLimitedBody(c.req.raw, maximumBodyBytes);
    if (rawBody.tooLarge) return c.json({ error: 'Analytics batch is too large.' }, 413);
    body = JSON.parse(rawBody.text);
  } catch {
    return c.json({ error: 'Invalid analytics batch.' }, 400);
  }
  if (!Array.isArray(body?.events) || body.events.length < 1 || body.events.length > MAX_BATCH_SIZE) {
    return c.json({ error: `Send between 1 and ${MAX_BATCH_SIZE} action events.` }, 400);
  }
  const events = body.events.map(validateActionEvent);
  if (events.some((event) => !event)) {
    return c.json({ error: 'Action events contain an unsupported action, page, or position.' }, 400);
  }

  const now = new Date();
  const records = events.map((event) => ({ id: randomUUID(), ...event, createdAt: now }));
  const insertion = db.insert(schema.actionEvents).values(records);
  if (isSqlite) insertion.run();
  else await insertion;
  await pruneOldActions(now.getTime());
  return c.json({ accepted: records.length }, 202);
});

analyticsRoutes.get('/actions/summary', requireAuth, requireAdmin, async (c) => {
  const requestedDays = Number(c.req.query('days') || 30);
  const days = [7, 30, 90].includes(requestedDays) ? requestedDays : 30;
  const page = c.req.query('page') || '/dashboard';
  if (!ALLOWED_PAGES.has(page)) return c.json({ error: 'Unsupported page filter.' }, 400);

  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  if (databaseType === 'mongodb') {
    const [aggregation] = await db.$database.collection('action_events').aggregate([
      { $match: { createdAt: { $gte: since } } },
      {
        $facet: {
          topActions: [
            { $group: { _id: '$action', clicks: { $sum: 1 } } },
            { $sort: { clicks: -1, _id: 1 } },
            { $limit: 10 },
          ],
          pages: [
            { $group: { _id: '$page', clicks: { $sum: 1 } } },
            { $sort: { clicks: -1, _id: 1 } },
          ],
          heatmap: [
            { $match: { page } },
            { $group: { _id: { x: '$gridX', y: '$gridY' }, clicks: { $sum: 1 } } },
          ],
        },
      },
    ]).toArray();
    const pages = (aggregation?.pages || []).map(({ _id, clicks }) => ({ page: _id, clicks }));
    return c.json({
      days,
      page,
      total: pages.reduce((sum, item) => sum + item.clicks, 0),
      pages,
      topActions: (aggregation?.topActions || []).map(({ _id, clicks }) => ({ action: _id, clicks })),
      heatmap: (aggregation?.heatmap || []).map(({ _id, clicks }) => ({ x: _id.x, y: _id.y, clicks })),
      retentionDays: RETENTION_DAYS,
    });
  }

  const timeFilter = gte(schema.actionEvents.createdAt, since);
  const [totals, topActions, pages, heatmap] = await Promise.all([
    db.select({ clicks: count() }).from(schema.actionEvents).where(timeFilter),
    db.select({ action: schema.actionEvents.action, clicks: count() })
      .from(schema.actionEvents)
      .where(timeFilter)
      .groupBy(schema.actionEvents.action)
      .orderBy(desc(count()))
      .limit(10),
    db.select({ page: schema.actionEvents.page, clicks: count() })
      .from(schema.actionEvents)
      .where(timeFilter)
      .groupBy(schema.actionEvents.page)
      .orderBy(desc(count())),
    db.select({ x: schema.actionEvents.gridX, y: schema.actionEvents.gridY, clicks: count() })
      .from(schema.actionEvents)
      .where(and(timeFilter, eq(schema.actionEvents.page, page)))
      .groupBy(schema.actionEvents.gridX, schema.actionEvents.gridY),
  ]);

  return c.json({
    days,
    page,
    total: totals[0]?.clicks || 0,
    pages,
    topActions,
    heatmap: heatmap.map(({ x, y, clicks }) => ({ x, y, clicks })),
    retentionDays: RETENTION_DAYS,
  });
});
