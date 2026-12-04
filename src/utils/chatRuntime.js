export const validateMessage = text => !text?.trim() ? 'Escribí un mensaje.' : text.length > 2000 ? 'El mensaje puede tener hasta 2000 caracteres.' : '';
export const chatHubUrl = apiUrl => `${apiUrl.replace(/\/+$/, '').replace(/\/api$/i, '')}/hubs/chat`;
const ordinal = (a, b) => a < b ? -1 : a > b ? 1 : 0;
// .NET preserves fractions finer than JS milliseconds. Keep all seven UTC fractional digits.
const timestamp = value => value.replace(/(?:\.(\d+))?Z$/, (_, fraction = '') => `.${fraction.padEnd(7, '0')}Z`);
const compare = (a, b) => ordinal(timestamp(a.createdAt), timestamp(b.createdAt)) || ordinal(a.id, b.id);
export function mergeMessages(current, incoming) {
  return [...new Map([...current, ...incoming].map(message => [message.id, message])).values()].sort(compare);
}
export const emptyChatState = () => ({
  userId: null,
  status: 'disconnected',
  conversations: [],
  requests: [],
  pendingRequestsCount: 0,
  requestsLoading: false,
  requestsError: '',
  totalUnreadCount: 0,
  nextCursor: null,
  listLoading: false,
  listError: '',
  details: {},
  pending: {},
  notices: [],
  notifications: [],
  unreadNotificationsCount: 0,
  teamChats: {},
});

