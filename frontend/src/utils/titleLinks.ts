import type { TitleSearchResponse, WatchlistEntryResponse } from '../types/api'

/** Props to spread onto a router `<Link>`. */
interface TitleLink {
  to: string
  state?: { title: TitleSearchResponse; fromLibrary?: string }
}

/**
 * A title's details page. The state paints its header before the details load. It
 * carries no `fromLibrary`, so the page's back button returns to wherever the link was.
 */
export function titleLink(title: TitleSearchResponse): TitleLink {
  return {
    to: `/title/${title.type.toLowerCase()}/${title.externalSource}/${title.externalId}`,
    state: { title },
  }
}

/**
 * Where a watchlist entry opens: the episode tracker for a show, the details page
 * for a movie, or null for an entry whose title data is missing. When linking from
 * Library pass its query string (tab, genres, sort), so the page's back button
 * returns to the same view.
 */
export function entryLink(
  entry: WatchlistEntryResponse,
  watchlistId: number | null,
  librarySearch?: string,
): TitleLink | null {
  if (entry.type === 'TV') {
    return { to: `/library/${entry.id}?wl=${watchlistId}${librarySearch ? `&${librarySearch}` : ''}` }
  }
  if (entry.type !== 'MOVIE' || !entry.externalSource || !entry.externalId) return null
  const { to, state } = titleLink({
    externalId: entry.externalId,
    externalSource: entry.externalSource,
    type: entry.type,
    name: entry.name ?? '',
    overview: null,
    releaseDate: null,
    posterUrl: entry.posterUrl,
  })
  return { to, state: { ...state!, ...(librarySearch && { fromLibrary: librarySearch }) } }
}
