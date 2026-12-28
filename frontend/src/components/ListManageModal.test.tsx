import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import ListManageModal from './ListManageModal'
import { pressEscapeInDialog } from '../test/dialog'
import type { ApiClient } from '../services/api'
import type { WatchlistMemberResponse, WatchlistResponse } from '../types/api'

const mockApi = {
  deleteWatchlist: vi.fn(),
}

vi.mock('../contexts/AuthContext', async importOriginal => ({
  ...(await importOriginal<typeof import('../contexts/AuthContext')>()),
  useApi: () => mockApi as unknown as ApiClient,
}))

const watchlist: WatchlistResponse = {
  id: 7,
  name: 'Movie night',
  type: 'SHARED',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  members: [{ userId: 1, email: 'user@example.com', displayName: 'Test User', role: 'OWNER', joinedAt: '2026-01-01T00:00:00Z' }],
  isDefault: false,
}

function renderModal() {
  const onClose = vi.fn()
  const onDeleted = vi.fn()
  render(
    <ListManageModal
      watchlist={watchlist}
      isOwner
      onClose={onClose}
      onWatchlistUpdated={vi.fn()}
      onWatchlistDeleted={onDeleted}
    />,
  )
  return { onClose, onDeleted }
}

const deleteButton = () => screen.getByRole('button', { name: 'Delete watchlist' })
const confirmation = () => screen.queryByRole('alertdialog', { name: 'Delete “Movie night”?' })

function openConfirmation() {
  fireEvent.click(deleteButton())
  return within(confirmation()!)
}

beforeEach(() => {
  vi.clearAllMocks()
  mockApi.deleteWatchlist.mockResolvedValue(undefined)
})

describe('ListManageModal native dialog (#453)', () => {
  it('is a modal <dialog> named after the list', () => {
    renderModal()
    expect(screen.getByRole('dialog', { name: 'Manage Movie night' }).tagName).toBe('DIALOG')
  })

  it('closes on Escape', async () => {
    const { onClose } = renderModal()
    await pressEscapeInDialog()
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('closes on Close', () => {
    const { onClose } = renderModal()
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(onClose).toHaveBeenCalledOnce()
  })
})

describe('ListManageModal delete confirmation (#453)', () => {
  it('names the list, starts on Cancel and deletes nothing yet', () => {
    renderModal()
    const dialog = openConfirmation()

    expect(dialog.getByRole('button', { name: 'Cancel' })).toHaveFocus()
    expect(mockApi.deleteWatchlist).not.toHaveBeenCalled()
  })

  it('describes what will be lost', () => {
    renderModal()
    openConfirmation()

    expect(confirmation()).toHaveAccessibleDescription(/every title on this list will be permanently removed/i)
  })

  it('goes back to the list dialog on Cancel', () => {
    const { onClose } = renderModal()
    fireEvent.click(openConfirmation().getByRole('button', { name: 'Cancel' }))

    expect(confirmation()).not.toBeInTheDocument()
    expect(deleteButton()).toHaveFocus()
    expect(onClose).not.toHaveBeenCalled()
    expect(mockApi.deleteWatchlist).not.toHaveBeenCalled()
  })

  it('closes only the confirmation on Escape', async () => {
    const { onClose } = renderModal()
    openConfirmation()
    await pressEscapeInDialog()

    expect(confirmation()).not.toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('closes only the confirmation on a tap outside it', () => {
    const { onClose } = renderModal()
    openConfirmation()
    fireEvent.click(confirmation()!)

    expect(confirmation()).not.toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('deletes the list once confirmed', async () => {
    const { onDeleted } = renderModal()
    fireEvent.click(openConfirmation().getByRole('button', { name: 'Delete' }))

    await waitFor(() => expect(onDeleted).toHaveBeenCalledOnce())
    expect(mockApi.deleteWatchlist).toHaveBeenCalledExactlyOnceWith(7)
  })

  it('shows an error in the list dialog when the delete fails', async () => {
    mockApi.deleteWatchlist.mockRejectedValue(new Error('nope'))
    const { onDeleted } = renderModal()
    fireEvent.click(openConfirmation().getByRole('button', { name: 'Delete' }))

    expect(await screen.findByText('Failed to delete watchlist.')).toBeInTheDocument()
    expect(confirmation()).not.toBeInTheDocument()
    expect(onDeleted).not.toHaveBeenCalled()
  })
})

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
