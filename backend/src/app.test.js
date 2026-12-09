import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const tempDir = mkdtempSync(join(tmpdir(), 'minecraft-kit-app-'));
process.env.DATABASE_PATH = join(tempDir, 'app-test.db');
process.env.NODE_ENV = 'test';
process.env.UI_USER = 'app-test-admin';
process.env.UI_PASSWORD = 'app-test-password-that-is-long';

const dbModule = await import('./db/index.js');
dbModule.initDatabase();
const [{ createApp, rewriteFrontendRequestPath }, { pluginAPI }] = await Promise.all([
  import('./app.js'),
  import('./services/plugin-api.js'),
]);
const pluginContext = pluginAPI.initContext('contract-test', tempDir);
pluginContext.app.get('/private', (c) => c.json({ protected: true }));
pluginContext.app.post('/private', (c) => c.json({ mutated: true }));
const app = createApp();

test('frontend route fallback preserves API/WebSocket paths and serves the SPA for clean URLs', () => {
  assert.equal(rewriteFrontendRequestPath('/'), '/index.html');
  assert.equal(rewriteFrontendRequestPath('/bots'), '/index.html');
  assert.equal(rewriteFrontendRequestPath('/fleet/bots/example-id'), '/index.html');
  assert.equal(rewriteFrontendRequestPath('/api/management/groups'), '/api/management/groups');
  assert.equal(rewriteFrontendRequestPath('/ws'), '/ws');
  assert.equal(rewriteFrontendRequestPath('/assets/app.js'), '/assets/app.js');
});
const { db } = dbModule;
let sessionCookie;

after(() => {
  pluginAPI.removeContext('contract-test');
  db.$client.close();
  rmSync(tempDir, { recursive: true, force: true });
});

