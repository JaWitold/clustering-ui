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
  if (!replace) {
    window.location.hash = to
    return
  }
  window.history.replaceState(null, '', to)
  window.dispatchEvent(new HashChangeEvent('hashchange'))
}

const subscribe = (onChange: () => void) => {
  window.addEventListener('hashchange', onChange)
  return () => window.removeEventListener('hashchange', onChange)
}

export const useRoute = (): Route => {
  const hash = useSyncExternalStore(subscribe, () => window.location.hash)
  return useMemo(() => parseRoute(hash), [hash])
}
