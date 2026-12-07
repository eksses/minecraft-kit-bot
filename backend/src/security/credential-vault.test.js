import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { existsSync, mkdtempSync, rmSync, statSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { CredentialVault } from './credential-vault.js';

const tempDirectory = mkdtempSync(join(tmpdir(), 'minecraftkit-credential-vault-'));
const vault = new CredentialVault({ keyPath: join(tempDirectory, 'credentials.key') });

after(() => rmSync(tempDirectory, { recursive: true, force: true }));

test('vault encrypts bot secrets with authenticated ciphertext and decrypts them', () => {
  const secret = 'sensitive-minecraft-password';
  const encrypted = vault.encrypt(secret);

  assert.notEqual(encrypted, secret);
  assert.match(encrypted, /^vault:v1:/);
  assert.equal(vault.isEncrypted(encrypted), true);
  assert.equal(vault.decrypt(encrypted), secret);
  assert.equal(vault.encrypt(encrypted), encrypted, 'encrypting an existing ciphertext must be idempotent');
  assert.equal(vault.decrypt('legacy-plaintext'), 'legacy-plaintext');

  const markerLikePassword = 'vault:v1:literal-user-password';
  const encryptedMarkerLikePassword = vault.encrypt(markerLikePassword);
  assert.notEqual(encryptedMarkerLikePassword, markerLikePassword);
  assert.equal(vault.decrypt(encryptedMarkerLikePassword), markerLikePassword);
});

test('tampered ciphertext fails closed instead of returning corrupted credentials', () => {
  const encrypted = vault.encrypt('not-for-logs');
  const parts = encrypted.split(':');
  parts[3] = `${parts[3][0] === 'A' ? 'B' : 'A'}${parts[3].slice(1)}`;

  assert.throws(() => vault.decrypt(parts.join(':')), /restore the matching credential key file/i);
});

test('decrypting without the backup key fails without creating a replacement key', () => {
  const keyPath = join(tempDirectory, 'recoverable.key');
  const originalVault = new CredentialVault({ keyPath });
  const encrypted = originalVault.encrypt('keep-this-recoverable');
  unlinkSync(keyPath);

  const restoredVault = new CredentialVault({ keyPath });
  assert.throws(() => restoredVault.decrypt(encrypted), /missing.*restore it from backup/i);
  assert.equal(existsSync(keyPath), false);
});

test('vault creates its key file with owner-only permissions on POSIX systems', () => {
  vault.encrypt('key-generation-check');
  const permissions = statSync(vault.keyPath).mode & 0o777;
  if (process.platform !== 'win32') assert.equal(permissions, 0o600);
});
