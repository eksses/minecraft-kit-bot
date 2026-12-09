import assert from 'node:assert/strict';
import test from 'node:test';
import { postgresSchema } from './postgres-schema.js';
import { initPostgresDatabase } from './postgres-database.js';

test('PostgreSQL initializer emits idempotent schema/index DDL without a live connection', async () => {
  const statements = [];
  const inserts = [];
  const pool = {
    async query(statement) {
      statements.push(statement);
      if (statement.startsWith('SELECT COUNT(*)')) return { rows: [{ count: 0 }] };
      return { rows: [] };
    },
  };
  const db = {
    select: () => ({ from: async () => [] }),
    insert: (table) => ({
      values: (values) => ({
        onConflictDoNothing: async (options) => inserts.push({ table, values, options }),
      }),
    }),
    update: () => ({ set: () => ({ where: async () => [] }) }),
  };

  await initPostgresDatabase({ pool, db, schema: postgresSchema });

  const createStatements = statements.filter((statement) => statement.startsWith('CREATE TABLE IF NOT EXISTS'));
  assert.equal(createStatements.length, Object.keys(postgresSchema).length);
  assert.ok(createStatements.some((statement) => /FOREIGN KEY \("user_id"\) REFERENCES "users"/.test(statement)));
  assert.ok(createStatements.some((statement) => /UNIQUE \("swarm_id", "key"\)/.test(statement)));
  assert.ok(statements.some((statement) => /ADD COLUMN IF NOT EXISTS/.test(statement)));
  assert.ok(statements.some((statement) => /CREATE UNIQUE INDEX IF NOT EXISTS idx_swarm_memory_group_key_unique/.test(statement)));
  assert.ok(statements.some((statement) => /DELETE FROM app_settings WHERE key IN/.test(statement)));
  assert.equal(inserts.length, 5, 'seeds the legacy admin and four environment defaults');
  assert.equal(inserts[0].table, postgresSchema.users);
  assert.ok(inserts.slice(1).every(({ table }) => table === postgresSchema.appSettings));
});
