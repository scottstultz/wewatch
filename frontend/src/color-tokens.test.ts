// tsconfig.node.json covers this file, since the stylesheet helper uses node:fs, but has no DOM types.
/// <reference lib="dom" />
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { contrast, over, parseColor } from './test/contrast'
import { css, rawCss, resolveTokens, stripComments, tokensOf } from './test/stylesheet'

const tokens = tokensOf(rawCss)
/** Everything after the :root block that defines the tokens. */
const rules = stripComments(rawCss).replace(/:root\s*\{[^}]*--[^}]*\}/, '')

describe('stylesheet helper (#467)', () => {
  it('fills in tokens, including one that uses another', () => {
    expect(resolveTokens(':root { --a: #fff; --b: 1px solid var(--a) } p { border: var(--b) }')).toContain(
      'p { border: 1px solid #fff }',
    )
  })

  it('rejects a token that is not defined', () => {
    expect(() => resolveTokens('p { color: var(--missing) }')).toThrow('--missing')
  })
})

describe('color tokens (#467)', () => {
  it('sets every color through a token', () => {
    // The season menu's arrow is an image in a data: URL, which can't read tokens
    const checked = rules.replace(/url\("data:[^"]*"\)/g, '')
    expect(checked.match(/#[0-9a-f]{3,8}\b|\b(?:rgb|hsl)a?\([^)]*\)|:\s*(?:white|black)\b/gi) ?? []).toEqual([])
  })

  it('uses every token it defines', () => {
    expect(tokens.size).toBeGreaterThan(0)
    expect([...tokens.keys()].filter(name => !rawCss.includes(`var(${name})`))).toEqual([])
  })

  it('has no rules for classes the app does not use', () => {
    const source = (readdirSync(resolve(process.cwd(), 'src'), { recursive: true }) as string[])
      .filter(file => /\.tsx?$/.test(file) && !file.includes('.test.'))
      .map(file => readFileSync(resolve(process.cwd(), 'src', file), 'utf-8'))
      .join('\n')
    const selectors = rules.replace(/\{[^{}]*\}/g, '{}')
    const classes = new Set([...selectors.matchAll(/\.([a-z][\w-]*)/gi)].map(([, name]) => name))
    expect([...classes].filter(name => !new RegExp(`(?<![\\w-])${name}(?![\\w-])`).test(source))).toEqual([])
  })
})

const ACCENT = 'rgb(34, 182, 176)' // the logo's #22b6b0
const GREEN = 'rgb(52, 211, 153)'
const GREY = 'rgb(148, 163, 184)'

describe('one accent (#467)', () => {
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

  const PRIMARY = ['sign-in-submit', 'genre-filter-apply', 'settings-save-btn', 'watchlist-create-btn', 'flip-go-btn']

  it.each(PRIMARY)('gives .%s the primary button look', className => {
    const style = styleOf(`<button class="${className}" data-target>x</button>`)
    expect(style.backgroundColor).toBe(ACCENT)
    expect(style.color).toBe('rgb(15, 23, 32)')
    expect(style.fontWeight).toBe('600')
    expect(style.borderRadius).toBe('8px')
    expect(style.borderTopStyle).toBe('none')
  })

  it.each(PRIMARY)('dims a disabled .%s by the same amount', className => {
    expect(styleOf(`<button class="${className}" disabled data-target>x</button>`).opacity).toBe('0.5')
  })

  it.each([
    ['sign-in link', '<button class="sign-in-toggle-btn" data-target>x</button>'],
    ['link in a sentence', '<button class="link-button" data-target>x</button>'],
    ['back link', '<button class="show-detail-back-btn" data-target>x</button>'],
    ['up next link', '<a class="title-episodes-link" data-target>x</a>'],
    ['trailer link', '<a class="title-detail-trailer" data-target>x</a>'],
    ['provider pointer link', '<p class="provider-setup-pointer"><a data-target>x</a></p>'],
    ['JustWatch link', '<p class="justwatch-attribution"><a data-target>x</a></p>'],
    ['selected tab', '<button class="library-tab library-tab-active" data-target>x</button>'],
    ['selected list', '<button class="watchlist-dropdown-item watchlist-dropdown-item-active" data-target>x</button>'],
    ['selected time limit', '<span class="flip-slider-tick-active" data-target>x</span>'],
    ['add', '<button class="discover-add-btn" data-target>x</button>'],
    ['undo', '<button class="undo-snackbar-btn" data-target>x</button>'],
    ['mark watched', '<button class="up-next-btn" data-target>x</button>'],
    ['mark all watched', '<button class="bulk-season-btn" data-target>x</button>'],
  ])('shows it on text: %s', (_name, html) => {
    expect(styleOf(html).color).toBe(ACCENT)
  })

  it.each(['episode-checkbox-checked', 'flip-tile-check', 'show-detail-progress-bar', 'genre-bar'])(
    'fills .%s with it',
    className => {
      expect(styleOf(`<div class="${className}" data-target></div>`).backgroundColor).toBe(ACCENT)
    },
  )

  it.each(['mobile-nav-link-active', 'provider-chip provider-chip-selected'])('tints selected .%s with it', className => {
    expect(styleOf(`<div class="${className}" data-target></div>`).backgroundColor).toContain('rgba(34, 182, 176')
  })

  it('marks focus with it everywhere', () => {
    const focused = [...stripComments(rawCss).matchAll(/([^{}]*:focus[^{}]*)\{([^{}]*)\}/g)]
      .map(([, selector, body]) => [selector.trim(), body.match(/(?:border-color|outline):\s*([^;]+)/)?.[1]])
      .filter(([, value]) => value !== 'none')
    expect(focused.length).toBeGreaterThan(5)
    expect(focused.filter(([, value]) => !value?.endsWith('var(--accent)'))).toEqual([])
  })

  it('replaces the browser\'s own focus ring with it', () => {
    expect(rules).toMatch(/(^|\})\s*:focus-visible \{\s*outline: 2px solid var\(--accent\);/)
  })

  it('lets a full-screen dialog take focus without a ring', () => {
    expect(rules).toMatch(/\.dialog-overlay:focus-visible \{\s*outline: none;/)
  })

  // The status options also open in a dialog, where grey and red on their stronger fills are only 4:1
  it.each(['watched', 'remove'])('keeps the same fill when hovering the "%s" status option', option => {
    const hover = rules.match(new RegExp(`\\.discover-status-option-${option}:hover \\{([^}]*)\\}`))?.[1]
    expect(hover).toContain('border-color')
    expect(hover).not.toContain('background')
  })

  it.each(['section-kicker', 'brand-kicker', 'suggestion-shelf-heading', 'title-type-badge'])(
    'keeps it off the label .%s',
    className => {
      expect(styleOf(`<span class="${className}" data-target>x</span>`).color).toBe(GREY)
    },
  )

  it.each(['discover-round-btn-added', 'settings-save-note', 'title-status-badge title-status-badge-watching'])(
    'keeps green for .%s',
    className => {
      expect(styleOf(`<span class="${className}" data-target>x</span>`).color).toBe(GREEN)
    },
  )
})

describe('text token contrast (#467)', () => {
  // Bottom to top. Surfaces are translucent, so what is below counts.
  const PANEL = ['surface-page', 'surface-panel']
  const RAISED = ['surface-page', 'surface-raised']
  const NEUTRAL = [
    ['surface-page'],
    PANEL,
    RAISED,
    ['surface-page', 'surface-toast'],
    ['surface-page', 'surface-bar'],
    [...PANEL, 'surface-field'],
    [...RAISED, 'surface-field'],
    [...PANEL, 'surface-tint'],
    [...RAISED, 'surface-tint'],
  ]
  const status = (name: string) => [
    PANEL,
    RAISED,
    [...PANEL, `${name}-soft`],
    [...RAISED, `${name}-soft`],
    [...PANEL, `${name}-medium`],
  ]
  const PAIRS: [string, string[][]][] = [
    ['text-strong', [...NEUTRAL, [...PANEL, 'accent-medium'], [...PANEL, 'accent-soft'], [...PANEL, 'surface-track']]],
    ['text', NEUTRAL],
    ['text-soft', NEUTRAL],
    ['text-muted', [...NEUTRAL, [...PANEL, 'surface-track']]],
    ['accent', [...status('accent'), ['surface-page'], ['surface-page', 'surface-toast']]],
    ['accent-hover', [...status('accent'), ['surface-page', 'surface-toast']]],
    ['success', [...status('success'), [...RAISED, 'success-medium']]],
    ['warning', [...status('warning'), [...RAISED, 'warning-medium']]],
    ['danger', [...status('danger'), ['surface-page', 'surface-toast']]],
    ['text-on-accent', [['accent'], ['accent-hover'], ['warning']]],
  ]

  const color = (name: string) => {
    const value = tokens.get(`--${name}`)
    if (!value) throw new Error(`--${name} is not defined`)
    return parseColor(value)
  }

  it.each(PAIRS)('--%s meets 4.5:1 on everything it is used on', (text, stacks) => {
    const tooLow = stacks.flatMap(stack => {
      const background = stack.reduce((below, name) => over(color(name), below), color('surface-page').rgb)
      const ratio = contrast(color(text).rgb, background)
      return ratio >= 4.5 ? [] : [`${stack.join(' > ')}: ${ratio.toFixed(2)}`]
    })
    expect(tooLow).toEqual([])
  })
})
