import type { WatchlistEntryResponse } from '../types/api'

export type LibrarySort = 'added' | 'updated' | 'name' | 'shortest'

export const DEFAULT_SORT: LibrarySort = 'added'

export const SORT_OPTIONS: { value: LibrarySort; label: string }[] = [
  { value: 'added', label: 'Recently added' },
  { value: 'updated', label: 'Recently updated' },
  { value: 'name', label: 'A–Z' },
  { value: 'shortest', label: 'Shortest' },
]

export function parseLibrarySort(param: string | null): LibrarySort {
  return SORT_OPTIONS.find(o => o.value === param)?.value ?? DEFAULT_SORT
}

type Compare = (a: WatchlistEntryResponse, b: WatchlistEntryResponse) => number

// Also the server's order, and the tie-break for the others
const byAdded: Compare = (a, b) => Date.parse(b.addedAt) - Date.parse(a.addedAt) || b.id - a.id

/** Watching an episode doesn't change `updatedAt`, so the later of the two counts. */
function lastActivity(entry: WatchlistEntryResponse): number {
  const watchedAt = entry.episodeProgress?.lastWatchedAt
  return Math.max(Date.parse(entry.updatedAt), watchedAt ? Date.parse(watchedAt) : 0)
}

const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true })

/** Compares a value that may be missing, with missing ones last. */
function missingLast<T>(a: T | null, b: T | null, compare: (a: T, b: T) => number): number {
  if (a === null || b === null) return Number(a === null) - Number(b === null)
  return compare(a, b)
}

const COMPARE: Record<LibrarySort, Compare> = {
  added: byAdded,
  updated: (a, b) => lastActivity(b) - lastActivity(a),
  name: (a, b) => missingLast(a.name, b.name, collator.compare),
  shortest: (a, b) => missingLast(a.runtimeMinutes, b.runtimeMinutes, (x, y) => x - y),
}

/** A sorted copy of `entries`. */
export function sortEntries(entries: WatchlistEntryResponse[], sort: LibrarySort): WatchlistEntryResponse[] {
  return [...entries].sort((a, b) => COMPARE[sort](a, b) || byAdded(a, b))
}
