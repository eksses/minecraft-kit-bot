import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, eq } from 'drizzle-orm';

const tempDir = mkdtempSync(join(tmpdir(), 'minecraft-kit-fleet-scan-'));
const originalCwd = process.cwd();
process.env.DATABASE_PATH = join(tempDir, 'fleet-scan-test.db');
process.env.NODE_ENV = 'test';

let db;
let schema;
let botLifecycleManager;
const ownerId = 'scan-owner';
const serverId = 'scan-server';
const botId = 'scan-bot';

before(async () => {
  const dbModule = await import('../db/index.js');
  db = dbModule.db;
  schema = dbModule.schema;
  dbModule.initDatabase();

  const now = new Date();
  await db.insert(schema.users).values({
    id: ownerId,
    username: 'scan_owner',
    email: 'scan_owner@local.invalid',
    passwordHash: 'unused-test-hash',
    role: 'admin',
    createdAt: now,
    updatedAt: now,
  });
  await db.insert(schema.servers).values({
    id: serverId,
    userId: ownerId,
    name: 'Scan test server',
    host: 'minecraft.example',
    port: 25565,
    version: '1.20.4',
    authType: 'offline',
    createdAt: now,
  });
  await db.insert(schema.bots).values({
    id: botId,
    userId: ownerId,
    serverId,
    name: 'Scan test bot',
    username: 'scan_test_bot',
    status: 'IDLE',
    createdAt: now,
  });

  botLifecycleManager = (await import('../services/bot-lifecycle.js')).botLifecycleManager;
  await import('./management.js');
});

after(() => {
  process.chdir(originalCwd);
  botLifecycleManager?.bots.delete(botId);
  db?.$client.close();
  rmSync(tempDir, { recursive: true, force: true });
});

test('fleet scan completion persists results without importing shared legacy chests into another tenant', async () => {
  process.chdir(tempDir);
  writeFileSync(join(tempDir, 'chestData.json'), JSON.stringify({
    'legacy-only-kit': { x: 1, y: 64, z: 1, item: 'diamond' },
  }));
  const bot = new EventEmitter();
  Object.assign(bot, {
    id: botId,
    userId: ownerId,
    serverId,
    name: 'Scan test bot',
    position: { x: 100, y: 64, z: 100 },
    sendCommand() {},
  });
  botLifecycleManager.bots.set(botId, bot);

  botLifecycleManager.emit('bot:spawned', { botId, userId: ownerId });
  bot.emit('scan_complete', {
    found: 1,
    total: 1,
    failed: 0,
    radius: 16,
    complete: true,
    chests: [{
      name: 'scan-kit',
      x: 104,
      y: 64,
      z: 100,
      item: 'diamond_sword',
      itemCount: 1,
      allItems: [{ name: 'diamond_sword', count: 1 }],
      source: 'scan',
      isDouble: false,
      lastScanned: Date.now(),
    }],
  });

  const deadline = Date.now() + 2_000;
  let rows = [];
  while (Date.now() < deadline) {
    rows = await db.select().from(schema.chestLocations).where(eq(schema.chestLocations.name, 'scan-kit'));
    if (rows.length > 0) break;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }

  assert.equal(rows.length, 1);
  assert.equal(rows[0].userId, ownerId);
  const legacyRows = await db.select().from(schema.chestLocations).where(eq(schema.chestLocations.name, 'legacy-only-kit'));
  assert.equal(legacyRows.length, 0, 'legacy global chest data must not be copied into this tenant');
  assert.equal(rows[0].botId, botId);
  assert.equal(rows[0].serverId, serverId);
  assert.deepEqual(JSON.parse(rows[0].allItems), [{ name: 'diamond_sword', count: 1 }]);

  const legacyBotId = 'legacy-bot';
  await db.insert(schema.bots).values({
    id: legacyBotId,
    userId: 'legacy-admin',
    name: 'Legacy test bot',
    username: 'legacy_test_bot',
    status: 'IDLE',
    createdAt: new Date(),
  });
  const legacyBot = new EventEmitter();
  Object.assign(legacyBot, {
    id: legacyBotId,
    userId: 'legacy-admin',
    serverId: null,
    name: 'Legacy test bot',
    position: { x: 0, y: 64, z: 0 },
    sendCommand() {},
  });
  botLifecycleManager.bots.set(legacyBotId, legacyBot);
  botLifecycleManager.emit('bot:spawned', { botId: legacyBotId, userId: 'legacy-admin' });

  const legacyDeadline = Date.now() + 2_000;
  let importedLegacyRows = [];
  while (Date.now() < legacyDeadline) {
    importedLegacyRows = await db.select().from(schema.chestLocations).where(and(
      eq(schema.chestLocations.name, 'legacy-only-kit'),
      eq(schema.chestLocations.botId, legacyBotId),
    ));
    if (importedLegacyRows.length > 0) break;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.equal(importedLegacyRows.length, 1, 'legacy data should remain importable for the reserved bootstrap owner');
  assert.equal(importedLegacyRows[0].userId, 'legacy-admin');
  botLifecycleManager.bots.delete(legacyBotId);
});
