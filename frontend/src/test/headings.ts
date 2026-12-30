import { expect } from 'vitest'

/** Every heading on the page in reading order, such as "h1 Home" (#454). */
export function headingOutline(): string[] {
  return [...document.querySelectorAll('h1, h2, h3, h4, h5, h6')]
    .map(h => `${h.tagName.toLowerCase()} ${h.textContent?.trim()}`)
}

/** One h1, which comes first, no empty headings and no skipped levels (#454). */
export function expectSoundHeadings() {
  const outline = headingOutline()
  const levels = outline.map(h => Number(h[1]))
  expect(outline.filter(h => h.startsWith('h1')), outline.join(' | ')).toHaveLength(1)
  expect(levels[0], outline.join(' | ')).toBe(1)
  expect(outline.filter(h => h.length <= 3), 'empty headings').toEqual([])
  const skipped = outline.filter((_, i) => i > 0 && levels[i] > levels[i - 1] + 1)
  expect(skipped, `skipped a level in: ${outline.join(' | ')}`).toEqual([])
}
