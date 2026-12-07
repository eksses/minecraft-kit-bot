import assert from 'node:assert/strict';
import test from 'node:test';
import { Hono } from 'hono';
import { createRateLimiter } from './rate-limit.js';

test('rate limiter blocks requests after the limit and resets after its window', async () => {
  let timestamp = 1_000;
  const app = new Hono();
  app.post('/login', createRateLimiter({
    limit: 2,
    windowMs: 5_000,
    keyExtractor: (context) => context.req.header('x-test-client') || 'unknown',
    now: () => timestamp,
    errorMessage: 'Slow down.',
  }), (context) => context.json({ ok: true }));

  const request = () => app.request('/login', {
    method: 'POST',
    headers: { 'x-test-client': 'client-a' },
  });

  assert.equal((await request()).status, 200);
  assert.equal((await request()).status, 200);
  const blocked = await request();
  assert.equal(blocked.status, 429);
  assert.equal(blocked.headers.get('retry-after'), '5');
  assert.deepEqual(await blocked.json(), { error: 'Slow down.' });

  timestamp += 5_000;
  assert.equal((await request()).status, 200);
});

test('rate limits are isolated by client key', async () => {
  const app = new Hono();
  app.get('/resource', createRateLimiter({
    limit: 1,
    keyExtractor: (context) => context.req.header('x-test-client'),
  }), (context) => context.text('ok'));

  const request = (client) => app.request('/resource', { headers: { 'x-test-client': client } });
  assert.equal((await request('first')).status, 200);
  assert.equal((await request('first')).status, 429);
  assert.equal((await request('second')).status, 200);
});
