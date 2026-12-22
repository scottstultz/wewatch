/**
 * Unsigned token encoded the way the backend really does it: UTF-8 JSON as
 * base64url (`-`/`_`, no padding). Plain btoa emits standard base64, which
 * hides decoding bugs (#423).
 */
export function makeBase64UrlToken(claims: Record<string, unknown>): string {
  const bytes = new TextEncoder().encode(JSON.stringify(claims))
  const segment = btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')
  return `header.${segment}.signature`
}

/** Three of each character, so `-` and `_` appear at any byte alignment. */
export const URL_ALPHABET_EMAIL = '???>>>@example.com'
