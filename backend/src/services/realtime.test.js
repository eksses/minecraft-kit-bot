import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const tempDir = mkdtempSync(join(tmpdir(), 'minecraft-kit-realtime-'));
process.env.DATABASE_PATH = join(tempDir, 'realtime-test.db');
process.env.CORS_ORIGINS = 'https://dashboard.example.test,http://localhost:5173';
const dbModule = await import('../db/index.js');
dbModule.initDatabase();
const { db, schema } = dbModule;
const { WebSocket } = await import('ws');
const { RealtimeServer, isAllowedWebSocketOrigin } = await import('./realtime.js');
const { botGroupCoordinator } = await import('./bot-group-coordinator.js');

after(() => {
  dbModule.db.$client.close();
  rmSync(tempDir, { recursive: true, force: true });
});

test('WebSocket origin validation accepts configured and same-origin requests only', () => {
  assert.equal(isAllowedWebSocketOrigin({ headers: { origin: 'https://dashboard.example.test', host: 'api.internal' } }), true);
  assert.equal(isAllowedWebSocketOrigin({ headers: { origin: 'http://localhost:5173', host: 'api.internal' } }), true);
  assert.equal(isAllowedWebSocketOrigin({ headers: { origin: 'https://dashboard.example.test', host: 'dashboard.example.test' }, socket: { encrypted: true } }), true);
  assert.equal(isAllowedWebSocketOrigin({ headers: { origin: 'https://attacker.example', host: 'api.internal' } }), false);
  assert.equal(isAllowedWebSocketOrigin({ headers: { origin: 'not an origin', host: 'api.internal' } }), false);
  assert.equal(isAllowedWebSocketOrigin({ headers: { host: 'api.internal' } }), true);
});

test('realtime subscriptions cannot cross user ownership boundaries', async () => {
  const ownerId = randomUUID();
  const otherOwnerId = randomUUID();
  const ownBotId = randomUUID();
  const otherBotId = randomUUID();
  const now = new Date();
  await db.insert(schema.users).values([
    { id: ownerId, username: `rt_owner_${ownerId.slice(0, 8)}`, email: `${ownerId}@local.invalid`, passwordHash: 'test', role: 'operator', createdAt: now, updatedAt: now },
    { id: otherOwnerId, username: `rt_other_${otherOwnerId.slice(0, 8)}`, email: `${otherOwnerId}@local.invalid`, passwordHash: 'test', role: 'operator', createdAt: now, updatedAt: now },
  ]);
  await db.insert(schema.bots).values([
    { id: ownBotId, userId: ownerId, name: 'Owned bot', username: `own_${ownBotId.slice(0, 8)}`, status: 'OFFLINE', createdAt: now },
    { id: otherBotId, userId: otherOwnerId, name: 'Other bot', username: `other_${otherBotId.slice(0, 8)}`, status: 'OFFLINE', createdAt: now },
  ]);

  try {
    const realtime = new RealtimeServer();
    realtime.isConnectionActive = () => true;
    const messages = [];
    const client = {
      readyState: WebSocket.OPEN,
      userId: ownerId,
      role: 'operator',
      subscribedBots: new Set(),
      subscribedSwarms: new Set(),
      send: (message) => messages.push(JSON.parse(message)),
    };

    await realtime.handleMessage(client, { type: 'subscribe_bot', botId: ownBotId });
    assert.equal(client.subscribedBots.has(ownBotId), true);
    await realtime.handleMessage(client, { type: 'subscribe_bot', botId: otherBotId });
    assert.equal(client.subscribedBots.has(otherBotId), false);
    assert.deepEqual(messages, [{ type: 'error', message: 'Bot not found.' }]);
  } finally {
    await db.delete(schema.users).where(eq(schema.users.id, ownerId));
    await db.delete(schema.users).where(eq(schema.users.id, otherOwnerId));
  }
});

