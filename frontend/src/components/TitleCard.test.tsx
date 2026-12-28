import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ComponentProps } from 'react'
import { render, screen } from '@testing-library/react'
import TitleCard from './TitleCard'

function renderCard(releaseDate: string | null, props: Partial<ComponentProps<typeof TitleCard>> = {}) {
  return render(
    <TitleCard
      title={{
        externalId: '603',
        externalSource: 'TMDB',
        type: 'MOVIE',
        name: 'The Matrix',
        overview: null,
        releaseDate,
        posterUrl: null,
      }}
      status="idle"
      isPicking={false}
      canEdit
      onAdd={() => {}}
      onChangeStatus={() => {}}
      onTogglePicker={() => {}}
      onOpen={() => {}}
      onRemove={() => {}}
      {...props}
    />,
  )
}

describe('TitleCard release year (#425)', () => {
  it('renders no year line for a malformed release date', () => {
    const { container } = renderCard('not-a-date')

    expect(screen.queryByText(/NaN/)).not.toBeInTheDocument()
    expect(container.querySelector('.title-year')).toBeNull()
  })

  it('renders the year of a valid release date', () => {
    const { container } = renderCard('1999-06-15')

    expect(container.querySelector('.title-year')).toHaveTextContent(/^1999$/)
  })

  it('renders no year line when the release date is missing', () => {
    const { container } = renderCard(null)

    expect(container.querySelector('.title-year')).toBeNull()
  })
})

describe('TitleCard January 1 release (#437)', () => {
  // Any zone west of UTC shows the bug; without it this passes on a UTC machine.
  beforeEach(() => vi.stubEnv('TZ', 'America/Denver'))
  afterEach(() => vi.unstubAllEnvs())

  it('renders the year in the release date', () => {
    const { container } = renderCard('2011-01-01')

    expect(container.querySelector('.title-year')).toHaveTextContent(/^2011$/)
  })
})

describe('TitleCard on a view-only list (#449)', () => {
  const statusButton = () => screen.queryByRole('button', { name: /^Status:/ })
  const addButton = () => screen.queryByRole('button', { name: /add/i })

  it.each([false, true])('shows a plain status (picker open: %s)', isPicking => {
    renderCard(null, { canEdit: false, status: 'WATCHED', isPicking })

    expect(screen.getByText('Watched')).toBeInTheDocument()
    expect(statusButton()).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Remove from list' })).not.toBeInTheDocument()
  })

  it.each(['idle', 'error'] as const)('offers no add button when the status is %s', status => {
    renderCard(null, { canEdit: false, status })

    expect(addButton()).not.toBeInTheDocument()
  })

  it('keeps "Not interested", which is personal', () => {
    renderCard(null, { canEdit: false, onDismiss: () => {} })

    expect(screen.getByRole('button', { name: 'Not interested in The Matrix' })).toBeInTheDocument()
  })

  it('keeps the controls on a list that can be edited', () => {
    const { unmount } = renderCard(null, { status: 'WATCHED' })
    expect(statusButton()).toBeInTheDocument()
    unmount()

    renderCard(null)
    expect(addButton()).toBeInTheDocument()
  })
})
