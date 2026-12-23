import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import TitleCard from './TitleCard'

function renderCard(releaseDate: string | null) {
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
      onAdd={() => {}}
      onChangeStatus={() => {}}
      onTogglePicker={() => {}}
      onOpen={() => {}}
      onRemove={() => {}}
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
