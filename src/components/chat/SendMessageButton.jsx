import { useEffect, useRef, useState } from 'react';
import { getChatRuntime } from '../../store/chat.js';
import { useNavigate } from '../../routing/navigation.js';

export default function SendMessageButton({ recipientId }) {
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  async function open() {
    const runtime = getChatRuntime();
    if (!runtime || busy) return;
    setBusy(true); setError('');
    try { const conversation = await runtime.direct(recipientId); if (mounted.current && conversation) navigate(`/messages/${conversation.id}`); }
    catch (failure) { if (mounted.current) setError(failure.message); }
    finally { if (mounted.current) setBusy(false); }
  }
  return <div><button type="button" className="arena-button" disabled={busy} onClick={open}>{busy ? 'Abriendo conversación…' : 'Enviar mensaje'}</button>{error && <p role="alert">{error}</p>}</div>;
}
