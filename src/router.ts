// Hash routes (#/segments/12?view=trends): links, Back and refresh work without a server rewrite or a router dependency.
import { useMemo, useSyncExternalStore } from 'react'

export type Route = { path: string[]; query: Record<string, string> }
type Query = Record<string, string | number | null | undefined>

export const parseRoute = (hash: string): Route => {
  const [rawPath, rawQuery = ''] = hash.replace(/^#\/?/, '').split('?')
  return {
    path: rawPath.split('/').filter(Boolean).map(decodeURIComponent),
    query: Object.fromEntries(new URLSearchParams(rawQuery)),
  }
}

/** Empty query values are left out, so a cleared filter also clears the URL. */
export const href = (path: (string | number)[], query: Query = {}): string => {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== '') params.set(key, String(value))
  }
  const search = params.toString()
  return `#/${path.map((part) => encodeURIComponent(part)).join('/')}${search ? `?${search}` : ''}`
}

/** `replace` keeps Back on the previous page: use it for filters, not for moving between pages. */
export const navigate = (to: string, replace = false): void => {
  if (!allowLeave(to)) return
  if (!replace) {
    window.location.hash = to
    return
  }
  window.history.replaceState(null, '', to)
  window.dispatchEvent(new HashChangeEvent('hashchange'))
}

let leaveGuard: (() => boolean) | null = null
let settledHash = typeof window !== 'undefined' ? window.location.hash : ''

const allowLeave = (nextHash: string): boolean => {
  if (!leaveGuard || nextHash === settledHash) return true
  return leaveGuard()
}

export const setLeaveGuard = (guard: (() => boolean) | null): (() => void) => {
  leaveGuard = guard
  return () => {
    if (leaveGuard === guard) leaveGuard = null
  }
}

const subscribe = (onChange: () => void) => {
  settledHash = window.location.hash
  const onHashChange = () => {
    const next = window.location.hash
    if (!allowLeave(next)) {
      window.history.replaceState(null, '', settledHash || '#/')
      return
    }
    settledHash = next
    onChange()
  }
  window.addEventListener('hashchange', onHashChange)
  return () => window.removeEventListener('hashchange', onHashChange)
}

export const useRoute = (): Route => {
  const hash = useSyncExternalStore(subscribe, () => window.location.hash)
  return useMemo(() => parseRoute(hash), [hash])
}
