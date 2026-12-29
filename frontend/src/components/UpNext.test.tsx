import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import UpNext from './UpNext'
import type { NextEpisode, UpNextState } from '../utils/upNext'

const episode: NextEpisode = {
  seasonNumber: 1, episodeNumber: 4, name: 'The You You Are', airDate: '2022-03-04', runtimeMinutes: 46,
}

function renderUpNext(state: UpNextState | undefined, props: Partial<Parameters<typeof UpNext>[0]> = {}) {
  const onMark = vi.fn()
  const view = render(<UpNext state={state} showName="Severance" canEdit onMark={onMark} {...props} />)
  return { onMark, ...view }
}
const button = () => screen.queryByRole('button', { name: 'Mark watched: Severance S1E4' })

describe('UpNext (#455)', () => {
  it('shows the episode and marks it', () => {
    const { onMark } = renderUpNext({ kind: 'episode', episode })

    expect(screen.getByText('S1E4 · The You You Are · 46m')).toBeInTheDocument()
    fireEvent.click(button()!)
    expect(onMark).toHaveBeenCalledExactlyOnceWith(episode)
  })

  it('leaves out a missing name and runtime', () => {
    renderUpNext({ kind: 'episode', episode: { ...episode, name: null, runtimeMinutes: null } })

    expect(screen.getByText('S1E4')).toBeInTheDocument()
  })

  it('shows when an unaired episode airs, without a button (#239)', () => {
    renderUpNext({ kind: 'episode', episode: { ...episode, airDate: '2999-01-02' } })

    expect(screen.getByText('Airs Jan 2, 2999')).toBeInTheDocument()
    expect(button()).toBeNull()
  })

  // The server and the episode list treat these as aired too.
  it('lets an episode without an air date be marked', () => {
    renderUpNext({ kind: 'episode', episode: { ...episode, airDate: null } })

    expect(button()).toBeEnabled()
  })

  it('shows a viewer the episode without a button (#449)', () => {
    renderUpNext({ kind: 'episode', episode }, { canEdit: false })

    expect(screen.getByText(/^S1E4/)).toBeInTheDocument()
    expect(button()).toBeNull()
  })

  it('says when the viewer is caught up', () => {
    renderUpNext({ kind: 'caughtUp', label: 'All caught up' })

    expect(screen.getByText('All caught up')).toBeInTheDocument()
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('disables the button and says so while saving', () => {
    renderUpNext({ kind: 'episode', episode }, { phase: 'saving' })

    expect(button()).toBeDisabled()
    expect(button()).toHaveTextContent('Saving…')
  })

  it('renders nothing until the next episode is known', () => {
    const { container } = renderUpNext(undefined)

    expect(container).toBeEmptyDOMElement()
  })
})
