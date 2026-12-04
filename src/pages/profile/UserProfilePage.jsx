import { useCallback, useEffect, useState } from 'react';
import { Redirect } from 'wouter';
import { Link, useNavigate, useParams } from '../../routing/navigation.js';
import { getPlayerProfile, getProfileTeams } from '../../api/profile.js';
import { socialApi } from '../../api/social.js';
import { useEloRequest } from '../../hooks/useEloRequest.js';
import { useSessionStore } from '../../store/session.js';
import CurrentEloPanel from '../../components/rankings/CurrentEloPanel.jsx';
import { ProfileIdentity, ProfileGames, ProfileTeams } from '../../components/profile/OwnProfileSections.jsx';
import FollowControls from '../../components/profile/FollowControls.jsx';
import './profile.css';

export function PublicProfileContent({ profile, teams, followStats, onOpenFollowList }) {
  return <>
    <ProfileIdentity
      profile={{
        ...profile,
        followersCount: followStats?.followersCount ?? profile.followersCount,
        followingCount: followStats?.followingCount ?? profile.followingCount,
        followsMe: followStats?.followsMe ?? profile.followsMe,
        mutualFollow: followStats?.mutualFollow ?? profile.mutualFollow,
      }}
      editable={false}
      onOpenFollowList={onOpenFollowList}
    />
    <div className="arena-profile-columns">
      <div className="arena-profile-main"><ProfileGames games={profile.games} editable={false} /><CurrentEloPanel prototype entityId={profile.id} games={profile.games ?? []} /></div>
      <ProfileTeams profile={profile} resource={teams} own={false} />
    </div>
  </>;
}

function FollowListDialog({ kind, targetId, onClose }) {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    Promise.resolve().then(() => { setLoading(true); setError(''); });
    const fetcher = kind === 'followers' ? socialApi.getFollowers : socialApi.getFollowing;
    fetcher(targetId, controller.signal)
      .then(data => { if (!controller.signal.aborted) setItems(Array.isArray(data) ? data : []); })
      .catch(err => { if (!controller.signal.aborted) setError(err.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [kind, targetId]);

  return (
    <dialog open className="arena-profile-dialog" aria-labelledby="follow-list-title">
      <div className="arena-profile-section-heading">
        <h2 id="follow-list-title">{kind === 'followers' ? 'Seguidores' : 'Siguiendo'}</h2>
        <button type="button" className="arena-button" onClick={onClose}>Cerrar</button>
      </div>
      {loading && <p role="status" className="arena-muted">Cargando…</p>}
      {error && <p role="alert" className="arena-profile-error">{error}</p>}
      {!loading && !error && !items.length && (
        <p className="arena-muted">{kind === 'followers' ? 'Todavía no tiene seguidores.' : 'Todavía no sigue a ningún jugador.'}</p>
      )}
      {items.length > 0 && (
        <ul className="arena-profile-list">
          {items.map(person => (
            <li key={person.id}>
              <div>
                <strong>{person.username}</strong>
                {person.followsMe && <span className="arena-follow-pill ml-2">Te sigue</span>}
              </div>
              <Link to={`/users/${person.id}`} className="arena-detail-link" onClick={onClose}>Ver perfil</Link>
            </li>
          ))}
        </ul>
      )}
    </dialog>
  );
}

function PlayerProfile({ id }) {
  const navigate = useNavigate();
  const load = useCallback(async signal => {
    try { return await getPlayerProfile(id, signal); }
    catch (failure) {
      if (failure.status === 401 && !signal.aborted) { localStorage.removeItem('user'); navigate('/login'); }
      throw failure;
    }
  }, [id, navigate]);
  const profile = useEloRequest(load, `player-profile:${id}`);
  const teams = useEloRequest(getProfileTeams, `player-teams:${id}`);
  const [followStats, setFollowStats] = useState(null);
  const [listModal, setListModal] = useState('');

  useEffect(() => {
    setFollowStats(null);
    setListModal('');
  }, [id]);

  const effectiveFollow = followStats ?? profile.data;

  return <div className="arena-profile">
    <div className="arena-profile-actions mb-6">
      <button type="button" onClick={() => navigate(-1)} className="arena-detail-link">Volver</button>
      <Link to="/players" className="arena-detail-link">Buscar jugadores</Link>
      <Link to="/rankings" className="arena-detail-link">Ver rankings</Link>
      {profile.data?.id === id && (
        <FollowControls
          targetId={id}
          targetUsername={profile.data.username}
          initialIsFollowing={Boolean(effectiveFollow?.isFollowing)}
          onStatusChange={status => setFollowStats(status)}
        />
      )}
    </div>
    {profile.loading ? <p role="status" className="arena-state">Cargando perfil…</p> : profile.error || profile.data?.id !== id ? <div role="alert" className="arena-state"><p>{profile.error || 'Perfil no disponible.'}</p><button type="button" onClick={profile.refresh} className="arena-button">Reintentar perfil</button></div> : <PublicProfileContent profile={profile.data} teams={teams} followStats={followStats} onOpenFollowList={setListModal} />}
    {listModal && <FollowListDialog kind={listModal} targetId={id} onClose={() => setListModal('')} />}
  </div>;
}

export default function UserProfilePage() {
  const { id } = useParams();
  const ownId = useSessionStore(state => state.user?.id);
  if (id === ownId) return <Redirect to="/profile" replace />;
  return <PlayerProfile key={id} id={id} />;
}
