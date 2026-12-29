import { formatEpisodeCode, formatUpcomingDate, isFutureDate } from '../utils/episodeLabels'
import { formatRuntime } from '../utils/formatDuration'
import type { NextEpisode, UpNextState } from '../utils/upNext'

interface UpNextProps {
  /** Undefined while the next episode isn't known; nothing shows then. */
  state: UpNextState | undefined
  showName: string | null
  canEdit: boolean
  phase?: 'saving' | 'settling'
  /** Something else on the page is changing the same episodes. */
  disabled?: boolean
  onMark: (episode: NextEpisode) => void
}

/** The next episode of a show, with a button to mark it watched (#455). */
function UpNext({ state, showName, canEdit, phase, disabled, onMark }: UpNextProps) {
  if (!state) return null
  if (state.kind === 'caughtUp') {
    return (
      <div className="up-next">
        <span className="up-next-episode">{state.label}</span>
      </div>
    )
  }

  const { episode } = state
  const code = formatEpisodeCode(episode.seasonNumber, episode.episodeNumber)
  const unaired = isFutureDate(episode.airDate)
  return (
    <div className="up-next">
      <div className="up-next-info">
        <span className="up-next-label">Up next</span>
        <span className="up-next-episode">
          {[code, episode.name, formatRuntime(episode.runtimeMinutes)].filter(Boolean).join(' · ')}
        </span>
        {unaired && <span className="up-next-air-date">Airs {formatUpcomingDate(episode.airDate!)}</span>}
      </div>
      {canEdit && !unaired && (
        <button
          className="up-next-btn"
          disabled={disabled || phase != null}
          onClick={() => onMark(episode)}
          aria-label={`Mark watched: ${showName ? `${showName} ` : ''}${code}`}
        >
          {phase === 'saving' ? 'Saving…' : 'Mark watched'}
        </button>
      )}
    </div>
  )
}

export default UpNext
