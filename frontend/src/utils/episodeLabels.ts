import type { EpisodeProgressSummary } from '../types/api'

// Shared episode/air-date labels (#321). formatUpcomingDate moved here from
// LibraryPage when the Home "Returning this week" panel needed the identical format —
// the two surfaces showing the same air date in different words would read as a bug.

export function formatUpcomingDate(dateStr: string): string {
  try {
    const d = new Date(dateStr + 'T00:00:00')
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
  } catch {
    return dateStr
  }
}

export function formatEpisodeCode(season: number, episode: number): string {
  return `S${season}E${episode}`
}

export function isFutureDate(dateStr: string | null, now = new Date()): boolean {
  if (!dateStr) return false
  try {
    return new Date(dateStr + 'T00:00:00') > now
  } catch {
    return false
  }
}

/** No more episodes are coming. The status is only known for a show with no next episode. */
export function hasEnded({ showStatus }: EpisodeProgressSummary): boolean {
  return showStatus === 'Ended' || showStatus === 'Canceled'
}

/** What to say about a show with no next episode. */
export function caughtUpLabel(progress: EpisodeProgressSummary): string {
  return hasEnded(progress) ? 'Series complete' : 'All caught up'
}
