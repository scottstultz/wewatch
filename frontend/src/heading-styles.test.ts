// tsconfig.node.json covers this file for node:fs, but has no DOM types.
/// <reference lib="dom" />
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

// Heading levels follow the page structure, so the look has to come from classes and
// containers (#454). jsdom has no layout; compare real pages in a browser.
const css = readFileSync(resolve(process.cwd(), 'src/index.css'), 'utf-8')

const NEAR_WHITE = 'rgb(248, 250, 252)'

describe('heading styles (#454)', () => {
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

  it.each([
    ['page heading', '<div class="hero-copy"><h1 data-target>x</h1></div>', '1.625rem', '0px', NEAR_WHITE],
    ['panel heading', '<div class="panel"><h2 data-target>x</h2></div>', '1.0625rem', '0px 0px 6px', NEAR_WHITE],
    // Manage list opens from inside the page header, whose heading rule must not reach it
    ['Manage list title', '<div class="hero-copy"><dialog open><h2 class="list-manage-title" data-target>x</h2></dialog></div>', '1.125rem', '0px 0px 20px', NEAR_WHITE],
    ['Manage list section', '<div class="hero-copy"><h3 class="list-manage-section-title" data-target>x</h3></div>', '0.75rem', '0px 0px 12px', 'rgb(148, 163, 184)'],
    ['dice and tonight title', '<h2 class="flip-title" data-target>x</h2>', '1.125rem', '0px 0px 6px', NEAR_WHITE],
    ['shelf heading', '<h2 class="suggestion-shelf-heading" data-target>x</h2>', '0.75rem', '0px 0px 0.75rem', 'rgb(125, 211, 252)'],
  ])('%s keeps its size, margin and color', (_name, html, fontSize, margin, color) => {
    const style = styleOf(html)
    // jsdom resolves rem to px or keeps it depending on version, so compare in rem
    const rem = (v: string) => (v.endsWith('px') ? parseFloat(v) / 16 : parseFloat(v))
    expect(rem(style.fontSize)).toBeCloseTo(parseFloat(fontSize), 4)
    const parts = (m: string) => {
      const [t, r = t, b = t, l = r] = m.split(' ')
      return [t, r, b, l].map(rem)
    }
    expect(parts(style.margin)).toEqual(parts(margin))
    expect(style.color).toBe(color)
  })

  it('hides a heading from view but not from screen readers', () => {
    const style = styleOf('<h1 class="visually-hidden" data-target>Home</h1>')
    expect(style.position).toBe('absolute')
    expect(style.width).toBe('1px')
    expect(style.overflow).toBe('hidden')
    expect(style.display).not.toBe('none')
    expect(style.visibility).not.toBe('hidden')
  })
})
