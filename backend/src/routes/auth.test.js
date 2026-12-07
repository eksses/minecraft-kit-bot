import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const tempDir = mkdtempSync(join(tmpdir(), 'minecraft-kit-auth-'));
process.env.DATABASE_PATH = join(tempDir, 'auth-test.db');
process.env.UI_USER = 'arena-bootstrap-test';
process.env.UI_PASSWORD = 'bootstrap-test-password-that-is-long';
process.env.NODE_ENV = 'test';

let app;
let db;
let schema;
let authRoutes;
let managementRoutes;
let sessionMiddleware;
let getSessionFromCookieHeader;
let bootstrapCookie;
let viewerCookie;
let viewerId;

before(async () => {
  const dbModule = await import('../db/index.js');
  db = dbModule.db;
  schema = dbModule.schema;
  dbModule.initDatabase();

  const [{ Hono }, authModule, managementModule, sessionModule, chestModule] = await Promise.all([
    import('hono'),
    import('./auth.js'),
    import('./management.js'),
    import('../middleware/session.js'),
    import('./storage-scans.js'),
  ]);
  authRoutes = authModule.authRoutes;
  managementRoutes = managementModule.managementRoutes;
  sessionMiddleware = sessionModule.sessionMiddleware;
  getSessionFromCookieHeader = sessionModule.getSessionFromCookieHeader;
  app = new Hono();
  app.use('*', sessionMiddleware);
  app.route('/auth', authRoutes);
  app.route('/management', managementRoutes);
  app.route('/storage', chestModule.storageScanRoutes);
});

after(() => {
  db?.$client.close();
  rmSync(tempDir, { recursive: true, force: true });
});

async function login(username, password) {
  return app.request('/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
}

test('bootstrap login uses configured credentials, not the old admin/admin fallback', async () => {
  const legacyAttempt = await login('admin', 'admin');
  assert.equal(legacyAttempt.status, 401);

  const response = await login(process.env.UI_USER, process.env.UI_PASSWORD);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.user.username, process.env.UI_USER);
  assert.equal(body.user.role, 'admin');
  bootstrapCookie = response.headers.get('set-cookie').split(';')[0];
  assert.equal(getSessionFromCookieHeader('session_id=not-a-live-session'), null);
  assert.equal(getSessionFromCookieHeader(bootstrapCookie).id, 'legacy-admin');

  const me = await app.request('/auth/me', { headers: { cookie: bootstrapCookie } });
  assert.equal(me.status, 200);
  assert.equal((await me.json()).user.id, 'legacy-admin');
});

test('admin can create a password-protected user and deleting it revokes its sessions', async () => {
  const serverResponse = await app.request('/management/servers', {
    method: 'POST',
    headers: { cookie: bootstrapCookie, 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Admin test server', host: 'minecraft.example', port: 25565, version: '1.20.4' }),
  });
  assert.equal(serverResponse.status, 201);
  const serverId = (await serverResponse.json()).id;

  const botResponse = await app.request('/management/bots', {
    method: 'POST',
    headers: { cookie: bootstrapCookie, 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Admin test bot', username: 'admin_test_bot', serverId }),
  });
  assert.equal(botResponse.status, 201);
  const botId = (await botResponse.json()).id;
  const deleteBoundServer = await app.request(`/management/servers/${serverId}`, {
    method: 'DELETE',
    headers: { cookie: bootstrapCookie },
  });
  assert.equal(deleteBoundServer.status, 409);

  const groupResponse = await app.request('/management/groups', {
    method: 'POST',
    headers: { cookie: bootstrapCookie, 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Admin test group', maxConcurrent: 1 }),
  });
  assert.equal(groupResponse.status, 201);
  const groupId = (await groupResponse.json()).id;

  const chestResponse = await app.request('/management/chests', {
    method: 'POST',
    headers: { cookie: bootstrapCookie, 'content-type': 'application/json' },
    body: JSON.stringify({
      name: 'Admin test chest', itemName: 'diamond_sword', x: 10, y: 64, z: 20, botId, serverId,
    }),
  });
  assert.equal(chestResponse.status, 201);
  const chestId = (await chestResponse.json()).id;
  const unboundChestUpdate = await app.request(`/management/chests/${chestId}`, {
    method: 'PUT',
    headers: { cookie: bootstrapCookie, 'content-type': 'application/json' },
    body: JSON.stringify({ serverId: null }),
  });
  assert.equal(unboundChestUpdate.status, 400);
  const unboundChestAliasUpdate = await app.request(`/storage/${chestId}`, {
    method: 'PUT',
    headers: { cookie: bootstrapCookie, 'content-type': 'application/json' },
    body: JSON.stringify({ serverId: null }),
  });
  assert.equal(unboundChestAliasUpdate.status, 400);
  const malformedScanConfig = await app.request(`/storage/${botId}/scan/config`, {
    method: 'PUT',
    headers: { cookie: bootstrapCookie, 'content-type': 'application/json' },
    body: JSON.stringify({ scanMarkedEnabled: 'false' }),
  });
  assert.equal(malformedScanConfig.status, 400);

  const createResponse = await app.request('/auth/users', {
    method: 'POST',
    headers: { cookie: bootstrapCookie, 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'test_viewer', password: 'viewer-password-long-enough', role: 'viewer' }),
  });
  assert.equal(createResponse.status, 201);
  viewerId = (await createResponse.json()).id;

  const userLogin = await login('test_viewer', 'viewer-password-long-enough');
  assert.equal(userLogin.status, 200);
  viewerCookie = userLogin.headers.get('set-cookie').split(';')[0];
  assert.equal((await app.request('/auth/me', { headers: { cookie: viewerCookie } })).status, 200);

  const viewerWrite = await app.request('/management/servers', {
    method: 'POST',
    headers: { cookie: viewerCookie, 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'No write', host: 'minecraft.example', port: 25565 }),
  });
  assert.equal(viewerWrite.status, 403);
  for (const path of ['/management/servers', '/management/bots', '/management/chests', '/management/groups', '/management/tasks']) {
    const response = await app.request(path, { headers: { cookie: viewerCookie } });
    assert.equal(response.status, 200, `${path} should be readable for a viewer`);
    assert.deepEqual(await response.json(), [], `${path} must contain only the viewer's resources`);
  }
  for (const path of [
    `/management/bots/${botId}`,
    `/management/groups/${groupId}/stats`,
    `/storage/${botId}`,
  ]) {
    const response = await app.request(path, { headers: { cookie: viewerCookie } });
    assert.equal(response.status, 404, `${path} must not expose another user's resource`);
  }

  const deleted = await app.request(`/auth/users/${viewerId}`, {
    method: 'DELETE',
    headers: { cookie: bootstrapCookie },
  });
  assert.equal(deleted.status, 200);
  assert.equal((await app.request('/auth/me', { headers: { cookie: viewerCookie } })).status, 401);
});

test('a deleted account cannot authenticate with its former password', async () => {
  const response = await login('test_viewer', 'viewer-password-long-enough');
  assert.equal(response.status, 401);
});