// All callbacks belong to one identity. Disposing invalidates HTTP, timers and hub completions.
export function createChatRuntime({ userId, connection, api, socialApi = null, onChange = () => {}, onUnauthorized = () => {}, isVisible = () => !document.hidden, schedule = setTimeout, cancel = clearTimeout }) {
  let loggedError = false;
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
  const seenTeam = new Set();
  const seenNotifications = new Set();
  const reading = new Set();
  const recovering = new Map();
  const controller = new AbortController();
  const signal = controller.signal;
  const publish = changes => { if (!disposed) { state = { ...state, ...changes }; onChange(state); } };
  const updateDetail = (id, changes) => publish({ details: { ...state.details, [id]: { items: [], ...state.details[id], ...changes } } });
  const updatePending = (id, entries) => publish({ pending: { ...state.pending, [id]: entries } });
  const updateTeamChat = (teamId, changes) => publish({
    teamChats: {
      ...state.teamChats,
      [teamId]: { items: [], pending: [], loaded: false, loading: false, error: '', hasOlder: false, oldestCursor: null, newestCursor: null, team: null, ...state.teamChats[teamId], ...changes },
    },
  });
  const sortConversations = entries => [...new Map(entries.map(c => [c.id, c])).values()].sort((a, b) => compare(b, a));
  const mergeConversations = items => sortConversations([...state.conversations.filter(c => !items.some(i => i.id === c.id)), ...items]);
  const pushNotice = notice => {
    if (disposed) return;
    if (state.notices.some(n => n.id === notice.id)) return;
    publish({ notices: [...state.notices.slice(-4), notice] });
  };

  function acceptMessage(message, notify = false) {
    if (disposed) return;
    const fresh = !seen.has(message.id);
    seen.add(message.id);
    const id = message.conversationId;
    if (state.details[id]) updateDetail(id, { items: mergeMessages(state.details[id].items, [message]) });
    if (message.senderId === userId) updatePending(id, (state.pending[id] || []).filter(p => p.clientMessageId !== message.clientMessageId));
    publish({
      conversations: state.conversations.map(c => c.id === id && (!c.lastMessage || compare(message, c.lastMessage) > 0) ? { ...c, lastMessage: message } : c),
      requests: state.requests.map(c => c.id === id && (!c.lastMessage || compare(message, c.lastMessage) > 0) ? { ...c, lastMessage: message } : c),
    });
    if (fresh && notify && message.senderId !== userId && (activeId !== id || !isVisible())) {
      pushNotice({ id: message.id, kind: 'message', conversationId: id, text: message.text });
    }
  }

  function acceptTeamMessage(message) {
    if (disposed || !message?.teamId) return;
    seenTeam.add(message.id);
    const teamId = message.teamId;
    const current = state.teamChats[teamId] || { items: [], pending: [] };
    const nextPending = message.senderId === userId
      ? (current.pending || []).filter(p => p.clientMessageId !== message.clientMessageId)
      : (current.pending || []);
    updateTeamChat(teamId, {
      items: mergeMessages(current.items || [], [message]),
      pending: nextPending,
    });
  }

  function acceptNotification(notification) {
    if (disposed || !notification?.id) return;
    const fresh = !seenNotifications.has(notification.id);
    seenNotifications.add(notification.id);
    const merged = [notification, ...state.notifications.filter(n => n.id !== notification.id)].slice(0, 30);
    const unread = merged.filter(n => !n.read).length;
    publish({ notifications: merged, unreadNotificationsCount: unread });
    if (fresh) {
      pushNotice({
        id: `notif-${notification.id}`,
        kind: notification.type || 'notification',
        actorId: notification.actorId,
        actorUsername: notification.actorUsername,
        referenceId: notification.referenceId,
        text: notification.message,
      });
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
        const nextReqCount = typeof page.pendingRequestsCount === 'number' ? { pendingRequestsCount: page.pendingRequestsCount } : {};
        publish({
          conversations: mergeConversations(items),
          ...(version === readVersion ? { totalUnreadCount: page.totalUnreadCount } : {}),
          ...nextReqCount,
          ...(more || !state.nextCursor ? { nextCursor: page.nextCursor } : {}),
        });
      } catch (error) { if (!disposed) publish({ listError: error.message }); }
      finally {
        refreshPromise = null; publish({ listLoading: false });
        if (refreshQueued && !disposed) { refreshQueued = false; void refresh(); }
      }
    })();
    return refreshPromise;
  }

  async function refreshRequests() {
    if (disposed || !api.requests) return;
    publish({ requestsLoading: true, requestsError: '' });
    try {
      const requests = await api.requests(signal);
      if (disposed) return;
      publish({
        requests: Array.isArray(requests) ? requests : [],
        pendingRequestsCount: Array.isArray(requests) ? requests.length : 0,
        requestsLoading: false,
      });
    } catch (error) {
      if (!disposed) publish({ requestsLoading: false, requestsError: error.message });
    }
  }

  async function loadNotifications() {
    if (disposed || !socialApi?.getNotifications) return;
    try {
      const page = await socialApi.getNotifications(20, signal);
      if (disposed || !page) return;
      const items = Array.isArray(page.items) ? page.items : [];
      items.forEach(n => seenNotifications.add(n.id));
      publish({
        notifications: items,
        unreadNotificationsCount: typeof page.unreadCount === 'number' ? page.unreadCount : items.filter(n => !n.read).length,
      });
    } catch {
      // Notifications polling is non-fatal
    }
  }

  async function ensureConversation(id) {
    if (state.conversations.some(c => c.id === id) || state.requests.some(c => c.id === id)) return;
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

  async function loadTeamChat(teamId, older = false) {
    if (disposed || !api.teamMessages || state.teamChats[teamId]?.loading) return;
    const before = older ? state.teamChats[teamId]?.oldestCursor : undefined;
    if (older && !before) return;
    updateTeamChat(teamId, { loading: true, error: '' });
    try {
      const page = await api.teamMessages(teamId, { before, signal });
      if (disposed) return;
      page.items.forEach(m => seenTeam.add(m.id));
      const current = state.teamChats[teamId] || { items: [] };
      updateTeamChat(teamId, {
        items: mergeMessages(current.items, page.items),
        loaded: true,
        hasOlder: page.hasMore,
        oldestCursor: page.oldestCursor ?? current.oldestCursor,
        newestCursor: older ? current.newestCursor : page.newestCursor,
        team: page.team ?? current.team,
        loading: false,
      });
    } catch (error) {
      if (!disposed) updateTeamChat(teamId, { loading: false, error: error.message });
    }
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
    await Promise.all([
      refresh(),
      refreshRequests(),
      loadNotifications(),
      ...Object.keys(state.details).map(recover),
    ]);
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
  connection.on('MessageRequestReceived', payload => {
    if (disposed) return;
    if (payload?.message) acceptMessage(payload.message, false);
    if (payload?.conversationId && activeId !== payload.conversationId) {
      pushNotice({
        id: `req-${payload.message?.id || payload.conversationId}`,
        kind: 'message_request',
        conversationId: payload.conversationId,
        actorUsername: payload.senderUsername,
        text: payload.message?.text || 'Nueva solicitud de mensaje',
      });
    }
    void refreshRequests();
  });
  connection.on('ConversationUpdated', () => {
    if (!disposed) { void refresh(); void refreshRequests(); }
  });
  connection.on('NotificationReceived', acceptNotification);
  connection.on('TeamMessageReceived', acceptTeamMessage);
  connection.onreconnecting(() => { if (!loggedError) { publish({ status: 'reconnecting', error: 'Reconectando...' }); loggedError = true; } });
  connection.onreconnected(() => { publish({ status: 'connected' }); loggedError = false; void reconcile(); });
  connection.onclose(() => { if (!disposed) { publish({ status: 'disconnected', error: 'Conexión cerrada' }); retryTimer = schedule(start, 5000); } });

  async function runtimeStop() {
    if (disposed) return;
    disposed = true; controller.abort(); cancel(retryTimer); cancel(periodicTimer);
    seen.clear(); seenTeam.clear(); seenNotifications.clear(); activeId = null; state = emptyChatState(); onChange(state);
    try { await connection.stop(); } catch { /* Already stopped connections need no further cleanup. */ }
  }

  return {
    getState: () => state,
    start, refresh, refreshRequests, loadNotifications, reconcile, loadConversation, loadTeamChat,
    setActive: id => { activeId = id; },
    dismissNotice: id => publish({ notices: state.notices.filter(n => n.id !== id) }),
    async markNotificationRead(id) {
      if (disposed || !socialApi?.markNotificationRead) return;
      await socialApi.markNotificationRead(id);
      const next = state.notifications.map(n => n.id === id ? { ...n, read: true } : n);
      publish({ notifications: next, unreadNotificationsCount: next.filter(n => !n.read).length });
    },
    async markAllNotificationsRead() {
      if (disposed || !socialApi?.markAllNotificationsRead) return;
      await socialApi.markAllNotificationsRead();
      publish({ notifications: state.notifications.map(n => ({ ...n, read: true })), unreadNotificationsCount: 0 });
    },
    async direct(recipientId) {
      const conversation = await api.direct(recipientId, signal);
      if (disposed) return null;
      publish({ conversations: mergeConversations([conversation]) });
      return conversation;
    },
    async respondRequest(conversationId, action) {
      if (!api.respondRequest) return null;
      const updated = await api.respondRequest(conversationId, action, signal);
      if (disposed) return null;
      const nextRequests = state.requests.filter(r => r.id !== conversationId);
      const nextConversations = action === 'accept' && updated
        ? mergeConversations([updated])
        : state.conversations;
      publish({
        requests: nextRequests,
        pendingRequestsCount: nextRequests.length,
        conversations: nextConversations,
      });
      void refresh();
      return updated;
    },
    async joinTeamChat(teamId) {
      if (disposed || state.status !== 'connected') return false;
      try { return await connection.invoke('JoinTeamChat', teamId); } catch { return false; }
    },
    async leaveTeamChat(teamId) {
      if (disposed || state.status !== 'connected') return;
      try { await connection.invoke('LeaveTeamChat', teamId); } catch { /* ignore */ }
    },
    async sendTeamMessage(teamId, text, clientMessageId) {
      if (disposed) throw new Error('La sesión del chat no está disponible.');
      const validation = validateMessage(text);
      if (validation) throw new Error(validation);
      const key = clientMessageId || crypto.randomUUID();
      const current = state.teamChats[teamId] || { items: [], pending: [] };
      updateTeamChat(teamId, {
        pending: [...(current.pending || []).filter(p => p.clientMessageId !== key), { clientMessageId: key, text, status: 'sending' }],
      });
      try {
        let result;
        if (state.status === 'connected') {
          result = await connection.invoke('SendTeamMessage', { teamId, clientMessageId: key, text });
        } else if (api.sendTeamMessage) {
          const message = await api.sendTeamMessage(teamId, { text, clientMessageId: key }, signal);
          result = { message, error: null };
        } else {
          throw new Error('Esperá a que vuelva la conexión para enviar.');
        }
        if (disposed) return null;
        if (result?.error) throw new Error(result.error.message);
        if (!result?.message) throw new Error('No se recibió confirmación del envío.');
        acceptTeamMessage(result.message);
        return result.message;
      } catch (error) {
        if (!disposed) {
          const latest = state.teamChats[teamId] || { pending: [] };
          updateTeamChat(teamId, {
            pending: (latest.pending || []).map(p => p.clientMessageId === key ? { ...p, status: 'failed', error: error.message } : p),
          });
        }
        throw error;
      }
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
