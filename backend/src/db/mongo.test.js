import assert from 'node:assert/strict';
import test from 'node:test';
import { and, eq, gt, isNull, or, sql } from 'drizzle-orm';
import * as schema from './schema.js';
import { compileMongoFilter, createMongoDatabase } from './mongo.js';

function metadataFor(table) {
  return {
    propertiesByColumn: new Map(Object.entries(table).filter(([, column]) => column?.table).map(([key, column]) => [column, key])),
  };
}

function matches(document, filter = {}) {
  return Object.entries(filter).every(([key, value]) => {
    if (key === '$and') return value.every((part) => matches(document, part));
    if (key === '$or') return value.some((part) => matches(document, part));
    if (key === '$nor') return !value.some((part) => matches(document, part));
    const actual = document[key];
    if (value && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Date)) {
      return Object.entries(value).every(([operator, expected]) => {
        if (operator === '$ne') return actual !== expected;
        if (operator === '$gt') return actual > expected;
        if (operator === '$gte') return actual >= expected;
        if (operator === '$lt') return actual < expected;
        if (operator === '$lte') return actual <= expected;
        if (operator === '$in') return expected.includes(actual);
        if (operator === '$exists') return expected ? Object.hasOwn(document, key) : !Object.hasOwn(document, key);
        return false;
      });
    }
    return actual === value || (actual === undefined && value === null);
  });
}

class FakeCursor {
  constructor(rows) { this.rows = rows; }
  sort(sort) {
    const [[field, direction]] = Object.entries(sort);
    this.rows.sort((a, b) => (a[field] > b[field] ? 1 : a[field] < b[field] ? -1 : 0) * direction);
    return this;
  }
  skip(count) { this.rows = this.rows.slice(count); return this; }
  limit(count) { this.rows = this.rows.slice(0, count); return this; }
  async toArray() { return structuredClone(this.rows); }
}

class FakeCollection {
  constructor() { this.rows = []; this.sequence = 0; }
  async createIndex() { return 'fake-index'; }
  find(filter = {}) { return new FakeCursor(this.rows.filter((row) => matches(row, filter))); }
  async findOne(filter = {}) { return structuredClone(this.rows.find((row) => matches(row, filter)) || null); }
  async countDocuments(filter = {}) { return this.rows.filter((row) => matches(row, filter)).length; }
  async insertOne(document) {
    const row = { ...structuredClone(document), _id: `fake-${++this.sequence}` };
    this.rows.push(row);
    return { acknowledged: true, insertedId: row._id };
  }
  async insertMany(documents) {
    const insertedIds = {};
    for (const [index, document] of documents.entries()) insertedIds[index] = (await this.insertOne(document)).insertedId;
    return { acknowledged: true, insertedCount: documents.length, insertedIds };
  }
  async updateOne(filter, update, { upsert = false } = {}) {
    let row = this.rows.find((candidate) => matches(candidate, filter));
    if (!row && upsert) {
      row = { ...filter, _id: `fake-${++this.sequence}` };
      this.rows.push(row);
    }
    if (!row) return { matchedCount: 0, modifiedCount: 0 };
    Object.assign(row, structuredClone(update.$set || {}));
    return { matchedCount: 1, modifiedCount: 1 };
  }
  async updateMany(filter, update) {
    const rows = this.rows.filter((row) => matches(row, filter));
    for (const row of rows) Object.assign(row, structuredClone(update.$set || {}));
    return { matchedCount: rows.length, modifiedCount: rows.length };
  }
  async findOneAndUpdate(filter, update) {
    const row = this.rows.find((candidate) => matches(candidate, filter));
    if (!row) return null;
    Object.assign(row, structuredClone(update.$set || {}));
    return structuredClone(row);
  }
  async deleteMany(filter) {
    const before = this.rows.length;
    this.rows = this.rows.filter((row) => !matches(row, filter));
    return { deletedCount: before - this.rows.length };
  }
  aggregate(stages) {
    let rows = [...this.rows];
    for (const stage of stages) {
      if (stage.$match) rows = rows.filter((row) => matches(row, stage.$match));
      if (stage.$group) {
        const field = stage.$group._id.slice(1);
        const grouped = new Map();
        for (const row of rows) {
          const key = row[field] ?? null;
          grouped.set(key, (grouped.get(key) || 0) + 1);
        }
        rows = [...grouped].map(([_id, count]) => ({ _id, count }));
      }
    }
    return new FakeCursor(rows);
  }
}

function createFakeDatabase() {
  const collections = new Map();
  const database = {
    collection(name) {
      if (!collections.has(name)) collections.set(name, new FakeCollection());
      return collections.get(name);
    },
  };
  const client = {
    startSession: () => ({
      withTransaction: async (callback) => callback(),
      endSession: async () => {},
    }),
  };
  return { adapter: createMongoDatabase({ client, database, schema }), database };
}

