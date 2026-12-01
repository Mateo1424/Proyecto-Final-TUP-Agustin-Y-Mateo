export const validateMessage = text => !text?.trim() ? 'Escribí un mensaje.' : text.length > 2000 ? 'El mensaje puede tener hasta 2000 caracteres.' : '';
export const chatHubUrl = apiUrl => `${apiUrl.replace(/\/+$/, '').replace(/\/api$/i, '')}/hubs/chat`;
const ordinal = (a, b) => a < b ? -1 : a > b ? 1 : 0;
// .NET preserves fractions finer than JS milliseconds. Keep all seven UTC fractional digits.
const timestamp = value => value.replace(/(?:\.(\d+))?Z$/, (_, fraction = '') => `.${fraction.padEnd(7, '0')}Z`);
const compare = (a, b) => ordinal(timestamp(a.createdAt), timestamp(b.createdAt)) || ordinal(a.id, b.id);
export function mergeMessages(current, incoming) {
  return [...new Map([...current, ...incoming].map(message => [message.id, message])).values()].sort(compare);
}
export const emptyChatState = () => ({ userId: null, status: 'disconnected', conversations: [], totalUnreadCount: 0, nextCursor: null, listLoading: false, listError: '', details: {}, pending: {}, notices: [] });

// All callbacks belong to one identity. Disposing invalidates HTTP, timers and hub completions.
export function createChatRuntime({ userId, connection, api, onChange = () => {}, onUnauthorized = () => {}, isVisible = () => !document.hidden, schedule = setTimeout, cancel = clearTimeout }) {
  let state = { ...emptyChatState(), userId };
  let disposed = false;
  let activeId = null;
  let startPromise = null;
  let refreshPromise = null;
  let refreshQueued = false;
  let retryTimer;
  let periodicTimer;
  let readVersion = 0;
  const seen = new Set();
  const reading = new Set();
  const recovering = new Map();
  const controller = new AbortController();
  const signal = controller.signal;
  const publish = changes => { if (!disposed) { state = { ...state, ...changes }; onChange(state); } };
  const updateDetail = (id, changes) => publish({ details: { ...state.details, [id]: { items: [], ...state.details[id], ...changes } } });
  const updatePending = (id, entries) => publish({ pending: { ...state.pending, [id]: entries } });
  const sortConversations = entries => [...new Map(entries.map(c => [c.id, c])).values()].sort((a, b) => compare(b, a));
  const mergeConversations = items => sortConversations([...state.conversations.filter(c => !items.some(i => i.id === c.id)), ...items]);
  function acceptMessage(message, notify = false) {
    if (disposed) return;
    const fresh = !seen.has(message.id);
    seen.add(message.id);
    const id = message.conversationId;
    if (state.details[id]) updateDetail(id, { items: mergeMessages(state.details[id].items, [message]) });
    if (message.senderId === userId) updatePending(id, (state.pending[id] || []).filter(p => p.clientMessageId !== message.clientMessageId));
    publish({ conversations: state.conversations.map(c => c.id === id && (!c.lastMessage || compare(message, c.lastMessage) > 0) ? { ...c, lastMessage: message } : c) });
    if (fresh && notify && message.senderId !== userId && (activeId !== id || !isVisible())) {
      publish({ notices: [...state.notices.slice(-3), { id: message.id, conversationId: id, text: message.text }] });
    }
  }
  function acceptRead(read) {
    if (disposed) return;
    readVersion++;
    const existing = state.conversations.find(c => c.id === read.conversationId);
    if (existing?.lastReadCreatedAt && read.lastReadCreatedAt && compare({ id: read.lastReadMessageId, createdAt: read.lastReadCreatedAt }, { id: existing.lastReadMessageId, createdAt: existing.lastReadCreatedAt }) < 0) return;
    publish({ conversations: state.conversations.map(c => c.id === read.conversationId ? { ...c, ...read, id: c.id } : c), totalUnreadCount: existing ? Math.max(0, state.totalUnreadCount + read.unreadCount - existing.unreadCount) : state.totalUnreadCount });
    // A response for an older displayed message may not include a just-arrived message.
    void refresh();
  }
  async function refresh(more = false) {
    if (disposed) return;
    if (refreshPromise) { if (!more) refreshQueued = true; await refreshPromise; if (more && !disposed) return refresh(true); return; }
    const version = readVersion;
    const cursor = more ? state.nextCursor : undefined;
    if (more && !cursor) return;
    publish({ listLoading: true, listError: '' });
    refreshPromise = (async () => {
      try {
        const page = await api.list({ cursor, signal });
        if (disposed) return;
        const items = page.items.map(c => {
          const current = state.conversations.find(item => item.id === c.id);
          return version !== readVersion && current ? { ...c, unreadCount: current.unreadCount, lastReadCreatedAt: current.lastReadCreatedAt, lastReadMessageId: current.lastReadMessageId } : c;
        });
        publish({ conversations: mergeConversations(items), ...(version === readVersion ? { totalUnreadCount: page.totalUnreadCount } : {}), ...(more || !state.nextCursor ? { nextCursor: page.nextCursor } : {}) });
      } catch (error) { if (!disposed) publish({ listError: error.message }); }
      finally {
        refreshPromise = null; publish({ listLoading: false });
        if (refreshQueued && !disposed) { refreshQueued = false; void refresh(); }
      }
    })();
    return refreshPromise;
  }
  async function ensureConversation(id) {
    if (state.conversations.some(c => c.id === id)) return;
    // Direct routes remain usable even when their summary is beyond the first list page.
    let cursor;
    do {
      const page = await api.list({ cursor, signal });
      if (disposed) return;
      publish({ conversations: mergeConversations(page.items.map(c => state.conversations.find(existing => existing.id === c.id) || c)) });
      if (page.items.some(c => c.id === id)) return;
      cursor = page.nextCursor;
    } while (cursor && !disposed);
  }
  async function loadConversation(id, older = false) {
    if (disposed || state.details[id]?.loading) return;
    const before = older ? state.details[id]?.oldestCursor : undefined;
    if (older && !before) return;
    updateDetail(id, { loading: true, error: '' });
    try {
      const page = await api.messages(id, { before, signal });
      if (disposed) return;
      page.items.forEach(m => seen.add(m.id));
      const current = state.details[id];
      updateDetail(id, { items: mergeMessages(current.items, page.items), loaded: true, hasOlder: page.hasMore, oldestCursor: page.oldestCursor ?? current.oldestCursor, newestCursor: older ? current.newestCursor : page.newestCursor, loading: false });
      await ensureConversation(id);
    } catch (error) { if (!disposed) updateDetail(id, { loading: false, error: error.message }); }
  }
  function recover(id) {
    if (recovering.has(id)) return recovering.get(id);
    const operation = (async () => {
      if (!state.details[id]?.loaded || state.details[id]?.loading) return;
      try {
        let cursor = state.details[id].newestCursor;
        if (!cursor) { await loadConversation(id); return; }
        let more;
        do {
          const page = await api.messages(id, { after: cursor, signal });
          if (disposed) return;
          page.items.forEach(m => acceptMessage(m));
          more = page.hasMore;
          const next = page.newestCursor;
          if (!next || next === cursor) break;
          cursor = next;
          updateDetail(id, { newestCursor: cursor, error: '' });
        } while (more && !disposed);
      } catch (error) { if (!disposed) updateDetail(id, { error: error.message }); }
    })().finally(() => recovering.delete(id));
    recovering.set(id, operation);
    return operation;
  }
  async function reconcile() {
    if (disposed || !isVisible()) return;
    await Promise.all([refresh(), ...Object.keys(state.details).map(recover)]);
  }
  function planPeriodic() {
    cancel(periodicTimer);
    if (!disposed) periodicTimer = schedule(async () => { await reconcile(); planPeriodic(); }, 30000);
  }
  async function start() {
    if (disposed || startPromise || state.status === 'connected') return startPromise;
    publish({ status: 'connecting' });
    startPromise = (async () => {
      try {
        await connection.start();
        if (disposed) { await connection.stop(); return; }
        publish({ status: 'connected' });
        await reconcile();
      } catch (error) {
        if (!disposed) {
          publish({ status: 'disconnected' });
          if (error.statusCode === 401 || error.statusCode === 403) { onUnauthorized(); await runtimeStop(); }
          else retryTimer = schedule(start, 5000);
        }
      }
      finally { startPromise = null; }
    })();
    planPeriodic();
    return startPromise;
  }
  connection.on('MessageReceived', message => { acceptMessage(message, true); if (!disposed) void refresh(); });
  connection.on('ReadStateUpdated', acceptRead);
  connection.onreconnecting(() => publish({ status: 'reconnecting' }));
  connection.onreconnected(() => { publish({ status: 'connected' }); void reconcile(); });
  connection.onclose(() => { if (!disposed) { publish({ status: 'disconnected' }); retryTimer = schedule(start, 5000); } });
  async function runtimeStop() {
    if (disposed) return;
    disposed = true; controller.abort(); cancel(retryTimer); cancel(periodicTimer);
    seen.clear(); activeId = null; state = emptyChatState(); onChange(state);
    try { await connection.stop(); } catch { /* Already stopped connections need no further cleanup. */ }
  }
  return {
    getState: () => state,
    start, refresh, reconcile, loadConversation,
    setActive: id => { activeId = id; },
    dismissNotice: id => publish({ notices: state.notices.filter(n => n.id !== id) }),
    async direct(recipientId) {
      const conversation = await api.direct(recipientId, signal);
      if (disposed) return null;
      publish({ conversations: mergeConversations([conversation]) });
      return conversation;
    },
    async markRendered(id, messageId) {
      if (disposed || activeId !== id || !isVisible() || reading.has(id)) return;
      const detail = state.details[id];
      const message = detail?.items.find(m => m.id === messageId);
      if (!detail?.loaded || !message) return;
      const current = state.conversations.find(c => c.id === id);
      if (current?.lastReadMessageId === messageId || (current?.lastReadCreatedAt && compare(message, { id: current.lastReadMessageId, createdAt: current.lastReadCreatedAt }) <= 0)) return;
      reading.add(id);
      try { const read = await api.read(id, messageId, signal); if (!disposed) { updateDetail(id, { readError: '' }); acceptRead(read); } }
      catch (error) { if (!disposed) updateDetail(id, { readError: error.message }); }
      finally { reading.delete(id); }
    },
    async send(id, text, clientMessageId) {
      if (disposed || state.status !== 'connected') throw new Error('Esperá a que vuelva la conexión para enviar.');
      const validation = validateMessage(text);
      if (validation) throw new Error(validation);
      const entries = state.pending[id] || [];
      const prior = entries.find(p => p.clientMessageId === clientMessageId);
      if (prior?.status === 'sending') return;
      if (prior && prior.text !== text) throw new Error('Reintentá el mensaje original sin cambiar su contenido.');
      updatePending(id, [...entries.filter(p => p.clientMessageId !== clientMessageId), { clientMessageId, text, status: 'sending' }]);
      try {
        const result = await connection.invoke('SendMessage', { conversationId: id, clientMessageId, text });
        if (disposed) return;
        if (result.error) throw new Error(`${result.error.message}${result.error.retryAfterSeconds ? ` Reintentá en ${result.error.retryAfterSeconds} segundos.` : ''}`);
        if (!result.message) throw new Error('No se recibió la confirmación. Reintentá el mismo mensaje.');
        acceptMessage(result.message);
        void refresh();
      } catch (error) {
        if (!disposed && !state.details[id]?.items.some(m => m.senderId === userId && m.clientMessageId === clientMessageId)) {
          updatePending(id, (state.pending[id] || []).map(p => p.clientMessageId === clientMessageId ? { ...p, status: 'failed', error: error.message } : p));
        }
      }
    },
    stop: runtimeStop,
  };
}
