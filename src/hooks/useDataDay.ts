import { useEffect, useState } from 'react'
import { api } from '../api/client'

let pending: Promise<string | null> | null = null

/** Day of the latest completed daily assignment: the day the views' data is from. One request per page load; a failed one is retried by the next caller. */
export function fetchDataDay(): Promise<string | null> {
  pending ??= api
    .listRuns({ type: 'DailyAssignment', marking: 'Completed', sort: '-day', 'per-page': 10 })
    .then((res) => res.runs[0]?.day ?? null)
    .catch(() => {
      pending = null
      return null
    })
  return pending
}

/** `undefined` while loading, `null` when no daily assignment finished (callers fall back to yesterday). `retryKey` asks again, e.g. after sign-in. */
export function useDataDay(retryKey: unknown = null): string | null | undefined {
  const [day, setDay] = useState<string | null | undefined>(undefined)
  useEffect(() => {
    let cancelled = false
    fetchDataDay().then((next) => !cancelled && setDay(next))
    return () => {
      cancelled = true
    }
  }, [retryKey])
  return day
}
