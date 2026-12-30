import { useState } from 'react'
import Dialog from './Dialog'
import type { MemberRole, WatchlistResponse } from '../types/api'
import { useApi } from '../contexts/AuthContext'

interface ListManageModalProps {
  watchlist: WatchlistResponse
  isOwner: boolean
  onClose: () => void
  onWatchlistUpdated: () => Promise<void>
  onWatchlistDeleted: () => void
}

const ROLE_LABELS: Record<MemberRole, string> = {
  OWNER: 'Owner',
  EDITOR: 'Editor',
  VIEWER: 'Viewer',
}

function ListManageModal({
  watchlist,
  isOwner,
  onClose,
  onWatchlistUpdated,
  onWatchlistDeleted,
}: ListManageModalProps) {
  const api = useApi()
  const [error, setError] = useState<string | null>(null)
  const [isBusy, setIsBusy] = useState(false)

  // Invite form
  const [inviteEmail, setInviteEmail] = useState('')

  // Rename form
  const [isRenaming, setIsRenaming] = useState(false)
  const [renameName, setRenameName] = useState(watchlist.name)

  const [isConfirmingDelete, setIsConfirmingDelete] = useState(false)

  async function handleSetDefault() {
    setIsBusy(true)
    setError(null)
    try {
      await api.setDefaultWatchlist(watchlist.id)
      await onWatchlistUpdated()
    } catch {
      setError('Failed to set as default.')
    } finally {
      setIsBusy(false)
    }
  }

  async function handleRename(e: React.FormEvent) {
    e.preventDefault()
    if (!renameName.trim()) return
    setIsBusy(true)
    setError(null)
    try {
      await api.updateWatchlist(watchlist.id, renameName.trim())
      await onWatchlistUpdated()
      setIsRenaming(false)
    } catch {
      setError('Failed to rename watchlist.')
    } finally {
      setIsBusy(false)
    }
  }

  async function handleDelete() {
    setIsConfirmingDelete(false)
    setIsBusy(true)
    setError(null)
    try {
      await api.deleteWatchlist(watchlist.id)
      onWatchlistDeleted()
    } catch {
      setError('Failed to delete watchlist.')
    } finally {
      setIsBusy(false)
    }
  }

  async function handleInvite(e: React.FormEvent) {
    e.preventDefault()
    if (!inviteEmail.trim()) return
    setIsBusy(true)
    setError(null)
    try {
      await api.addMember(watchlist.id, inviteEmail.trim())
      await onWatchlistUpdated()
      setInviteEmail('')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to add member.')
    } finally {
      setIsBusy(false)
    }
  }

  async function handleRemoveMember(userId: number) {
    setIsBusy(true)
    setError(null)
    try {
      await api.removeMember(watchlist.id, userId)
      await onWatchlistUpdated()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to remove member.')
    } finally {
      setIsBusy(false)
    }
  }

  async function handleRoleChange(userId: number, newRole: MemberRole) {
    setIsBusy(true)
    setError(null)
    try {
      await api.updateMemberRole(watchlist.id, userId, newRole)
      await onWatchlistUpdated()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to update role.')
    } finally {
      setIsBusy(false)
    }
  }

  const isShared = watchlist.type === 'SHARED'

  return (
    <Dialog label={`Manage ${watchlist.name}`} className="list-manage-modal" onClose={onClose}>
      <button className="list-manage-close" onClick={onClose} aria-label="Close">
        &times;
      </button>

      <h2 className="list-manage-title">{watchlist.name}</h2>

      {/* ── List Settings ──────────────────────────────────── */}
      <div className="list-manage-section">
        <h3 className="list-manage-section-title">Settings</h3>

        {/* Default toggle */}
        <div className="list-manage-setting-row">
          <span className="list-manage-setting-label">Default list</span>
          {watchlist.isDefault ? (
            <span className="list-manage-default-active">Current default</span>
          ) : (
            <button
              className="watchlist-create-btn"
              onClick={handleSetDefault}
              disabled={isBusy}
            >
              Set as default
            </button>
          )}
        </div>

        {/* Rename */}
        {isOwner && (
          <div className="list-manage-setting-row">
            <span className="list-manage-setting-label">Name</span>
            {isRenaming ? (
              <form className="watchlist-rename-form" onSubmit={handleRename}>
                <input
                  className="watchlist-create-input"
                  type="text"
                  aria-label="List name"
                  value={renameName}
                  onChange={e => setRenameName(e.target.value)}
                  autoFocus
                />
                <button className="watchlist-create-btn" type="submit" disabled={isBusy || !renameName.trim()}>
                  Save
                </button>
                <button className="watchlist-cancel-btn" type="button" onClick={() => setIsRenaming(false)}>
                  Cancel
                </button>
              </form>
            ) : (
              <button className="watchlist-rename-btn" onClick={() => { setIsRenaming(true); setRenameName(watchlist.name) }}>
                Rename
              </button>
            )}
          </div>
        )}
      </div>

      {/* ── Members & Roles ────────────────────────────────── */}
      {isShared && (
        <div className="list-manage-section">
          <h3 className="list-manage-section-title">
            Members ({watchlist.members.length})
          </h3>

          <ul className="member-list">
            {watchlist.members.map(member => (
              <li key={member.userId} className="member-row">
                <div className="member-info">
                  <span className="member-name">{member.displayName}</span>
                  <span className="member-email">{member.email}</span>
                </div>

                {member.role === 'OWNER' ? (
                  <span className="member-role member-role-owner">Owner</span>
                ) : isOwner ? (
                  <select
                    className="member-role-select"
                    aria-label={`Role for ${member.displayName}`}
                    value={member.role}
                    onChange={e => handleRoleChange(member.userId, e.target.value as MemberRole)}
                    disabled={isBusy}
                  >
                    <option value="EDITOR">Editor</option>
                    <option value="VIEWER">Viewer</option>
                  </select>
                ) : (
                  <span className={`member-role${member.role === 'VIEWER' ? ' member-role-viewer' : ''}`}>
                    {ROLE_LABELS[member.role]}
                  </span>
                )}

                {isOwner && member.role !== 'OWNER' && (
                  <button
                    className="title-action-btn title-action-btn-danger"
                    onClick={() => handleRemoveMember(member.userId)}
                    disabled={isBusy}
                  >
                    Remove
                  </button>
                )}
              </li>
            ))}
          </ul>

          {/* Invite */}
          {isOwner && (
            <form className="member-invite-form" onSubmit={handleInvite}>
              <input
                className="watchlist-create-input"
                type="email"
                placeholder="Invite by email..."
                aria-label="Invite by email"
                value={inviteEmail}
                onChange={e => setInviteEmail(e.target.value)}
                disabled={isBusy}
              />
              <button
                className="watchlist-create-btn"
                type="submit"
                disabled={isBusy || !inviteEmail.trim()}
              >
                Invite
              </button>
            </form>
          )}
        </div>
      )}

      {error && <p className="members-error">{error}</p>}

      {/* Delete */}
      {isOwner && isShared && (
        <button
          className="watchlist-delete-btn"
          // Safari doesn't focus a clicked button; see Dialog
          onClick={e => { e.currentTarget.focus(); setIsConfirmingDelete(true) }}
          disabled={isBusy}
        >
          Delete watchlist
        </button>
      )}

      {isConfirmingDelete && (
        <Dialog
          role="alertdialog"
          label={`Delete “${watchlist.name}”?`}
          describedBy="list-delete-warning"
          className="list-manage-modal"
          onClose={() => setIsConfirmingDelete(false)}
        >
          <h2 className="list-manage-title">Delete “{watchlist.name}”?</h2>
          <p id="list-delete-warning" className="list-delete-warning">
            Every title on this list will be permanently removed, for everyone it is shared with.
          </p>
          {/* Cancel first, so it is what gets focus on open */}
          <div className="list-delete-actions">
            <button className="watchlist-cancel-btn" onClick={() => setIsConfirmingDelete(false)}>
              Cancel
            </button>
            <button className="watchlist-delete-btn" onClick={handleDelete}>
              Delete
            </button>
          </div>
        </Dialog>
      )}
    </Dialog>
  )
}

export default ListManageModal
