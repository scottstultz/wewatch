import { isFutureDate } from './episodeLabels'
import type { EpisodeProgress, SeasonDetail, SeasonEpisodes } from '../types/api'

/** The aired, unwatched episodes up to and including the chosen one, across seasons (#458). */
export function episodesUpTo(
  seasons: SeasonDetail[],
  seasonNumber: number,
  episodeNumber: number,
  isWatched: (season: number, episode: number) => boolean,
): SeasonEpisodes[] {
  return seasons
    .filter(s => s.seasonNumber <= seasonNumber)
    .sort((a, b) => a.seasonNumber - b.seasonNumber)
    .map(s => ({
      seasonNumber: s.seasonNumber,
      episodeNumbers: s.episodes
        .filter(ep => s.seasonNumber < seasonNumber || ep.episodeNumber <= episodeNumber)
        .filter(ep => !isFutureDate(ep.airDate) && !isWatched(s.seasonNumber, ep.episodeNumber))
        .map(ep => ep.episodeNumber),
    }))
    .filter(s => s.episodeNumbers.length > 0)
}

export function countEpisodes(seasons: SeasonEpisodes[]): number {
  return seasons.reduce((sum, s) => sum + s.episodeNumbers.length, 0)
}

export function groupBySeason(episodes: EpisodeProgress[]): SeasonEpisodes[] {
  const bySeason = new Map<number, number[]>()
  for (const { seasonNumber, episodeNumber } of episodes) {
    bySeason.set(seasonNumber, [...(bySeason.get(seasonNumber) ?? []), episodeNumber])
  }
  return [...bySeason].map(([seasonNumber, episodeNumbers]) => ({ seasonNumber, episodeNumbers }))
}

/** "1 episode", "23 episodes" */
export function episodeCountLabel(count: number): string {
  return `${count} ${count === 1 ? 'episode' : 'episodes'}`
}
