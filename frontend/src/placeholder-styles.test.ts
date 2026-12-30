import { describe, expect, it } from 'vitest'
import { css } from './test/stylesheet'

// Loading placeholders (#468)
describe('placeholder animation', () => {
  const MOTION_OK = /@media \(prefers-reduced-motion: no-preference\) \{\s*\.placeholder \{[^}]*animation: placeholder-pulse[^}]*\}\s*\}/

  it('runs only when reduced motion is not set', () => {
    expect(css).toMatch(MOTION_OK)
    expect(css.replace(MOTION_OK, '')).not.toMatch(/animation[^;]*placeholder-pulse/)
  })
})
