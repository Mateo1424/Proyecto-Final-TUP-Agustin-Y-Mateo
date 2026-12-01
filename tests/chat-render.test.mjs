import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Router } from 'wouter';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { emptyChatState } from '../src/utils/chatRuntime.js';

test('actual chat components render honest states, escaped text, labels and reconnect-disabled send', async () => {
  const cacheDir = await mkdtemp(join(tmpdir(), 'chat-render-'));
  const server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), cacheDir, configFile: false, optimizeDeps: { noDiscovery: true, include: [] }, server: { middlewareMode: true, watch: null, hmr: false, ws: false }, appType: 'custom' });
  try {
    const { Conversation, ConversationList } = await server.ssrLoadModule('/src/pages/messages/MessagesPage.jsx');
    const render = (Component, props) => renderToStaticMarkup(createElement(Router, { ssrPath: '/messages/c' }, createElement(Component, props)));
    const chat = { ...emptyChatState(), userId: 'me', status: 'reconnecting' };
    assert.match(render(ConversationList, { chat }), /Aún no tenés conversaciones/);
    assert.match(render(ConversationList, { chat: { ...chat, listLoading: true } }), /Cargando conversaciones/);
    assert.match(render(ConversationList, { chat: { ...chat, listError: 'Sin conexión' } }), /Sin conexión.*Reintentar lista/);
    const ready = { ...chat, details: { c: { loaded: true, items: [{ id: '1', senderId: 'other', text: '<script>alert(1)</script>', createdAt: '2026-12-01T12:00:00Z' }] } } };
    const markup = render(Conversation, { chat: ready, id: 'c', userId: 'me' });
    assert.match(markup, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/); assert.doesNotMatch(markup, /<script>/);
    assert.match(markup, /<label for="chat-text">Tu mensaje<\/label>/);
    assert.match(markup, /type="submit" disabled="">Enviar mensaje/);
    assert.doesNotMatch(markup, /Visto|Leído|Escribiendo|Eliminar mensaje|Editar mensaje/);
    assert.match(render(Conversation, { chat: { ...chat, details: { c: { loaded: true, items: [] } } }, id: 'c', userId: 'me' }), /El primer mensaje es tuyo/);
  } finally { await server.close(); console.log(`Scratch for parent cleanup: ${cacheDir}`); }
});
