import { Link } from '../../routing/navigation.js';
import { getChatRuntime, useChatStore } from '../../store/chat.js';
import { useSessionStore } from '../../store/session.js';
import './chat.css';

export default function ChatNotices() {
  const userId = useSessionStore(state => state.user?.id);
  const chat = useChatStore();
  if (chat.userId !== userId || !chat.notices.length) return null;
  return <aside className="chat-notices" aria-label="Avisos de mensajes" aria-live="polite">
    {chat.notices.map(notice => <div key={notice.id} className="chat-notice">
      <p>Nuevo mensaje de {chat.conversations.find(c => c.id === notice.conversationId)?.participant.username || 'un jugador'}</p>
      <p className="chat-preview">{notice.text}</p>
      <div className="chat-actions"><Link to={`/messages/${notice.conversationId}`} onClick={() => getChatRuntime()?.dismissNotice(notice.id)}>Ver conversación</Link><button type="button" onClick={() => getChatRuntime()?.dismissNotice(notice.id)} aria-label="Descartar aviso de mensaje">Descartar</button></div>
    </div>)}
  </aside>;
}
