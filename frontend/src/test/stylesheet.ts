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
