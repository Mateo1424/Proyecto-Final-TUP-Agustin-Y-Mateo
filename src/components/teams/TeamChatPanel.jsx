import { useEffect, useRef, useState } from 'react';
import { Link } from '../../routing/navigation.js';
import { getChatRuntime, useChatStore } from '../../store/chat.js';
import { validateMessage } from '../../utils/chatRuntime.js';
import './team-chat.css';

const timeLabel = value => {
  try {
    return new Date(value).toLocaleString('es-AR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
};

const roleLabel = role => {
  if (!role || role === 'Member') return 'Miembro';
  if (role === 'Captain') return 'Capitán';
  return role;
};

export default function TeamChatPanel({ teamId, teamName, teamTag, memberCount, userId }) {
  const [draft, setDraft] = useState('');
  const [formError, setFormError] = useState('');
  const [sending, setSending] = useState(false);
  const [atLatest, setAtLatest] = useState(true);
  const historyRef = useRef(null);
  const bottomRef = useRef(null);

  const chat = useChatStore();
  const thread = chat.teamChats?.[teamId] || { items: [], pending: [], loaded: false, loading: false, error: '', hasOlder: false };
  const connected = chat.status === 'connected';
  const items = thread.items || [];
  const pending = thread.pending || [];
  const latestId = items.at(-1)?.id;

  useEffect(() => {
    const runtime = getChatRuntime();
    if (!runtime || !teamId) return;
    void runtime.loadTeamChat(teamId);
    void runtime.joinTeamChat(teamId);
    return () => {
      void runtime.leaveTeamChat(teamId);
    };
  }, [teamId, connected]);

  useEffect(() => {
    if (atLatest) {
      bottomRef.current?.scrollIntoView({ block: 'nearest' });
    }
  }, [latestId, pending.length, atLatest]);

  async function submit(event) {
    event?.preventDefault();
    const validation = validateMessage(draft);
    if (validation) {
      setFormError(validation);
      return;
    }
    const runtime = getChatRuntime();
    if (!runtime) {
      setFormError('La sesión del chat no está disponible.');
      return;
    }
    const text = draft;
    const key = crypto.randomUUID();
    setSending(true);
    setFormError('');
    setAtLatest(true);
    try {
      await runtime.sendTeamMessage(teamId, text, key);
      setDraft('');
    } catch (failure) {
      setFormError(failure.message || 'No se pudo enviar el mensaje.');
    } finally {
      setSending(false);
    }
  }

  function handleKeyDown(event) {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      if (!sending && thread.loaded) void submit();
    }
  }

  function loadOlder() {
    setAtLatest(false);
    const el = historyRef.current;
    const oldHeight = el?.scrollHeight || 0;
    const oldTop = el?.scrollTop || 0;
    void getChatRuntime()?.loadTeamChat(teamId, true).then(() => {
      requestAnimationFrame(() => {
        if (el) el.scrollTop = oldTop + el.scrollHeight - oldHeight;
      });
    });
  }

  return (
    <section className="team-chat-panel" aria-labelledby="team-chat-heading">
      <header className="team-chat-header">
        <div>
          <p className="arena-eyebrow">Sala del equipo</p>
          <h2 id="team-chat-heading">
            {teamTag ? `[${teamTag}] ` : ''}{teamName || thread.team?.name || 'Chat de equipo'}
          </h2>
        </div>
        <div className="team-chat-meta">
          <span>{memberCount ?? thread.team?.memberCount ?? 0} integrantes</span>
          <span className={`team-chat-status ${connected ? 'is-live' : ''}`}>
            {connected ? 'En vivo' : 'Reconectando…'}
          </span>
        </div>
      </header>

      <div
        ref={historyRef}
        className="team-chat-history"
        aria-label="Mensajes del equipo"
        onScroll={() => {
          const el = historyRef.current;
          if (el) setAtLatest(el.scrollHeight - el.scrollTop - el.clientHeight < 45);
        }}
      >
        {thread.hasOlder && (
          <button
            type="button"
            className="arena-button team-chat-more"
            disabled={thread.loading}
            onClick={loadOlder}
          >
            {thread.loading ? 'Cargando…' : 'Cargar mensajes anteriores'}
          </button>
        )}

        {thread.loading && !thread.loaded && (
          <p role="status" className="team-chat-state">Cargando chat del equipo…</p>
        )}

        {thread.error && (
          <div role="alert" className="team-chat-error">
            <p>{thread.error}</p>
            <button type="button" className="arena-button" onClick={() => getChatRuntime()?.loadTeamChat(teamId)}>
              Reintentar
            </button>
          </div>
        )}

        {thread.loaded && !items.length && !pending.length && (
          <div className="team-chat-state">
            <p>Todavía no hay mensajes en el chat del equipo.</p>
            <p>Coordiná entrenamientos, horarios y torneos con tus compañeros acá.</p>
          </div>
        )}

        <ol className="team-chat-list">
          {items.map(msg => {
            const isOwn = msg.senderId === userId;
            return (
              <li key={msg.id} className={`team-chat-bubble ${isOwn ? 'is-own' : ''}`}>
                <div className="team-chat-bubble-head">
                  {isOwn ? (
                    <strong className="team-chat-author">Vos</strong>
                  ) : (
                    <Link to={`/users/${msg.senderId}`} className="team-chat-author">
                      {msg.senderUsername}
                    </Link>
                  )}
                  <span className={`team-chat-role ${msg.senderRole === 'Captain' ? 'is-captain' : ''}`}>
                    {roleLabel(msg.senderRole)}
                  </span>
                </div>
                <p className="team-chat-text">{msg.text}</p>
                <time dateTime={msg.createdAt}>{timeLabel(msg.createdAt)}</time>
              </li>
            );
          })}
          {pending.map(entry => (
            <li key={entry.clientMessageId} className="team-chat-bubble is-own is-pending">
              <div className="team-chat-bubble-head">
                <strong className="team-chat-author">Vos</strong>
              </div>
              <p className="team-chat-text">{entry.text}</p>
              <span>{entry.status === 'sending' ? 'Enviando…' : entry.error || 'Error al enviar'}</span>
            </li>
          ))}
        </ol>
        <div ref={bottomRef} />
      </div>

      {!atLatest && (
        <button type="button" className="arena-text-action team-chat-jump" onClick={() => setAtLatest(true)}>
          Ir al último mensaje
        </button>
      )}

      <form onSubmit={submit} className="team-chat-composer">
        <label htmlFor={`team-chat-input-${teamId}`} className="sr-only">Mensaje para el equipo</label>
        <textarea
          id={`team-chat-input-${teamId}`}
          value={draft}
          onChange={event => setDraft(event.target.value)}
          onKeyDown={handleKeyDown}
          maxLength={2000}
          rows={2}
          placeholder="Escribí un mensaje al equipo… (Enter para enviar)"
          disabled={!thread.loaded || sending}
        />
        <div className="team-chat-composer-footer">
          <span className="arena-muted">{draft.length}/2000</span>
          <button
            type="submit"
            className="arena-button arena-button-primary"
            disabled={!thread.loaded || sending || !draft.trim()}
          >
            {sending ? 'Enviando…' : 'Enviar'}
          </button>
        </div>
        {formError && <p role="alert" className="team-chat-error">{formError}</p>}
      </form>
    </section>
  );
}
