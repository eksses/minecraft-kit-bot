import { getTableName } from 'drizzle-orm';
import { credentialVault } from '../security/credential-vault.js';
import { postgresTableEntries } from './postgres-schema.js';

function quoteIdentifier(value) {
  return `"${String(value).replaceAll('"', '""')}"`;
}

function sqlDefault(value) {
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  if (typeof value === 'number') return String(value);
  if (typeof value === 'string') return `'${value.replaceAll("'", "''")}'`;
  return null;
}

function postgresType(column) {
  if (column.dataType === 'boolean') return 'BOOLEAN';
  if (column.dataType === 'date') return 'TIMESTAMPTZ';
  if (column.columnType === 'SQLiteReal') return 'REAL';
  if (column.dataType === 'number') return 'INTEGER';
  return 'TEXT';
}

function orderTablesForForeignKeys(entries) {
  const pending = [...entries];
  const ordered = [];
  const created = new Set();
  while (pending.length > 0) {
    const readyIndex = pending.findIndex(({ config, sqliteTable }) => config.foreignKeys.every((foreignKey) => {
      const parentName = getTableName(foreignKey.reference().foreignTable);
      return parentName === getTableName(sqliteTable) || created.has(parentName);
    }));
    if (readyIndex < 0) {
      throw new Error('The database schema contains a foreign-key cycle that cannot be initialized automatically.');
    }
    const [entry] = pending.splice(readyIndex, 1);
    ordered.push(entry);
    created.add(getTableName(entry.sqliteTable));
  }
  return ordered;
}

function createTableSql({ sqliteTable, config }) {
  const tableName = getTableName(sqliteTable);
  const definitions = config.columns.map((column) => {
    const pieces = [quoteIdentifier(column.name), postgresType(column)];
    if (column.notNull) pieces.push('NOT NULL');
    if (column.hasDefault && column.default !== undefined) {
      const defaultValue = sqlDefault(column.default);
      if (defaultValue !== null) pieces.push(`DEFAULT ${defaultValue}`);
    }
    if (column.primary) pieces.push('PRIMARY KEY');
    if (column.isUnique) pieces.push('UNIQUE');
    return pieces.join(' ');
  });

  for (const key of config.primaryKeys) {
    const columns = key.columns.map((column) => quoteIdentifier(column.name));
    definitions.push(`PRIMARY KEY (${columns.join(', ')})`);
  }

  for (const foreignKey of config.foreignKeys) {
    const reference = foreignKey.reference();
    const childColumns = reference.columns.map((column) => quoteIdentifier(column.name));
    const parentColumns = reference.foreignColumns.map((column) => quoteIdentifier(column.name));
    let definition = `FOREIGN KEY (${childColumns.join(', ')}) REFERENCES ${quoteIdentifier(getTableName(reference.foreignTable))} (${parentColumns.join(', ')})`;
    if (foreignKey.onDelete) definition += ` ON DELETE ${foreignKey.onDelete.toUpperCase()}`;
    if (foreignKey.onUpdate) definition += ` ON UPDATE ${foreignKey.onUpdate.toUpperCase()}`;
    definitions.push(definition);
  }

  if (tableName === 'swarm_memory') {
    definitions.push(`UNIQUE (${quoteIdentifier('swarm_id')}, ${quoteIdentifier('key')})`);
  }

  return `CREATE TABLE IF NOT EXISTS ${quoteIdentifier(tableName)} (${definitions.join(', ')})`;
}