test('API responses include security and no-store headers', async () => {
  const response = await app.request('/api/health');
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(response.headers.get('x-frame-options'), 'DENY');
  assert.equal(response.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
  assert.match(response.headers.get('content-security-policy') || '', /object-src 'none'/);
  assert.equal(response.headers.get('cache-control'), 'no-store, private');
});

test('canonical management routes and legacy fleet aliases operate on the same bot groups', async () => {
  const unauthenticated = await app.request('/api/management/groups');
  assert.equal(unauthenticated.status, 401);

  const login = await app.request('/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: process.env.UI_USER, password: process.env.UI_PASSWORD }),
  });
  assert.equal(login.status, 200);
  sessionCookie = login.headers.get('set-cookie').split(';')[0];

  const anonymousPluginRoute = await app.request('/api/plugins/contract-test/private');
  assert.equal(anonymousPluginRoute.status, 401);
  const authenticatedPluginRoute = await app.request('/api/plugins/contract-test/private', {
    headers: { cookie: sessionCookie },
  });
  assert.equal(authenticatedPluginRoute.status, 200);
  assert.equal((await authenticatedPluginRoute.json()).protected, true);

  const adminPluginMutation = await app.request('/api/plugins/contract-test/private', {
    method: 'POST',
    headers: { cookie: sessionCookie },
  });
  assert.equal(adminPluginMutation.status, 200);

  const viewerCreate = await app.request('/api/auth/users', {
    method: 'POST',
    headers: { cookie: sessionCookie, 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'app_test_viewer', password: 'app-viewer-password-long-enough', role: 'viewer' }),
  });
  assert.equal(viewerCreate.status, 201);
  const viewerLogin = await app.request('/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'app_test_viewer', password: 'app-viewer-password-long-enough' }),
  });
  assert.equal(viewerLogin.status, 200);
  const viewerCookie = viewerLogin.headers.get('set-cookie').split(';')[0];
  const viewerPluginRead = await app.request('/api/plugins/contract-test/private', {
    headers: { cookie: viewerCookie },
  });
  assert.equal(viewerPluginRead.status, 200, 'signed-in viewers can use read-only plugin endpoints');
  const viewerPluginSettingsRead = await app.request('/api/plugins/not-installed/settings', {
    headers: { cookie: viewerCookie },
  });
  assert.equal(viewerPluginSettingsRead.status, 404, 'read-only plugin settings remain available to signed-in viewers');
  const viewerPluginMutation = await app.request('/api/plugins/contract-test/private', {
    method: 'POST',
    headers: { cookie: viewerCookie },
  });
  assert.equal(viewerPluginMutation.status, 403, 'only administrators can call plugin mutation endpoints');

  const pluginManagementMutation = await app.request('/api/plugins/contract-test/toggle', {
    method: 'PUT',
    headers: { cookie: viewerCookie, 'content-type': 'application/json' },
    body: JSON.stringify({ enabled: false }),
  });
  assert.equal(pluginManagementMutation.status, 403);
  const pluginStoreMutation = await app.request('/api/plugin-store/repos', {
    method: 'POST',
    headers: { cookie: viewerCookie, 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'blocked', url: 'https://plugins.example/repo.json' }),
  });
  assert.equal(pluginStoreMutation.status, 403);
  const pluginUiMutation = await app.request('/api/plugin-ui/nav-items', {
    method: 'POST',
    headers: { cookie: viewerCookie, 'content-type': 'application/json' },
    body: JSON.stringify({ pluginId: 'contract-test', id: 'blocked', label: 'Blocked', path: '/blocked' }),
  });
  assert.equal(pluginUiMutation.status, 403);

  const created = await app.request('/api/management/groups', {
    method: 'POST',
    headers: { cookie: sessionCookie, 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'App test group', loadBalancing: 'nearest', maxConcurrent: 2 }),
  });
  assert.equal(created.status, 201);
  const group = await created.json();

  const storageResponse = await app.request('/api/management/chests', {
    method: 'POST',
    headers: { cookie: sessionCookie, 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'App test storage', itemName: 'diamond', x: 10, y: 64, z: 20 }),
  });
  assert.equal(storageResponse.status, 201);

  const createdBotResponse = await app.request('/api/management/bots', {
    method: 'POST',
    headers: { cookie: sessionCookie, 'content-type': 'application/json' },
    body: JSON.stringify({
      name: 'App test bot',
      username: 'app_test_bot',
      serverHost: 'localhost',
      serverPort: 25565,
      serverVersion: 'auto',
      authMode: 'OFFLINE',
      password: 'temporary-test-secret',
      authPassword: 'temporary-server-secret',
      groupId: group.id,
    }),
  });
  assert.equal(createdBotResponse.status, 201);
  const createdBot = await createdBotResponse.json();
  assert.equal(createdBot.groupId, group.id);
  assert.equal(createdBot.swarmId, group.id);
  const botListResponse = await app.request('/api/management/bots', { headers: { cookie: sessionCookie } });
  assert.equal(botListResponse.status, 200);
  const bots = await botListResponse.json();
  const bot = bots.find((record) => record.id === createdBot.id);
  assert.equal(bot.groupId, group.id);
  assert.equal(bot.swarmId, group.id);
  assert.equal(Object.hasOwn(bot, 'passwordEncrypted'), false);
  assert.equal(Object.hasOwn(bot, 'authPassword'), false);

  const createdTaskResponse = await app.request(`/api/management/groups/${group.id}/tasks`, {
    method: 'POST',
    headers: { cookie: sessionCookie, 'content-type': 'application/json' },
    body: JSON.stringify({ itemName: 'diamond', targetX: 15, targetZ: 25 }),
  });
  assert.equal(createdTaskResponse.status, 201);
  const createdTask = await createdTaskResponse.json();
  assert.equal(createdTask.groupId, group.id);
  assert.equal(createdTask.swarmId, group.id);

  for (const path of ['/api/management/groups', '/api/management/swarms', '/api/fleet/groups', '/api/fleet/swarms']) {
    const response = await app.request(path, { headers: { cookie: sessionCookie } });
    assert.equal(response.status, 200, `${path} should remain available`);
    const records = await response.json();
    assert.equal(records.length, 1);
    assert.equal(records[0].id, group.id);
  }

  for (const path of [`/api/management/groups/${group.id}/tasks`, `/api/fleet/swarms/${group.id}/tasks`]) {
    const response = await app.request(path, { headers: { cookie: sessionCookie } });
    assert.equal(response.status, 200);
    const tasks = await response.json();
    assert.equal(tasks.length, 1);
    assert.equal(tasks[0].groupId, group.id);
    assert.equal(tasks[0].swarmId, group.id);
  }

  const stats = await app.request(`/api/management/groups/${group.id}/stats`, { headers: { cookie: sessionCookie } });
  assert.equal(stats.status, 200);
  assert.equal((await stats.json()).totalBots, 1);

  const dashboardResponse = await app.request('/api/management/dashboard', { headers: { cookie: sessionCookie } });
  assert.equal(dashboardResponse.status, 200);
  const dashboard = await dashboardResponse.json();
  assert.equal(dashboard.groups.total, 1);
  assert.equal(dashboard.swarms.total, 1);
});
