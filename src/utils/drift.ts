import type { AssignmentChangeType, AuctionSegment } from '../types/clustering'
import { ApiError, getStoredConfig } from '../api/client'
import { TRAITS } from './featureFormat'

export const isoDay = (date: Date): string => date.toISOString().slice(0, 10)

export const addDays = (day: string, days: number): string => {
  const date = new Date(`${day}T00:00:00Z`)
  date.setUTCDate(date.getUTCDate() + days)
  return isoDay(date)
}

export const yesterday = (): string => addDays(isoDay(new Date()), -1)

const SEGMENT_COLORS = [
  '#f59e0b', // 0: amber
  '#fb923c', // 1: orange
  '#2dd4bf', // 2: teal
  '#60a5fa', // 3: blue
  '#e879f9', // 4: fuchsia
  '#a3e635', // 5: lime
  '#10b981', // 6: emerald
  '#38bdf8', // 7: sky
  '#a78bfa', // 8: violet
  '#fb7185', // 9: rose
]

/** Deterministic color per segment id so search dropdowns, tables, and charts stay in sync. */
export const segmentColor = (id: number, _segments?: AuctionSegment[]): string =>
  SEGMENT_COLORS[Math.abs(id) % SEGMENT_COLORS.length]

/** Formats an ISO timestamp as 24-hour HH:MM:SS (UTC/local consistent with time display). */
export const formatTime24 = (iso?: string | null): string => {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

export const JOB_LABELS: Record<string, string> = {
  DailyAssignment: 'Daily assignment',
  WeeklyUpdate: 'Weekly centroid update',
  Training: 'Model training',
  Measure: 'Measure market days',
  Vectorize: 'Vectorize features',
}

export const formatJobType = (type: string): string => JOB_LABELS[type] ?? type

export const segmentName = (id: number | null, segments: AuctionSegment[]): string =>
  id === null ? '—' : segments.find((s) => s.id === id)?.name || `Segment #${id}`

export const CHANGE_TYPES: Record<AssignmentChangeType, { label: string; hint: string; className: string }> = {
  New: { label: 'New', hint: 'First segment of the offer', className: 'bg-muted text-muted-foreground border-border' },
  Promoted: { label: 'Promoted', hint: 'A newly live grouping reassigned the offer', className: 'bg-indigo-500/10 text-indigo-700 border-indigo-500/35 dark:bg-indigo-950/60 dark:text-indigo-300 dark:border-indigo-800' },
  Proposed: { label: 'Proposed', hint: 'Another segment became the nearest', className: 'bg-amber-500/10 text-amber-800 border-amber-500/35 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800' },
  Restarted: { label: 'Restarted', hint: 'The candidate was replaced, or its streak started over', className: 'bg-orange-500/10 text-orange-800 border-orange-500/35 dark:bg-orange-950/60 dark:text-orange-300 dark:border-orange-800' },
  Cancelled: { label: 'Cancelled', hint: 'The held segment is the nearest again', className: 'bg-emerald-500/10 text-emerald-700 border-emerald-500/35 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800' },
  Switched: { label: 'Switched', hint: 'The candidate was confirmed', className: 'bg-purple-500/10 text-purple-700 border-purple-500/35 dark:bg-purple-950/70 dark:text-purple-200 dark:border-purple-700' },
}

/** How soon a forecast switch is, as badge classes. */
export const urgencyClass = (days: number): string =>
  days <= 2
    ? 'bg-rose-500/10 text-rose-700 border-rose-500/35 dark:bg-rose-950/70 dark:text-rose-200 dark:border-rose-700'
    : days <= 4
      ? 'bg-amber-500/10 text-amber-800 border-amber-500/35 dark:bg-amber-950/60 dark:text-amber-200 dark:border-amber-700'
      : 'bg-sky-500/10 text-sky-800 border-sky-500/35 dark:bg-sky-950/60 dark:text-sky-200 dark:border-sky-800'

const V2_FEATURE_LABELS: Record<string, string> = {
  densityNearBest: 'Sellers near the best price',
  margin: 'Our margin',
  salesPerDay: 'Sales per day',
  priceChangesPerDay: 'Our price changes per day',
  profitPerDay: 'Profit per day',
}

export const featureLabel = (feature: string): string => TRAITS[feature]?.label ?? V2_FEATURE_LABELS[feature] ?? feature

export const signed = (value: number, digits = 3): string => `${value > 0 ? '+' : ''}${value.toFixed(digits)}`

export const errorMessage = (err: unknown): string => {
  if (err instanceof ApiError && err.status === 403) return 'This view needs the Clustering:report permission (history needs Clustering:list). Check the token in Settings.'
  if (err instanceof ApiError && err.status === 404) return `The backend at ${getStoredConfig().baseUrl} does not have this endpoint yet (segment history / offer dynamics not deployed there).`
  if (err instanceof TypeError) {
    return `Could not reach ${getStoredConfig().baseUrl}: the backend is down, blocks this origin, or does not have this endpoint yet. Check the base URL in Settings (clear it to use fixtures).`
  }
  return err instanceof Error ? err.message : 'Request failed.'
}
