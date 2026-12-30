// tsconfig.node.json covers this file, since the stylesheet helper uses node:fs, but has no DOM types.
/// <reference lib="dom" />
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { blend, contrast, parseColor } from './test/contrast'
import type { Rgb } from './test/contrast'
import { css } from './test/stylesheet'

// Loads the real stylesheet into jsdom, which applies selector specificity, and checks the colors
// text ends up with. jsdom 29 gets the specificity of :where() wrong, so a rule using it can fail
// here while rendering correctly in a browser.

const GREY = 'rgb(148, 163, 184)' // #94a3b8
const NEAR_WHITE = 'rgb(248, 250, 252)' // #f8fafc
const RED = 'rgb(248, 113, 113)' // #f87171

/** The color of a <p> with the given classes inside a container with the given class. */
function paragraphColor(container: string, className?: string): string {
  const parent = document.createElement('div')
  parent.className = container
  const p = document.createElement('p')
  if (className) p.className = className
  parent.append(p)
  document.body.append(parent)
  return getComputedStyle(p).color
}

describe('text colors in panels and page headers (#450)', () => {
  beforeAll(() => {
    const style = document.createElement('style')
    style.textContent = css
    document.head.append(style)
    return () => style.remove()
  })

  afterEach(() => document.body.replaceChildren())

  it.each([
    ['panel', undefined],
    ['hero-copy', undefined],
    ['panel', 'panel-empty'],
    ['panel', 'justwatch-attribution'],
  ])('keeps body text grey: .%s p, class %s', (container, className) => {
    expect(paragraphColor(container, className)).toBe(GREY)
  })

  // Was a darker grey until #452, which needed 4.5:1 here too
  it('shows the JustWatch credit in the same grey outside panels', () => {
    expect(paragraphColor('stack-list', 'justwatch-attribution')).toBe(GREY)
  })

  it('shows panel titles in near-white', () => {
    expect(paragraphColor('panel', 'title-name')).toBe(NEAR_WHITE)
  })

  // Blue until #467 kept the accent for things you can press or select
  it('shows section labels in grey', () => {
    expect(paragraphColor('hero-copy', 'section-kicker')).toBe(GREY)
  })

  it.each([
    ['hero-copy', 'home-error'],
    ['hero-copy', 'members-error'],
    ['panel', 'search-status search-status-error'],
  ])('shows errors in red: .%s, class %s', (container, className) => {
    expect(paragraphColor(container, className)).toBe(RED)
  })
})

/** WCAG contrast of the marked element's text against everything painted behind it. */
function contrastOf(html: string, page: Rgb = [15, 23, 32]): number {
  document.body.innerHTML = html
  const target = document.body.querySelector('[data-text]')!
  const chain: Element[] = []
  for (let el: Element | null = target; el && el !== document.body; el = el.parentElement) chain.unshift(el)

  let background = page
  let opacity = 1
  for (const el of chain) {
    const style = getComputedStyle(el)
    opacity *= Number(style.opacity || 1)
    const { rgb, alpha } = parseColor(style.backgroundColor)
    background = blend(rgb, alpha, background)
  }
  const text = blend(parseColor(getComputedStyle(target).color).rgb, opacity, background)
  return contrast(text, background)
}

describe('text contrast (#452)', () => {
  beforeAll(() => {
    const style = document.createElement('style')
    style.textContent = css
    document.head.append(style)
    return () => style.remove()
  })

  afterEach(() => document.body.replaceChildren())

  const card = (cls: string) => `<div class="title-card"><span class="${cls}" data-text>x</span></div>`
  const modal = (cls: string) => `<div class="list-manage-modal"><span class="${cls}" data-text>x</span></div>`
  const plain = (cls: string) => `<div><span class="${cls}" data-text>x</span></div>`
  const signIn = (cls: string) => `<div class="sign-in-card"><button class="${cls}" data-text>x</button></div>`

  it.each([
    ['sign-in divider', signIn('sign-in-divider')],
    ['sign-in link', signIn('sign-in-toggle-btn')],
    ['sign-in button', signIn('sign-in-submit')],
    ['empty library', plain('library-empty')],
    ['cast character', `<div class="panel">${plain('cast-character')}</div>`],
    ['TMDB credit', plain('tmdb-attribution-text')],
    ['JustWatch link', '<p class="justwatch-attribution"><a data-text>x</a></p>'],
    ['provider hint', plain('provider-badge-hint')],
    ['provider pointer dismiss', plain('provider-setup-pointer-dismiss')],
    ['list picker label', `<div class="hero-panel">${plain('discover-picker-label')}</div>`],
    ['upcoming date', card('title-upcoming-date')],
    ['add button', card('discover-add-btn')],
    ['retry button', card('discover-add-btn discover-add-btn-error')],
    ['not interested', card('title-dismiss-btn')],
    ['row subtitle', `<div class="panel">${plain('title-row-subtitle')}</div>`],
    ['default list badge', '<ul class="watchlist-dropdown-menu"><li class="watchlist-default-badge" data-text>x</li></ul>'],
    ['new list item', '<ul class="watchlist-dropdown-menu"><li class="watchlist-dropdown-item-new" data-text>x</li></ul>'],
    ['modal close', modal('list-manage-close')],
    ['rename button', modal('watchlist-rename-btn')],
    ['member email', modal('member-email')],
    ['member role', modal('member-role')],
    ['season count', plain('bulk-season-count')],
    ['episode meta', '<div class="episode-row"><span class="episode-meta" data-text>x</span></div>'],
    ['watched episode', '<div class="episode-row episode-row-watched"><div class="episode-info"><span class="episode-name" data-text>x</span></div></div>'],
    ['unaired episode', '<div class="episode-row episode-row-dimmed"><span class="episode-name" data-text>x</span></div>'],
    ['unaired episode date', '<div class="episode-row episode-row-dimmed"><span class="episode-meta" data-text>x</span></div>'],
  ])('%s meets 4.5:1', (_name, html) => {
    expect(contrastOf(html)).toBeGreaterThanOrEqual(4.5)
  })

  // Also catches placeholders, which getComputedStyle can't read in jsdom.
  it('uses the two dark greys for icons only, never text', () => {
    const rules = css.matchAll(/([^{}]+)\{([^{}]*)\}/g)
    const offenders = [...rules]
      .filter(([, , body]) => /(^|[;\s])color:\s*#(64748b|475569)/i.test(body))
      .map(([, selector]) => selector.trim())
    expect(offenders).toEqual(['.cast-photo-placeholder', 'div.people-row-photo'])
  })
})
