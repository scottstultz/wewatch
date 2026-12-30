import { useEffect, useState } from 'react'
import Dialog from './Dialog'
import { useApi } from '../contexts/AuthContext'
import { formatEpisodeCode } from '../utils/episodeLabels'
import { countEpisodes, episodeCountLabel, episodesUpTo } from '../utils/markUpTo'
import type { SeasonDetail, SeasonEpisodes, SeasonSummary } from '../types/api'

interface MarkUpToDialogProps {
  titleId: number
  seasons: SeasonSummary[]
  seasonNumber: number
  episodeNumber: number
  isWatched: (season: number, episode: number) => boolean
  onConfirm: (episodes: SeasonEpisodes[]) => void
  onClose: () => void
}

/**
 * Says how many episodes "Mark watched up to here" will mark, and asks to go ahead (#458).
 * Only the open season's episodes are on the page, so the earlier ones are loaded here.
 */
function MarkUpToDialog({ titleId, seasons, seasonNumber, episodeNumber, isWatched, onConfirm, onClose }: MarkUpToDialogProps) {
  const api = useApi()
  const [details, setDetails] = useState<SeasonDetail[] | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let cancelled = false
    Promise.all(
      seasons
        .filter(s => s.seasonNumber <= seasonNumber)
        .map(s => api.getSeasonDetail(titleId, s.seasonNumber)),
    )
      .then(loaded => { if (!cancelled) setDetails(loaded) })
      .catch(() => { if (!cancelled) setFailed(true) })
    return () => { cancelled = true }
  }, [api, titleId, seasons, seasonNumber])

  // Worked out on every render: the progress can change while this is open, when a
  // held "Mark all unwatched" is saved or fails
  const episodes = details && episodesUpTo(details, seasonNumber, episodeNumber, isWatched)
  const count = episodes ? countEpisodes(episodes) : 0
  const title = `Mark watched up to ${formatEpisodeCode(seasonNumber, episodeNumber)}`

  let text = 'This includes every earlier episode you haven’t marked yet. Unaired episodes are skipped.'
  if (failed) text = 'Couldn’t load the earlier episodes. Please try again.'
  else if (!episodes) text = 'Counting episodes…'
  else if (count === 0) text = 'Everything up to here is already watched.'

  return (
    <Dialog label={title} describedBy="mark-up-to-text" className="list-manage-modal" onClose={onClose}>
      <h2 className="list-manage-title">{title}</h2>
      <p id="mark-up-to-text" className="mark-up-to-text" role="status">{text}</p>
      <div className="mark-up-to-actions">
        <button className="watchlist-cancel-btn" onClick={onClose}>
          {failed || (episodes && count === 0) ? 'Close' : 'Cancel'}
        </button>
        {episodes && count > 0 && (
          <button className="watchlist-create-btn" onClick={() => onConfirm(episodes)}>
            Mark {episodeCountLabel(count)} watched
          </button>
        )}
      </div>
    </Dialog>
  )
}

export default MarkUpToDialog
