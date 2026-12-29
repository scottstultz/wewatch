import { describe, expect, it } from 'vitest'
import { episodeWindow, windowStart } from './episodeWindow'

/** `count` episodes, with those numbers watched. */
const season = (count: number, ...watched: number[]) =>
  Array.from({ length: count }, (_, i) => watched.includes(i + 1))

describe('episodeWindow (#457)', () => {
  const open = (flags: boolean[]) => episodeWindow(flags, windowStart(flags))

  it.each([
    ['a short season in full', season(8, 1, 2, 3), [0, 8]],
    ['the start of a season with nothing watched', season(22), [0, 6]],
    ['one watched episode before the next one', season(22, ...[1, 2, 3, 4, 5, 6, 7, 8, 9]), [8, 14]],
    ['from the furthest watched, past any that were skipped', season(22, 9), [8, 14]],
    ['the last six when the next one is near the end', season(22, 20), [16, 22]],
    ['the last six when all are watched', season(22, 22), [16, 22]],
    ['an empty season', [], [0, 0]],
  ])('shows %s', (_name, flags, expected) => {
    expect(open(flags)).toEqual(expected)
  })

  it('grows at the end to keep the next episode in view, never moving the start', () => {
    expect(episodeWindow(season(22, 13), 8)).toEqual([8, 14])
    expect(episodeWindow(season(22, 14), 8)).toEqual([8, 15])
    expect(episodeWindow(season(22, 22), 8)).toEqual([8, 22])
  })
})
