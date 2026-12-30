// tsconfig.node.json covers this file for node:fs, but has no DOM types.
/// <reference lib="dom" />
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

// jsdom has no layout, so this only proves that each control gets the shared 44px tap area.
// Real sizes and overlaps need a browser.
const css = readFileSync(resolve(process.cwd(), 'src/index.css'), 'utf-8')

const IN_FLOW = [
  'thumb-btn',
  'watchlist-manage-btn',
  'watchlist-dropdown-trigger',
  'show-detail-back-btn',
  'discover-round-btn-add',
  'discover-added-chip',
  'discover-status-option',
  'title-action-btn',
  'library-tab',
  'undo-snackbar-btn',
  'bulk-season-btn',
  'up-next-btn',
  'episode-up-to-btn',
  'provider-setup-pointer-dismiss',
]
const PINNED = ['title-dismiss-btn', 'search-clear-btn', 'list-manage-close']

describe('44px tap areas (#452)', () => {
  let tapAreaSelectors: string[] = []

  beforeAll(() => {
    const style = document.createElement('style')
    style.textContent = css
    document.head.append(style)
    const rule = css
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .match(/([^{}]+)\{[^{}]*width: max\(100%, 44px\);\s*height: max\(100%, 44px\);[^{}]*\}/)
    tapAreaSelectors = rule ? rule[1].split(',').map(s => s.trim()) : []
    return () => style.remove()
  })

  afterEach(() => document.body.replaceChildren())

  it.each([...IN_FLOW, ...PINNED])('gives .%s the shared tap area', className => {
    expect(tapAreaSelectors).toContain(`.${className}::after`)
  })

  /** The tap area is placed against the button, so the button must be positioned. */
  function positionOf(className: string): string {
    const button = document.createElement('button')
    button.className = className
    document.body.append(button)
    return getComputedStyle(button).position
  }

  it.each(IN_FLOW)('anchors the tap area to .%s', className => {
    expect(positionOf(className)).toBe('relative')
  })

  it.each(PINNED)('leaves .%s pinned to its corner', className => {
    expect(positionOf(className)).toBe('absolute')
  })
})