async function applySchema(pool) {
  for (const entry of orderTablesForForeignKeys(postgresTableEntries)) {
    await pool.query(createTableSql(entry));
    // Keep startup tolerant of database volumes created by an earlier version
    // of this application. PostgreSQL has no ADD COLUMN IF NOT EXISTS in the
    // CREATE TABLE path, so the additive statements are idempotent.
    for (const column of entry.config.columns) {
      const defaultValue = column.hasDefault && column.default !== undefined ? sqlDefault(column.default) : null;
      const parts = [postgresType(column)];
      if (defaultValue !== null) parts.push(`DEFAULT ${defaultValue}`);
      if (column.notNull) parts.push('NOT NULL');
      await pool.query(
        `ALTER TABLE ${quoteIdentifier(getTableName(entry.sqliteTable))} ADD COLUMN IF NOT EXISTS ${quoteIdentifier(column.name)} ${parts.join(' ')}`,
      );
    }
  }

  const indexes = [
    'CREATE INDEX IF NOT EXISTS idx_auth_identities_user_id ON auth_identities(user_id)',
    'CREATE INDEX IF NOT EXISTS idx_action_events_created_at ON action_events(created_at)',
    'CREATE INDEX IF NOT EXISTS idx_action_events_page_time ON action_events(page, created_at)',
    'CREATE INDEX IF NOT EXISTS idx_action_events_action_time ON action_events(action, created_at)',
    'CREATE INDEX IF NOT EXISTS idx_bots_user_id ON bots(user_id)',
    'CREATE INDEX IF NOT EXISTS idx_bots_server_id ON bots(server_id)',
    'CREATE INDEX IF NOT EXISTS idx_bots_swarm_id ON bots(swarm_id)',
    'CREATE INDEX IF NOT EXISTS idx_bots_status ON bots(status)',
    'CREATE INDEX IF NOT EXISTS idx_delivery_queue_swarm_id ON delivery_queue(swarm_id)',
    'CREATE INDEX IF NOT EXISTS idx_delivery_queue_status ON delivery_queue(status)',
    'CREATE INDEX IF NOT EXISTS idx_delivery_queue_assigned_bot_id ON delivery_queue(assigned_bot_id)',
    'CREATE INDEX IF NOT EXISTS idx_swarm_memory_swarm_id ON swarm_memory(swarm_id)',
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_swarm_memory_group_key_unique ON swarm_memory(swarm_id, key)',
    'CREATE INDEX IF NOT EXISTS idx_bot_logs_bot_id ON bot_logs(bot_id)',
    'CREATE INDEX IF NOT EXISTS idx_chest_locations_user_id ON chest_locations(user_id)',
    'CREATE INDEX IF NOT EXISTS idx_player_cooldowns_bot_player ON player_cooldowns(bot_id, player_name)',
    'CREATE INDEX IF NOT EXISTS idx_player_whitelist_bot_player ON player_whitelist(bot_id, player_name)',
  ];
  for (const index of indexes) await pool.query(index);
}

function getEnvironmentDefaults() {
  const defaults = {
    IP: process.env.IP || '6b6t.org',
    PORT: process.env.PORT || '25565',
    VERSION: process.env.VERSION || '1.17',
    SERVER_PORT: process.env.SERVER_PORT || '8081',
  };
  return Object.entries(defaults);
}

async function migrateCredentials(db, schema) {
  const rows = await db.select({
    id: schema.bots.id,
    passwordEncrypted: schema.bots.passwordEncrypted,
    authPassword: schema.bots.authPassword,
  }).from(schema.bots);
  for (const row of rows) {
    const passwordEncrypted = row.passwordEncrypted && !credentialVault.isEncrypted(row.passwordEncrypted)
      ? credentialVault.encrypt(row.passwordEncrypted)
      : row.passwordEncrypted;
    const authPassword = row.authPassword && !credentialVault.isEncrypted(row.authPassword)
      ? credentialVault.encrypt(row.authPassword)
      : row.authPassword;
    if (passwordEncrypted !== row.passwordEncrypted || authPassword !== row.authPassword) {
      await db.update(schema.bots).set({ passwordEncrypted, authPassword }).where((columns, { eq }) => eq(columns.id, row.id));
    }
  }
}

export async function initPostgresDatabase({ pool, db, schema }) {
  await pool.query('SELECT 1');
  await applySchema(pool);
  await migrateCredentials(db, schema);
  await pool.query("DELETE FROM app_settings WHERE key IN ('BOTNAME', 'PASSWORD', 'UI_USER', 'UI_PASSWORD', 'SESSION_SECRET', 'WS_PORT')");

  await db.insert(schema.users).values({
    id: 'legacy-admin',
    username: 'admin',
    email: 'admin@localhost',
    passwordHash: 'legacy-hash',
    role: 'admin',
    createdAt: new Date(),
    updatedAt: new Date(),
  }).onConflictDoNothing({ target: schema.users.id });

  const settingsCount = await pool.query('SELECT COUNT(*)::int AS count FROM app_settings');
  if (settingsCount.rows[0].count === 0) {
    const now = new Date();
    for (const [key, value] of getEnvironmentDefaults()) {
      await db.insert(schema.appSettings).values({ key, value, updatedAt: now })
        .onConflictDoNothing({ target: schema.appSettings.key });
    }
    console.log('Seeded app_settings with defaults from the environment');
  }
  console.log('PostgreSQL database initialized successfully');
}
