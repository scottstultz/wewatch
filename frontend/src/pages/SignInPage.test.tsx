import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import SignInPage from './SignInPage'
import { AuthProvider } from '../contexts/AuthContext'
import { exchangeToken } from '../services/api'

// Mocked at the service layer (#287 convention): the real AuthProvider runs on top.
vi.mock('../services/api', async importOriginal => ({
  ...(await importOriginal<typeof import('../services/api')>()),
  exchangeToken: vi.fn(),
  getCurrentUser: vi.fn(),
  createApiClient: vi.fn(),
}))

const mockExchangeToken = vi.mocked(exchangeToken)

// Google Identity Services is a global the page calls into. Stub it and capture the callback it
// registers, so a test can drive the sign-in the way a real Google credential response would.
type GoogleCallback = (response: { credential: string }) => void

function stubGoogleIdentityServices(): () => GoogleCallback {
  let captured: GoogleCallback | null = null
  ;(globalThis as unknown as { google: unknown }).google = {
    accounts: {
      id: {
        initialize: (config: { callback: GoogleCallback }) => {
          captured = config.callback
        },
        renderButton: () => {},
        revoke: () => {},
      },
    },
  }
  return () => {
    if (!captured) throw new Error('SignInPage never registered a Google callback')
    return captured
  }
}

function withError(message: string, status: number): Error {
  const err = new Error(message) as Error & { status: number }
  err.status = status
  return err
}

function renderPage() {
  render(
    <MemoryRouter>
      <AuthProvider>
        <SignInPage />
      </AuthProvider>
    </MemoryRouter>,
  )
}

