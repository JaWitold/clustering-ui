import { test } from 'node:test'
import assert from 'node:assert/strict'
import { expiryText, jwtExpiry } from '../src/utils/token.ts'

const jwt = (payload: object) => `h.${btoa(JSON.stringify(payload)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_')}.s`
const now = 1_800_000_000_000

test('reads exp from an unpadded base64url JWT payload', () => {
  assert.equal(jwtExpiry(jwt({ exp: 1796834874, uid: 11 })), 1796834874)
  assert.equal(jwtExpiry('not-a-jwt'), null)
  assert.equal(jwtExpiry('a.%%%.b'), null)
  assert.equal(jwtExpiry(jwt({ uid: 11 })), null)
})

test('expiry reads in plain words and warns when expired or close', () => {
  assert.deepEqual(expiryText('', now), { text: 'No token', warn: false })
  assert.deepEqual(expiryText('garbage', now), { text: 'Expiry unknown', warn: false })
  assert.deepEqual(expiryText(jwt({ exp: now / 1000 + 112 * 60 }), now), { text: 'Expires in 1 h 52 min', warn: false })
  assert.deepEqual(expiryText(jwt({ exp: now / 1000 + 6 * 60 }), now), { text: 'Expires in 6 min', warn: true })
  assert.deepEqual(expiryText(jwt({ exp: now / 1000 - 3 * 3600 }), now), { text: 'Expired 3 h ago', warn: true })
  assert.deepEqual(expiryText(jwt({ exp: now / 1000 - 41 * 86400 }), now), { text: 'Expired 41 days ago', warn: true })
})
