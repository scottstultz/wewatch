import { expect, it } from 'vitest'
import { renderHook } from '@testing-library/react'
import { usePageTitle } from './usePageTitle'

it('names the page, then the app, and follows changes (#454)', () => {
  const { rerender } = renderHook(({ name }) => usePageTitle(name), { initialProps: { name: 'Title details' } })
  expect(document.title).toBe('Title details · WeWatch')

  rerender({ name: 'The Matrix' })
  expect(document.title).toBe('The Matrix · WeWatch')
})
