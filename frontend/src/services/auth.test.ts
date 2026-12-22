import { describe, expect, it } from 'vitest'
import { decodeToken, isTokenValid } from './auth'
import { makeBase64UrlToken, URL_ALPHABET_EMAIL } from '../test/jwt'

const futureExp = () => Math.floor(Date.now() / 1000) + 3600

describe('decodeToken base64url (#423)', () => {
  it('decodes a payload containing both - and _', () => {
    const claims = { sub: '7', email: URL_ALPHABET_EMAIL, exp: 1800000000 }
    const token = makeBase64UrlToken(claims)
    // Precondition: without both characters this test proves nothing
    expect(token.split('.')[1]).toMatch(/-/)
    expect(token.split('.')[1]).toMatch(/_/)

    expect(decodeToken(token)).toEqual(claims)
  })

  it('decodes non-ASCII claims as UTF-8', () => {
    const claims = { sub: '7', email: 'josé@example.com', exp: 1800000000 }

    expect(decodeToken(makeBase64UrlToken(claims))).toEqual(claims)
  })

  it('treats an unexpired token containing - and _ as valid', () => {
    const token = makeBase64UrlToken({ sub: '7', email: URL_ALPHABET_EMAIL, exp: futureExp() })

    expect(isTokenValid(token)).toBe(true)
  })

  it('decodes payloads whatever padding was stripped', () => {
    const remainders = ['a', 'ab', 'abc'].map(local => {
      const claims = { sub: '7', email: `${local}@example.com`, exp: 1800000000 }
      const token = makeBase64UrlToken(claims)
      expect(decodeToken(token)).toEqual(claims)
      return token.split('.')[1].length % 4
    })

    // 0, 2 and 3 leftover characters mean zero, two and one stripped `=`
    expect(remainders.sort()).toEqual([0, 2, 3])
  })

  it('returns null for malformed tokens', () => {
    expect(decodeToken('')).toBeNull()
    expect(decodeToken('no-dots')).toBeNull()
    expect(decodeToken('header.!!!.signature')).toBeNull()
  })
})
