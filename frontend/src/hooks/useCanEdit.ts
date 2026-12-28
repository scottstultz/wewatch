import { useAuth } from '../contexts/AuthContext'
import { useWatchlists } from '../contexts/WatchlistContext'

/**
 * Whether the signed-in user may change the given list (#449). Pass the list the
 * page reads and writes, which isn't always the selected one (`?wl=`).
 *
 * False only for a known VIEWER. An unknown role counts as editable: `user` stays
 * null after a failed profile request, and hiding the controls then would lock
 * owners out. The backend enforces the role either way.
 */
export function useCanEdit(watchlistId: number | null): boolean {
  const { user } = useAuth()
  const { watchlists } = useWatchlists()
  const members = watchlists.find(w => w.id === watchlistId)?.members
  return members?.find(m => m.userId === user?.id)?.role !== 'VIEWER'
}
