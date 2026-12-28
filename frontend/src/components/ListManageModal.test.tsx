import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import ListManageModal from './ListManageModal'
import type { ApiClient } from '../services/api'
import type { WatchlistMemberResponse, WatchlistResponse } from '../types/api'

vi.mock('../contexts/AuthContext', () => ({
  useApi: () => ({}) as unknown as ApiClient,
}))

const owner: WatchlistMemberResponse = {
  userId: 1, email: 'user@example.com', displayName: 'Test User', role: 'OWNER', joinedAt: '2026-01-01T00:00:00Z',
}
const family: WatchlistResponse = {
  id: 1,
  name: 'Family',
  type: 'SHARED',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  members: [
    owner,
    { ...owner, userId: 2, email: 'dana@example.com', displayName: 'Dana', role: 'EDITOR' },
    { ...owner, userId: 3, email: 'lee@example.com', displayName: 'Lee', role: 'VIEWER' },
  ],
  isDefault: true,
}

describe('ListManageModal field names (#452)', () => {
  function renderModal() {
    render(
      <ListManageModal
        watchlist={family}
        isOwner
        onClose={vi.fn()}
        onWatchlistUpdated={vi.fn()}
        onWatchlistDeleted={vi.fn()}
      />,
    )
  }

  it('names the invite field', () => {
    renderModal()

    expect(screen.getByRole('textbox', { name: 'Invite by email' })).toBeInTheDocument()
  })

  it('names the rename field', () => {
    renderModal()

    fireEvent.click(screen.getByRole('button', { name: 'Rename' }))

    expect(screen.getByRole('textbox', { name: 'List name' })).toHaveValue('Family')
  })

  it("says whose role each menu changes", () => {
    renderModal()

    expect(screen.getByRole('combobox', { name: 'Role for Dana' })).toHaveValue('EDITOR')
    expect(screen.getByRole('combobox', { name: 'Role for Lee' })).toHaveValue('VIEWER')
  })
})
