// tsconfig.node.json covers this file for node:fs, but has no DOM types.
/// <reference lib="dom" />
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

// Loads the real stylesheet into jsdom, which applies selector specificity, and checks the colors
// text ends up with. jsdom 29 gets the specificity of :where() wrong, so a rule using it can fail
// here while rendering correctly in a browser. Read from disk because Vitest blanks .css imports.
const css = readFileSync(resolve(process.cwd(), 'src/index.css'), 'utf-8')

const GREY = 'rgb(148, 163, 184)' // #94a3b8
const NEAR_WHITE = 'rgb(248, 250, 252)' // #f8fafc
const BLUE = 'rgb(125, 211, 252)' // #7dd3fc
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

  it('shows section labels in blue', () => {
    expect(paragraphColor('hero-copy', 'section-kicker')).toBe(BLUE)
  })

  it.each([
    ['hero-copy', 'home-error'],
    ['hero-copy', 'members-error'],
    ['panel', 'search-status search-status-error'],
  ])('shows errors in red: .%s, class %s', (container, className) => {
    expect(paragraphColor(container, className)).toBe(RED)
  })
})

type Rgb = [number, number, number]

/** "rgb(…)" or "rgba(…)" as its channels and alpha. */
function parseColor(color: string): { rgb: Rgb; alpha: number } {
  const [r, g, b, alpha = 1] = (color.match(/[\d.]+/g) ?? []).map(Number)
  return { rgb: [r, g, b], alpha }
}

function blend(top: Rgb, alpha: number, below: Rgb): Rgb {
  return top.map((c, i) => c * alpha + below[i] * (1 - alpha)) as Rgb
}

function luminance(rgb: Rgb): number {
  const [r, g, b] = rgb.map(c => {
    const v = c / 255
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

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
    if (rgb.every(Number.isFinite)) background = blend(rgb, alpha, background)
  }
  const text = blend(parseColor(getComputedStyle(target).color).rgb, opacity, background)
  const [light, dark] = [luminance(text), luminance(background)].sort((a, b) => b - a)
  return (light + 0.05) / (dark + 0.05)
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

  it('dismiss button meets 4.5:1 over a white poster', () => {
    const html = '<button class="title-dismiss-btn" data-text>x</button>'
    expect(contrastOf(html, [255, 255, 255])).toBeGreaterThanOrEqual(4.5)
  })

  // Also catches placeholders, which getComputedStyle can't read in jsdom.
  it('uses the two dark greys for icons only, never text', () => {
    const rules = css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)
    const offenders = [...rules]
      .filter(([, , body]) => /(^|[;\s])color:\s*#(64748b|475569)/i.test(body))
      .map(([, selector]) => selector.trim())
    expect(offenders).toEqual(['.cast-photo-placeholder', 'div.people-row-photo'])
  })
})
