import { caughtUpLabel, hasEnded } from './episodeLabels'
import type { ApiClient } from '../services/api'
import type { SeasonSummary, WatchlistEntryResponse } from '../types/api'

export interface NextEpisode {
  seasonNumber: number
  episodeNumber: number
  name: string | null
  airDate: string | null
  runtimeMinutes: number | null
}

export type UpNextState =
  | { kind: 'episode'; episode: NextEpisode }
  | { kind: 'caughtUp'; label: string }

/** What the entry itself says comes next, or null for a show that isn't started. */
export function upNextFromEntry({ episodeProgress: p }: WatchlistEntryResponse): UpNextState | null {
  if (!p) return null
  if (p.nextSeason == null || p.nextEpisode == null) return { kind: 'caughtUp', label: caughtUpLabel(p) }
  return {
    kind: 'episode',
    episode: {
      seasonNumber: p.nextSeason,
      episodeNumber: p.nextEpisode,
      name: p.nextEpisodeName,
      airDate: p.nextAirDate,
      runtimeMinutes: p.nextRuntimeMinutes,
    },
  }
}

/**
 * Whether every episode of an ended show is watched (#459). Having no next episode
 * isn't enough: that also happens when only the finale was ticked.
 */
export async function isFinished(api: ApiClient, { titleId, episodeProgress: p }: WatchlistEntryResponse): Promise<boolean> {
  if (!p || p.nextEpisode != null || !hasEnded(p)) return false
  const total = (await api.getSeasons(titleId)).reduce((sum, s) => sum + s.episodeCount, 0)
  return total > 0 && p.watchedCount >= total
}

/** The very first episode: a show that isn't started has no `episodeProgress` to read it from. */
export async function findFirstEpisode(
  api: ApiClient,
  titleId: number,
  seasons?: SeasonSummary[],
): Promise<UpNextState | null> {
  const [season] = [...(seasons ?? await api.getSeasons(titleId))].sort((a, b) => a.seasonNumber - b.seasonNumber)
  if (!season) return null
  const [first] = (await api.getSeasonDetail(titleId, season.seasonNumber)).episodes
  if (!first) return null
  return {
    kind: 'episode',
    episode: {
      seasonNumber: season.seasonNumber,
      episodeNumber: first.episodeNumber,
      name: first.name,
      airDate: first.airDate,
      runtimeMinutes: first.runtimeMinutes,
    },
  }
}
