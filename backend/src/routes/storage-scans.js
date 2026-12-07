import { Hono } from 'hono';
import { requireAuth, requireOperator } from '../middleware/session.js';
import { botLifecycleManager } from '../services/bot-lifecycle.js';
import { db, schema } from '../db/index.js';
import { eq, and } from 'drizzle-orm';

export const storageScanRoutes = new Hono();

// ============================================================
// Helpers
// ============================================================

function validateCoordinates(x, y, z) {
  if (x === undefined || y === undefined || z === undefined) {
    return { valid: false, error: 'Missing coordinates (x, y, z)' };
  }
  const parseCoordinate = (value) => typeof value === 'number'
    ? value
    : typeof value === 'string' && /^-?\d+$/.test(value.trim()) ? Number(value) : NaN;
  const xNum = parseCoordinate(x);
  const yNum = parseCoordinate(y);
  const zNum = parseCoordinate(z);
  if (!Number.isFinite(xNum) || !Number.isFinite(yNum) || !Number.isFinite(zNum)) {
    return { valid: false, error: 'Coordinates must be valid numbers' };
  }
  if (!Number.isSafeInteger(xNum) || !Number.isSafeInteger(yNum) || !Number.isSafeInteger(zNum)) {
    return { valid: false, error: 'Coordinates must be whole numbers' };
  }
  if (Math.abs(xNum) > 29999984 || Math.abs(zNum) > 29999984 || yNum < -64 || yNum > 320) {
    return { valid: false, error: 'Coordinates are outside supported Minecraft world bounds.' };
  }
  return { valid: true, x: xNum, y: yNum, z: zNum };
}

/**
 * Verify a bot exists and belongs to the authenticated user.
 * Checks DB first, then tries botLifecycleManager for live instance.
 */
async function verifyBotOwnership(botId, userId) {
  const bots = await db.select()
    .from(schema.bots)
    .where(and(eq(schema.bots.id, botId), eq(schema.bots.userId, userId)))
    .limit(1);
  return bots[0] || null;
}

async function verifyServerOwnership(serverId, userId) {
  const servers = await db.select()
    .from(schema.servers)
    .where(and(eq(schema.servers.id, serverId), eq(schema.servers.userId, userId)))
    .limit(1);
  return servers[0] || null;
}

// ============================================================
// Scan Endpoints (per-bot, D-01, D-02)
// ============================================================

/**
 * POST /:botId/scan — Trigger a chest scan for a specific bot
 * D-01: On-demand trigger, D-02: Per-bot, D-03: Reject if scan in progress
 * T-02-05: Validate radius 1-128
 * T-02-08: Validate botId belongs to authenticated user
 */
