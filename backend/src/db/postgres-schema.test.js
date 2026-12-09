import assert from 'node:assert/strict';
import test from 'node:test';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { eq, getTableColumns, getTableName } from 'drizzle-orm';
import * as sqliteSchema from './schema.js';
import { postgresSchema } from './postgres-schema.js';

test('PostgreSQL schema preserves the existing Drizzle tables, names, and property keys', () => {
  assert.deepEqual(Object.keys(postgresSchema).sort(), Object.keys(sqliteSchema)
    .filter((key) => sqliteSchema[key]?.[Symbol.for('drizzle:IsDrizzleTable')])
    .sort());
  for (const [key, postgresTable] of Object.entries(postgresSchema)) {
    assert.equal(getTableName(postgresTable), getTableName(sqliteSchema[key]));
    assert.deepEqual(Object.keys(getTableColumns(postgresTable)), Object.keys(getTableColumns(sqliteSchema[key])));
  }
});

test('PostgreSQL schema compiles native timestamp, boolean, and composite-key queries', async () => {
  const pool = new Pool({ connectionString: 'postgresql://test:test@127.0.0.1:5432/schema_test' });
  try {
    const db = drizzle(pool, { schema: postgresSchema });
    const userQuery = db.select().from(postgresSchema.users).where(eq(postgresSchema.users.id, 'user-1'));
    assert.match(userQuery.toSQL().sql, /from "users"/);
    assert.match(userQuery.toSQL().sql, /created_at/);
    assert.deepEqual(userQuery.toSQL().params, ['user-1']);

    const relationalQuery = db.query.users.findFirst({ where: eq(postgresSchema.users.id, 'user-2') });
    assert.match(relationalQuery.toSQL().sql, /from \"users\" \"users\"/);
    assert.deepEqual(relationalQuery.toSQL().params, ['user-2', 1]);

    const updateQuery = db.update(postgresSchema.users)
      .set({ role: 'viewer', updatedAt: new Date() })
      .where(eq(postgresSchema.users.id, 'user-1'))
      .returning({ id: postgresSchema.users.id })
      .toSQL();
    assert.match(updateQuery.sql, /update \"users\"/);
    assert.match(updateQuery.sql, /returning \"id\"/);
    assert.equal(updateQuery.params.includes('viewer'), true);

    const insertQuery = db.insert(postgresSchema.chestLocations).values({
      id: 'chest-1', userId: 'user-1', name: 'kit', x: 0, y: 64, z: 0,
      itemName: 'stone', isDouble: true, createdAt: new Date(),
    }).toSQL();
    assert.match(insertQuery.sql, /"is_double"/);
    assert.equal(insertQuery.params.includes(true), true);

    const compositeTable = postgresSchema.pluginSettings;
    assert.deepEqual(Object.keys(getTableColumns(compositeTable)), ['pluginId', 'key', 'value', 'createdAt', 'updatedAt']);
  } finally {
    await pool.end();
  }
});