describe('SignInPage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
  })

  // #342: the backend refuses to link a Google identity onto an account that already holds a
  // password. The page has to say so — the generic "Sign-in failed" leaves a user who already has a
  // working password with no idea that it is the way in.
  it('tells the user to use their password when Google sign-in hits a link conflict', async () => {
    const googleCallback = stubGoogleIdentityServices()
    mockExchangeToken.mockRejectedValue(
      withError('An account with this email already exists. Sign in with your password instead.', 409),
    )

    render(
      <MemoryRouter>
        <AuthProvider>
          <SignInPage />
        </AuthProvider>
      </MemoryRouter>,
    )

    await googleCallback()({ credential: 'google-credential' })

    expect(
      await screen.findByText(
        'An account with this email already exists. Sign in with your password instead.',
      ),
    ).toBeInTheDocument()
  })

  it('still shows the generic failure for any other Google sign-in error', async () => {
    const googleCallback = stubGoogleIdentityServices()
    mockExchangeToken.mockRejectedValue(withError('Token exchange failed: 500', 500))

    render(
      <MemoryRouter>
        <AuthProvider>
          <SignInPage />
        </AuthProvider>
      </MemoryRouter>,
    )

    await googleCallback()({ credential: 'google-credential' })

    expect(await screen.findByText('Sign-in failed. Please try again.')).toBeInTheDocument()
  })

  // #430: iOS AutoFill focuses a sign-in field on launch and opens the keyboard over the Google
  // button, so no field may exist until the user asks for one.
  describe('email form on request (#430)', () => {
    beforeEach(() => {
      stubGoogleIdentityServices()
    })

    it('renders no form fields on load', () => {
      renderPage()

      expect(document.querySelector('input')).toBeNull()
      expect(screen.getByRole('button', { name: 'Sign in with email' })).toBeInTheDocument()
    })

    it('shows the sign-in fields when asked, without focusing one', () => {
      renderPage()

      fireEvent.click(screen.getByRole('button', { name: 'Sign in with email' }))

      expect(screen.getByLabelText('Email')).toBeInTheDocument()
      expect(screen.getByLabelText('Password')).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Sign in with email' })).not.toBeInTheDocument()
      expect(document.activeElement).not.toBeInstanceOf(HTMLInputElement)
    })

    it('shows the register fields from "Create one", without focusing one', () => {
      renderPage()

      fireEvent.click(screen.getByRole('button', { name: 'Create one' }))

      expect(screen.getByLabelText('Display name')).toBeInTheDocument()
      expect(document.activeElement).not.toBeInstanceOf(HTMLInputElement)
    })

    // #452: autofill relies on the field types and autocomplete hints staying as they are.
    it.each([
      ['Sign in with email', [['Email', 'email', 'email'], ['Password', 'password', 'current-password']]],
      ['Create one', [
        ['Email', 'email', 'email'],
        ['Display name', 'text', 'name'],
        ['Password', 'password', 'new-password'],
        ['Confirm password', 'password', 'new-password'],
      ]],
    ])('labels every field after "%s" and keeps its autofill hints (#452)', (button, fields) => {
      renderPage()

      fireEvent.click(screen.getByRole('button', { name: button }))

      expect(document.querySelectorAll('input')).toHaveLength(fields.length)
      for (const [label, type, autocomplete] of fields) {
        expect(screen.getByText(label, { selector: 'label' })).toBeInTheDocument()
        expect(screen.getByLabelText(label)).toHaveAttribute('type', type)
        expect(screen.getByLabelText(label)).toHaveAttribute('autocomplete', autocomplete)
      }
    })

    it('shows the session-expired message while the form is hidden', async () => {
      const payload = btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) - 60 }))
      localStorage.setItem('wewatch_token', `header.${payload}.signature`)

      renderPage()

      expect(await screen.findByText('Your session expired. Please sign in again.')).toBeInTheDocument()
      expect(document.querySelector('input')).toBeNull()
    })
  })

  // #466: Google is the first option, wherever the email side of the page has got to.
  describe('Google first (#466)', () => {
    beforeEach(() => {
      stubGoogleIdentityServices()
    })

    const inOrder = (...elements: Element[]) =>
      elements.every(
        (el, i) =>
          i === 0 ||
          Boolean(elements[i - 1].compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING),
      )
    const googleSlot = () => document.querySelector('.sign-in-button-wrap')!
    const divider = () => document.querySelector('.sign-in-divider')!

    it('puts Google above the divider, the email button and "Create one"', () => {
      renderPage()

      expect(
        inOrder(
          googleSlot(),
          divider(),
          screen.getByRole('button', { name: 'Sign in with email' }),
          screen.getByRole('button', { name: 'Create one' }),
        ),
      ).toBe(true)
    })

    it.each([
      ['Sign in with email', 'Create one'],
      ['Create one', 'Sign in'],
    ])('keeps Google above the form after "%s"', (button, toggle) => {
      renderPage()

      fireEvent.click(screen.getByRole('button', { name: button }))

      expect(
        inOrder(
          googleSlot(),
          divider(),
          screen.getByLabelText('Email'),
          screen.getByRole('button', { name: toggle }),
        ),
      ).toBe(true)
    })

    it('words the divider "or"', () => {
      renderPage()

      expect(divider()).toHaveTextContent(/^or$/)
    })
  })

  // #427: a blocked or failed Google script used to leave an empty slot with no explanation.
  describe('Google script unavailable (#427)', () => {
    const MESSAGE = 'Google sign-in is unavailable. Use email and password instead.'
    let script: HTMLScriptElement

    // jsdom doesn't fetch external scripts, so the tag stays pending until a test fires an event.
    beforeEach(() => {
      vi.useFakeTimers()
      delete (globalThis as { google?: unknown }).google
      script = document.createElement('script')
      script.src = 'https://accounts.google.com/gsi/client'
      document.head.appendChild(script)
    })

    afterEach(() => {
      vi.useRealTimers()
      script.remove()
      delete (globalThis as { google?: unknown }).google
    })

    const advance = (ms: number) => act(() => vi.advanceTimersByTime(ms))

    it('shows the message when the script fails to load', () => {
      renderPage()
      expect(screen.queryByText(MESSAGE)).not.toBeInTheDocument()

      fireEvent.error(script)

      expect(screen.getByText(MESSAGE)).toBeInTheDocument()
    })

    // Also covers a script that failed before the page mounted: its error event is never seen.
    it('shows the message when the script has not loaded after 5 seconds', () => {
      renderPage()

      advance(4999)
      expect(screen.queryByText(MESSAGE)).not.toBeInTheDocument()

      advance(1)
      expect(screen.getByText(MESSAGE)).toBeInTheDocument()
    })

    it('shows the message when the script tag is missing', () => {
      script.remove()
      renderPage()

      advance(5000)

      expect(screen.getByText(MESSAGE)).toBeInTheDocument()
    })

    it('replaces the message with the button when the script loads late', () => {
      renderPage()
      advance(5000)
      expect(screen.getByText(MESSAGE)).toBeInTheDocument()

      const googleCallback = stubGoogleIdentityServices()
      fireEvent.load(script)

      expect(screen.queryByText(MESSAGE)).not.toBeInTheDocument()
      expect(googleCallback()).toBeTypeOf('function')
    })

    it('keeps email sign-in usable while the message shows', async () => {
      mockExchangeToken.mockRejectedValue(withError('Token exchange failed: 401', 401))
      renderPage()
      fireEvent.error(script)

      fireEvent.click(screen.getByRole('button', { name: 'Create one' }))
      expect(screen.getByText(MESSAGE)).toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))

      fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'a@example.com' } })
      fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'password1' } })
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Sign In' }))
      })

      expect(mockExchangeToken).toHaveBeenCalledWith(
        'email',
        JSON.stringify({ email: 'a@example.com', password: 'password1' }),
      )
      expect(screen.getByText('Invalid email or password.')).toBeInTheDocument()
      expect(screen.getByText(MESSAGE)).toBeInTheDocument()
    })

    it('shows no message when Google is already available', () => {
      stubGoogleIdentityServices()
      renderPage()

      advance(5000)

      expect(screen.queryByText(MESSAGE)).not.toBeInTheDocument()
    })

    it('shows no message when the script loads in time', () => {
      renderPage()
      advance(1000)
      stubGoogleIdentityServices()
      fireEvent.load(script)

      advance(5000)

      expect(screen.queryByText(MESSAGE)).not.toBeInTheDocument()
    })

    // #466: with nothing above it, the divider would separate the message from the way in.
    it('drops the divider when the script fails to load (#466)', () => {
      renderPage()
      expect(document.querySelector('.sign-in-divider')).toBeInTheDocument()

      fireEvent.error(script)

      expect(document.querySelector('.sign-in-divider')).not.toBeInTheDocument()
      expect(screen.getByText(MESSAGE)).toBeInTheDocument()
    })

    it('drops the divider after the timeout and restores it if the script loads late (#466)', () => {
      renderPage()
      advance(5000)
      expect(document.querySelector('.sign-in-divider')).not.toBeInTheDocument()

      stubGoogleIdentityServices()
      fireEvent.load(script)

      expect(document.querySelector('.sign-in-divider')).toBeInTheDocument()
    })

    it('leaves no timer running after unmount', () => {
      renderPage()

      cleanup()

      expect(vi.getTimerCount()).toBe(0)
    })
  })
})
