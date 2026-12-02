import type { SegmentDailyMembershipTotals } from '../types/clustering'

export type TrendMetric = 'profit' | 'revenue' | 'unitsSold' | 'priceChanges' | 'paidPriceChanges'

export const TREND_METRICS: { key: TrendMetric; label: string; money: boolean }[] = [
  { key: 'profit', label: 'Profit', money: true },
  { key: 'revenue', label: 'Revenue', money: true },
  { key: 'unitsSold', label: 'Units sold', money: false },
  { key: 'priceChanges', label: 'Price changes', money: false },
  { key: 'paidPriceChanges', label: 'Paid price changes', money: false },
]

const isMoney = (metric: TrendMetric): boolean => TREND_METRICS.find((m) => m.key === metric)?.money ?? false

/** Money arrives in cents; charts show euros. */
const value = (metric: TrendMetric, raw: number): number => (isMoney(metric) ? raw / 100 : raw)

const label = (segment: SegmentDailyMembershipTotals): string => segment.segmentName || `Segment #${segment.segmentId}`

export const LINE_DASHES = ['solid', 'dash', 'dot', 'dashdot', 'longdash'] as const
export type LineDash = (typeof LINE_DASHES)[number]
const MARKER_SYMBOLS = ['circle', 'square', 'diamond', 'triangle-up', 'cross'] as const

export const segmentTraces = (
  daily: SegmentDailyMembershipTotals[],
  metric: TrendMetric,
  color: (segmentId: number) => string,
  hiddenIds?: ReadonlySet<number>,
) =>
  daily.map((segment, index) => ({
    type: 'scatter' as const,
    mode: 'lines+markers' as const,
    name: label(segment),
    visible: hiddenIds?.has(segment.segmentId) ? ('legendonly' as const) : true,
    x: segment.days.map((d) => d.day),
    y: segment.days.map((d) => value(metric, d[metric])),
    line: { color: color(segment.segmentId), width: 2.2, dash: LINE_DASHES[index % LINE_DASHES.length] },
    marker: { size: 5.5, symbol: MARKER_SYMBOLS[index % MARKER_SYMBOLS.length] },
  }))

export const stackedTraces = (
  daily: SegmentDailyMembershipTotals[],
  metric: TrendMetric,
  color: (segmentId: number) => string,
  hiddenIds?: ReadonlySet<number>,
) =>
  daily.map((segment) => ({
    type: 'bar' as const,
    name: label(segment),
    visible: hiddenIds?.has(segment.segmentId) ? ('legendonly' as const) : true,
    x: segment.days.map((d) => d.day),
    y: segment.days.map((d) => value(metric, d[metric])),
    marker: { color: color(segment.segmentId) },
  }))
