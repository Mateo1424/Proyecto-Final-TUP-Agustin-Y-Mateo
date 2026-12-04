import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams, useParams } from '../../routing/navigation.js';
import { getChatRuntime, useChatStore } from '../../store/chat.js';
import { useSessionStore } from '../../store/session.js';
import { validateMessage } from '../../utils/chatRuntime.js';
import '../../components/chat/chat.css';

const dateLabel = value => new Date(value).toLocaleString('es-AR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

// --- Tab switching ---

function TabsNavigation({ activeTab, onTabChange }) {
  return (
    <div className="chat-page-heading" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 12 }}>
      <h1>Mensajes</h1>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', justifyContent: 'center', flexWrap: 'wrap' }}>
        <button
          className={`arena-button ${activeTab === 'conversations' ? 'arena-button-primary' : ''}`}
          onClick={() => onTabChange('conversations')}
        >
          Conversaciones
        </button>
        <button
          className={`arena-button ${activeTab === 'requests' ? 'arena-button-primary' : ''}`}
          onClick={() => onTabChange('requests')}
        >
          Solicitudes
        </button>
        <button
          className={`arena-button ${activeTab === 'team' ? 'arena-button-primary' : ''}`}
          onClick={() => onTabChange('team')}
        >
          Chat de equipo
        </button>
      </div>
    </div>
  );
}

// --- Conversations view (existing, adapted) ---

function ConversationsView({ chat, userId }) {
  const ready = chat.userId === userId && userId;
  const status = chat.status;
  return ready ? (
    <div className="chat-workspace">
      <ConversationList chat={chat} id={null} />
      {ready ? (
        <Conversation id={null} chat={chat} userId={userId} />
      ) : (
        <p role="status" className="chat-state">Preparando tus conversaciones…</p>
      )}
    </div>
  ) : (
    <div className="chat-workspace">
      {status === 'connected' ? (
        <p role="status" className="chat-connection">Chat conectado - Cargando conversaciones…</p>
      ) : status === 'connecting' ? (
        <p role="status" className="chat-connection">Conectando el chat…</p>
      ) : status === 'disconnected' ? (
        <p role="status" className="chat-state">Desconectado del chat. <button className="arena-text-action" onClick={() => getChatRuntime()?.reconnect()}>Reconectar</button></p>
      ) : status === 'error' ? (
        <div className="chat-error">
          <p>Error de conexión: {chat.error}</p>
          <button className="arena-text-action" onClick={() => getChatRuntime()?.reconnect()}>Reintentar</button>
        </div>
      ) : (
        <p role="status" className="chat-state">Preparando tus conversaciones…</p>
      )}
    </div>
  );
}

// --- Requests view ---

