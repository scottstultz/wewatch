import { describe, expect, it } from 'vitest'
import { countEpisodes, episodesUpTo } from './markUpTo'
import type { SeasonDetail } from '../types/api'

const season = (seasonNumber: number, airDates: (string | null)[]): SeasonDetail => ({
  seasonNumber, name: `Season ${seasonNumber}`, overview: null, posterUrl: null,
  episodes: airDates.map((airDate, i) => ({
    episodeNumber: i + 1, name: `Episode ${i + 1}`, overview: null, airDate, stillUrl: null, runtimeMinutes: null,
  })),
})
const AIRED = '2020-01-01'
const UNAIRED = '2999-01-01'
const none = () => false

describe('episodesUpTo (#458)', () => {
  it('takes all earlier seasons, and the chosen season up to the chosen episode', () => {
    const seasons = [3, 1, 4, 2].map(n => season(n, Array(6).fill(AIRED)))

    const result = episodesUpTo(seasons, 3, 4, none)

    expect(result).toEqual([
      { seasonNumber: 1, episodeNumbers: [1, 2, 3, 4, 5, 6] },
      { seasonNumber: 2, episodeNumbers: [1, 2, 3, 4, 5, 6] },
      { seasonNumber: 3, episodeNumbers: [1, 2, 3, 4] },
    ])
    expect(countEpisodes(result)).toBe(16)
  })

  it('leaves out watched episodes, and seasons with nothing left to mark', () => {
    const seasons = [season(1, [AIRED, AIRED]), season(2, [AIRED, AIRED, AIRED])]

    expect(episodesUpTo(seasons, 2, 3, (s, e) => s === 1 || e === 2))
      .toEqual([{ seasonNumber: 2, episodeNumbers: [1, 3] }])
  })

  it('leaves out unaired episodes, but keeps those without a date, as the server does', () => {
    expect(episodesUpTo([season(1, [AIRED, UNAIRED, null, AIRED])], 1, 4, none))
      .toEqual([{ seasonNumber: 1, episodeNumbers: [1, 3, 4] }])
  })
})
