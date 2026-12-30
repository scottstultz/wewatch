// tsconfig.node.json covers this file, since the stylesheet helper uses node:fs, but has no DOM types.
/// <reference lib="dom" />
import { afterEach, describe, expect, it } from 'vitest'
import { cssAt } from './test/stylesheet'

// jsdom has no layout, so this only checks the rules. Real sizes need a browser.

describe('desktop layout (#464)', () => {
  const sheet = document.createElement('style')

  afterEach(() => {
    sheet.remove()
    document.body.replaceChildren()
  })

  function styleAt(width: number, html: string): CSSStyleDeclaration {
    sheet.textContent = cssAt(width)
    document.head.append(sheet)
    document.body.innerHTML = html
    return getComputedStyle(document.querySelector('[data-target]')!)
  }

  const columns = (style: CSSStyleDeclaration) => style.gridTemplateColumns

  // The sidebar has its own logo and Sign out button
  it('hides the top bar once the sidebar shows', () => {
    const bar = '<header class="mobile-header" data-target></header>'
    expect(styleAt(1023, bar).display).toBe('flex')
    expect(styleAt(1024, bar).display).toBe('none')
    expect(styleAt(1024, '<aside class="sidebar" data-target></aside>').display).toBe('flex')
  })

  it.each([720, 1024])('leaves the same space above the first panel as beside it at %ipx', width => {
    const style = styleAt(width, '<main class="page-frame" data-target></main>')
    expect(parseFloat(style.paddingTop)).toBeGreaterThan(0)
    expect(style.paddingTop).toBe(style.paddingLeft)
  })

  it('gives a page header the full width', () => {
    expect(columns(styleAt(1024, '<section class="hero-panel" data-target></section>'))).not.toContain('280px')
  })

  it('keeps the Stats header in two columns', () => {
    expect(columns(styleAt(1024, '<section class="hero-panel stats-hero" data-target></section>'))).toContain('280px')
  })

  it.each([
    ['title poster', 'show-detail-poster title-detail-poster', '80px', '200px'],
    // Requested at 185px wide, so it would be blurry any larger
    ['person photo', 'show-detail-poster', '80px', '80px'],
  ])('sizes a %s', (_name, className, mobile, desktop) => {
    const poster = `<img class="${className}" data-target>`
    expect(styleAt(390, poster).width).toBe(mobile)
    expect(styleAt(1023, poster).width).toBe(mobile)
    expect(styleAt(1024, poster).width).toBe(desktop)
  })

  it.each([
    ['overview', '<section class="panel"><p class="overview-text" data-target>x</p></section>'],
    ['page intro', '<div class="hero-copy"><p data-target>x</p></div>'],
    ['biography', '<div class="hero-panel"><p class="person-bio" data-target>x</p></div>'],
  ])('limits the line length of the %s and keeps it grey', (_name, html) => {
    const style = styleAt(1440, html)
    expect(style.maxWidth).toBe('65ch')
    expect(style.color).toBe('rgb(148, 163, 184)')
  })
})