storageScanRoutes.post('/:botId/scan', requireAuth, requireOperator, async (c) => {
  const botId = c.req.param('botId');
  const session = c.get('session');

  const botData = await verifyBotOwnership(botId, session.id);
  if (!botData) {
    return c.json({ error: 'Bot not found or access denied' }, 404);
  }

  const botInstance = botLifecycleManager.getBot(botId);

  if (!botInstance) {
    return c.json({ error: 'Bot is not running' }, 400);
  }

  if (botInstance.status !== 'IDLE') {
    return c.json({ error: 'Bot must be connected and idle to scan.' }, 409);
  }

  let body;
  try { body = await c.req.json(); } catch { return c.json({ error: 'Invalid scan request.' }, 400); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return c.json({ error: 'Invalid scan request.' }, 400);
  const rawRadius = body.radius;
  const scanRadius = rawRadius === undefined
    ? 16
    : typeof rawRadius === 'number'
      ? rawRadius
      : typeof rawRadius === 'string' && /^\d+$/.test(rawRadius.trim()) ? Number(rawRadius) : NaN;
  if (!Number.isSafeInteger(scanRadius) || scanRadius < 1 || scanRadius > 128) {
    return c.json({ error: 'Radius must be an integer between 1 and 128' }, 400);
  }
  if (botInstance.scanning) return c.json({ error: 'A scan is already in progress.' }, 409);

  const scanConfig = await db.query.scanConfigs.findFirst({
    where: eq(schema.scanConfigs.botId, botId),
  });

  try {
    const started = botInstance.startScan(scanRadius, scanConfig?.scanMarkedEnabled === true);
    if (!started) return c.json({ error: 'Bot is busy or a scan is already in progress.' }, 409);
    return c.json({ success: true, message: 'Scan started', radius: scanRadius }, 202);
  } catch (error) {
    return c.json({ error: error.message }, 500);
  }
});

/**
 * GET /:botId/scan/status — Get current scan status for a bot
 * T-02-07: Require auth, only return for user's bots
 * Scan state is tracked on the owner-scoped BotInstance worker.
 */
storageScanRoutes.get('/:botId/scan/status', requireAuth, async (c) => {
  const botId = c.req.param('botId');
  const session = c.get('session');

  const botData = await verifyBotOwnership(botId, session.id);
  if (!botData) {
    return c.json({ error: 'Bot not found or access denied' }, 404);
  }

  const botInstance = botLifecycleManager.getBot(botId);

  if (botInstance) {
    return c.json({
      running: botInstance.scanning,
      phase: botInstance.scanProgress?.phase || null,
      percent: botInstance.scanProgress?.percent || 0,
      found: botInstance.scanProgress?.found || 0,
      current: botInstance.scanProgress?.current || 0,
      total: botInstance.scanProgress?.total || 0,
    });
  }

  return c.json({ running: false });
});

storageScanRoutes.post('/:botId/scan/abort', requireAuth, requireOperator, async (c) => {
  const botId = c.req.param('botId');
  const session = c.get('session');

  const botData = await verifyBotOwnership(botId, session.id);
  if (!botData) {
    return c.json({ error: 'Bot not found or access denied' }, 404);
  }

  const botInstance = botLifecycleManager.getBot(botId);
  if (!botInstance) return c.json({ error: 'Bot is not running.' }, 400);
  let abortRequested;
  try { abortRequested = botInstance.abortScan(); }
  catch (error) { return c.json({ error: error.message }, 500); }
  if (!abortRequested) return c.json({ error: 'No abortable full scan is in progress.' }, 409);
  return c.json({ success: true, message: 'Scan abort requested' });
});

/**
 * GET /:botId/scan/config — Get scan config for a bot
 * T-02-07: Require auth, only return for user's bots
 */
storageScanRoutes.get('/:botId/scan/config', requireAuth, async (c) => {
  const botId = c.req.param('botId');
  const session = c.get('session');

  const botInstance = await verifyBotOwnership(botId, session.id);
  if (!botInstance) {
    return c.json({ error: 'Bot not found or access denied' }, 404);
  }

  const scanConfig = await db.query.scanConfigs.findFirst({
    where: eq(schema.scanConfigs.botId, botId),
  });

  // Return config or defaults
  return c.json({
    botId,
    scanMarkedEnabled: scanConfig?.scanMarkedEnabled ?? false,
    autoScanOnConnect: scanConfig?.autoScanOnConnect ?? false,
    scanIntervalMs: scanConfig?.scanIntervalMs ?? null,
    scanRadius: scanConfig?.scanRadius ?? 16,
    allowUnnamedOrders: scanConfig?.allowUnnamedOrders ?? true,
  });
});

/**
 * PUT /:botId/scan/config — Update scan config for a bot
 * T-02-06: Validate input, T-02-08: Validate botId ownership
 */
storageScanRoutes.put('/:botId/scan/config', requireAuth, requireOperator, async (c) => {
  const botId = c.req.param('botId');
  const session = c.get('session');

  const botInstance = await verifyBotOwnership(botId, session.id);
  if (!botInstance) {
    return c.json({ error: 'Bot not found or access denied' }, 404);
  }

  let body;
  try { body = await c.req.json(); } catch { return c.json({ error: 'Invalid scan configuration.' }, 400); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return c.json({ error: 'Invalid scan configuration.' }, 400);

  const updates = {};
  for (const key of ['scanMarkedEnabled', 'autoScanOnConnect', 'allowUnnamedOrders']) {
    if (body[key] === undefined) continue;
    if (typeof body[key] !== 'boolean') return c.json({ error: `${key} must be a boolean.` }, 400);
    if (key === 'scanMarkedEnabled') updates.scanMarkedEnabled = body[key];
    if (key === 'autoScanOnConnect') updates.autoScanOnConnect = body[key];
    if (key === 'allowUnnamedOrders') updates.allowUnnamedOrders = body[key];
  }
  const parseInteger = (raw) => typeof raw === 'number'
    ? raw
    : typeof raw === 'string' && /^-?\d+$/.test(raw.trim()) ? Number(raw) : NaN;
  if (body.scanIntervalMs !== undefined) {
    const val = body.scanIntervalMs === null ? null : parseInteger(body.scanIntervalMs);
    if (val !== null && (!Number.isSafeInteger(val) || val < 0 || val > 2_147_483_647)) {
      return c.json({ error: 'scanIntervalMs must be a whole number from 0 to 2147483647 or null.' }, 400);
    }
    updates.scanIntervalMs = val;
  }
  if (body.scanRadius !== undefined) {
    const val = parseInteger(body.scanRadius);
    if (!Number.isSafeInteger(val) || val < 1 || val > 128) {
      return c.json({ error: 'scanRadius must be an integer between 1 and 128' }, 400);
    }
    updates.scanRadius = val;
  }

  if (Object.keys(updates).length === 0) {
    return c.json({ error: 'No valid fields to update' }, 400);
  }

  // Upsert scan config
  const existing = await db.query.scanConfigs.findFirst({
    where: eq(schema.scanConfigs.botId, botId),
  });

  if (existing) {
    await db.update(schema.scanConfigs)
      .set(updates)
      .where(eq(schema.scanConfigs.id, existing.id));
  } else {
    await db.insert(schema.scanConfigs).values({
      id: crypto.randomUUID(),
      botId,
      scanMarkedEnabled: updates.scanMarkedEnabled ?? false,
      autoScanOnConnect: updates.autoScanOnConnect ?? false,
      scanIntervalMs: updates.scanIntervalMs ?? null,
      scanRadius: updates.scanRadius ?? 16,
      allowUnnamedOrders: updates.allowUnnamedOrders ?? true,
      createdAt: new Date(),
      ...updates,
    });
  }

  return c.json({ success: true });
});

/**
 * POST /:botId/rescan — Rescan a specific chest for a bot (D-10)
 * T-02-05: Validate coordinates are integers
 */
storageScanRoutes.post('/:botId/rescan', requireAuth, requireOperator, async (c) => {
  const botId = c.req.param('botId');
  const session = c.get('session');

  const botData = await verifyBotOwnership(botId, session.id);
  if (!botData) {
    return c.json({ error: 'Bot not found or access denied' }, 404);
  }

  let body;
  try { body = await c.req.json(); } catch { return c.json({ error: 'Invalid rescan request.' }, 400); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return c.json({ error: 'Invalid rescan request.' }, 400);
  const coordCheck = validateCoordinates(body.x, body.y, body.z);
  if (!coordCheck.valid) return c.json({ error: coordCheck.error }, 400);

  const botInstance = botLifecycleManager.getBot(botId);
  if (!botInstance) return c.json({ error: 'Bot is not running.' }, 400);
  if (botInstance.status !== 'IDLE' || botInstance.scanning) return c.json({ error: 'Bot is busy.' }, 409);

  try {
    const chest = await botInstance.rescanChest(coordCheck.x, coordCheck.y, coordCheck.z);
    const { saveScanResultsToDb } = await import('../utils/chest-helpers.js');
    await saveScanResultsToDb(botInstance, { found: 1, total: 1, complete: false, chests: [chest] }, 0);
    return c.json({ success: true, chest });
  } catch (error) {
    return c.json({ error: error.message }, 400);
  }
});

// ============================================================
// Bot-Scoped Chest Endpoints
// ============================================================

/**
 * GET /:botId — Get chests scoped to a specific bot
 * D-14a: Per-bot data isolation
 */
storageScanRoutes.get('/:botId', requireAuth, async (c) => {
  const botId = c.req.param('botId');
  const session = c.get('session');

  const botData = await verifyBotOwnership(botId, session.id);
  if (!botData) {
    return c.json({ error: 'Bot not found or access denied' }, 404);
  }

  const chests = await db.query.chestLocations.findMany({
    where: and(
      eq(schema.chestLocations.botId, botId),
      eq(schema.chestLocations.userId, session.id),
    ),
  });

  return c.json(chests);
});

/**
 * POST / — Create a chest location
 */
storageScanRoutes.post('/', requireAuth, requireOperator, async (c) => {
  const session = c.get('session');
  let body;
  try { body = await c.req.json(); } catch { return c.json({ error: 'Invalid chest data.' }, 400); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return c.json({ error: 'Invalid chest data.' }, 400);
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const targetItem = typeof (body.itemName ?? body.item) === 'string' ? (body.itemName ?? body.item).trim() : '';
  const botId = body.botId == null || body.botId === '' ? null : body.botId;
  const requestedServerId = body.serverId == null || body.serverId === '' ? null : body.serverId;
  if (!name || name.length > 80 || !targetItem || targetItem.length > 128) {
    return c.json({ error: 'Chest name and item name are required.' }, 400);
  }
  if ((botId !== null && typeof botId !== 'string') || (requestedServerId !== null && typeof requestedServerId !== 'string')) {
    return c.json({ error: 'Bot and server IDs must be strings.' }, 400);
  }

  const botData = botId ? await verifyBotOwnership(botId, session.id) : null;
  if (botId && !botData) return c.json({ error: 'Bot not found.' }, 404);
  const serverId = requestedServerId || botData?.serverId || null;
  if (serverId && !(await verifyServerOwnership(serverId, session.id))) return c.json({ error: 'Server not found.' }, 404);
  if (botId && requestedServerId && (!botData?.serverId || botData.serverId !== requestedServerId)) {
    return c.json({ error: 'A bot-specific chest must use the bot\'s assigned server.' }, 400);
  }

  const coordCheck = validateCoordinates(body.x, body.y, body.z);
  if (!coordCheck.valid) return c.json({ error: coordCheck.error }, 400);
  const minRank = String(body.minRank || 'public').toLowerCase();
  const status = String(body.status || 'active').toLowerCase();
  if (!['public', 'normal', 'vip', 'admin'].includes(minRank)) return c.json({ error: 'Unsupported minimum rank.' }, 400);
  if (!['active', 'unavailable', 'disabled'].includes(status)) return c.json({ error: 'Unsupported chest status.' }, 400);
  const description = body.description == null ? null : String(body.description).trim();
  const category = String(body.category || 'General').trim();
  if (description && description.length > 500) return c.json({ error: 'Description must be at most 500 characters.' }, 400);
  if (!category || category.length > 64) return c.json({ error: 'Category must be between 1 and 64 characters.' }, 400);

  const numericFields = [
    ['cooldownMinutes', body.cooldownMinutes ?? 0, 0, 525600],
    ['maxHourlyLimit', body.maxHourlyLimit ?? 0, 0, 100000],
    ['maxDailyLimit', body.maxDailyLimit ?? 0, 0, 100000],
    ['maxWithdrawPerOrder', body.maxWithdrawPerOrder ?? 64, 1, 64],
  ];
  const limits = {};
  for (const [key, raw, min, max] of numericFields) {
    const value = typeof raw === 'number' ? raw : typeof raw === 'string' && /^\d+$/.test(raw.trim()) ? Number(raw) : NaN;
    if (!Number.isSafeInteger(value) || value < min || value > max) return c.json({ error: `Invalid ${key}.` }, 400);
    limits[key] = value;
  }

  const chestId = crypto.randomUUID();
  await db.insert(schema.chestLocations).values({
    id: chestId,
    userId: session.id,
    serverId,
    botId,
    name,
    x: coordCheck.x,
    y: coordCheck.y,
    z: coordCheck.z,
    itemName: targetItem,
    description,
    source: 'manual',
    status,
    minRank,
    ...limits,
    category,
    createdAt: new Date(),
  });
  return c.json({ id: chestId, success: true }, 201);
});

/**
 * POST /:botId — Create a chest associated with a specific bot
 * D-14a: Per-bot data isolation
 */
storageScanRoutes.post('/:botId', requireAuth, requireOperator, async (c) => {
  const botId = c.req.param('botId');
  const session = c.get('session');

  const botData = await verifyBotOwnership(botId, session.id);
  if (!botData) {
    return c.json({ error: 'Bot not found or access denied' }, 404);
  }

  let body;
  try { body = await c.req.json(); } catch { return c.json({ error: 'Invalid chest data.' }, 400); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return c.json({ error: 'Invalid chest data.' }, 400);
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const targetItem = typeof (body.itemName ?? body.item) === 'string' ? (body.itemName ?? body.item).trim() : '';
  if (!name || name.length > 80 || !targetItem || targetItem.length > 128) {
    return c.json({ error: 'Chest name and item name are required.' }, 400);
  }
  const coordCheck = validateCoordinates(body.x, body.y, body.z);
  if (!coordCheck.valid) return c.json({ error: coordCheck.error }, 400);
  if (botData.serverId && !(await verifyServerOwnership(botData.serverId, session.id))) {
    return c.json({ error: 'The bot is assigned to a server you do not own.' }, 409);
  }
  const minRank = String(body.minRank || 'public').toLowerCase();
  const status = String(body.status || 'active').toLowerCase();
  if (!['public', 'normal', 'vip', 'admin'].includes(minRank)) return c.json({ error: 'Unsupported minimum rank.' }, 400);
  if (!['active', 'unavailable', 'disabled'].includes(status)) return c.json({ error: 'Unsupported chest status.' }, 400);
  const description = body.description == null ? null : String(body.description).trim();
  const category = String(body.category || 'General').trim();
  if (description && description.length > 500) return c.json({ error: 'Description must be at most 500 characters.' }, 400);
  if (!category || category.length > 64) return c.json({ error: 'Category must be between 1 and 64 characters.' }, 400);
  const limits = {};
  for (const [key, min, max, fallback] of [
    ['cooldownMinutes', 0, 525600, 0],
    ['maxHourlyLimit', 0, 100000, 0],
    ['maxDailyLimit', 0, 100000, 0],
    ['maxWithdrawPerOrder', 1, 64, 64],
  ]) {
    const raw = body[key] ?? fallback;
    const value = typeof raw === 'number' ? raw : typeof raw === 'string' && /^\d+$/.test(raw.trim()) ? Number(raw) : NaN;
    if (!Number.isSafeInteger(value) || value < min || value > max) return c.json({ error: `Invalid ${key}.` }, 400);
    limits[key] = value;
  }

  const chestId = crypto.randomUUID();
  await db.insert(schema.chestLocations).values({
    id: chestId,
    userId: session.id,
    serverId: botData.serverId || null,
    name,
    x: coordCheck.x,
    y: coordCheck.y,
    z: coordCheck.z,
    itemName: targetItem,
    description,
    source: 'manual',
    status,
    botId,
    minRank,
    ...limits,
    category,
    createdAt: new Date(),
  });
  return c.json({ id: chestId, success: true }, 201);
});

/**
 * PUT /:id — Update a chest location
 */
storageScanRoutes.put('/:id', requireAuth, requireOperator, async (c) => {
  const chestId = c.req.param('id');
  const session = c.get('session');
  const chest = await db.query.chestLocations.findFirst({
    where: and(eq(schema.chestLocations.id, chestId), eq(schema.chestLocations.userId, session.id)),
  });
  if (!chest) return c.json({ error: 'Chest not found' }, 404);

  let body;
  try { body = await c.req.json(); } catch { return c.json({ error: 'Invalid chest data.' }, 400); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return c.json({ error: 'Invalid chest data.' }, 400);
  const updates = {};
  let nextBot = chest.botId ? await verifyBotOwnership(chest.botId, session.id) : null;
  if (body.botId !== undefined) {
    if (body.botId !== null && body.botId !== '' && typeof body.botId !== 'string') return c.json({ error: 'Bot ID must be a string.' }, 400);
    nextBot = body.botId ? await verifyBotOwnership(body.botId, session.id) : null;
    if (body.botId && !nextBot) return c.json({ error: 'Bot not found.' }, 404);
    updates.botId = body.botId || null;
  }

  let nextServerId = chest.serverId;
  if (body.serverId !== undefined) {
    if (body.serverId !== null && body.serverId !== '' && typeof body.serverId !== 'string') return c.json({ error: 'Server ID must be a string.' }, 400);
    nextServerId = body.serverId || null;
  } else if (body.botId !== undefined) {
    nextServerId = nextBot?.serverId || null;
  }
  if (nextServerId && !(await verifyServerOwnership(nextServerId, session.id))) return c.json({ error: 'Server not found.' }, 404);
  if (nextBot && (nextBot.serverId || null) !== (nextServerId || null)) {
    return c.json({ error: 'A bot-specific chest must use the bot\'s assigned server.' }, 400);
  }
  if (body.serverId !== undefined || (body.botId !== undefined && nextServerId !== chest.serverId)) updates.serverId = nextServerId;

  if (body.name !== undefined) {
    if (typeof body.name !== 'string' || !body.name.trim() || body.name.trim().length > 80) return c.json({ error: 'Invalid chest name.' }, 400);
    updates.name = body.name.trim();
  }
  if (body.x !== undefined || body.y !== undefined || body.z !== undefined) {
    const coordinates = validateCoordinates(body.x ?? chest.x, body.y ?? chest.y, body.z ?? chest.z);
    if (!coordinates.valid) return c.json({ error: coordinates.error }, 400);
    if (body.x !== undefined) updates.x = coordinates.x;
    if (body.y !== undefined) updates.y = coordinates.y;
    if (body.z !== undefined) updates.z = coordinates.z;
  }
  if (body.itemName !== undefined || body.item !== undefined) {
    const item = body.itemName ?? body.item;
    if (typeof item !== 'string' || !item.trim() || item.trim().length > 128) return c.json({ error: 'Invalid item name.' }, 400);
    updates.itemName = item.trim();
  }
  if (body.description !== undefined) {
    if (body.description !== null && typeof body.description !== 'string') return c.json({ error: 'Invalid description.' }, 400);
    const description = body.description?.trim() || null;
    if (description && description.length > 500) return c.json({ error: 'Description must be at most 500 characters.' }, 400);
    updates.description = description;
  }
  if (body.status !== undefined) {
    const status = String(body.status).toLowerCase();
    if (!['active', 'unavailable', 'disabled'].includes(status)) return c.json({ error: 'Unsupported chest status.' }, 400);
    updates.status = status;
  }
  if (body.minRank !== undefined) {
    const minRank = String(body.minRank).toLowerCase();
    if (!['public', 'normal', 'vip', 'admin'].includes(minRank)) return c.json({ error: 'Unsupported minimum rank.' }, 400);
    updates.minRank = minRank;
  }
  for (const [key, min, max] of [
    ['cooldownMinutes', 0, 525600],
    ['maxHourlyLimit', 0, 100000],
    ['maxDailyLimit', 0, 100000],
    ['maxWithdrawPerOrder', 1, 64],
  ]) {
    if (body[key] !== undefined) {
      const raw = body[key];
      const value = typeof raw === 'number' ? raw : typeof raw === 'string' && /^\d+$/.test(raw.trim()) ? Number(raw) : NaN;
      if (!Number.isSafeInteger(value) || value < min || value > max) return c.json({ error: `Invalid ${key}.` }, 400);
      updates[key] = value;
    }
  }
  if (body.category !== undefined) {
    if (typeof body.category !== 'string' || !body.category.trim() || body.category.trim().length > 64) return c.json({ error: 'Invalid category.' }, 400);
    updates.category = body.category.trim();
  }
  if (Object.keys(updates).length === 0) return c.json({ error: 'No supported fields to update.' }, 400);

  await db.update(schema.chestLocations).set(updates).where(and(
    eq(schema.chestLocations.id, chestId), eq(schema.chestLocations.userId, session.id),
  ));
  return c.json({ success: true });
});

/**
 * PUT /:id/rules — Update chest access rules and limits
 */
storageScanRoutes.put('/:id/rules', requireAuth, requireOperator, async (c) => {
  const chestId = c.req.param('id');
  const session = c.get('session');
  const chest = await db.query.chestLocations.findFirst({
    where: and(eq(schema.chestLocations.id, chestId), eq(schema.chestLocations.userId, session.id)),
  });
  if (!chest) return c.json({ error: 'Chest not found' }, 404);

  let body;
  try { body = await c.req.json(); } catch { return c.json({ error: 'Invalid chest rules.' }, 400); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return c.json({ error: 'Invalid chest rules.' }, 400);
  const updates = {};
  if (body.minRank !== undefined) {
    const minRank = String(body.minRank).toLowerCase();
    if (!['public', 'normal', 'vip', 'admin'].includes(minRank)) return c.json({ error: 'Unsupported minimum rank.' }, 400);
    updates.minRank = minRank;
  }
  for (const [key, min, max] of [
    ['cooldownMinutes', 0, 525600],
    ['maxHourlyLimit', 0, 100000],
    ['maxDailyLimit', 0, 100000],
    ['maxWithdrawPerOrder', 1, 64],
  ]) {
    if (body[key] !== undefined) {
      const raw = body[key];
      const value = typeof raw === 'number' ? raw : typeof raw === 'string' && /^\d+$/.test(raw.trim()) ? Number(raw) : NaN;
      if (!Number.isSafeInteger(value) || value < min || value > max) return c.json({ error: `Invalid ${key}.` }, 400);
      updates[key] = value;
    }
  }
  if (body.category !== undefined) {
    if (typeof body.category !== 'string' || !body.category.trim() || body.category.trim().length > 64) return c.json({ error: 'Invalid category.' }, 400);
    updates.category = body.category.trim();
  }
  if (body.status !== undefined) {
    const status = String(body.status).toLowerCase();
    if (!['active', 'unavailable', 'disabled'].includes(status)) return c.json({ error: 'Unsupported chest status.' }, 400);
    updates.status = status;
  }
  if (Object.keys(updates).length === 0) return c.json({ error: 'No supported rule fields to update.' }, 400);

  await db.update(schema.chestLocations).set(updates).where(and(
    eq(schema.chestLocations.id, chestId), eq(schema.chestLocations.userId, session.id),
  ));
  return c.json({ success: true, updates });
});

/**
 * POST /:id/reset-cooldowns — Reset player cooldown records for a chest
 */
storageScanRoutes.post('/:id/reset-cooldowns', requireAuth, requireOperator, async (c) => {
  const chestId = c.req.param('id');
  const session = c.get('session');

  const chest = await db.query.chestLocations.findFirst({
    where: and(
      eq(schema.chestLocations.id, chestId),
      eq(schema.chestLocations.userId, session.id)
    ),
  });

  if (!chest) {
    return c.json({ error: 'Chest not found' }, 404);
  }

  const { chestRuleEngine } = await import('../services/chest-rule-engine.js');
  await chestRuleEngine.resetCooldowns(chest.botId || null, null, chestId);

  return c.json({ success: true, message: 'Cooldowns reset for chest' });
});
