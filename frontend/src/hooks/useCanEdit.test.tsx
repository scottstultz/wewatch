import { describe, expect, it, vi } from 'vitest'
import { renderHook } from '@testing-library/react'
import { useCanEdit } from './useCanEdit'
import type { MemberRole } from '../types/api'

const state = vi.hoisted(() => ({ user: null as { id: number } | null, watchlists: [] as unknown[] }))

vi.mock('../contexts/AuthContext', () => ({ useAuth: () => ({ user: state.user }) }))
vi.mock('../contexts/WatchlistContext', () => ({ useWatchlists: () => ({ watchlists: state.watchlists }) }))

const list = (id: number, role: MemberRole) => ({ id, members: [{ userId: 1, role }] })
const canEdit = (id: number | null) => renderHook(() => useCanEdit(id)).result.current

describe('useCanEdit (#449)', () => {
  it.each([['OWNER', true], ['EDITOR', true], ['VIEWER', false]] as const)('%s: %s', (role, expected) => {
    state.user = { id: 1 }
    state.watchlists = [list(1, role)]

    expect(canEdit(1)).toBe(expected)
  })

  // A failed profile request leaves the user null for the whole session, and
  // an owner must not lose their controls because of it.
  it('counts an unknown role as editable', () => {
    state.user = null
    state.watchlists = [list(1, 'OWNER')]
    expect(canEdit(1)).toBe(true)

    state.user = { id: 1 }
    state.watchlists = []
    expect(canEdit(1)).toBe(true)
    expect(canEdit(null)).toBe(true)
  })
})