test('Mongo filter compiler translates Drizzle equality, null, ranges, AND, and OR expressions', () => {
  const metadata = metadataFor(schema.bots);
  assert.deepEqual(compileMongoFilter(eq(schema.bots.id, 'bot-1'), metadata), { id: 'bot-1' });
  assert.deepEqual(compileMongoFilter(isNull(schema.bots.serverId), metadata), { serverId: null });
  assert.deepEqual(compileMongoFilter(gt(schema.bots.health, 5), metadata), { health: { $gt: 5 } });
  assert.deepEqual(compileMongoFilter(and(
    eq(schema.bots.userId, 'user-1'),
    or(eq(schema.bots.status, 'IDLE'), eq(schema.bots.status, 'WORKING')),
  ), metadata), {
    $and: [
      { userId: 'user-1' },
      { $or: [{ status: 'IDLE' }, { status: 'WORKING' }] },
    ],
  });
});

test('Mongo adapter supports application CRUD, relational lookups, projections, and grouped counts', async () => {
  const { adapter: db } = createFakeDatabase();
  const now = new Date('2026-12-06T00:00:00.000Z');
  await db.insert(schema.users).values({
    id: 'user-1', username: 'builder', email: 'builder@example.test', passwordHash: 'hash',
    role: 'operator', createdAt: now, updatedAt: now,
  });
  await db.insert(schema.users).values({
    id: 'user-2', username: 'helper', email: 'helper@example.test', passwordHash: 'hash',
    role: 'viewer', createdAt: now, updatedAt: now,
  });

  const user = await db.query.users.findFirst({
    where: (columns, { and, eq }) => and(eq(columns.username, 'builder'), eq(columns.role, 'operator')),
  });
  assert.equal(user.id, 'user-1');
  assert.ok(user.createdAt instanceof Date);
  assert.equal(user.role, 'operator');

  const changed = await db.update(schema.users)
    .set({ role: 'viewer' })
    .where(eq(schema.users.id, 'user-1'))
    .returning({ id: schema.users.id, role: schema.users.role });
  assert.deepEqual(changed, [{ id: 'user-1', role: 'viewer' }]);

  const totals = await db.select({ count: sql`count(*)` }).from(schema.users);
  assert.deepEqual(totals, [{ count: 2 }]);

  await db.insert(schema.deliveryQueue).values([
    { id: 'task-1', groupId: 'group-1', userId: 'user-1', itemName: 'stone', targetX: 1, targetY: 64, targetZ: 2, createdAt: now },
    { id: 'task-2', groupId: 'group-1', userId: 'user-1', itemName: 'dirt', targetX: 2, targetY: 64, targetZ: 3, createdAt: now },
    { id: 'task-3', groupId: 'group-1', userId: 'user-1', itemName: 'wood', targetX: 3, targetY: 64, targetZ: 4, createdAt: now },
  ]);
  const counts = await db.select({ assignedBotId: schema.deliveryQueue.assignedBotId, count: sql`count(*)` })
    .from(schema.deliveryQueue)
    .where(eq(schema.deliveryQueue.groupId, 'group-1'))
    .groupBy(schema.deliveryQueue.assignedBotId);
  assert.deepEqual(counts, [{ assignedBotId: null, count: 3 }]);
});

test('Mongo adapter applies declared cascade and set-null relationships during deletes', async () => {
  const { adapter: db, database } = createFakeDatabase();
  const now = new Date();
  await db.insert(schema.users).values({
    id: 'owner', username: 'owner', email: 'owner@example.test', passwordHash: 'hash', role: 'admin', createdAt: now, updatedAt: now,
  });
  await db.insert(schema.servers).values({ id: 'server-1', userId: 'owner', name: 'world', host: 'localhost', createdAt: now });
  await db.insert(schema.botGroups).values({ id: 'group-1', userId: 'owner', name: 'group', createdAt: now });
  await db.insert(schema.bots).values({
    id: 'bot-1', userId: 'owner', serverId: 'server-1', groupId: 'group-1', name: 'worker', username: 'worker', createdAt: now,
  });
  await db.insert(schema.botLogs).values({ id: 'log-1', botId: 'bot-1', message: 'ready', createdAt: now });

  await db.delete(schema.users).where(eq(schema.users.id, 'owner'));

  assert.equal(await database.collection('users').countDocuments({}), 0);
  assert.equal(await database.collection('servers').countDocuments({}), 0);
  assert.equal(await database.collection('bots').countDocuments({}), 0);
  assert.equal(await database.collection('bot_logs').countDocuments({}), 0);
});
