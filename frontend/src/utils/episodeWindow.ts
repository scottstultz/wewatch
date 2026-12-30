// Which episodes of a long season to show before "Show all" is tapped (#457).

/** Seasons up to this long are shown in full. */
const FULL_SEASON_MAX = 8
const WINDOW_SIZE = 6

/** How many episodes of a season show before "Show all" is tapped. */
export function shownAtFirst(total: number): number {
  return total <= FULL_SEASON_MAX ? total : WINDOW_SIZE
}

/** Index of the episode after the furthest watched one, as the server picks the next episode. */
function nextIndex(watched: boolean[]): number {
  return watched.lastIndexOf(true) + 1
}

/**
 * The first episode to show: one before the next episode. Work it out once, when the
 * season loads. If it followed each tick, the rows would move under the user's finger.
 */
export function windowStart(watched: boolean[]): number {
  if (watched.length <= FULL_SEASON_MAX) return 0
  return Math.max(0, Math.min(nextIndex(watched) - 1, watched.length - WINDOW_SIZE))
}

/** The range to show, as `slice` arguments. It only grows at the end, to keep the next episode in it. */
export function episodeWindow(watched: boolean[], start: number): [start: number, end: number] {
  if (watched.length <= FULL_SEASON_MAX) return [0, watched.length]
  return [start, Math.min(watched.length, Math.max(start + WINDOW_SIZE, nextIndex(watched) + 1))]
}
