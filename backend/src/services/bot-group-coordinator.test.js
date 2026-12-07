import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { eq } from 'drizzle-orm';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const tempDir = mkdtempSync(join(tmpdir(), 'minecraft-kit-bot-group-'));
process.env.DATABASE_PATH = join(tempDir, 'bot-group-test.db');

const [coordinatorModule, dbModule] = await Promise.all([
  import('./bot-group-coordinator.js'),
  import('../db/index.js'),
]);
const { BotGroupCoordinator } = coordinatorModule;
const { db, schema } = dbModule;
dbModule.initDatabase();

const coordinator = new BotGroupCoordinator();
const task = { itemName: 'Diamond Sword', sourceChestName: 'PvP Kit' };
const botChest = {
  id: 'bot-chest',
  botId: 'bot-1',
  name: 'pvp-kit',
  itemName: 'minecraft:diamond_sword',
};
const sharedChest = {
  id: 'shared-chest',
  botId: null,
  name: 'PvP Kit',
  itemName: 'Diamond Sword',
};

after(() => {
  coordinator.stop();
  db.$client.close();
  rmSync(tempDir, { recursive: true, force: true });
});

test('named chest selection matches normalized name and requested item', () => {
  assert.equal(coordinator.selectSourceChest(task, [sharedChest], 'bot-1'), sharedChest);
  assert.throws(
    () => coordinator.selectSourceChest({ ...task, itemName: 'Netherite Axe' }, [sharedChest], 'bot-1'),
    /not found for this bot/,
  );
});

test('named selection prefers a unique bot-specific chest over a shared chest', () => {
  assert.equal(coordinator.selectSourceChest(task, [sharedChest, botChest], 'bot-1'), botChest);
  assert.equal(coordinator.selectSourceChest(task, [sharedChest, botChest], 'bot-2'), sharedChest);
});

test('ambiguous named bot-specific or shared matches are rejected', () => {
  const duplicateBotChest = { ...botChest, id: 'bot-chest-2' };
  assert.throws(() => coordinator.selectSourceChest(task, [botChest, duplicateBotChest], 'bot-1'), /Several source chests/);

  const duplicateSharedChest = { ...sharedChest, id: 'shared-chest-2' };
  assert.throws(() => coordinator.selectSourceChest(task, [sharedChest, duplicateSharedChest], 'bot-2'), /Several source chests/);
});

test('unnamed selection matches normalized item and prefers bot-specific candidates', () => {
  const unnamedTask = { itemName: 'Diamond Sword', sourceChestName: '' };
  assert.equal(coordinator.selectSourceChest(unnamedTask, [sharedChest, botChest], 'bot-1'), botChest);
  assert.equal(coordinator.selectSourceChest(unnamedTask, [sharedChest], 'bot-1'), sharedChest);
});

test('missing or ambiguous item matches fail closed', () => {
  assert.throws(() => coordinator.selectSourceChest(task, [], 'bot-1'), /not found/);
  assert.throws(() => coordinator.selectSourceChest({ itemName: 'Diamond Sword' }, [sharedChest, { ...sharedChest, id: 'second' }], 'bot-1'), /More than one chest/);
});

test('source chests assigned to another server are not eligible for a bot', () => {
  const otherServerChest = { ...sharedChest, serverId: 'server-2' };
  assert.throws(
    () => coordinator.selectSourceChest(task, [otherServerChest], 'bot-1', 'server-1'),
    /not found for this bot/,
  );
  assert.equal(coordinator.selectSourceChest(task, [sharedChest], 'bot-1', 'server-1'), sharedChest);
  assert.equal(coordinator.selectSourceChest(task, [otherServerChest], 'bot-1', 'server-2'), otherServerChest);
});

test('startup requeues interrupted delivery tasks without consuming a retry', async () => {
  const groupId = 'restart-test-group';
  const taskId = 'restart-test-task';
  await db.insert(schema.botGroups).values({
    id: groupId,
    userId: 'legacy-admin',
    name: 'Restart recovery test',
    loadBalancing: 'nearest',
    maxConcurrent: 1,
    createdAt: new Date(),
  });
  await db.insert(schema.deliveryQueue).values({
    id: taskId,
    groupId,
    userId: 'legacy-admin',
    status: 'IN_PROGRESS',
    itemName: 'diamond_sword',
    itemCount: 1,
    targetX: 0,
    targetY: 70,
    targetZ: 0,
    retryCount: 1,
    maxRetries: 3,
    lockedAt: new Date(),
    startedAt: new Date(),
    createdAt: new Date(),
  });

  await coordinator.start();
  coordinator.stop();

  const [recovered] = await db.select().from(schema.deliveryQueue).where(eq(schema.deliveryQueue.id, taskId));
  assert.equal(recovered.status, 'PENDING');
  assert.equal(recovered.assignedBotId, null);
  assert.equal(recovered.lockedAt, null);
  assert.equal(recovered.startedAt, null);
  assert.equal(recovered.retryCount, 1);
  assert.match(recovered.errorMessage, /interrupted server session/i);
});
