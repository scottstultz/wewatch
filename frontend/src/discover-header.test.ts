// tsconfig.node.json covers this file for node:fs, but has no DOM types.
/// <reference lib="dom" />
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

// jsdom has no layout, so this only checks the rules. Real sizes need a browser.
const css = readFileSync(resolve(process.cwd(), 'src/index.css'), 'utf-8')

describe('Discover header and shelf headings (#463)', () => {
  beforeAll(() => {
    const style = document.createElement('style')
    style.textContent = css
    document.head.append(style)
    return () => style.remove()
  })

  afterEach(() => document.body.replaceChildren())

  function styleOf(html: string): CSSStyleDeclaration {
    document.body.innerHTML = html
    return getComputedStyle(document.querySelector('[data-target]')!)
  }

  it('keeps a shelf chip in one piece', () => {
    expect(styleOf('<span class="shelf-provider-chip" data-target>x</span>').whiteSpace).toBe('nowrap')
  })

  it('lets the chip move to the next line whole', () => {
    const heading = styleOf('<h2 class="suggestion-shelf-heading" data-target>x</h2>')
    expect(heading.display).toBe('flex')
    expect(heading.flexWrap).toBe('wrap')
  })

  // Otherwise the row grows to fit the label, which then runs off a phone screen
  it('keeps the search row from outgrowing its panel', () => {
    expect(styleOf('<div class="library-filter-row discover-search-row" data-target></div>').minWidth).toBe('0px')
  })

  it('shortens a long genre label instead of wrapping it', () => {
    const label = styleOf('<button class="genre-filter-trigger"><span class="genre-filter-label" data-target>x</span></button>')
    expect(label.overflow).toBe('hidden')
    expect(label.textOverflow).toBe('ellipsis')
  })
})
