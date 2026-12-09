import '../config/environment.js';
import { mkdirSync, existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { drizzle as drizzleSqlite } from 'drizzle-orm/better-sqlite3';
import { drizzle as drizzlePostgres } from 'drizzle-orm/node-postgres';
import Database from 'better-sqlite3';
import { Pool } from 'pg';
import { MongoClient } from 'mongodb';
import * as sqliteSchema from './schema.js';
import { postgresSchema } from './postgres-schema.js';
import { createMongoDatabase } from './mongo.js';
import { initPostgresDatabase } from './postgres-database.js';
import { credentialVault } from '../security/credential-vault.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const configuredType = String(process.env.DB_TYPE || process.env.DATABASE_TYPE || 'sqlite').trim().toLowerCase();
const databaseType = ({ postgresql: 'postgres', neon: 'postgres', mongo: 'mongodb' })[configuredType] || configuredType;
if (!['sqlite', 'postgres', 'mongodb'].includes(databaseType)) {
  throw new Error(`Unsupported DB_TYPE "${configuredType}". Choose sqlite, postgres (Neon), or mongodb.`);
}

const DB_PATH = process.env.DATABASE_PATH || join(__dirname, '../../../data/mcdb.db');
let sqlite = null;
let postgresPool = null;
let mongoClient = null;
let mongoAdapter = null;
let schema = sqliteSchema;
let db;

if (databaseType === 'sqlite') {
  // SQLite remains the default and keeps the existing file, migrations, and
  // encrypted-credential behavior unchanged for current installations.
  if (DB_PATH !== ':memory:') mkdirSync(dirname(resolve(DB_PATH)), { recursive: true });
  sqlite = new Database(DB_PATH);
  sqlite.pragma('journal_mode = WAL');
  sqlite.pragma('foreign_keys = ON');
  db = drizzleSqlite(sqlite, { schema: sqliteSchema });
} else if (databaseType === 'postgres') {
  const connectionString = process.env.NEON_DATABASE_URL || process.env.DATABASE_URL;
  if (!connectionString) throw new Error('Set NEON_DATABASE_URL or DATABASE_URL when DB_TYPE=postgres.');
  const hostname = (() => { try { return new URL(connectionString).hostname; } catch { return ''; } })();
  const sslMode = String(process.env.PGSSLMODE || '').toLowerCase();
  const tlsRequired = sslMode === 'require' || hostname.endsWith('.neon.tech')
    || /[?&]sslmode=require(?:&|$)/i.test(connectionString);
  postgresPool = new Pool({
    connectionString,
    ...(tlsRequired ? { ssl: { rejectUnauthorized: true } } : {}),
    max: Number.parseInt(process.env.PGPOOL_MAX || '10', 10),
  });
  schema = postgresSchema;
  db = drizzlePostgres(postgresPool, { schema });
} else {
  const connectionString = process.env.MONGODB_URI || process.env.DATABASE_URL;
  if (!connectionString) throw new Error('Set MONGODB_URI when DB_TYPE=mongodb.');
  mongoClient = new MongoClient(connectionString, {
    maxPoolSize: Number.parseInt(process.env.MONGODB_MAX_POOL_SIZE || '10', 10),
  });
  const mongoDatabase = mongoClient.db(process.env.MONGODB_DATABASE || undefined);
  mongoAdapter = createMongoDatabase({ client: mongoClient, database: mongoDatabase, schema: sqliteSchema });
  db = mongoAdapter;
}

export { db, schema, sqlite, postgresPool, mongoClient };
export const isSqlite = databaseType === 'sqlite';
export { databaseType };

export async function closeDatabase() {
  if (databaseType === 'mongodb') await mongoClient.close();
  else if (databaseType === 'postgres') await postgresPool.end();
  else if (sqlite?.open) sqlite.close();
}

export function initDatabase() {
  if (databaseType === 'postgres') {
    return initPostgresDatabase({ pool: postgresPool, db, schema });
  }
  if (databaseType === 'mongodb') return initMongoDatabase();
  return initSqliteDatabase();
}

async function initMongoDatabase() {
  await mongoClient.connect();
  await mongoAdapter.initializeCollections();

  const bots = await db.select({
    id: schema.bots.id,
    passwordEncrypted: schema.bots.passwordEncrypted,
    authPassword: schema.bots.authPassword,
  }).from(schema.bots);
  for (const bot of bots) {
    const passwordEncrypted = bot.passwordEncrypted && !credentialVault.isEncrypted(bot.passwordEncrypted)
      ? credentialVault.encrypt(bot.passwordEncrypted)
      : bot.passwordEncrypted;
    const authPassword = bot.authPassword && !credentialVault.isEncrypted(bot.authPassword)
      ? credentialVault.encrypt(bot.authPassword)
      : bot.authPassword;
    if (passwordEncrypted !== bot.passwordEncrypted || authPassword !== bot.authPassword) {
      await db.update(schema.bots).set({ passwordEncrypted, authPassword }).where((columns, { eq }) => eq(columns.id, bot.id));
    }
  }

  for (const key of ['BOTNAME', 'PASSWORD', 'UI_USER', 'UI_PASSWORD', 'SESSION_SECRET', 'WS_PORT']) {
    await db.delete(schema.appSettings).where((columns, { eq }) => eq(columns.key, key));
  }

  const bootstrapAdmin = await db.query.users.findFirst({ where: (columns, { eq }) => eq(columns.id, 'legacy-admin') });
  if (!bootstrapAdmin) {
    await db.insert(schema.users).values({
      id: 'legacy-admin', username: 'admin', email: 'admin@localhost', passwordHash: 'legacy-hash', role: 'admin',
      createdAt: new Date(), updatedAt: new Date(),
    });
  }

  const appSettings = await db.select().from(schema.appSettings);
  if (appSettings.length === 0) {
    const now = new Date();
    const defaults = {
      IP: process.env.IP || '6b6t.org',
      PORT: process.env.PORT || '25565',
      VERSION: process.env.VERSION || '1.17',
      SERVER_PORT: process.env.SERVER_PORT || '8081',
    };
    for (const [key, value] of Object.entries(defaults)) {
      await db.insert(schema.appSettings).values({ key, value, updatedAt: now });
    }
    console.log('Seeded app_settings with defaults from the environment');
  }
  console.log('MongoDB database initialized successfully');
}

// Initialize tables
function initSqliteDatabase() {
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      username TEXT NOT NULL UNIQUE,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'operator',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS auth_identities (
      provider TEXT NOT NULL,
      subject TEXT NOT NULL,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      email TEXT,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (provider, subject)
    );

    CREATE TABLE IF NOT EXISTS action_events (
      id TEXT PRIMARY KEY,
      action TEXT NOT NULL,
      page TEXT NOT NULL,
      grid_x INTEGER NOT NULL,
      grid_y INTEGER NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS servers (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      host TEXT NOT NULL,
      port INTEGER NOT NULL DEFAULT 25565,
      version TEXT NOT NULL DEFAULT '1.17',
      auth_type TEXT NOT NULL DEFAULT 'offline',
      spawn_x INTEGER,
      spawn_y INTEGER,
      spawn_z INTEGER,
      pathfinding_timeout INTEGER NOT NULL DEFAULT 5000,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS swarms (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      description TEXT,
      load_balancing TEXT NOT NULL DEFAULT 'nearest',
      max_concurrent INTEGER NOT NULL DEFAULT 5,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS bots (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      server_id TEXT REFERENCES servers(id) ON DELETE SET NULL,
      swarm_id TEXT REFERENCES swarms(id) ON DELETE SET NULL,
      name TEXT NOT NULL,
      username TEXT NOT NULL,
      password_encrypted TEXT,
      server_host TEXT,
      server_port INTEGER DEFAULT 25565,
      server_version TEXT DEFAULT 'auto',
      auth_mode TEXT NOT NULL DEFAULT 'ONLINE',
      auth_password TEXT,
      status TEXT NOT NULL DEFAULT 'OFFLINE',
      current_x INTEGER,
      current_y INTEGER,
      current_z INTEGER,
      health REAL DEFAULT 20,
      food REAL DEFAULT 20,
      saturation REAL DEFAULT 5,
      experience_level INTEGER DEFAULT 0,
      last_seen INTEGER,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS delivery_queue (
      id TEXT PRIMARY KEY,
      swarm_id TEXT NOT NULL REFERENCES swarms(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      status TEXT NOT NULL DEFAULT 'PENDING',
      priority INTEGER NOT NULL DEFAULT 0,
      item_name TEXT NOT NULL,
      item_count INTEGER NOT NULL DEFAULT 1,
      target_x INTEGER NOT NULL,
      target_y INTEGER NOT NULL,
      target_z INTEGER NOT NULL,
      target_player TEXT,
      source_chest_name TEXT,
      assigned_bot_id TEXT REFERENCES bots(id) ON DELETE SET NULL,
      locked_at INTEGER,
      started_at INTEGER,
      completed_at INTEGER,
      retry_count INTEGER NOT NULL DEFAULT 0,
      max_retries INTEGER NOT NULL DEFAULT 3,
      error_message TEXT,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS swarm_memory (
      id TEXT PRIMARY KEY,
      swarm_id TEXT NOT NULL REFERENCES swarms(id) ON DELETE CASCADE,
      key TEXT NOT NULL,
      value TEXT,
      expires_at INTEGER,
      updated_at INTEGER NOT NULL,
      UNIQUE(swarm_id, key)
    );

    CREATE TABLE IF NOT EXISTS bot_logs (
      id TEXT PRIMARY KEY,
      bot_id TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
      level TEXT NOT NULL DEFAULT 'info',
      message TEXT NOT NULL,
      metadata TEXT,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS chest_locations (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      server_id TEXT REFERENCES servers(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      x INTEGER NOT NULL,
      y INTEGER NOT NULL,
      z INTEGER NOT NULL,
      item_name TEXT NOT NULL,
      description TEXT,
      item_count INTEGER,
      all_items TEXT,
      source TEXT NOT NULL DEFAULT 'manual',
      sign_data TEXT,
      status TEXT NOT NULL DEFAULT 'active',
      last_scanned INTEGER,
      bot_id TEXT REFERENCES bots(id) ON DELETE SET NULL,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS scan_configs (
      id TEXT PRIMARY KEY,
      bot_id TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
      scan_marked_enabled INTEGER NOT NULL DEFAULT 0,
      auto_scan_on_connect INTEGER NOT NULL DEFAULT 0,
      scan_interval_ms INTEGER,
      scan_radius INTEGER NOT NULL DEFAULT 32,
      allow_unnamed_orders INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS delivery_config (
      id TEXT PRIMARY KEY,
      delivery_mode TEXT NOT NULL DEFAULT 'TPA',
      target_coord_mode TEXT NOT NULL DEFAULT 'USER',
      post_delivery_action TEXT NOT NULL DEFAULT 'FLY_HOME',
      storage_key_ender TEXT NOT NULL DEFAULT 'ender',
      storage_key_chest TEXT NOT NULL DEFAULT 'chest',
      storage_key_elytra TEXT NOT NULL DEFAULT 'elytra',
      storage_key_rocket TEXT NOT NULL DEFAULT 'rocket',
      base_x INTEGER NOT NULL DEFAULT 0,
      base_y INTEGER NOT NULL DEFAULT 64,
      base_z INTEGER NOT NULL DEFAULT 0,
      random_x1 INTEGER NOT NULL DEFAULT -1000,
      random_z1 INTEGER NOT NULL DEFAULT -1000,
      random_x2 INTEGER NOT NULL DEFAULT 1000,
      random_z2 INTEGER NOT NULL DEFAULT 1000,
      whitelist_enabled INTEGER NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS player_whitelist (
      id TEXT PRIMARY KEY,
      bot_id TEXT REFERENCES bots(id) ON DELETE CASCADE,
      player_name TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'normal',
      added_by TEXT DEFAULT 'system',
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS player_cooldowns (
      id TEXT PRIMARY KEY,
      bot_id TEXT REFERENCES bots(id) ON DELETE CASCADE,
      player_name TEXT NOT NULL,
      chest_id TEXT REFERENCES chest_locations(id) ON DELETE CASCADE,
      claim_count_hour INTEGER NOT NULL DEFAULT 0,
      claim_count_day INTEGER NOT NULL DEFAULT 0,
      last_claim_at INTEGER,
      hourly_reset_at INTEGER,
      daily_reset_at INTEGER
    );

    CREATE TABLE IF NOT EXISTS plugins (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      version TEXT NOT NULL,
      description TEXT,
      author TEXT,
      enabled INTEGER NOT NULL DEFAULT 1,
      installed_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      settings TEXT
    );

    CREATE TABLE IF NOT EXISTS plugin_settings (
      plugin_id TEXT NOT NULL REFERENCES plugins(id) ON DELETE CASCADE,
      key TEXT NOT NULL,
      value TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (plugin_id, key)
    );

    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT,
      updated_at INTEGER NOT NULL
    );
  `);
  
  // Migration: Add new columns to tables if they don't exist
  const safeAddColumn = (table, colDef) => {
    try {
      sqlite.exec(`ALTER TABLE ${table} ADD COLUMN ${colDef}`);
    } catch (error) {
      // Ignore only the expected idempotency case; surface all other migration
      // failures rather than continuing with a partially upgraded schema.
      if (!/duplicate column name/i.test(error.message)) throw error;
    }
  };

  const botColumns = sqlite.prepare("PRAGMA table_info(bots)").all();
  const botColumnNames = botColumns.map(c => c.name);
  
  if (!botColumnNames.includes('server_host')) {
    sqlite.exec(`ALTER TABLE bots ADD COLUMN server_host TEXT`);
  }
  if (!botColumnNames.includes('server_port')) {
    sqlite.exec(`ALTER TABLE bots ADD COLUMN server_port INTEGER DEFAULT 25565`);
  }
  if (!botColumnNames.includes('server_version')) {
    sqlite.exec(`ALTER TABLE bots ADD COLUMN server_version TEXT DEFAULT 'auto'`);
  }
  if (!botColumnNames.includes('auth_mode')) {
    sqlite.exec(`ALTER TABLE bots ADD COLUMN auth_mode TEXT NOT NULL DEFAULT 'ONLINE'`);
  }
  if (!botColumnNames.includes('auth_password')) {
    sqlite.exec(`ALTER TABLE bots ADD COLUMN auth_password TEXT`);
  }

  // Safe migrations for player_whitelist & chest_locations
  safeAddColumn('player_whitelist', 'bot_id TEXT REFERENCES bots(id) ON DELETE CASCADE');
  safeAddColumn('chest_locations', "min_rank TEXT NOT NULL DEFAULT 'public'");
  safeAddColumn('chest_locations', 'cooldown_minutes INTEGER NOT NULL DEFAULT 0');
  safeAddColumn('chest_locations', 'max_hourly_limit INTEGER NOT NULL DEFAULT 0');
  safeAddColumn('chest_locations', 'max_daily_limit INTEGER NOT NULL DEFAULT 0');
  safeAddColumn('chest_locations', 'max_withdraw_per_order INTEGER NOT NULL DEFAULT 64');
  safeAddColumn('chest_locations', 'is_double INTEGER NOT NULL DEFAULT 0');
  safeAddColumn('chest_locations', "category TEXT NOT NULL DEFAULT 'General'");
  safeAddColumn('delivery_config', 'whitelist_enabled INTEGER NOT NULL DEFAULT 0');

  // Encrypt plaintext bot credentials already stored by older versions. This
  // migration is repeatable: ciphertext values are recognized and left intact.
  const credentialRows = sqlite.prepare(`
    SELECT id, password_encrypted, auth_password
    FROM bots
    WHERE password_encrypted IS NOT NULL OR auth_password IS NOT NULL
  `).all();
  const updateCredentials = sqlite.prepare(`
    UPDATE bots SET password_encrypted = ?, auth_password = ? WHERE id = ?
  `);
  for (const row of credentialRows) {
    const password = row.password_encrypted && !credentialVault.isEncrypted(row.password_encrypted)
      ? credentialVault.encrypt(row.password_encrypted)
      : row.password_encrypted;
    const authPassword = row.auth_password && !credentialVault.isEncrypted(row.auth_password)
      ? credentialVault.encrypt(row.auth_password)
      : row.auth_password;
    if (password !== row.password_encrypted || authPassword !== row.auth_password) {
      updateCredentials.run(password, authPassword, row.id);
    }
  }

  // Remove legacy plaintext secrets from the public app_settings table.
  sqlite.prepare("DELETE FROM app_settings WHERE key IN ('BOTNAME', 'PASSWORD', 'UI_USER', 'UI_PASSWORD', 'SESSION_SECRET', 'WS_PORT')").run();

  // Create indexes after ensuring columns exist
  sqlite.exec(`
    CREATE INDEX IF NOT EXISTS idx_auth_identities_user_id ON auth_identities(user_id);
    CREATE INDEX IF NOT EXISTS idx_action_events_created_at ON action_events(created_at);
    CREATE INDEX IF NOT EXISTS idx_action_events_page_time ON action_events(page, created_at);
    CREATE INDEX IF NOT EXISTS idx_action_events_action_time ON action_events(action, created_at);
    CREATE INDEX IF NOT EXISTS idx_bots_user_id ON bots(user_id);
    CREATE INDEX IF NOT EXISTS idx_bots_server_id ON bots(server_id);
    CREATE INDEX IF NOT EXISTS idx_bots_swarm_id ON bots(swarm_id);
    CREATE INDEX IF NOT EXISTS idx_bots_status ON bots(status);
    CREATE INDEX IF NOT EXISTS idx_delivery_queue_swarm_id ON delivery_queue(swarm_id);
    CREATE INDEX IF NOT EXISTS idx_delivery_queue_status ON delivery_queue(status);
    CREATE INDEX IF NOT EXISTS idx_delivery_queue_assigned_bot_id ON delivery_queue(assigned_bot_id);
    CREATE INDEX IF NOT EXISTS idx_swarm_memory_swarm_id ON swarm_memory(swarm_id);
    CREATE INDEX IF NOT EXISTS idx_bot_logs_bot_id ON bot_logs(bot_id);
    CREATE INDEX IF NOT EXISTS idx_chest_locations_user_id ON chest_locations(user_id);
    CREATE INDEX IF NOT EXISTS idx_player_cooldowns_bot_player ON player_cooldowns(bot_id, player_name);
    CREATE INDEX IF NOT EXISTS idx_player_whitelist_bot_player ON player_whitelist(bot_id, player_name);
  `);
  
  // Create default admin user if not exists
  const existingUser = sqlite.prepare('SELECT id FROM users WHERE id = ?').get('legacy-admin');
  if (!existingUser) {
    const now = Math.floor(Date.now() / 1000);
    sqlite.prepare(`
      INSERT INTO users (id, username, email, password_hash, role, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run('legacy-admin', 'admin', 'admin@localhost', 'legacy-hash', 'admin', now, now);
  }
  
  // Seed app_settings from .env defaults (only if table is empty)
  const settingsCount = sqlite.prepare('SELECT COUNT(*) as cnt FROM app_settings').get();
  if (settingsCount.cnt === 0) {
    const envPath = join(__dirname, '../../../.env');
    const envConfig = {};
    if (existsSync(envPath)) {
      const content = readFileSync(envPath, 'utf-8');
      for (const line of content.split('\n')) {
        const [key, ...valueParts] = line.split('=');
        if (key && valueParts.length > 0) {
          envConfig[key.trim()] = valueParts.join('=').trim();
        }
      }
    }

    const now = Math.floor(Date.now() / 1000);
    const defaults = {
      IP: envConfig.IP || '6b6t.org',
      PORT: envConfig.PORT || '25565',
      VERSION: envConfig.VERSION || '1.17',
      SERVER_PORT: envConfig.SERVER_PORT || '8081',
    };

    const insert = sqlite.prepare('INSERT OR IGNORE INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)');
    for (const [key, value] of Object.entries(defaults)) {
      insert.run(key, value, now);
    }
    console.log('Seeded app_settings with defaults from .env');
  }

  console.log('Database initialized successfully');
}