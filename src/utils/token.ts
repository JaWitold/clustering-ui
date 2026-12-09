// Dev sign-in helper: JWT expiry in plain words for the Settings modal. Pure, so it is unit-tested.

/** `exp` of a JWT in seconds since epoch, or null when the token is not a decodable JWT. */
export function jwtExpiry(token: string): number | null {
  const payload = token.trim().split('.')[1]
  if (!payload) return null
  try {
    const exp = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/'))).exp
    return typeof exp === 'number' ? exp : null
  } catch {
    return null
  }
}

const span = (seconds: number): string => {
  const mins = Math.floor(seconds / 60)
  if (mins < 1) return '< 1 min'
  if (mins < 60) return `${mins} min`
  const hours = Math.floor(mins / 60)
  if (hours >= 48) return `${Math.floor(hours / 24)} days`
  return mins % 60 ? `${hours} h ${mins % 60} min` : `${hours} h`
}

/** Plain-words token lifetime; `warn` when it is expired or under 10 minutes from expiring. */
export function expiryText(token: string, nowMs: number): { text: string; warn: boolean } {
  if (!token.trim()) return { text: 'No token', warn: false }
  const exp = jwtExpiry(token)
  if (exp === null) return { text: 'Expiry unknown', warn: false }
  const left = exp - nowMs / 1000
  if (left <= 0) return { text: `Expired ${span(-left)} ago`, warn: true }
  return { text: `Expires in ${span(left)}`, warn: left < 600 }
}
