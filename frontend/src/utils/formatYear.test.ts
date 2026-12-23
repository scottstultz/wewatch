import { afterEach, describe, expect, it, vi } from 'vitest'
import { formatYear } from './formatYear'

describe('formatYear (#425)', () => {
  it('returns the year of a valid date', () => {
    expect(formatYear('1999-06-15')).toBe('1999')
  })

  it('returns null for a missing date', () => {
    expect(formatYear(null)).toBeNull()
  })

  it('returns null for an empty string', () => {
    expect(formatYear('')).toBeNull()
  })

  it('returns null for an unparseable date', () => {
    expect(formatYear('not-a-date')).toBeNull()
  })
})

describe('formatYear on January 1 (#437)', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('returns the year in the string west of UTC', () => {
    vi.stubEnv('TZ', 'America/Denver')
    // Proves the zone switch took effect; on UTC this test would pass with the bug.
    expect(new Date('2011-01-01').getTimezoneOffset()).toBeGreaterThan(0)

    expect(formatYear('2011-01-01')).toBe('2011')
  })

  it('returns the year in the string east of UTC', () => {
    vi.stubEnv('TZ', 'Asia/Tokyo')
    expect(new Date('2011-01-01').getTimezoneOffset()).toBeLessThan(0)

    expect(formatYear('2011-01-01')).toBe('2011')
  })
})
