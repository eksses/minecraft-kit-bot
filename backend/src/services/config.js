import { db, schema } from '../db/index.js';
import { fileEnvironment, runtimeEnvironment } from '../config/environment.js';

const SECRET_KEYS = new Set([
  'BOTNAME',
  'PASSWORD',
  'UI_USER',
  'UI_PASSWORD',
  'SESSION_SECRET',
  'DATABASE_URL',
  'NEON_DATABASE_URL',
  'MONGODB_URI',
  'CREDENTIAL_KEY_PATH',
  'MICROSOFT_CLIENT_SECRET',
]);
const UPDATABLE_KEYS = new Set(['SERVER_PORT', 'IP', 'PORT', 'VERSION']);

export function parsePort(value, label = 'Port') {
  const normalized = typeof value === 'number' ? value : String(value ?? '').trim();
  const port = typeof normalized === 'number'
    ? normalized
    : /^\d{1,5}$/.test(normalized) ? Number(normalized) : NaN;
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535) {
    throw new Error(`${label} must be a whole number from 1 to 65535.`);
  }
  return port;
}

export class ConfigService {
  constructor({ database = db, fileEnv = fileEnvironment, runtimeEnv = runtimeEnvironment } = {}) {
    this.database = database;
    this.fileEnvironment = { ...fileEnv };
    this.runtimeEnvironment = { ...runtimeEnv };
    this.databaseSettings = {};
    this.runtimeOverrides = {};
    this._dbLoaded = false;
  }

  loadConfig() {
    return { ...this.fileEnvironment, ...this.runtimeEnvironment, ...this.databaseSettings, ...this.runtimeOverrides };
  }

  get(key, defaultValue) {
    const value = this.runtimeOverrides[key]
      ?? this.runtimeEnvironment[key]
      ?? this.fileEnvironment[key]
      ?? this.databaseSettings[key];
    return value ?? defaultValue;
  }

  require(key) {
    const value = this.get(key);
    if (typeof value !== 'string' || value.trim() === '') {
      throw new Error(`Required environment variable ${key} is not set. Configure it in the host environment or project .env file.`);
    }
    return value;
  }

  getBotConfig() {
    return {
      host: this.getDefaultMinecraftHost(),
      port: this.getDefaultMinecraftPort(),
      // Dashboard-managed bot records carry their own credentials. These
      // optional values exist only for the legacy single-bot service.
      username: this.get('BOTNAME', ''),
      password: this.get('PASSWORD', ''),
      version: this.getDefaultMinecraftVersion(),
    };
  }

  getServerPort() {
    const port = this.runtimeEnvironment.PORT
      ?? this.runtimeEnvironment.SERVER_PORT
      ?? this.runtimeOverrides.SERVER_PORT
      ?? this.fileEnvironment.SERVER_PORT
      ?? this.databaseSettings.SERVER_PORT
      ?? '8081';
    return parsePort(port, 'HTTP server port');
  }

  getDefaultMinecraftHost() {
    return this.runtimeOverrides.MINECRAFT_HOST
      ?? this.runtimeEnvironment.MINECRAFT_HOST
      ?? this.fileEnvironment.MINECRAFT_HOST
      ?? this.runtimeOverrides.IP
      ?? this.fileEnvironment.IP
      ?? this.databaseSettings.IP
      ?? '6b6t.org';
  }

  getDefaultMinecraftPort() {
    const runtimeMinecraftPort = this.runtimeEnvironment.MINECRAFT_PORT;
    const fileMinecraftPort = this.fileEnvironment.MINECRAFT_PORT;
    const legacyFilePort = this.fileEnvironment.PORT;
    const updatedPort = this.runtimeOverrides.PORT;
    const storedPort = this.databaseSettings.MINECRAFT_PORT ?? this.databaseSettings.PORT;
    const value = runtimeMinecraftPort
      ?? fileMinecraftPort
      ?? (updatedPort !== undefined ? updatedPort : undefined)
      ?? legacyFilePort
      ?? storedPort
      ?? '25565';
    return parsePort(value, 'Minecraft server port');
  }

  getDefaultMinecraftVersion() {
    return this.runtimeOverrides.MINECRAFT_VERSION
      ?? this.runtimeEnvironment.MINECRAFT_VERSION
      ?? this.fileEnvironment.MINECRAFT_VERSION
      ?? this.runtimeOverrides.VERSION
      ?? this.fileEnvironment.VERSION
      ?? this.databaseSettings.VERSION
      ?? 'auto';
  }

  getUICredentials() {
    return {
      username: this.require('UI_USER'),
      password: this.require('UI_PASSWORD'),
    };
  }

  assertStartupConfiguration({ production = this.get('NODE_ENV') === 'production' } = {}) {
    const { username, password } = this.getUICredentials();
    if (username.length > 64) throw new Error('UI_USER must be no longer than 64 characters.');
    if (password.length > 256) throw new Error('UI_PASSWORD must be no longer than 256 characters.');

    if (production) {
      if (password.length < 16) throw new Error('Production UI_PASSWORD must contain at least 16 characters.');
      if (/^(replace|change[-_ ]?me|changeme|example|password)/i.test(password)) {
        throw new Error('Replace the example UI_PASSWORD before starting in production.');
      }
    }
  }

  getChestDataPath() {
    return new URL('../../../chestData.json', import.meta.url).pathname;
  }

  async loadFromDB() {
    try {
      const rows = await this.database.select().from(schema.appSettings);
      for (const row of rows) {
        if (SECRET_KEYS.has(row.key)) continue;
        if (this.runtimeEnvironment[row.key] === undefined && this.fileEnvironment[row.key] === undefined) {
          this.databaseSettings[row.key] = row.value;
        }
      }
      this._dbLoaded = true;
      console.log(`[Config] Loaded ${rows.length} settings from database`);
    } catch (error) {
      console.error('[Config] Failed to load settings from database; using environment defaults:', error.message);
    }
  }

  async updateConfig(updates) {
    const now = new Date();

    for (const [key, rawValue] of Object.entries(updates)) {
      if (!UPDATABLE_KEYS.has(key)) continue;
      const value = String(rawValue ?? '').trim();
      if (!value || value.length > 256) throw new Error(`Invalid value for ${key}.`);
      if (['SERVER_PORT', 'PORT'].includes(key)) parsePort(value, key);

      this.runtimeOverrides[key] = value;
      this.databaseSettings[key] = value;
      process.env[key] = value;

      await this.database.insert(schema.appSettings)
        .values({ key, value, updatedAt: now })
        .onConflictDoUpdate({
          target: schema.appSettings.key,
          set: { value, updatedAt: now },
        });
    }
  }

  getAll() {
    // Do not expose the complete process environment (which contains secrets).
    return this.getPublicSettings();
  }

  getPublicSettings() {
    return {
      SERVER_PORT: this.getServerPort(),
      IP: this.getDefaultMinecraftHost(),
      PORT: this.getDefaultMinecraftPort(),
      VERSION: this.getDefaultMinecraftVersion(),
    };
  }
}

export const configService = new ConfigService();
