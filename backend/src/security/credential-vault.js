import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
} from 'node:crypto';
import {
  chmodSync,
  closeSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const FILE_DIRECTORY = dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = resolve(FILE_DIRECTORY, '../../../');
const DEFAULT_DATABASE_PATH = join(PROJECT_ROOT, 'data', 'mcdb.db');
const FORMAT_PREFIX = 'vault:v1:';
const KEY_BYTES = 32;
const IV_BYTES = 12;

function getDefaultKeyPath() {
  const databasePath = process.env.DATABASE_PATH || DEFAULT_DATABASE_PATH;
  const resolvedDatabasePath = databasePath === ':memory:'
    ? join(PROJECT_ROOT, 'data', 'mcdb-memory.db')
    : isAbsolute(databasePath) ? databasePath : resolve(databasePath);
  return process.env.CREDENTIAL_KEY_PATH || `${resolvedDatabasePath}.key`;
}

export class CredentialVault {
  constructor({ keyPath = getDefaultKeyPath() } = {}) {
    this.keyPath = resolve(keyPath);
    this.key = null;
  }

  getKey({ create = true } = {}) {
    if (this.key) return this.key;

    if (!create) {
      let existingKey;
      try {
        existingKey = readFileSync(this.keyPath);
      } catch (error) {
        if (error.code === 'ENOENT') {
          throw new Error(`The credential key file at ${this.keyPath} is missing; restore it from backup before decrypting stored credentials.`);
        }
        throw error;
      }
      if (existingKey.length !== KEY_BYTES) {
        throw new Error(`The credential key file at ${this.keyPath} is invalid; expected ${KEY_BYTES} bytes.`);
      }
      this.key = existingKey;
      try {
        chmodSync(this.keyPath, 0o600);
      } catch {
        // File permission APIs may be unavailable on some platforms.
      }
      return this.key;
    }

    mkdirSync(dirname(this.keyPath), { recursive: true });
    let fileDescriptor;
    try {
      fileDescriptor = openSync(this.keyPath, 'wx', 0o600);
      const newKey = randomBytes(KEY_BYTES);
      writeFileSync(fileDescriptor, newKey);
      fsyncSync(fileDescriptor);
      this.key = newKey;
    } catch (error) {
      if (error.code !== 'EEXIST') {
        throw new Error(`Could not create the credential key file at ${this.keyPath}: ${error.message}`);
      }
      const existingKey = readFileSync(this.keyPath);
      if (existingKey.length !== KEY_BYTES) {
        throw new Error(`The credential key file at ${this.keyPath} is invalid; expected ${KEY_BYTES} bytes.`);
      }
      this.key = existingKey;
    } finally {
      if (fileDescriptor !== undefined) closeSync(fileDescriptor);
    }

    // Keep the key private on POSIX systems even if it was created with an
    // overly permissive umask. The data directory must still be protected and
    // backed up separately from the database.
    try {
      chmodSync(this.keyPath, 0o600);
    } catch {
      // File permission APIs may be unavailable on some platforms.
    }
    return this.key;
  }

  isEncrypted(value) {
    return typeof value === 'string' && value.startsWith(FORMAT_PREFIX);
  }

  encrypt(value) {
    if (typeof value !== 'string' || value.length === 0) return value;
    if (this.isEncrypted(value)) {
      try {
        this.decrypt(value);
        return value;
      } catch {
        // A user's literal password may happen to begin with the storage
        // marker. Only preserve values that actually authenticate as vault
        // ciphertext with the configured key.
      }
    }

    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv('aes-256-gcm', this.getKey(), iv);
    const ciphertext = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `${FORMAT_PREFIX}${iv.toString('base64url')}:${tag.toString('base64url')}:${ciphertext.toString('base64url')}`;
  }

  decrypt(value) {
    if (typeof value !== 'string' || value.length === 0) return value;

    // Pre-vault database values are plaintext. Returning them allows startup
    // migration code to encrypt existing installations without data loss.
    if (!this.isEncrypted(value)) return value;

    const [ivEncoded, tagEncoded, ciphertextEncoded, ...extra] = value.slice(FORMAT_PREFIX.length).split(':');
    if (!ivEncoded || !tagEncoded || !ciphertextEncoded || extra.length > 0) {
      throw new Error('Stored credential has an unsupported or malformed encrypted format.');
    }

    const key = this.getKey({ create: false });
    try {
      const iv = Buffer.from(ivEncoded, 'base64url');
      const tag = Buffer.from(tagEncoded, 'base64url');
      const ciphertext = Buffer.from(ciphertextEncoded, 'base64url');
      if (iv.length !== IV_BYTES || tag.length !== 16) throw new Error('Invalid encrypted payload.');
      const decipher = createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    } catch {
      throw new Error('Could not decrypt a stored bot credential. Restore the matching credential key file from backup.');
    }
  }
}

export const credentialVault = new CredentialVault();
