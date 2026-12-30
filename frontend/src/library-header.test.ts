// tsconfig.node.json covers this file for node:fs, but has no DOM types.
/// <reference lib="dom" />
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

// jsdom has no layout, so this only checks the rules. Real sizes need a browser.
const css = readFileSync(resolve(process.cwd(), 'src/index.css'), 'utf-8')

describe('Library status tabs row (#460)', () => {
  beforeAll(() => {
    const style = document.createElement('style')
    style.textContent = css
    document.head.append(style)
    return () => style.remove()
  })

  afterEach(() => document.body.replaceChildren())

  function rowStyle(className: string): CSSStyleDeclaration {
    const row = document.createElement('div')
    row.className = className
    document.body.append(row)
    return getComputedStyle(row)
  }

  it('stays on one line and scrolls sideways', () => {
    const style = rowStyle('library-tabs library-status-tabs')
    expect(style.flexWrap).toBe('nowrap')
    expect(style.overflowX).toBe('auto')
  })

  // A scrolling row clips the tabs' 44px tap areas (#452) unless it leaves room for them
  it('leaves room above and below for the tap areas', () => {
    const style = rowStyle('library-tabs library-status-tabs')
    expect(parseFloat(style.paddingTop)).toBeGreaterThanOrEqual(5)
    expect(parseFloat(style.paddingBottom)).toBeGreaterThanOrEqual(5)
  })

  it('leaves other tab rows wrapping', () => {
    expect(rowStyle('library-tabs').flexWrap).toBe('wrap')
  })
})