function RequestsView({ chat, userId, getChatRuntime }) {
  const requests = chat.requests || [];
  const pendingRequestsCount = chat.pendingRequestsCount || 0;
  const status = chat.status;

  return (
    <div className={`chat-workspace ${pendingRequestsCount > 0 ? 'chat-has-selection' : ''}`} aria-labelledby="requests-title">
      <h2 id="requests-title">Solicitudes de mensaje</h2>

      <div>
        {pendingRequestsCount > 0 ? (
          <p className="chat-connection">
            {pendingRequestsCount} solicitud{pendingRequestsCount > 1 ? 'es' : 'a'} pendiente(s)
          </p>
        ) : (
          <p role="status" className="chat-state">No tenés solicitudes de mensaje.</p>
        )}
      </div>

      {requests.length > 0 ? (
        <ul className="chat-conversations">
          {requests.map(request => (
            <li key={request.id} className="chat-conversation">
              <div className="chat-conversation-heading">
                <strong>{request.participant.username}</strong>
                <span className="chat-unread">
                  {request.unreadCount > 0 ? `${request.unreadCount}` : ''}
                </span>
              </div>
              <p className="chat-preview">
                {request.lastMessage?.text || 'Solicitud de mensaje'}
              </p>
              <time dateTime={request.lastMessage?.createdAt || request.createdAt}>
                {new Date(request.lastMessage?.createdAt || request.createdAt).toLocaleString('es-AR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</time>
              <div className="chat-actions" style={{ padding: '20px 0', borderTop: '1px solid var(--arena-line)', borderBottom: '1px solid var(--arena-line)' }}>
                <button
                  className="arena-button"
                  onClick={() => getChatRuntime()?.respondRequest(request.id, 'accept')}
                  disabled={chat.status === 'connecting' || chat.status === 'disconnected'}
                >
                  Aceptar
                </button>
                <button
                  className="arena-button arena-button-primary"
                  onClick={() => getChatRuntime()?.respondRequest(request.id, 'reject')}
                  disabled={chat.status === 'connecting' || chat.status === 'disconnected'}
                >
                  Rechazar
                </button>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <div className="chat-state">
          <p>Aún no tenés solicitudes de mensaje.</p>
          <p>Visitá el perfil de otro jugador y enviadle un mensaje.</p>
        </div>
      )}
    </div>
  );
}

// --- Team Chat view ---

function TeamChatView({ chat, userId }) {
  const teamChats = chat.teamChats || {};
  const connected = chat.status === 'connected';

  return (
    <div className="chat-workspace">
      <h2>Chat de equipo</h2>

      {Object.keys(teamChats).length === 0 ? (
        <p role="status" className="chat-state">
          Une a un equipo para comenzar a chatear en tiempo real con sus integrantes.
        </p>
      ) : (
        <div>
          {connected ? (
            <p className="arena-muted">Tenés equipos configurados. Seleccioná uno para chatear.</p>
          ) : (
            <p className="arena-muted">Reconectando información de equipos…</p>
          )}
          <div style={{ padding: '20px' }}>
            <p className="arena-muted">
              Hacé clic en un equipo de tu lista para abrir su chat, o unite a uno nuevo.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}

// --- Warning when not following recipient ---

function FollowWarning({ recipientId, userId, chat }) {
  if (!recipientId || userId === recipientId) return null;

  const hasConversation = chat.conversations?.some(c => c.participant?.id === recipientId);
  const hasRequest = chat.requests?.some(r => r.participant?.id === recipientId);

  if (!hasConversation && !hasRequest) {
    return (
      <div className="chat-warning" style={{ padding: '16px', background: 'var(--arena-surface)', border: '1px solid var(--arena-line)', margin: '16px 0' }}>
        <p style={{ margin: '0 0 8px 0', color: 'var(--arena-muted)' }}>
          No seguís a este jugador. Solo podés enviarle mensajes si él te sigue primero o si le seguís.
        </p>
        <button className="arena-button arena-button-primary" style={{ width: '100%' }}>
          Seguir a este jugador
        </button>
      </div>
    );
  }

  return null;
}

export default function MessagesPage() {
  const { id } = useParams();
  const userId = useSessionStore(state => state.user?.id);
  const chat = useChatStore();
  const [searchParams, setSearchParams] = useSearchParams();
  const tab = searchParams.get('tab') || 'conversations';

  const ready = chat.userId === userId && userId;

  return (
    <div className={`chat-page ${id ? 'chat-has-selection' : ''}`}>
      <TabsNavigation activeTab={tab} onTabChange={t => setSearchParams({ tab: t })} />

      {!ready ? (
        <p role="status" className="chat-state">Preparando tus conversaciones…</p>
      ) : (
        <div className="chat-workspace">
          {tab === 'conversations' && <ConversationsView chat={chat} userId={userId} />}
          {tab === 'requests' && <RequestsView chat={chat} userId={userId} getChatRuntime={getChatRuntime} />}
          {tab === 'team' && <TeamChatView chat={chat} userId={userId} />}
        </div>
      )}

      {ready && <FollowWarning recipientId={id} userId={userId} chat={chat} />}
      
      {id && tab !== 'requests' && tab !== 'team' && (
        <FollowWarning recipientId={id} userId={userId} chat={chat} />
      )}
    </div>
  );
}

// ConversationList y Conversation exportados para tests
export function ConversationList({ chat, id }) {
  return <section className={`chat-directory ${id ? 'chat-directory-selected' : ''}`} aria-label="Tus conversaciones">
    <div className="chat-section-heading"><h2>Conversaciones</h2><button type="button" className="arena-text-action" disabled={chat.listLoading} onClick={() => getChatRuntime()?.reconcile()}>Actualizar</button></div>
    {chat.listError && <div className="chat-error" role="alert"><p>{chat.listError}</p><button className="arena-button" onClick={() => getChatRuntime()?.refresh()}>Reintentar lista</button></div>}    {chat.listLoading && !chat.conversations.length && <p role="status" className="chat-state">Cargando conversaciones…</p>}    {!chat.listLoading && !chat.listError && !chat.conversations.length && <div className="chat-state"><p>Aún no tenés conversaciones.</p><p>Visitá el perfil de otro jugador y elegí «Enviar mensaje».</p><Link to="/rankings">Ver jugadores en rankings</Link></div>}    <ul className="chat-conversations">{chat.conversations.map(conversation => <li key={conversation.id}><Link to={`/messages/${conversation.id}`} className={`chat-conversation ${id === conversation.id ? 'is-active' : ''}`} aria-current={id === conversation.id ? 'page' : undefined}>      <div className="chat-conversation-heading"><strong>{conversation.participant.username}</strong>{conversation.unreadCount > 0 && <span className="chat-unread" aria-label={`${conversation.unreadCount} sin leer`}>{conversation.unreadCount}</span>}</div>      <p className="chat-preview">{conversation.lastMessage?.text || 'Todavía no hay mensajes.'}</p>      <time dateTime={conversation.lastMessage?.createdAt || conversation.createdAt}>{dateLabel(conversation.lastMessage?.createdAt || conversation.createdAt)}</time>    </Link></li>)}</ul>    {chat.nextCursor && <button type="button" className="arena-button chat-more" disabled={chat.listLoading} onClick={() => getChatRuntime()?.refresh(true)}>{chat.listLoading ? 'Cargando…' : 'Cargar más conversaciones'}</button>}  </section>;};

export function Conversation({ id, chat, userId }) {
  const [draft, setDraft] = useState('');
  const [draftKey, setDraftKey] = useState(null);
  const [formError, setFormError] = useState('');
  const [visible, setVisible] = useState(() => typeof document === 'undefined' || !document.hidden);
  const [atLatest, setAtLatest] = useState(true);
  const bottom = useRef(null);
  const history = useRef(null);
  const heading = useRef(null);
  const detail = chat.details[id];
  const pending = chat.pending[id] || [];
  const conversation = chat.conversations.find(item => item.id === id);
  const latest = detail?.items.at(-1);
  const connected = chat.status === 'connected';
  useEffect(() => {
    const runtime = getChatRuntime();
    runtime?.setActive(id); void runtime?.loadConversation(id);
    heading.current?.focus();
    return () => runtime?.setActive(null);
  }, [id]);
  useEffect(() => {
    const update = () => setVisible(!document.hidden);
    document.addEventListener('visibilitychange', update);
    return () => document.removeEventListener('visibilitychange', update);
  }, []);
  useEffect(() => {
    if (atLatest && visible) {
      bottom.current?.scrollIntoView({ block: 'nearest' });
      if (latest?.id) void getChatRuntime()?.markRendered(id, latest.id);
    }
  }, [id, latest?.id, visible, atLatest, conversation?.lastReadMessageId]);
  async function submit(event) {
    event.preventDefault();
    const error = validateMessage(draft);
    if (error) { setFormError(error); return; }
    const key = draftKey?.text === draft ? draftKey.id : crypto.randomUUID();
    const text = draft;
    setDraftKey({ id: key, text }); setFormError(''); setAtLatest(true);
    try {
      const runtime = getChatRuntime();
      if (!runtime) throw new Error('La sesión del chat no está disponible.');
      await runtime.send(id, text, key);
      if (!runtime.getState().pending[id]?.some(p => p.clientMessageId === key)) {
        setDraft(current => current === text ? '' : current); setDraftKey(null);
      }
    } catch (failure) { setFormError(failure.message); }
  }
  async function retry(entry) {
    setFormError('');
    try {
      const runtime = getChatRuntime();
      await runtime?.send(id, entry.text, entry.clientMessageId);
      if (runtime && !runtime.getState().pending[id]?.some(p => p.clientMessageId === entry.clientMessageId) && draftKey?.id === entry.clientMessageId) {
        setDraft(current => current === entry.text ? '' : current); setDraftKey(null);
      }
    }
    catch (failure) { setFormError(failure.message); }
  }
  function loadOlder() {
    setAtLatest(false);
    const element = history.current;
    const oldHeight = element?.scrollHeight || 0;
    const oldTop = element?.scrollTop || 0;
    void getChatRuntime()?.loadConversation(id, true).then(() => requestAnimationFrame(() => { if (element) element.scrollTop = oldTop + element.scrollHeight - oldHeight; }));
  }
  return <section className="chat-thread" aria-labelledby="chat-peer">
    <header className="chat-thread-heading"><Link className="chat-mobile-back" to="/messages">Todas las conversaciones</Link><h2 id="chat-peer" tabIndex={-1} ref={heading}>{conversation?.participant.username || 'Conversación privada'}</h2>{conversation && <Link to={`/users/${conversation.participant.id}`}>Ver perfil</Link>}</header>
    <div className="chat-history" ref={history} onScroll={() => { const element = history.current; if (element) setAtLatest(element.scrollHeight - element.scrollTop - element.clientHeight < 45); }} aria-label="Historial de mensajes" tabIndex={0}>
      {detail?.hasOlder && <button type="button" disabled={detail.loading} className="arena-button chat-more" onClick={loadOlder}>Cargar mensajes anteriores</button>}      {(!detail || detail.loading) && <p className="chat-state" role="status">Cargando mensajes…</p>}      {detail?.error && <div role="alert" className="chat-error"><p>{detail.error}</p><button type="button" className="arena-button" onClick={() => getChatRuntime()?.loadConversation(id)}>Reintentar historial</button></div>}      {detail?.loaded && !detail.items.length && <div className="chat-state"><h3>El primer mensaje es tuyo.</h3><p>Escribile a {conversation?.participant.username || 'este jugador'} para empezar la conversación.</p></div>}      <ol className="chat-message-list">{detail?.items.map(message => <li key={message.id} className={`chat-message ${message.senderId === userId ? 'is-own' : ''}`}><span className="chat-sender">{message.senderId === userId ? 'Vos' : conversation?.participant.username || 'Jugador'}</span><p>{message.text}</p><time dateTime={message.createdAt}>{dateLabel(message.createdAt)}</time></li>)}</ol>
      <div aria-live="polite">{pending.map(entry => <div key={entry.clientMessageId} className="chat-message is-own is-pending"><span className="chat-sender">Vos</span><p>{entry.text}</p>{entry.status === 'sending' ? <span role="status">Enviando…</span> : <><p role="alert">{entry.error}</p><button type="button" disabled={!connected} onClick={() => retry(entry)}>Reintentar este mensaje</button></>}</div>)}</div>
      <div ref={bottom} />
    </div>
    {!atLatest && <button type="button" className="arena-text-action chat-jump" onClick={() => setAtLatest(true)}>Ir a los mensajes recientes</button>}    {detail?.readError && <div role="alert" className="chat-error"><p>No se pudo actualizar la lectura. {detail.readError}</p><button type="button" className="arena-text-action" onClick={() => latest && getChatRuntime()?.markRendered(id, latest.id)}>Reintentar lectura</button></div>}    <form onSubmit={submit} className="chat-composer">
      <label htmlFor="chat-text">Tu mensaje</label><textarea id="chat-text" value={draft} onChange={event => setDraft(event.target.value)} maxLength={2000} rows={3} aria-describedby="chat-text-help" disabled={!detail?.loaded} />
      <div className="chat-composer-footer"><p id="chat-text-help">{draft.length}/2000 caracteres. Solo texto.</p><button className="arena-button chat-send" type="submit" disabled={!connected || !detail?.loaded || pending.some(p => p.status === 'sending')}>Enviar mensaje</button></div>
      {formError && <p role="alert" className="chat-error">{formError}</p>}</form>
  </section>;
}