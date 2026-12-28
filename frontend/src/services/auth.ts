const TOKEN_KEY = 'wewatch_token'

interface JwtPayload {
  sub: string
  email: string
  exp: number
}

export function decodeToken(token: string): JwtPayload | null {
  try {
    // JWT segments are unpadded base64url, but atob only takes the standard
    // alphabet, and yields bytes rather than UTF-8 text (#423).
    const segment = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')
    const padded = segment.padEnd(Math.ceil(segment.length / 4) * 4, '=')
    const bytes = Uint8Array.from(atob(padded), char => char.charCodeAt(0))
    return JSON.parse(new TextDecoder().decode(bytes)) as JwtPayload
  } catch {
    return null
  }
}

export function isTokenValid(token: string): boolean {
  const payload = decodeToken(token)
  return payload !== null && payload.exp * 1000 > Date.now()
}

export function storeToken(token: string): void {
  localStorage.setItem(TOKEN_KEY, token)
}

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_KEY)
}

// Goes up each time this tab's session ends, so a late response can tell that
// the session it was sent for is over (#448). In memory, because tabs share the
// stored token: another tab refreshing or expiring must not end this one.
let sessionNumber = 0

export function currentSession(): number {
  return sessionNumber
}

export function clearToken(): void {
  sessionNumber++
  localStorage.removeItem(TOKEN_KEY)
}

export function getTokenExpiryMs(token: string): number | null {
  const payload = decodeToken(token)
  return payload ? payload.exp * 1000 : null
}

export const TOKEN_REFRESHED_EVENT = 'wewatch:token-refreshed'

/** Store a token rotated by the backend and notify listeners (AuthContext). */
export function notifyTokenRefreshed(token: string): void {
  storeToken(token)
  window.dispatchEvent(new CustomEvent(TOKEN_REFRESHED_EVENT, { detail: token }))
}
