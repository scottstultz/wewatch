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
const DARK_GREY = 'rgb(71, 85, 105)' // #475569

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

  it('keeps the JustWatch credit darker outside panels', () => {
    expect(paragraphColor('stack-list', 'justwatch-attribution')).toBe(DARK_GREY)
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
