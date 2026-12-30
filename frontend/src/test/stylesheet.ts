import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

/** index.css as written. Read from disk because Vitest blanks .css imports. */
export const rawCss = readFileSync(resolve(process.cwd(), 'src/index.css'), 'utf-8')

export const stripComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '')

/** The custom properties a stylesheet declares, by name. */
export function tokensOf(css: string): Map<string, string> {
  return new Map([...stripComments(css).matchAll(/(--[\w-]+)\s*:\s*([^;}]+)/g)].map(([, name, value]) => [name, value.trim()]))
}

/**
 * Replaces each var() with its token's value (#467), because jsdom doesn't resolve them:
 * getComputedStyle would return "var(--text)". Throws on a token that isn't defined.
 */
export function resolveTokens(css: string): string {
  const tokens = tokensOf(css)
  let resolved = stripComments(css)
  while (resolved.includes('var(')) {
    const before = resolved
    resolved = resolved.replace(/var\((--[\w-]+)\)/g, (_, name: string) => {
      const value = tokens.get(name)
      if (value === undefined) throw new Error(`${name} is used but not defined`)
      return value
    })
    if (resolved === before) throw new Error('Unsupported var() in index.css')
  }
  return resolved
}

/** index.css with its tokens filled in, for loading into jsdom. */
export const css = resolveTokens(rawCss)

/**
 * index.css as it applies at a viewport width (#464): width queries that match are unwrapped
 * where they stand, so the cascade order holds, and the others are dropped. Media queries
 * about anything else, such as hover, are left as they are.
 */
export function cssAt(width: number): string {
  let out = ''
  let rest = css
  for (;;) {
    const at = rest.search(/@media \((?:min|max)-width: \d+px\) \{/)
    if (at < 0) return out + rest
    const open = rest.indexOf('{', at)
    let end = open + 1
    for (let depth = 1; depth > 0; end++) {
      if (end >= rest.length) throw new Error('Unclosed @media in index.css')
      if (rest[end] === '{') depth++
      if (rest[end] === '}') depth--
    }
    const [, bound, px] = rest.slice(at, open).match(/(min|max)-width: (\d+)px/)!
    const applies = bound === 'min' ? width >= Number(px) : width <= Number(px)
    out += rest.slice(0, at) + (applies ? rest.slice(open + 1, end - 1) : '')
    rest = rest.slice(end)
  }
}
