import { useEffect } from 'react';
import { HubConnectionBuilder, LogLevel } from '@microsoft/signalr';
import { API_URL } from '../../config.js';
import { chatApi } from '../../api/chat.js';
import { socialApi } from '../../api/social.js';
import { createChatRuntime, chatHubUrl } from '../../utils/chatRuntime.js';
import { bindChatRuntime, useChatStore } from '../../store/chat.js';
import { useSessionStore } from '../../store/session.js';

export default function ChatSession() {
  const userId = useSessionStore(state => state.user?.id);
  useEffect(() => {
    if (!userId) return;
    const connection = new HubConnectionBuilder().withUrl(chatHubUrl(API_URL), { withCredentials: true }).withAutomaticReconnect().configureLogging(LogLevel.None).build();
    const runtime = createChatRuntime({ userId, connection, api: chatApi, socialApi, onChange: state => useChatStore.setState(state, true), onUnauthorized: () => window.dispatchEvent(new Event('session-expired')) });
    bindChatRuntime(runtime);
    useChatStore.setState(runtime.getState(), true);
    void runtime.start();
    const visible = () => { if (!document.hidden) void runtime.reconcile(); };
    const expired = () => { void runtime.stop(); bindChatRuntime(null); useSessionStore.getState().accept(null); };
    const storage = event => {
      if (event.key === 'user' && event.newValue !== event.oldValue) {
        // Other tabs must revalidate cookie identity before private state can be restored.
        expired();
        window.dispatchEvent(new Event('session-expired'));
      }
    };
    document.addEventListener('visibilitychange', visible);
    window.addEventListener('focus', visible);
    window.addEventListener('storage', storage);
    window.addEventListener('session-expired', expired);
    return () => {
      bindChatRuntime(null); void runtime.stop();
      document.removeEventListener('visibilitychange', visible);
      window.removeEventListener('focus', visible);
      window.removeEventListener('storage', storage);
      window.removeEventListener('session-expired', expired);
    };
  }, [userId]);
  return null;
}
