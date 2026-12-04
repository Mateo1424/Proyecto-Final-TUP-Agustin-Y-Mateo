import { useEffect, useRef, useState } from 'react';
import { socialApi } from '../../api/social.js';
import SendMessageButton from '../chat/SendMessageButton.jsx';

export function UnfollowConfirmDialog({ open, username, busy, onConfirm, onCancel }) {
  const dialogRef = useRef(null);
  const cancelBtnRef = useRef(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && typeof dialog.showModal === 'function' && !dialog.open) {
      dialog.showModal();
      cancelBtnRef.current?.focus();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  if (!open) return null;

  return (
    <dialog
      ref={dialogRef}
      className="arena-profile-dialog"
      aria-labelledby="unfollow-dialog-title"
      onCancel={event => {
        event.preventDefault();
        if (!busy) onCancel();
      }}
    >
      <h2 id="unfollow-dialog-title">Dejar de seguir</h2>
      <p className="mb-6">
        ¿Seguro que quieres dejar de seguir a esta persona?
        {username ? ` (${username})` : ''}
      </p>
      <div className="arena-profile-actions">
        <button
          ref={cancelBtnRef}
          type="button"
          className="arena-button"
          disabled={busy}
          onClick={onCancel}
        >
          No
        </button>
        <button
          type="button"
          className="arena-button arena-button-primary"
          disabled={busy}
          onClick={onConfirm}
        >
          {busy ? 'Procesando…' : 'Sí'}
        </button>
      </div>
    </dialog>
  );
}

export default function FollowControls({
  targetId,
  targetUsername = '',
  initialIsFollowing = false,
  onStatusChange,
  compact = false,
}) {
  const [isFollowing, setIsFollowing] = useState(Boolean(initialIsFollowing));
  const [busy, setBusy] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    setIsFollowing(Boolean(initialIsFollowing));
  }, [initialIsFollowing, targetId]);

  async function handleFollow() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const status = await socialApi.follow(targetId);
      setIsFollowing(Boolean(status?.isFollowing ?? true));
      onStatusChange?.(status);
    } catch (failure) {
      setError(failure.message || 'No se pudo seguir al usuario.');
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmUnfollow() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const status = await socialApi.unfollow(targetId);
      setIsFollowing(Boolean(status?.isFollowing ?? false));
      setConfirmOpen(false);
      onStatusChange?.(status);
    } catch (failure) {
      setError(failure.message || 'No se pudo dejar de seguir al usuario.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={compact ? 'arena-follow-controls is-compact' : 'arena-follow-controls'}>
      <div className="arena-profile-actions">
        {isFollowing ? (
          <>
            <SendMessageButton recipientId={targetId} />
            <button
              type="button"
              className="arena-button"
              disabled={busy}
              onClick={() => { setError(''); setConfirmOpen(true); }}
            >
              Dejar de seguir
            </button>
          </>
        ) : (
          <button
            type="button"
            className="arena-button arena-button-primary"
            disabled={busy}
            onClick={handleFollow}
          >
            {busy ? 'Siguiendo…' : 'Seguir'}
          </button>
        )}
      </div>
      {error && <p role="alert" className="arena-profile-error mt-2">{error}</p>}
      <UnfollowConfirmDialog
        open={confirmOpen}
        username={targetUsername}
        busy={busy}
        onConfirm={handleConfirmUnfollow}
        onCancel={() => setConfirmOpen(false)}
      />
    </div>
  );
}
