import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import { usePageTitle } from '../hooks/usePageTitle'
import { exchangeToken, registerUser } from '../services/api'

type AuthMode = 'signin' | 'register'

const GSI_LOAD_TIMEOUT_MS = 5000

function SignInPage() {
  usePageTitle('Sign in')
  const { token, sessionExpired, handleCredential } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const buttonRef = useRef<HTMLDivElement>(null)

  // The route the user originally requested before being bounced here (#308);
  // falls back to /home for a plain sign-in with no redirect.
  const from = (location.state as { from?: { pathname: string } } | null)?.from?.pathname ?? '/home'

  const [mode, setMode] = useState<AuthMode>('signin')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [fieldError, setFieldError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  // No form fields until asked for (#430): iOS AutoFill focuses one on launch, and the keyboard
  // then covers the Google button.
  const [showEmailForm, setShowEmailForm] = useState(false)
  // Kept apart from `error`, which switching modes clears (#427).
  const [googleUnavailable, setGoogleUnavailable] = useState(false)

  useEffect(() => {
    if (token) {
      navigate(from, { replace: true })
      return
    }

    const initGsi = () => {
      if (!buttonRef.current) return
      google.accounts.id.initialize({
        client_id: import.meta.env.VITE_GOOGLE_CLIENT_ID as string,
        callback: async (response) => {
          try {
            const weWatchToken = await exchangeToken('google', response.credential)
            handleCredential(weWatchToken)
            navigate(from, { replace: true })
          } catch (err) {
            const status = (err as Error & { status?: number }).status
            if (status === 409) {
              // The backend refused to link Google onto an account that already has a password
              // (#342). Without this branch the user just sees "Sign-in failed" and has no way
              // to know the password they already have is the way in.
              setError('An account with this email already exists. Sign in with your password instead.')
            } else {
              setError('Sign-in failed. Please try again.')
            }
          }
        },
      })
      google.accounts.id.renderButton(buttonRef.current, {
        theme: 'filled_black',
        size: 'large',
        shape: 'rectangular',
        text: 'signin_with',
        width: 240,
      })
    }

    if (typeof google !== 'undefined') {
      initGsi()
    } else {
      const script = document.querySelector<HTMLScriptElement>(
        'script[src*="accounts.google.com/gsi/client"]',
      )
      // The timeout covers what `error` can't: a script that failed before this effect ran, or one
      // that never settles. `load` stays attached after it, so a slow script still recovers (#427).
      const showUnavailable = () => setGoogleUnavailable(true)
      const timer = setTimeout(showUnavailable, GSI_LOAD_TIMEOUT_MS)
      const handleLoad = () => {
        clearTimeout(timer)
        setGoogleUnavailable(false)
        initGsi()
      }
      script?.addEventListener('load', handleLoad)
      script?.addEventListener('error', showUnavailable)
      return () => {
        clearTimeout(timer)
        script?.removeEventListener('load', handleLoad)
        script?.removeEventListener('error', showUnavailable)
      }
    }
  }, [token, handleCredential, navigate, from])

  function switchMode(newMode: AuthMode) {
    setMode(newMode)
    setShowEmailForm(true)
    setError(null)
    setFieldError(null)
    setEmail('')
    setPassword('')
    setConfirmPassword('')
    setDisplayName('')
  }

  async function handleSignIn(e: FormEvent) {
    e.preventDefault()
    setError(null)
    setLoading(true)

    try {
      const credential = JSON.stringify({ email, password })
      const weWatchToken = await exchangeToken('email', credential)
      handleCredential(weWatchToken)
      navigate(from, { replace: true })
    } catch (err) {
      const status = (err as Error & { status?: number }).status
      if (status === 401) {
        setError('Invalid email or password.')
      } else {
        setError('Sign-in failed. Please try again.')
      }
    } finally {
      setLoading(false)
    }
  }

  async function handleRegister(e: FormEvent) {
    e.preventDefault()
    setError(null)
    setFieldError(null)

    if (password.length < 8) {
      setFieldError('Password must be at least 8 characters.')
      return
    }
    if (password !== confirmPassword) {
      setFieldError('Passwords do not match.')
      return
    }

    setLoading(true)

    try {
      const weWatchToken = await registerUser(email, displayName, password)
      handleCredential(weWatchToken)
      navigate(from, { replace: true })
    } catch (err) {
      const status = (err as Error & { status?: number }).status
      if (status === 409) {
        setError('An account with this email already exists.')
      } else {
        setError('Registration failed. Please try again.')
      }
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="sign-in-page">
      <div className="sign-in-card">
        <div className="sign-in-brand">
          <p className="brand-kicker">WeWatch</p>
          <h1 className="sign-in-title">Pick something worth watching.</h1>
        </div>

        <p className="sign-in-prompt">
          {mode === 'signin' ? 'Sign in to continue' : 'Create your account'}
        </p>

        {error && <p className="sign-in-error">{error}</p>}
        {!error && sessionExpired && (
          <p className="sign-in-error">Your session expired. Please sign in again.</p>
        )}

        <div className="sign-in-google">
          <div ref={buttonRef} className="sign-in-button-wrap" />
          {googleUnavailable && (
            <p className="sign-in-google-unavailable" role="status">
              Google sign-in is unavailable. Use email and password instead.
            </p>
          )}
        </div>

        {!googleUnavailable && (
          <div className="sign-in-divider">
            <span>or</span>
          </div>
        )}

        {!showEmailForm ? (
          <button className="sign-in-email-btn" type="button" onClick={() => setShowEmailForm(true)}>
            Sign in with email
          </button>
        ) : mode === 'signin' ? (
          <form className="sign-in-form" onSubmit={handleSignIn}>
            <div className="sign-in-field">
              <label className="sign-in-label" htmlFor="sign-in-email">Email</label>
              <input
                id="sign-in-email"
                className="sign-in-input"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                autoComplete="email"
              />
            </div>
            <div className="sign-in-field">
              <label className="sign-in-label" htmlFor="sign-in-password">Password</label>
              <input
                id="sign-in-password"
                className="sign-in-input"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                autoComplete="current-password"
              />
            </div>
            <button className="sign-in-submit" type="submit" disabled={loading}>
              {loading ? 'Signing in…' : 'Sign In'}
            </button>
          </form>
        ) : (
          <form className="sign-in-form" onSubmit={handleRegister}>
            <div className="sign-in-field">
              <label className="sign-in-label" htmlFor="sign-in-email">Email</label>
              <input
                id="sign-in-email"
                className="sign-in-input"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                autoComplete="email"
              />
            </div>
            <div className="sign-in-field">
              <label className="sign-in-label" htmlFor="sign-in-name">Display name</label>
              <input
                id="sign-in-name"
                className="sign-in-input"
                type="text"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                required
                autoComplete="name"
              />
            </div>
            <div className="sign-in-field">
              <label className="sign-in-label" htmlFor="sign-in-password">Password</label>
              <input
                id="sign-in-password"
                className="sign-in-input"
                type="password"
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value)
                  setFieldError(null)
                }}
                required
                minLength={8}
                autoComplete="new-password"
              />
            </div>
            <div className="sign-in-field">
              <label className="sign-in-label" htmlFor="sign-in-confirm-password">Confirm password</label>
              <input
                id="sign-in-confirm-password"
                className="sign-in-input"
                type="password"
                value={confirmPassword}
                onChange={(e) => {
                  setConfirmPassword(e.target.value)
                  setFieldError(null)
                }}
                required
                autoComplete="new-password"
              />
            </div>
            {fieldError && <p className="sign-in-field-error">{fieldError}</p>}
            <button className="sign-in-submit" type="submit" disabled={loading}>
              {loading ? 'Creating account…' : 'Create Account'}
            </button>
          </form>
        )}

        <p className="sign-in-toggle">
          {mode === 'signin' ? (
            <>
              Don&rsquo;t have an account?{' '}
              <button type="button" className="sign-in-toggle-btn" onClick={() => switchMode('register')}>
                Create one
              </button>
            </>
          ) : (
            <>
              Already have an account?{' '}
              <button type="button" className="sign-in-toggle-btn" onClick={() => switchMode('signin')}>
                Sign in
              </button>
            </>
          )}
        </p>
      </div>
    </div>
  )
}

export default SignInPage
