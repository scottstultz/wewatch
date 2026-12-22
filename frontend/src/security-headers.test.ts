import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'

// Like manifest.test.ts, this asserts on a file rather than a component, so it reads straight off
// disk rather than going through the #287 mocked-ApiClient setup. Paths come from the Vitest cwd
// (the frontend project root) because import.meta.url is not a file:// URL under jsdom.
const projectFile = (name: string) => resolve(process.cwd(), name)

const nginxConf = readFileSync(projectFile('nginx.conf.template'), 'utf-8')
const indexHtml = readFileSync(projectFile('index.html'), 'utf-8')

/** The quoted value of an `add_header <name> "<value>" always;` line, or null if absent. */
function header(name: string): string | null {
  const match = nginxConf.match(new RegExp(`add_header\\s+${name}\\s+"([^"]*)"\\s+always;`))
  return match ? match[1] : null
}

const csp = header('Content-Security-Policy') ?? ''

/** The sources listed for one CSP directive, e.g. directive('img-src') -> ["'self'", 'data:', …]. */
function directive(name: string): string[] {
  const found = csp.split(';').find((part) => part.trim().startsWith(`${name} `))
  return found ? found.trim().split(/\s+/).slice(1) : []
}

describe('nginx security headers', () => {
  it('sends every header #337 requires, on error responses too', () => {
    expect(csp).not.toBe('')
    expect(header('X-Content-Type-Options')).toBe('nosniff')
    expect(header('X-Frame-Options')).toBe('DENY')
    expect(header('Referrer-Policy')).toBe('strict-origin-when-cross-origin')
    // HSTS is the one variable value: it is gated on the protocol the *edge* saw, since Railway
    // terminates TLS upstream and the request nginx sees is always plain http. $forwarded_proto is
    // the #348 map that normalizes X-Forwarded-Proto (and feeds the /api/ proxy the same value).
    expect(nginxConf).toContain('add_header Strict-Transport-Security $hsts_header always;')
    expect(nginxConf).toMatch(/map \$forwarded_proto \$hsts_header \{/)
  })

  it('locks down the directives an XSS foothold would need', () => {
    expect(directive('default-src')).toEqual(["'self'"])
    expect(directive('frame-ancestors')).toEqual(["'none'"])
    expect(directive('object-src')).toEqual(["'none'"])
    expect(directive('base-uri')).toEqual(["'self'"])

    // style-src has to carry 'unsafe-inline' (React style attributes with runtime-computed widths).
    // script-src must never follow it there -- that is the directive doing the actual work.
    expect(directive('script-src')).not.toContain("'unsafe-inline'")
    expect(directive('script-src')).not.toContain("'unsafe-eval'")
  })

  it('allows the image sources the backend hands the frontend', () => {
    // Posters, stills, cast photos and provider logos are all absolute image.tmdb.org URLs built
    // in TmdbClient.java; data: is the inline chevron SVG in index.css.
    expect(directive('img-src')).toContain('https://image.tmdb.org')
    expect(directive('img-src')).toContain('data:')
  })

  // The CSP is an allowlist maintained by hand, and a blocked script fails only in the built
  // container -- never in `npm run dev`, which serves no CSP. So a new third-party <script> or
  // <link> in index.html would ship green and break in production. This is the guard.
  it('allows every third-party origin index.html loads', () => {
    const origins = [...indexHtml.matchAll(/(?:href|src)="(https:\/\/[^/"]+)/g)].map((m) => m[1])
    expect(origins.length).toBeGreaterThan(0)

    const missing = [...new Set(origins)].filter((origin) => !csp.includes(origin))
    expect(missing, 'index.html loads an origin the CSP does not allow').toEqual([])
  })

  // nginx replaces the inherited add_header set the moment a location declares one of its own, so
  // an add_header inside any location block below would silently strip every header above it.
  it('declares no add_header inside a location block', () => {
    const directives = nginxConf.replace(/^\s*#.*$/gm, '') // the word also appears in the comments
    const locations = directives.split(/^\s*location\b/m).slice(1)
    expect(locations.length).toBeGreaterThan(0)

    for (const block of locations) {
      const body = block.split(/^\s*\}/m)[0]
      expect(body, 'an add_header here drops the ones declared in `server`').not.toContain(
        'add_header',
      )
    }
  })
})

// The session JWT stays in localStorage by decision (#428), so any script running on the page can
// read it. That is acceptable only while the facts below hold: if one of these tests goes red,
// reopen the decision in docs/architecture.md rather than just updating the expectation.
describe('localStorage JWT compensating controls (#428)', () => {
  it('records the decision, the CSP dependency and the revisit triggers', () => {
    const architecture = readFileSync(projectFile('../docs/architecture.md'), 'utf-8')
    const section = architecture
      .split(/^#{2,3} /m)
      .find((part) => part.split('\n')[0].includes('(#428)'))

    expect(section, 'docs/architecture.md has no (#428) section').toBeDefined()
    expect(section).toContain('localStorage')
    expect(section).toContain('httpOnly')
    expect(section).toContain('script-src')
    expect(section).toMatch(/revisit/i)
  })

  // Exact lists, not just "no 'unsafe-*'": a wildcard, a scheme such as https: or data:, or another
  // host would let foreign script run while still passing the #337 checks.
  it('runs script only from our own origin and the Google sign-in client', () => {
    expect(directive('script-src')).toEqual([
      "'self'",
      'https://accounts.google.com/gsi/client',
    ])
  })

  it('connects only to our own origin and Google sign-in', () => {
    expect(directive('connect-src')).toEqual(["'self'", 'https://accounts.google.com/gsi/'])
  })

  it('has no raw-HTML or string-to-code sink in the app source', () => {
    const sink =
      /dangerouslySetInnerHTML|\b(?:inner|outer)HTML\b|insertAdjacentHTML|document\.write|\beval\(|new Function\b/
    const sources = readdirSync(projectFile('src'), { recursive: true, encoding: 'utf-8' }).filter(
      (file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file),
    )
    expect(sources.length).toBeGreaterThan(0)

    const offenders = sources.filter((file) =>
      sink.test(readFileSync(projectFile(`src/${file}`), 'utf-8')),
    )
    expect(offenders, 'these files can turn a string into markup or code').toEqual([])
  })
})
