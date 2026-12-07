import assert from 'node:assert/strict';
import test from 'node:test';
import { api, RealtimeClient } from './apiClient.js';

test('realtime connect is idempotent while the WebSocket is connecting', () => {
  const originalWebSocket = Object.getOwnPropertyDescriptor(globalThis, 'WebSocket');
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const sockets = [];

  class MockWebSocket {
    static CONNECTING = 0;
    static OPEN = 1;
    static CLOSING = 2;
    static CLOSED = 3;

    constructor(url) {
      this.url = url;
      this.readyState = MockWebSocket.CONNECTING;
      sockets.push(this);
    }

    close() {
      this.readyState = MockWebSocket.CLOSING;
    }
  }

  Object.defineProperty(globalThis, 'WebSocket', {
    configurable: true,
    writable: true,
    value: MockWebSocket,
  });
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    writable: true,
    value: { location: { origin: 'http://localhost:5173' } },
  });

  const client = new RealtimeClient();
  try {
    client.connect();
    const firstSocket = client.ws;
    client.connect();

    assert.equal(sockets.length, 1);
    assert.strictEqual(client.ws, firstSocket);
    assert.equal(firstSocket.url, 'ws://localhost:5173/ws');
  } finally {
    client.disconnect();
    if (originalWebSocket) Object.defineProperty(globalThis, 'WebSocket', originalWebSocket);
    else delete globalThis.WebSocket;
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
    else delete globalThis.window;
  }
});

test('frontend API client maps grouped calls to canonical backend paths', async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (url, options) => {
    requests.push({ url, method: options.method || 'GET', body: options.body ?? null, credentials: options.credentials });
    return new Response('{}', {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };

  try {
    await api.groups.list();
    await api.groups.addBot('group-123', 'bot-456');
    await api.tasks.listForGroup('group-123', 'PENDING');
    await api.storage.list();
    await api.storage.listForBot('bot-456');
    await api.storage.updateRules('chest-789', { status: 'active' });
    await api.whitelist.list();
    await api.whitelist.add({ playerName: 'PlayerOne', role: 'user' });
    await api.whitelist.update('PlayerOne', { role: 'vip' });
    await api.whitelist.remove('PlayerOne');
    await api.whitelist.list('bot-456');
    await api.whitelist.add('bot-456', { playerName: 'PlayerTwo', role: 'user' });
    await api.whitelist.update('bot-456', 'PlayerTwo', { role: 'vip' });
    await api.whitelist.remove('bot-456', 'PlayerTwo');
    await api.whitelist.resetCooldown('bot-456', 'PlayerTwo');
    await api.plugins.toggle('plugin-test', true);
    await api.pluginUI.getRegistry();
  } finally {
    globalThis.fetch = originalFetch;
  }

  assert.deepEqual(requests.map(({ url, method }) => [url, method]), [
    ['/api/management/groups', 'GET'],
    ['/api/management/groups/group-123/bots', 'POST'],
    ['/api/management/groups/group-123/tasks?status=PENDING', 'GET'],
    ['/api/management/chests', 'GET'],
    ['/api/storage/bot-456', 'GET'],
    ['/api/storage/chest-789/rules', 'PUT'],
    ['/api/management/whitelist', 'GET'],
    ['/api/management/whitelist', 'POST'],
    ['/api/management/whitelist/PlayerOne', 'PUT'],
    ['/api/management/whitelist/PlayerOne', 'DELETE'],
    ['/api/management/bots/bot-456/whitelist', 'GET'],
    ['/api/management/bots/bot-456/whitelist', 'POST'],
    ['/api/management/bots/bot-456/whitelist/PlayerTwo', 'PUT'],
    ['/api/management/bots/bot-456/whitelist/PlayerTwo', 'DELETE'],
    ['/api/management/bots/bot-456/whitelist/PlayerTwo/reset-cooldown', 'POST'],
    ['/api/plugins/plugin-test/toggle', 'PUT'],
    ['/api/plugin-ui/registry', 'GET'],
  ]);
  assert.equal(requests.every((request) => request.credentials === 'include'), true);
  assert.equal(requests[1].body, JSON.stringify({ botId: 'bot-456' }));
  assert.equal(requests[5].body, JSON.stringify({ status: 'active' }));
  assert.equal(requests[7].body, JSON.stringify({ playerName: 'PlayerOne', role: 'user' }));
  assert.equal(requests[8].body, JSON.stringify({ role: 'vip' }));
  assert.equal(requests[11].body, JSON.stringify({ playerName: 'PlayerTwo', role: 'user' }));
  assert.equal(requests[12].body, JSON.stringify({ role: 'vip' }));
  assert.equal(requests[15].body, JSON.stringify({ enabled: true }));
});