test('canonical and legacy group subscriptions preserve ownership and share a subscription set', async () => {
  const ownerId = randomUUID();
  const otherOwnerId = randomUUID();
  const groupId = randomUUID();
  const now = new Date();
  await db.insert(schema.users).values([
    { id: ownerId, username: `group_owner_${ownerId.slice(0, 8)}`, email: `${ownerId}@local.invalid`, passwordHash: 'test', role: 'operator', createdAt: now, updatedAt: now },
    { id: otherOwnerId, username: `group_other_${otherOwnerId.slice(0, 8)}`, email: `${otherOwnerId}@local.invalid`, passwordHash: 'test', role: 'operator', createdAt: now, updatedAt: now },
  ]);
  await db.insert(schema.botGroups).values({
    id: groupId,
    userId: ownerId,
    name: 'Realtime compatibility group',
    loadBalancing: 'nearest',
    maxConcurrent: 1,
    createdAt: now,
  });

  try {
    const realtime = new RealtimeServer();
    realtime.isConnectionActive = () => true;
    const messages = [];
    const subscriptions = new Set();
    const client = {
      readyState: WebSocket.OPEN,
      userId: ownerId,
      role: 'operator',
      subscribedGroups: subscriptions,
      subscribedSwarms: subscriptions,
      send: (message) => messages.push(JSON.parse(message)),
    };

    await realtime.handleMessage(client, { type: 'subscribe_group', groupId });
    assert.equal(subscriptions.has(groupId), true);
    await realtime.handleMessage(client, { type: 'unsubscribe_group', groupId });
    assert.equal(subscriptions.has(groupId), false);
    await realtime.handleMessage(client, { type: 'subscribe_swarm', swarmId: groupId });
    assert.equal(subscriptions.has(groupId), true);
    await realtime.handleMessage(client, { type: 'subscribe_group', groupId: 'not-owned' });
    assert.deepEqual(messages, [{ type: 'error', message: 'Bot group not found.' }]);
  } finally {
    await db.delete(schema.users).where(eq(schema.users.id, ownerId));
    await db.delete(schema.users).where(eq(schema.users.id, otherOwnerId));
  }
});

test('viewers cannot send bot commands over realtime', async () => {
  const realtime = new RealtimeServer();
  realtime.isConnectionActive = () => true;
  const messages = [];
  const client = {
    readyState: WebSocket.OPEN,
    userId: 'viewer-1',
    role: 'viewer',
    send: (message) => messages.push(JSON.parse(message)),
  };

  await realtime.handleMessage(client, { type: 'bot:command', botId: 'owned-bot', command: '/say hello' });
  assert.deepEqual(messages, [{ type: 'error', message: 'Operator access required.' }]);
});

test('task updates emit canonical group messages and legacy swarm aliases', () => {
  const realtime = new RealtimeServer();
  const forwarded = [];
  realtime.broadcastToGroupSubscribers = (groupId, message) => forwarded.push({ groupId, message });
  const eventNames = ['task:created', 'task:locked', 'task:started', 'task:completed', 'task:failed', 'task:cancelled', 'task:released'];
  const existingListeners = new Map(eventNames.map((eventName) => [eventName, new Set(botGroupCoordinator.listeners(eventName))]));

  try {
    realtime.setupGroupEventForwarding();
    botGroupCoordinator.emit('task:created', { groupId: 'group-1', taskId: 'task-1', userId: 'owner-1' });
    assert.equal(forwarded.length, 2);
    assert.deepEqual(forwarded.map(({ message }) => message.type).sort(), ['group:task_created', 'swarm:task_created']);
    assert.equal(forwarded.every(({ groupId }) => groupId === 'group-1'), true);
    assert.equal(forwarded.find(({ message }) => message.type === 'group:task_created').message.groupId, 'group-1');
    assert.equal(forwarded.find(({ message }) => message.type === 'swarm:task_created').message.swarmId, 'group-1');
  } finally {
    for (const eventName of eventNames) {
      for (const listener of botGroupCoordinator.listeners(eventName)) {
        if (!existingListeners.get(eventName).has(listener)) botGroupCoordinator.removeListener(eventName, listener);
      }
    }
  }
});

test('group broadcast alias stays inside the owning user and requires subscription', () => {
  const realtime = new RealtimeServer();
  realtime.isConnectionActive = (client) => client.readyState === WebSocket.OPEN;
  const messages = { owner: [], other: [], unsubscribed: [] };
  const makeClient = (userId, subscribedSwarms, target) => ({
    userId,
    readyState: WebSocket.OPEN,
    subscribedSwarms: new Set(subscribedSwarms),
    send: (message) => target.push(JSON.parse(message)),
  });
  realtime.clients.set('owner-1', new Set([makeClient('owner-1', ['swarm-1'], messages.owner)]));
  realtime.clients.set('owner-2', new Set([makeClient('owner-2', ['swarm-1'], messages.other)]));
  realtime.clients.set('owner-1-unsubscribed', new Set([makeClient('owner-1-unsubscribed', [], messages.unsubscribed)]));

  realtime.broadcastToSwarmSubscribers('swarm-1', {
    type: 'swarm:task_released',
    swarmId: 'swarm-1',
    userId: 'owner-1',
    data: { taskId: 'task-1' },
  });

  assert.equal(messages.owner.length, 1);
  assert.equal(messages.owner[0].data.taskId, 'task-1');
  assert.equal('userId' in messages.owner[0], false);
  assert.equal(messages.other.length, 0);
  assert.equal(messages.unsubscribed.length, 0);
});
