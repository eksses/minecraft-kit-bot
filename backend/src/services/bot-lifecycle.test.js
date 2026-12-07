import assert from 'node:assert/strict';
import test from 'node:test';
import { BotInstance } from './bot-lifecycle.js';

function createIdleBot() {
  const bot = new BotInstance(
    { id: 'bot-1', userId: 'user-1', name: 'Test bot', username: 'test_bot' },
    {},
  );
  bot.status = 'IDLE';
  return bot;
}

test('scan start is idle-only and rejects duplicate requests', () => {
  const bot = createIdleBot();
  const messages = [];
  bot.worker = { postMessage: (message) => messages.push(message) };

  assert.equal(bot.startScan(16, false), true);
  assert.equal(bot.scanning, true);
  assert.equal(bot.startScan(32, false), false);
  assert.equal(messages.length, 1);
  assert.deepEqual(messages[0], { type: 'scan', data: { radius: 16, scanMarkedOnly: false } });

  bot.status = 'WORKING';
  assert.equal(bot.startScan(16, false), false);
  assert.equal(messages.length, 1);
});

test('scan abort waits for the worker acknowledgement before clearing state', () => {
  const bot = createIdleBot();
  const messages = [];
  bot.worker = { postMessage: (message) => messages.push(message) };
  assert.equal(bot.startScan(16, false), true);

  assert.equal(bot.abortScan(), true);
  assert.equal(bot.scanning, true);
  assert.deepEqual(messages.at(-1), { type: 'scan_abort' });
  bot.handleMessage({ type: 'scan_aborted', data: { found: 0 } });
  assert.equal(bot.scanning, false);
  assert.equal(bot.scanProgress, null);

  bot.scanning = true;
  bot.scanProgress = { phase: 'rescan', percent: 0 };
  assert.equal(bot.abortScan(), false);
  assert.equal(messages.length, 2);
});

test('failed worker messages reset scan state', () => {
  const bot = createIdleBot();
  bot.worker = { postMessage: () => { throw new Error('worker closed'); } };

  assert.throws(() => bot.startScan(16, false), /worker closed/);
  assert.equal(bot.scanning, false);
  assert.equal(bot.scanProgress, null);
});
