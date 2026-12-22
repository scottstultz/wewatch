import { describe, expect, it } from 'vitest'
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
