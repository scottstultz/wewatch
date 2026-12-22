import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

// Like nginx-serving.test.ts, this asserts on a config file read straight off disk. The compose
// file sits one level above the Vitest cwd (the frontend project root); it is tested from here
// because CI has no root-level test runner.
const compose = readFileSync(resolve(process.cwd(), '../docker-compose.yml'), 'utf-8')

/** Comment lines go first: they can name the same keys the assertions look for. */
const config = compose.replace(/^\s*#.*$/gm, '')

/** The body of one service, ending at the next line indented two spaces or less. */
function service(name: string): string {
  const body = config.split(new RegExp(`^  ${name}:\\s*$`, 'm'))[1]
  if (body === undefined) throw new Error(`service "${name}" not found in docker-compose.yml`)
  return body.split(/^ {0,2}\S/m)[0]
}

/** The entries of a service's `ports:` list, unquoted. */
function ports(name: string): string[] {
  const list = service(name).match(/^ {4}ports:\s*\n((?:(?: {6}.*)?\n)+)/m)?.[1] ?? ''
  return [...list.matchAll(/^ {6}- *["']?([^"'\n]*?)["']?\s*$/gm)].map((match) => match[1])
}

describe('dev Postgres exposure (#409)', () => {
  it('publishes Postgres on the loopback interface', () => {
    expect(ports('postgres')).toEqual(['127.0.0.1:5432:5432'])
  })

  it('publishes no Postgres port on every host interface', () => {
    const published = ports('postgres')

    expect(published).not.toHaveLength(0)
    expect(published.filter((port) => !port.startsWith('127.0.0.1:'))).toEqual([])
  })

  it('leaves the backend reaching Postgres over the compose network', () => {
    expect(service('backend')).toMatch(/^\s*DB_HOST: postgres$/m)
    expect(service('backend')).toMatch(/^\s*DB_PORT: 5432$/m)
  })

  // Deliberate: `docker compose up -d` runs without Doppler, so a ${DB_PASSWORD} reference would
  // resolve to empty and break the documented local flow.
  it('keeps a literal Postgres password', () => {
    expect(service('postgres')).toMatch(/^\s*POSTGRES_PASSWORD: wewatch$/m)
  })
})
