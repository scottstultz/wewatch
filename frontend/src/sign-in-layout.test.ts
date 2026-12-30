// tsconfig.node.json covers this file, since the stylesheet helper uses node:fs, but has no DOM types.
/// <reference lib="dom" />
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { css } from './test/stylesheet'

// jsdom has no layout, so this only checks the rules. Whether the page moves needs a browser.

describe('Space for the Google button (#466)', () => {
  beforeAll(() => {
    const style = document.createElement('style')
    style.textContent = css
    document.head.append(style)
    return () => style.remove()
  })

  afterEach(() => document.body.replaceChildren())

  function slotStyle(): CSSStyleDeclaration {
    document.body.innerHTML = '<div class="sign-in-google"></div>'
    return getComputedStyle(document.querySelector('.sign-in-google')!)
  }

  // Google's large button is 40px tall and arrives after the page is drawn
  it('reserves its height before it loads', () => {
    expect(slotStyle().minHeight).toBe('40px')
  })

  // It is 240px wide, more than the card's content on a 320px phone, where it re-wrapped the text
  it('keeps it from widening the card', () => {
    expect(slotStyle().minWidth).toBe('0px')
    expect(slotStyle().gridTemplateColumns).toBe('minmax(0, 1fr)')
  })
})
