import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const tempDir = mkdtempSync(join(tmpdir(), 'minecraft-kit-analytics-'));
process.env.DATABASE_PATH = join(tempDir, 'analytics-test.db');
process.env.NODE_ENV = 'test';
process.env.UI_USER = 'analytics-test-admin';
process.env.UI_PASSWORD = 'analytics-admin-password-long-enough';
process.env.MICROSOFT_CLIENT_ID = '';
process.env.MICROSOFT_CLIENT_SECRET = '';
process.env.MICROSOFT_REDIRECT_URI = '';

let app;
let db;
let schema;
let adminCookie;
let viewerCookie;

before(async () => {
  const dbModule = await import('../db/index.js');
  db = dbModule.db;
  schema = dbModule.schema;
  dbModule.initDatabase();

  const [{ Hono }, { authRoutes }, { analyticsRoutes }, { sessionMiddleware }] = await Promise.all([
    import('hono'),
    import('./auth.js'),
    import('./analytics.js'),
    import('../middleware/session.js'),
  ]);
  app = new Hono();
  app.use('*', sessionMiddleware);
  app.route('/auth', authRoutes);
  app.route('/analytics', analyticsRoutes);

  const adminLogin = await app.request('/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: process.env.UI_USER, password: process.env.UI_PASSWORD }),
  });
  assert.equal(adminLogin.status, 200);
  adminCookie = adminLogin.headers.get('set-cookie').split(';')[0];

  const createViewer = await app.request('/auth/users', {
    method: 'POST',
    headers: { cookie: adminCookie, 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'analytics_test_viewer', password: 'analytics-viewer-password-long-enough', role: 'viewer' }),
  });
  assert.equal(createViewer.status, 201);
  const viewerLogin = await app.request('/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'analytics_test_viewer', password: 'analytics-viewer-password-long-enough' }),
  });
  assert.equal(viewerLogin.status, 200);
  viewerCookie = viewerLogin.headers.get('set-cookie').split(';')[0];
});

after(() => {
  db?.$client.close();
  rmSync(tempDir, { recursive: true, force: true });
});

test('action ingestion requires authentication, accepts only coarse allowlisted events, and enforces the batch cap', async () => {
  const unauthorized = await app.request('/analytics/actions', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ events: [{ action: 'dashboard.refresh', page: '/dashboard', gridX: 1, gridY: 2 }] }),
  });
  assert.equal(unauthorized.status, 401);

  const body = {
    events: [
      { action: 'dashboard.start_all', page: '/dashboard', gridX: 2, gridY: 3 },
      { action: 'dashboard.start_all', page: '/dashboard', gridX: 2, gridY: 3 },
      { action: 'navigation.bots', page: '/bots', gridX: 1, gridY: 2 },
      { action: 'theme.toggle', page: '/settings', gridX: 19, gridY: 19 },
    ],
  };
  const accepted = await app.request('/analytics/actions', {
    method: 'POST',
    headers: { cookie: viewerCookie, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  assert.equal(accepted.status, 202);
  assert.deepEqual(await accepted.json(), { accepted: 4 });

  const invalid = await app.request('/analytics/actions', {
    method: 'POST',
    headers: { cookie: viewerCookie, 'content-type': 'application/json' },
    body: JSON.stringify({ events: [{ action: 'dashboard.refresh', page: '/login', gridX: 20, gridY: -1 }] }),
  });
  assert.equal(invalid.status, 400);

  const untrustedAction = await app.request('/analytics/actions', {
    method: 'POST',
    headers: { cookie: viewerCookie, 'content-type': 'application/json' },
    body: JSON.stringify({ events: [{
      action: 'account.password.secret', page: '/dashboard', gridX: 1, gridY: 2,
    }] }),
  });
  assert.equal(untrustedAction.status, 400, 'the server accepts only fixed action identifiers, not client-supplied text');

  const oversizedBatch = await app.request('/analytics/actions', {
    method: 'POST',
    headers: { cookie: viewerCookie, 'content-type': 'application/json' },
    body: JSON.stringify({ events: Array.from({ length: 26 }, () => ({
      action: 'navigation.dashboard', page: '/dashboard', gridX: 1, gridY: 2,
    })) }),
  });
  assert.equal(oversizedBatch.status, 400, 'a single request cannot exceed 25 events');

  const oversized = await app.request('/analytics/actions', {
    method: 'POST',
    headers: { cookie: viewerCookie, 'content-type': 'application/json', 'content-length': '8193' },
    body: '{}',
  });
  assert.equal(oversized.status, 413);

  const oversizedChunked = await app.request('/analytics/actions', {
    method: 'POST',
    headers: { cookie: viewerCookie, 'content-type': 'application/json' },
    body: JSON.stringify({ events: [{
      action: 'dashboard.refresh', page: '/dashboard', gridX: 1, gridY: 2, unused: 'x'.repeat(8200),
    }] }),
  });
  assert.equal(oversizedChunked.status, 413, 'the actual body limit also applies without a content-length header');

  const records = await db.select().from(schema.actionEvents);
  assert.equal(records.length, 4);
  assert.equal(records.some((record) => Object.hasOwn(record, 'userId')), false);
});

test('only admins can read usage summaries and the response aggregates actions, pages, and coarse cells', async () => {
  const viewerResponse = await app.request('/analytics/actions/summary?days=30&page=%2Fdashboard', {
    headers: { cookie: viewerCookie },
  });
  assert.equal(viewerResponse.status, 403);

  const adminResponse = await app.request('/analytics/actions/summary?days=30&page=%2Fdashboard', {
    headers: { cookie: adminCookie },
  });
  assert.equal(adminResponse.status, 200);
  const summary = await adminResponse.json();
  assert.equal(summary.days, 30);
  assert.equal(summary.page, '/dashboard');
  assert.equal(summary.total, 4);
  assert.equal(summary.retentionDays, 90);
  assert.deepEqual(
    Object.fromEntries(summary.pages.map(({ page, clicks }) => [page, clicks])),
    { '/dashboard': 2, '/bots': 1, '/settings': 1 },
  );
  assert.deepEqual(summary.topActions[0], { action: 'dashboard.start_all', clicks: 2 });
  assert.deepEqual(summary.heatmap, [{ x: 2, y: 3, clicks: 2 }]);

  const invalidPage = await app.request('/analytics/actions/summary?days=30&page=%2Flogin', {
    headers: { cookie: adminCookie },
  });
  assert.equal(invalidPage.status, 400);
});
