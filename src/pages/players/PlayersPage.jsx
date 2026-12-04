import { useCallback, useEffect, useState } from 'react';
import { Link } from '../../routing/navigation.js';
import { socialApi } from '../../api/social.js';
import { isAborted } from '../../api/client.js';
import { getChatRuntime, useChatStore } from '../../store/chat.js';
import FollowControls from '../../components/profile/FollowControls.jsx';
import './players.css';

function PlayerAvatar({ url, username }) {
  const [failed, setFailed] = useState(false);
  return (
    <div className="players-avatar">
      {url?.trim() && !failed
        ? <img src={url} alt={`Avatar de ${username}`} width="52" height="52" onError={() => setFailed(true)} />
        : <span>{username?.charAt(0).toUpperCase() || '?'}</span>}
    </div>
  );
}

export default function PlayersPage() {
  const [query, setQuery] = useState('');
  const [players, setPlayers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const chat = useChatStore();

  const loadPlayers = useCallback(async (searchText, signal) => {
    setLoading(true);
    setError('');
    try {
      const data = await socialApi.searchPlayers(searchText, 24, signal);
      if (!signal?.aborted) {
        setPlayers(Array.isArray(data) ? data : []);
      }
    } catch (failure) {
      if (!isAborted(failure) && !signal?.aborted) {
        setError(failure.message || 'No se pudieron buscar jugadores.');
      }
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void loadPlayers(query.trim(), controller.signal);
    }, query.trim() ? 220 : 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, loadPlayers]);

  function handleSubmit(event) {
    event.preventDefault();
    void loadPlayers(query.trim());
  }

  function handleStatusUpdate(playerId, status) {
    if (!status) return;
    setPlayers(current => current.map(p => p.id === playerId ? {
      ...p,
      isFollowing: status.isFollowing,
      followsMe: status.followsMe,
      mutualFollow: status.mutualFollow,
      followersCount: status.followersCount,
      followingCount: status.followingCount,
    } : p));
  }

  return (
    <div className="players-page">
      <header className="arena-page-heading">
        <div>
          <p className="arena-eyebrow">Comunidad</p>
          <h1 className="arena-title">Jugadores</h1>
          <p className="arena-muted">Buscá jugadores por nombre de usuario, visitá sus perfiles, seguilos y empezá a chatear.</p>
        </div>
      </header>

      <div className="players-layout">
        <section className="players-directory" aria-label="Búsqueda de jugadores">
          <form onSubmit={handleSubmit} className="players-search-form">
            <label htmlFor="player-search-input" className="sr-only">Buscar jugador por nombre</label>
            <input
              id="player-search-input"
              type="search"
              value={query}
              onChange={event => setQuery(event.target.value)}
              placeholder="Buscar jugador por nombre de usuario…"
              className="players-search-input"
            />
            <button type="submit" className="arena-button arena-button-primary" disabled={loading}>
              {loading ? 'Buscando…' : 'Buscar'}
            </button>
          </form>

          {error && (
            <div role="alert" className="arena-state players-error">
              <p>{error}</p>
              <button type="button" className="arena-button" onClick={() => loadPlayers(query.trim())}>Reintentar</button>
            </div>
          )}

          {loading && !players.length && (
            <p role="status" className="arena-state">Buscando jugadores…</p>
          )}

          {!loading && !error && !players.length && (
            <div className="arena-state">
              <p>No se encontraron jugadores{query.trim() ? ` con «${query.trim()}»` : ''}.</p>
            </div>
          )}

          {players.length > 0 && (
            <ul className="players-grid">
              {players.map(player => (
                <li key={player.id} className="players-card">
                  <div className="players-card-header">
                    <PlayerAvatar url={player.avatarUrl} username={player.username} />
                    <div className="min-w-0 flex-1">
                      <Link to={`/users/${player.id}`} className="players-name">{player.username}</Link>
                      <p className="players-counts">
                        <span>{player.followersCount ?? 0} seguidores</span>
                        <span>·</span>
                        <span>{player.followingCount ?? 0} siguiendo</span>
                      </p>
                      {(player.mutualFollow || player.followsMe) && (
                        <p className="arena-follow-badges">
                          {player.mutualFollow
                            ? <span className="arena-follow-pill is-mutual">Se siguen mutuamente</span>
                            : <span className="arena-follow-pill">Te sigue</span>}
                        </p>
                      )}
                    </div>
                  </div>

                  {player.games?.length > 0 && (
                    <ul className="players-games">
                      {player.games.slice(0, 3).map(g => (
                        <li key={g.gameName}>
                          <strong>{g.gameName}</strong>
                          <span>{g.rank || 'Sin rango'}</span>
                        </li>
                      ))}
                    </ul>
                  )}

                  <div className="players-card-actions">
                    <Link to={`/users/${player.id}`} className="arena-detail-link">Ver perfil</Link>
                    <FollowControls
                      compact
                      targetId={player.id}
                      targetUsername={player.username}
                      initialIsFollowing={player.isFollowing}
                      onStatusChange={status => handleStatusUpdate(player.id, status)}
                    />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        <aside className="players-notifications" aria-label="Notificaciones recientes">
          <div className="players-notifications-head">
            <h2>Notificaciones {chat.unreadNotificationsCount > 0 && <span className="chat-unread">{chat.unreadNotificationsCount}</span>}</h2>
            {chat.unreadNotificationsCount > 0 && (
              <button
                type="button"
                className="arena-text-action"
                onClick={() => getChatRuntime()?.markAllNotificationsRead()}
              >
                Marcar leídas
              </button>
            )}
          </div>
          {!chat.notifications.length ? (
            <p className="arena-muted">Todavía no tenés notificaciones. Cuando alguien te siga, aparecerá acá en tiempo real.</p>
          ) : (
            <ul className="players-notif-list">
              {chat.notifications.map(n => (
                <li key={n.id} className={n.read ? 'players-notif-item' : 'players-notif-item is-unread'}>
                  <p>{n.message}</p>
                  <div className="players-notif-meta">
                    {n.type === 'follow' && n.actorId && (
                      <Link
                        to={`/users/${n.actorId}`}
                        className="arena-detail-link"
                        onClick={() => !n.read && getChatRuntime()?.markNotificationRead(n.id)}
                      >
                        Ver perfil
                      </Link>
                    )}
                    {n.type === 'message_request' && (
                      <Link
                        to="/messages?tab=requests"
                        className="arena-detail-link"
                        onClick={() => !n.read && getChatRuntime()?.markNotificationRead(n.id)}
                      >
                        Ver solicitud
                      </Link>
                    )}
                    {n.type === 'message_request_accepted' && n.referenceId && (
                      <Link
                        to={`/messages/${n.referenceId}`}
                        className="arena-detail-link"
                        onClick={() => !n.read && getChatRuntime()?.markNotificationRead(n.id)}
                      >
                        Abrir chat
                      </Link>
                    )}
                    <time dateTime={n.createdAt}>
                      {new Date(n.createdAt).toLocaleString('es-AR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
                    </time>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </aside>
      </div>
    </div>
  );
}
