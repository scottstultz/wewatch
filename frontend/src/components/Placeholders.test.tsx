import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import {
  EpisodesPlaceholder,
  HeaderPlaceholder,
  PanelPlaceholder,
  PosterGridPlaceholder,
  ShelfPlaceholder,
  TitleRowsPlaceholder,
  UpNextPlaceholder,
} from './Placeholders'

describe('Placeholders (#468)', () => {
  it.each([
    ['poster grid', <PosterGridPlaceholder />],
    ['shelf', <ShelfPlaceholder />],
    ['rows', <TitleRowsPlaceholder />],
    ['header', <HeaderPlaceholder kind="show" />],
    ['next episode', <UpNextPlaceholder />],
    ['panel', <PanelPlaceholder />],
    ['episodes', <EpisodesPlaceholder total={20} />],
  ])('hides the %s from screen readers and the keyboard', (_, element) => {
    const { container } = render(element)
    expect(container.children).toHaveLength(1)
    expect(container.firstElementChild).toHaveAttribute('aria-hidden', 'true')
    expect(container.querySelector('a, button, input, select, [tabindex], h1, h2')).toBeNull()
    expect(container.textContent!.trim()).toBe('')
  })

  // The real layout classes carry the sizes, at every width
  it('builds the grid from title cards', () => {
    const { container } = render(<PosterGridPlaceholder count={3} />)
    expect(container.querySelectorAll('.title-grid > .title-card > .title-poster')).toHaveLength(3)
  })

  it('builds rows and shelves from their own classes', () => {
    const { container } = render(<><TitleRowsPlaceholder count={2} /><ShelfPlaceholder /></>)
    expect(container.querySelectorAll('.title-row-list > .title-row > .title-row-poster')).toHaveLength(2)
    expect(container.querySelector('.suggestion-shelf .suggestion-shelf-row > .title-card')).not.toBeNull()
  })

  it.each([
    [5, false, 5, false],
    [8, false, 8, false],
    [20, false, 6, true],
    [20, true, 20, false],
  ])('shows a season of %i (all shown: %s) as %i rows', (total, showAll, rows, button) => {
    const { container } = render(<EpisodesPlaceholder total={total} showAll={showAll} />)
    expect(container.querySelectorAll('.episode-list > .episode-line > .episode-row')).toHaveLength(rows)
    expect(container.querySelector('.show-all-episodes-btn') !== null).toBe(button)
  })
})
