import { Link } from '../../routing/navigation.js';
import { getChatRuntime, useChatStore } from '../../store/chat.js';
import { useSessionStore } from '../../store/session.js';
import './chat.css';

export default function ChatNotices() {
  const userId = useSessionStore(state => state.user?.id);
  const chat = useChatStore();
  if (chat.userId !== userId || !chat.notices.length) return null;

  return <aside className="chat-notices" aria-label="Notificaciones y avisos" aria-live="polite">
    {chat.notices.map(notice => {
      if (notice.kind === 'follow') {
        return <div key={notice.id} className="chat-notice chat-notice-follow">
          <p className="chat-notice-title">Nuevo seguidor</p>
          <p className="chat-preview">{notice.text || `${notice.actorUsername} comenzó a seguirte`}</p>
          <div className="chat-actions">
            {notice.actorId && <Link to={`/users/${notice.actorId}`} onClick={() => getChatRuntime()?.dismissNotice(notice.id)}>Ver perfil</Link>}
            <button type="button" onClick={() => getChatRuntime()?.dismissNotice(notice.id)} aria-label="Descartar notificación">Descartar</button>
          </div>
        </div>;
      }

      if (notice.kind === 'message_request') {
        return <div key={notice.id} className="chat-notice">
          <p className="chat-notice-title">Solicitud de mensaje de {notice.actorUsername || 'un jugador'}</p>
          <p className="chat-preview">{notice.text}</p>
          <div className="chat-actions">
            <Link to="/messages?tab=requests" onClick={() => getChatRuntime()?.dismissNotice(notice.id)}>Ver solicitudes</Link>
            <button type="button" onClick={() => getChatRuntime()?.dismissNotice(notice.id)} aria-label="Descartar solicitud">Descartar</button>
          </div>
        </div>;
      }

      if (notice.kind === 'message_request_accepted') {
        return <div key={notice.id} className="chat-notice">
          <p className="chat-notice-title">Solicitud aceptada</p>
          <p className="chat-preview">{notice.text}</p>
          <div className="chat-actions">
            {notice.referenceId && <Link to={`/messages/${notice.referenceId}`} onClick={() => getChatRuntime()?.dismissNotice(notice.id)}>Abrir chat</Link>}
            <button type="button" onClick={() => getChatRuntime()?.dismissNotice(notice.id)} aria-label="Descartar notificación">Descartar</button>
          </div>
        </div>;
      }

      return <div key={notice.id} className="chat-notice">
        <p>Nuevo mensaje de {chat.conversations.find(c => c.id === notice.conversationId)?.participant.username || 'un jugador'}</p>
        <p className="chat-preview">{notice.text}</p>
        <div className="chat-actions">
          <Link to={`/messages/${notice.conversationId}`} onClick={() => getChatRuntime()?.dismissNotice(notice.id)}>Ver conversación</Link>
          <button type="button" onClick={() => getChatRuntime()?.dismissNotice(notice.id)} aria-label="Descartar aviso de mensaje">Descartar</button>
        </div>
      </div>;
    })}
  </aside>;
}
