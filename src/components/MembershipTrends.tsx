import React, { useEffect, useMemo, useState } from 'react'
import type { AuctionSegment, SegmentDailyMembershipTotals } from '../types/clustering'
import { api } from '../api/client'
import { addDays, errorMessage, segmentColor, yesterday } from '../utils/drift'
import { money } from '../utils/featureFormat'
import { segmentTraces, stackedTraces, TREND_METRICS, type TrendMetric } from '../utils/membershipTrends'
import { PlotlyChart } from './PlotlyChart'
import { ErrorBox, INPUT, IsoDateInput, SegmentedControl } from './ui'

/** Daily stats are kept this many days (clustering.feature_retention_days). */
const RETENTION_DAYS = 30
const DEFAULT_DAYS = 14
const CHART_CONFIG = { displayModeBar: false }

const formatRange = (fromDay: string, toDay: string): string => `${fromDay} – ${toDay}`

interface MembershipTrendsProps {
  clusterId: number
  segments: AuctionSegment[]
  reloadKey?: number
}

export const MembershipTrends: React.FC<MembershipTrendsProps> = ({ clusterId, segments, reloadKey = 0 }) => {
  const latest = yesterday()
  const oldest = addDays(latest, -(RETENTION_DAYS - 1))
  const defaultFrom = addDays(latest, -(DEFAULT_DAYS - 1))

  const [metric, setMetric] = useState<TrendMetric>('profit')
  const [mode, setMode] = useState<'lines' | 'stacked'>('lines')
  const [from, setFrom] = useState(defaultFrom)
  const [to, setTo] = useState(latest)
  const [daily, setDaily] = useState<SegmentDailyMembershipTotals[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const waitingForStart = to !== '' && from === ''

  useEffect(() => {
    if (waitingForStart) return
    let cancelled = false
    setLoading(true)
    setError(null)
    api
      .getMembershipDailyTotals(clusterId, { from: from || undefined, to: to || undefined })
      .then((data) => !cancelled && setDaily(data))
      .catch((err) => !cancelled && setError(errorMessage(err)))
      .finally(() => !cancelled && setLoading(false))

    return () => {
      cancelled = true
    }
  }, [clusterId, from, to, waitingForStart, reloadKey])

  const days = daily[0]?.days ?? []
  const shownFrom = days[0]?.day
  const shownTo = days[days.length - 1]?.day
  const effectiveFrom = from || shownFrom || ''
  const effectiveTo = to || shownTo || ''

  const { isMoney, metricLabel, lines, stacked } = useMemo(() => {
    const color = (segmentId: number) => segmentColor(segmentId, segments)
    const definition = TREND_METRICS.find((m) => m.key === metric)
    const isMoney = definition?.money ?? false
    const metricLabel = definition?.label ?? metric
    const dayCount = daily[0]?.days.length ?? 0
    const yaxis = { title: { text: isMoney ? `${metricLabel} (€)` : metricLabel, font: { size: 11 } }, tickformat: isMoney ? ',.0f' : ',d', automargin: true }
    const xaxis = { type: 'date', tickformat: '%Y-%m-%d', dtick: 86400000 * Math.max(1, Math.ceil(dayCount / 6)), automargin: true }
    const legend = { orientation: 'h', y: -0.26, x: 0, font: { size: 10 }, entrywidth: 0.48, entrywidthmode: 'fraction' }
    const margin = { l: 44, r: 16, t: 14, b: 64 }

    return {
      isMoney,
      metricLabel,
      lines: {
        data: segmentTraces(daily, metric, color),
        layout: { margin, xaxis, yaxis, legend, hovermode: 'x unified' },
      },
      stacked: {
        data: stackedTraces(daily, metric, color),
        layout: { margin, barmode: 'relative', xaxis, yaxis, legend, hovermode: 'x unified' },
      },
    }
  }, [daily, metric, segments])

  const grandTotal = daily.reduce((sum, segment) => sum + segment.days.reduce((total, d) => total + d[metric], 0), 0) / (isMoney ? 100 : 1)
  const format = (value: number) => (isMoney ? money(Math.round(value * 100)) : value.toLocaleString('en-US'))

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-border bg-card/60 p-3.5 sm:p-4 flex flex-col xl:flex-row xl:items-end gap-3 sm:gap-4 justify-between">
        <div className="space-y-2.5 min-w-0">
          <div className="text-xs text-muted-foreground">
            Daily price changes and sales per segment
            {shownFrom && shownTo && (
              <>
                {' · '}
                <span className="text-foreground font-medium font-mono whitespace-nowrap">{formatRange(shownFrom, shownTo)}</span>
              </>
            )}
          </div>

          <div className="flex items-center justify-between gap-2 sm:flex-wrap sm:justify-start sm:gap-3">
            <select
              value={metric}
              onChange={(e) => setMetric(e.target.value as TrendMetric)}
              aria-label="Trend metric"
              className={`${INPUT} sm:hidden flex-1 min-w-0`}
            >
              {TREND_METRICS.map((m) => (
                <option key={m.key} value={m.key}>
                  {m.label}
                </option>
              ))}
            </select>
            <div className="hidden sm:block">
              <SegmentedControl
                value={metric}
                ariaLabel="Trend metric"
                options={TREND_METRICS.map((m) => ({ value: m.key, label: m.label }))}
                onChange={setMetric}
              />
            </div>
            <SegmentedControl
              value={mode}
              ariaLabel="Chart style"
              options={[
                { value: 'lines', label: 'Lines' },
                { value: 'stacked', label: 'Stacked' },
              ]}
              onChange={setMode}
            />
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-end gap-2 text-xs">
          <div className="grid grid-cols-2 sm:flex items-end gap-2">
            <label className="flex flex-col gap-1 text-muted-foreground min-w-0">
              <span>From</span>
              <IsoDateInput
                value={effectiveFrom}
                min={oldest}
                max={effectiveTo || latest}
                onChange={setFrom}
                ariaLabel="From day"
                className="w-full sm:w-36"
              />
            </label>
            <label className="flex flex-col gap-1 text-muted-foreground min-w-0">
              <span>To</span>
              <IsoDateInput
                value={effectiveTo}
                min={from || oldest}
                max={latest}
                onChange={setTo}
                ariaLabel="To day"
                className="w-full sm:w-36"
              />
            </label>
          </div>
          <div className="flex items-center gap-2">
            <div className="inline-flex rounded-lg border border-border/70 bg-muted/70 p-0.5 gap-0.5" role="group" aria-label="Quick date range presets">
              {[7, 14, RETENTION_DAYS].map((n) => {
                const targetFrom = addDays(latest, -(n - 1))
                const active = effectiveFrom === targetFrom && effectiveTo === latest
                return (
                  <button
                    key={n}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      setFrom(targetFrom)
                      setTo(latest)
                    }}
                    className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                      active ? 'bg-primary/20 text-purple-200 border border-purple-500/50 shadow-sm' : 'border border-transparent text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    {n}d
                  </button>
                )
              })}
            </div>
            {(from !== defaultFrom || to !== latest) && (
              <button
                type="button"
                onClick={() => {
                  setFrom(defaultFrom)
                  setTo(latest)
                }}
                className="px-2.5 py-1.5 rounded-lg border border-border text-muted-foreground hover:text-foreground hover:bg-muted/50"
              >
                Reset
              </button>
            )}
          </div>
        </div>
      </div>

      {waitingForStart && <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/35 text-amber-200 text-xs">Pick a start day too.</div>}
      {error && <ErrorBox message={error} />}

      {!loading && !error && daily.length === 0 && (
        <div className="p-4 rounded-xl border border-border bg-card/60 text-xs text-muted-foreground">No memberships recorded for this grouping yet.</div>
      )}

      {daily.length > 0 && (
        <>
          <div className="flex flex-wrap gap-x-6 gap-y-1 text-xs text-muted-foreground">
            <span>
              {metricLabel} over range:{' '}
              <span className={`font-mono font-semibold ${grandTotal < 0 ? 'text-destructive' : 'text-foreground'}`}>{format(grandTotal)}</span>
            </span>
            <span>
              {daily.length} segments · {daily.reduce((sum, s) => sum + s.offers, 0).toLocaleString('en-US')} offers · {days.length} days
            </span>
          </div>
          <div className="rounded-xl border border-border bg-card/40 overflow-hidden p-2 sm:p-3 space-y-2">
            <div className="px-1 text-xs font-medium text-foreground">
              {mode === 'lines' ? `${metricLabel} per segment, day by day` : `${metricLabel}, all segments together`}
            </div>
            {mode === 'lines' ? (
              <PlotlyChart data={lines.data} layout={lines.layout} config={CHART_CONFIG} className="w-full h-[300px] sm:h-[380px]" />
            ) : (
              <PlotlyChart data={stacked.data} layout={stacked.layout} config={CHART_CONFIG} className="w-full h-[300px] sm:h-[380px]" />
            )}
          </div>
        </>
      )}
    </div>
  )
}
