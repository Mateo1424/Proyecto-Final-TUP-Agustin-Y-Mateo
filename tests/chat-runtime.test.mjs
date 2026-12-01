import test from 'node:test';
import assert from 'node:assert/strict';
import { createChatRuntime, mergeMessages, validateMessage, chatHubUrl } from '../src/utils/chatRuntime.js';

const message = (id, extra = {}) => ({ id, conversationId: 'c', senderId: 'other', clientMessageId: `key-${id}`, text: id, createdAt: '2026-12-01T12:00:00Z', ...extra });
const conversation = { id: 'c', participant: { id: 'other', username: 'Player' }, createdAt: '2026-12-01T12:00:00Z', lastMessage: null, unreadCount: 2 };
function fixture(overrides = {}) {
  const handlers = {};
  const lifecycle = {};
  const calls = [];
  const connection = { on: (name, fn) => { handlers[name] = fn; }, onreconnecting: fn => { lifecycle.reconnecting = fn; }, onreconnected: fn => { lifecycle.reconnected = fn; }, onclose: fn => { lifecycle.close = fn; }, start: async () => {}, stop: async () => { calls.push('stop'); }, invoke: async (_method, input) => ({ message: message('sent', { ...input, senderId: 'me' }), error: null }), ...overrides.connection };
  const api = { list: async () => ({ items: [conversation], totalUnreadCount: 2, nextCursor: null }), messages: async () => ({ items: [message('1')], hasMore: false, newestCursor: '1', oldestCursor: '1' }), read: async (id, messageId) => { calls.push(['read', id, messageId]); return { conversationId: id, lastReadMessageId: messageId, lastReadCreatedAt: '2026-12-01T12:00:00Z', unreadCount: 0 }; }, direct: async () => conversation, ...overrides.api };
  const timers = [];
  const runtime = createChatRuntime({ userId: 'me', connection, api, isVisible: () => true, schedule: (fn, delay) => { timers.push({ fn, delay }); return timers.length; }, cancel: () => {}, ...overrides.options });
  return { runtime, handlers, lifecycle, calls, timers, connection };
}
const tick = () => new Promise(resolve => setImmediate(resolve));

test('merges canonical messages by ID and optimistic key without changing literal text', () => {
  const own = message('server', { senderId: 'me', clientMessageId: 'k', text: ' <b>hi</b> ' });
  assert.deepEqual(mergeMessages([message('2'), message('1')], [message('1'), own]).map(m => m.id), ['1', '2', 'server']);
  assert.equal(validateMessage(' '.repeat(2)), 'Escribí un mensaje.');
  assert.equal(validateMessage('😀'.repeat(1001)), 'El mensaje puede tener hasta 2000 caracteres.');
  assert.equal(validateMessage(' <b>hi</b> '), '');
  assert.equal(chatHubUrl('https://localhost:7039/api/'), 'https://localhost:7039/hubs/chat');
  assert.deepEqual(mergeMessages([], [message('a', { createdAt: '2026-12-01T12:00:00.0000002Z' }), message('z', { createdAt: '2026-12-01T12:00:00.0000001Z' })]).map(m => m.id), ['z', 'a']);
});

test('loads older history without replacing newer cursor and resolves direct routes beyond first list page', async () => {
  const cursors = [];
  const f = fixture({ api: {
    list: async ({ cursor }) => { cursors.push(cursor); return cursor === 'next' ? { items: [conversation], nextCursor: null, totalUnreadCount: 2 } : { items: [], nextCursor: 'next', totalUnreadCount: 2 }; },
    messages: async (_id, options) => options.before ? { items: [message('0')], hasMore: false, oldestCursor: '0', newestCursor: '0' } : { items: [message('1')], hasMore: true, oldestCursor: '1', newestCursor: '1' },
  } });
  await f.runtime.start(); await f.runtime.loadConversation('c'); await f.runtime.loadConversation('c', true);
  assert.equal(f.runtime.getState().conversations[0].participant.username, 'Player');
  assert.ok(cursors.includes('next'));
  assert.equal(f.runtime.getState().details.c.newestCursor, '1');
  assert.deepEqual(f.runtime.getState().details.c.items.map(m => m.id), ['0', '1']);
  await f.runtime.stop();
});

test('late read states cannot move the read marker backwards', async () => {
  const f = fixture(); await f.runtime.start();
  f.handlers.ReadStateUpdated({ conversationId: 'c', lastReadCreatedAt: '2026-12-01T12:00:02Z', lastReadMessageId: '2', unreadCount: 0 });
  f.handlers.ReadStateUpdated({ conversationId: 'c', lastReadCreatedAt: '2026-12-01T12:00:01Z', lastReadMessageId: '1', unreadCount: 1 });
  assert.equal(f.runtime.getState().conversations[0].lastReadMessageId, '2');
  await f.runtime.stop();
});

test('subscribes before start; merges duplicate event and ACK; retains failed retry key', async () => {
  let attempts = 0;
  const inputs = [];
  const f = fixture({ connection: { invoke: async (_name, input) => { inputs.push(input); if (++attempts === 1) throw Error('lost ack'); const saved = message('saved', { ...input, senderId: 'me' }); f.handlers.MessageReceived(saved); return { message: saved, error: null }; } } });
  await f.runtime.start();
  await f.runtime.loadConversation('c');
  const key = '6fa17713-c8af-4003-8fab-a75cba8a5088';
  await f.runtime.send('c', ' original ', key);
  assert.equal(f.runtime.getState().pending.c[0].status, 'failed');
  await f.runtime.send('c', ' original ', key);
  assert.equal(inputs[0].clientMessageId, inputs[1].clientMessageId);
  assert.equal(f.runtime.getState().pending.c.length, 0);
  assert.equal(f.runtime.getState().details.c.items.filter(m => m.id === 'saved').length, 1);
  await f.runtime.stop();
});

test('drains every after page on reconnect and deduplicates live messages', async () => {
  const seen = [];
  const f = fixture({ api: { messages: async (_id, options) => { seen.push(options); if (options.after === '1') return { items: [message('2')], newestCursor: '2', hasMore: true }; if (options.after === '2') return { items: [message('3')], newestCursor: '3', hasMore: false }; return { items: [message('1')], oldestCursor: '1', newestCursor: '1', hasMore: false }; } } });
  await f.runtime.start(); await f.runtime.loadConversation('c');
  f.handlers.MessageReceived(message('3'));
  await f.runtime.reconcile();
  assert.deepEqual(f.runtime.getState().details.c.items.map(m => m.id), ['1', '2', '3']);
  assert.ok(seen.some(o => o.after === '2'));
  await f.runtime.stop();
});

test('hidden tabs never mark read; notice dedupes events; incoming during read remains pending', async () => {
  let visible = false;
  const f = fixture({ options: { isVisible: () => visible } });
  await f.runtime.start(); await f.runtime.loadConversation('c'); f.runtime.setActive('c');
  await f.runtime.markRendered('c', '1');
  assert.equal(f.calls.length, 0);
  f.handlers.MessageReceived(message('2')); f.handlers.MessageReceived(message('2'));
  assert.equal(f.runtime.getState().notices.length, 1);
  visible = true; await f.runtime.markRendered('c', '1');
  assert.deepEqual(f.calls, [['read', 'c', '1']]);
  await tick();
  assert.equal(f.runtime.getState().conversations[0].unreadCount, 2);
  await f.runtime.stop();
});

test('session disposal rejects old HTTP results and clears private state', async () => {
  let complete;
  const f = fixture({ api: { list: () => new Promise(resolve => { complete = resolve; }) } });
  const started = f.runtime.start(); await tick(); await f.runtime.stop();
  complete({ items: [conversation], totalUnreadCount: 2, nextCursor: null }); await started;
  f.handlers.MessageReceived(message('late'));
  assert.equal(f.runtime.getState().conversations.length, 0);
  assert.equal(f.runtime.getState().notices.length, 0);
  assert.equal(f.runtime.getState().userId, null);
});

test('failed initial start schedules a separate retry and sends stay disabled', async () => {
  let tries = 0;
  const f = fixture({ connection: { start: async () => { if (++tries === 1) throw Error('offline'); } } });
  await f.runtime.start();
  assert.equal(f.runtime.getState().status, 'disconnected');
  await assert.rejects(f.runtime.send('c', 'hello', 'k'), /conexión/);
  await f.timers.find(timer => timer.delay === 5000).fn();
  assert.equal(f.runtime.getState().status, 'connected');
  await f.runtime.stop();
});
