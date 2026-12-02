import React, { useMemo, useState } from 'react'
import { ArrowRight, CheckCircle2, ChevronDown, ChevronUp, Repeat, TrendingDown, TrendingUp } from 'lucide-react'
import type { AssignmentChange, AuctionDynamics, AuctionSegment, FeatureVectorRow, ScalerStat } from '../types/clustering'
import { CHANGE_TYPES, addDays, segmentName, yesterday } from '../utils/drift'
import { MAX_OFFER_SHIFTS, buildOfferFeatureShifts, type OfferFeatureShift } from '../utils/offerFeatureShifts'
import { summarizeOfferCycles } from '../utils/segmentMovement'
import { PlotlyChart } from './PlotlyChart'
import { useTheme } from './theme-provider'
import { Badge, SegmentedControl } from './ui'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from './ui/collapsible'
import { Tooltip, TooltipContent, TooltipTrigger } from './ui/tooltip'

export const TRAIL_DAYS = 30
const CHART_MARGIN = { l: 44, r: 12, t: 12, b: 32 }
const INITIAL_HISTORY_LIMIT = 5

const EVENT_DOT: Record<string, string> = {
  Switched: 'bg-purple-400',
  Promoted: 'bg-purple-400',
  Proposed: 'bg-amber-400',
  Restarted: 'bg-amber-400',
  Cancelled: 'bg-slate-400',
  New: 'bg-slate-500',
}

/** Last 30 days: single switched trajectory chart (margin or distances), top 5 feature shifts, and segment history. */
export const OfferOutlook: React.FC<{
  trail: AuctionDynamics[]
  changes: AssignmentChange[]
  segments: AuctionSegment[]
  currentSegmentId?: number
  asOfDay?: string
  vectors?: FeatureVectorRow[]
  scalerStats?: Record<string, ScalerStat>
}> = ({ trail, changes, segments, currentSegmentId, asOfDay, vectors, scalerStats }) => {
  const { resolvedTheme } = useTheme()
  const isDark = resolvedTheme === 'dark'
  const [chartMode, setChartMode] = useState<'margin' | 'distances'>('margin')
  const [expandedForChanges, setExpandedForChanges] = useState<AssignmentChange[] | null>(null)
  const [expandedMinorDay, setExpandedMinorDay] = useState<string | null>(null)
  const showAllHistory = expandedForChanges === changes
  const visibleChanges = showAllHistory ? changes : changes.slice(0, INITIAL_HISTORY_LIMIT)
  const canExpandHistory = changes.length > INITIAL_HISTORY_LIMIT
  const latest = trail.length > 0 ? trail[trail.length - 1] : null
  const endDay = latest?.day ?? asOfDay ?? yesterday()
  const startDay = addDays(endDay, -(TRAIL_DAYS - 1))
  const heldSegmentId = currentSegmentId ?? latest?.segment ?? 0

  const cycleSummary = useMemo(
    () => summarizeOfferCycles(changes, heldSegmentId, startDay, endDay),
    [changes, heldSegmentId, startDay, endDay],
  )

  const marginChart = useMemo(() => {
    const days = trail.map((row) => row.day)
    const eventRows = changes.filter((c) => c.type !== 'New' && days.includes(c.day))
    const moves = eventRows.filter((c) => c.type === 'Switched' || c.type === 'Promoted')
    const signals = eventRows.filter((c) => c.type !== 'Switched' && c.type !== 'Promoted')
    const margins = trail.map((row) => row.switchMargin).filter((v): v is number => v !== null)
    const minY = margins.length ? Math.min(...margins, 0) : -1
    const maxY = margins.length ? Math.max(...margins, 0) : 0.2
    const span = Math.max(maxY - minY, 0.2)

    return {
      data: [
        {
          x: days,
          y: trail.map((row) => row.switchMargin),
          type: 'scatter',
          mode: 'lines',
          name: 'Switch margin',
          line: { color: isDark ? '#cbd5e1' : '#64748b', width: 2, shape: 'spline' },
          fill: 'tozeroy',
          fillcolor: isDark ? 'rgba(148,163,184,0.06)' : 'rgba(100,116,139,0.08)',
          hovertemplate: '%{x}<br>margin %{y:.3f}<extra></extra>',
        },
        {
          x: signals.map((c) => c.day),
          y: signals.map((c) => trail.find((row) => row.day === c.day)?.switchMargin ?? 0),
          text: signals.map((c) => `${c.type}: ${c.fromSegment?.name ?? '—'} → ${c.toSegment.name ?? `#${c.toSegment.id}`}`),
          type: 'scatter',
          mode: 'markers',
          name: 'Proposed / cancelled',
          marker: { size: 9, symbol: 'diamond', color: isDark ? '#0f172a' : '#ffffff', line: { color: isDark ? '#fbbf24' : '#d97706', width: 2 } },
          hovertemplate: '%{x}<br>%{text}<extra></extra>',
        },
        {
          x: moves.map((c) => c.day),
          y: moves.map((c) => trail.find((row) => row.day === c.day)?.switchMargin ?? 0),
          text: moves.map((c) => `${c.type}: ${c.fromSegment?.name ?? '—'} → ${c.toSegment.name ?? `#${c.toSegment.id}`}`),
          type: 'scatter',
          mode: 'markers',
          name: 'Switched',
          marker: { size: 11, symbol: 'circle', color: isDark ? '#c084fc' : '#9333ea', line: { color: isDark ? '#f8fafc' : '#ffffff', width: 1.5 } },
          hovertemplate: '%{x}<br>%{text}<extra></extra>',
        },
      ],
      layout: {
        margin: CHART_MARGIN,
        showlegend: false,
        yaxis: {
          title: { text: 'margin', font: { size: 11 } },
          zeroline: false,
          range: [minY - span * 0.1, Math.max(0.15, maxY + span * 0.12)],
        },
        xaxis: { type: 'date', tickformat: '%Y-%m-%d', nticks: 5 },
        shapes: [
          {
            type: 'line',
            xref: 'paper',
            x0: 0,
            x1: 1,
            yref: 'y',
            y0: 0,
            y1: 0,
            line: { color: 'rgba(251, 113, 133, 0.7)', width: 1.4, dash: 'dot' },
          },
        ],
      },
    }
  }, [trail, changes, isDark])

  const distanceChart = useMemo(() => {
    if (!latest) return { data: [], layout: {} }
    const nearest = [...latest.distances].sort((a, b) => a.distance - b.distance).slice(0, 4).map((d) => d.segmentId)
    const challengerId = nearest.find((id) => id !== latest.segment)

    return {
      data: nearest.map((segmentId) => {
        const isHeld = segmentId === latest.segment
        const isChallenger = segmentId === challengerId
        return {
          x: trail.map((row) => row.day),
          y: trail.map((row) => row.distances.find((d) => d.segmentId === segmentId)?.distance ?? null),
          type: 'scatter',
          mode: 'lines',
          name: `${segmentName(segmentId, segments)}${isHeld ? ' (held)' : isChallenger ? ' (runner-up)' : ''}`,
          line: isHeld
            ? { color: isDark ? '#f8fafc' : '#0f172a', width: 2.5, dash: 'solid' }
            : isChallenger
              ? { color: isDark ? '#c084fc' : '#9333ea', width: 2, dash: 'dash' }
              : { color: '#64748b', width: 1.2, dash: 'dot' },
          opacity: isHeld || isChallenger ? 1 : 0.45,
          hovertemplate: '%{x}<br>distance %{y:.3f}<extra>%{fullData.name}</extra>',
        }
      }),
      layout: {
        margin: CHART_MARGIN,
        legend: { orientation: 'h', y: -0.28, x: 0, font: { size: 10 } },
        yaxis: { title: { text: 'distance to centre', font: { size: 11 } }, automargin: true },
        xaxis: { type: 'date', tickformat: '%Y-%m-%d', nticks: 5, automargin: true },
      },
    }
  }, [trail, latest, segments, isDark])

  const shiftSummary = useMemo(() => {
    const latestVector = latest
      ? vectors?.find((v) => v.day === latest.day) ?? vectors?.[vectors.length - 1]
      : undefined
    return buildOfferFeatureShifts(latest?.velocity ?? [], {
      latestFeatures: latestVector?.features,
      scales: scalerStats,
      maxShifts: MAX_OFFER_SHIFTS,
    })
  }, [latest, vectors, scalerStats])

  const showMinorShifts = !!latest && expandedMinorDay === latest.day
  const hasCycles = cycleSummary.cycles > 0

  return (
    <div className="space-y-4">
      {latest && (
        <section className="bg-card border border-border rounded-xl p-4" aria-label="Trajectory chart">
          <div className="flex flex-wrap items-start justify-between gap-3 mb-3">
            <div>
              <h3 className="text-sm font-semibold text-foreground">
                {chartMode === 'margin' ? 'Switch margin' : 'Distance to nearest segments'}
              </h3>
              <p className="text-[11px] text-muted-foreground">
                {chartMode === 'margin'
                  ? 'Below the dashed line another segment is nearer. Purple dots mark switches; diamonds mark proposals.'
                  : 'Held segment is solid; runner-up is dashed purple; others are muted.'}
              </p>
            </div>
            <SegmentedControl
              value={chartMode}
              ariaLabel="Trajectory view"
              options={[
                { value: 'margin', label: 'Switch margin' },
                { value: 'distances', label: 'Segment distances' },
              ]}
              onChange={setChartMode}
            />
          </div>
          {chartMode === 'margin' ? (
            <PlotlyChart data={marginChart.data} layout={marginChart.layout} className="w-full h-56 sm:h-64" />
          ) : (
            <PlotlyChart data={distanceChart.data} layout={distanceChart.layout} className="w-full h-56 sm:h-64" />
          )}
        </section>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {latest && (
          <Panel title="Biggest feature shifts" hint={`Top ${MAX_OFFER_SHIFTS} feature changes on ${latest.day}.`}>
            {shiftSummary.totalFeatures === 0 ? (
              <div className="py-8 text-center text-xs text-muted-foreground">No prior day recorded for comparison.</div>
            ) : shiftSummary.isQuietDay ? (
              <Collapsible
                open={showMinorShifts}
                onOpenChange={(isOpen) => setExpandedMinorDay(isOpen ? latest.day : null)}
                className="flex flex-col gap-3"
              >
                <div className="flex items-start gap-2.5 rounded-lg border border-border/70 bg-muted/30 p-3">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                  <div className="min-w-0 text-xs leading-relaxed">
                    <p className="font-medium text-foreground">
                      No material market shifts on <span className="font-mono whitespace-nowrap">{latest.day}</span>.
                    </p>
                    <p className="text-muted-foreground mt-0.5">
                      All {shiftSummary.totalFeatures} features stayed within typical daily noise.
                    </p>
                  </div>
                </div>
                <CollapsibleTrigger asChild>
                  <button
                    type="button"
                    className="w-full py-2 px-3 rounded-lg border border-border/80 bg-background/50 hover:bg-muted/60 text-xs font-medium text-foreground/90 flex items-center justify-center gap-1.5 transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary/50"
                  >
                    {showMinorShifts ? (
                      <>
                        <ChevronUp className="size-3.5 text-muted-foreground" />
                        <span>Hide minor shifts</span>
                      </>
                    ) : (
                      <>
                        <ChevronDown className="size-3.5 text-muted-foreground" />
                        <span>Show minor shifts ({shiftSummary.movers.length})</span>
                      </>
                    )}
                  </button>
                </CollapsibleTrigger>
                <CollapsibleContent>
                  <ShiftList movers={shiftSummary.movers} />
                </CollapsibleContent>
              </Collapsible>
            ) : (
              <ShiftList movers={shiftSummary.movers} />
            )}
          </Panel>
        )}

        <Panel
          title={hasCycles ? 'Segment path & cycles' : 'Segment history'}
          hint={hasCycles ? `Bounced between segments in the last ${TRAIL_DAYS} days (${startDay} to ${endDay}).` : 'Recorded segment transitions, newest first.'}
          right={
            changes.length > 0 ? (
              <span className="font-mono text-[11px] text-muted-foreground tabular-nums shrink-0">
                {changes.length} {changes.length === 1 ? 'event' : 'events'}
              </span>
            ) : undefined
          }
        >
          {hasCycles && (
            <div className="mb-4 rounded-lg border border-border bg-background/60 p-3 flex flex-col gap-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="accent">
                    <Repeat className="size-3" />
                    {cycleSummary.cycles} {cycleSummary.cycles === 1 ? 'cycle' : 'cycles'}
                  </Badge>
                  <span className="font-mono text-foreground">{cycleSummary.moves} moves</span>
                </div>
                <span className="font-mono text-[11px] text-muted-foreground">
                  Proposed / cancelled: {cycleSummary.proposals} / {cycleSummary.cancellations}
                </span>
              </div>

              <div
                className="relative h-4 rounded bg-muted overflow-hidden"
                role="img"
                aria-label={`Segment path: ${cycleSummary.spans.map((span) => segmentName(span.segment, segments)).join(' then ')}`}
              >
                {cycleSummary.spans.map((span, index) => {
                  const isHeld = span.segment === heldSegmentId
                  return (
                    <div
                      key={index}
                      className="absolute inset-y-0 border-r border-background/80"
                      style={{
                        left: `${span.left}%`,
                        width: `${span.width}%`,
                        backgroundColor: isHeld ? 'var(--input)' : 'rgba(168, 85, 247, 0.45)',
                      }}
                      title={`${segmentName(span.segment, segments)} · ${span.from} to ${span.to}`}
                    />
                  )
                })}
                {cycleSummary.ticks.map((tick, index) => (
                  <div
                    key={`tick-${index}`}
                    className={`absolute inset-y-0 w-px ${tick.type === 'Cancelled' ? 'bg-muted-foreground/70' : 'bg-amber-500 dark:bg-amber-300/80'}`}
                    style={{ left: `${tick.left}%` }}
                    title={`${CHANGE_TYPES[tick.type].label} · ${tick.day}`}
                  />
                ))}
              </div>

              <div className="flex items-center justify-between text-[10px] text-muted-foreground font-mono">
                <span>{startDay}</span>
                <span>{endDay}</span>
              </div>
            </div>
          )}

          {changes.length === 0 ? (
            <div className="py-6 text-center text-xs text-muted-foreground">No recorded events yet.</div>
          ) : (
            <>
              <ol className="divide-y divide-border/50">
                {visibleChanges.map((change) => (
                  <li key={change.id} className="py-2 flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-2.5 text-xs">
                    <div className="flex items-center gap-2.5 shrink-0">
                      <span className="font-mono text-muted-foreground w-20 shrink-0">{change.day}</span>
                      <span className="inline-flex items-center gap-1.5 w-20 shrink-0 text-foreground/90 font-medium" title={CHANGE_TYPES[change.type].hint}>
                        <span className={`size-1.5 rounded-full shrink-0 ${EVENT_DOT[change.type] ?? 'bg-slate-400'}`} />
                        <span>{CHANGE_TYPES[change.type].label}</span>
                      </span>
                    </div>
                    <span className="text-muted-foreground break-words leading-snug">
                      {change.fromSegment ? (
                        <>
                          {segmentName(change.fromSegment.id, segments)}
                          <ArrowRight className="w-3 h-3 inline mx-1 text-muted-foreground" />
                        </>
                      ) : null}
                      <span className="text-foreground">{segmentName(change.toSegment.id, segments)}</span>
                    </span>
                  </li>
                ))}
              </ol>
              {canExpandHistory && (
                <button
                  type="button"
                  onClick={() => setExpandedForChanges(showAllHistory ? null : changes)}
                  className="mt-2.5 w-full py-2 px-3 rounded-lg border border-border/80 bg-background/50 hover:bg-muted/60 text-xs font-medium text-foreground/90 flex items-center justify-center gap-1.5 transition-colors"
                >
                  {showAllHistory ? (
                    <>
                      <ChevronUp className="size-3.5 text-muted-foreground" />
                      <span>Show recent {INITIAL_HISTORY_LIMIT}</span>
                    </>
                  ) : (
                    <>
                      <ChevronDown className="size-3.5 text-muted-foreground" />
                      <span>Show all {changes.length} transitions</span>
                    </>
                  )}
                </button>
              )}
            </>
          )}
        </Panel>
      </div>
    </div>
  )
}

const ShiftList: React.FC<{ movers: OfferFeatureShift[] }> = ({ movers }) => (
  <ul className="space-y-3">
    {movers.map((mover) => {
      const neg = mover.direction === 'down'
      const pos = mover.direction === 'up'
      const halfWidth = `${mover.sharePct / 2}%`
      return (
        <li key={mover.feature} className="text-xs">
          <div className="flex items-center justify-between gap-3">
            <span className="text-foreground/90 truncate" title={mover.hint}>
              {mover.label}
            </span>
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  className={`font-mono inline-flex items-center gap-1 tabular-nums whitespace-nowrap shrink-0 cursor-help rounded px-1 -mr-1 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary/50 ${
                    neg
                      ? 'text-sky-700 dark:text-sky-300'
                      : pos
                        ? 'text-amber-700 dark:text-amber-300'
                        : 'text-muted-foreground'
                  }`}
                >
                  {neg ? (
                    <TrendingDown className="w-3 h-3 shrink-0" />
                  ) : pos ? (
                    <TrendingUp className="w-3 h-3 shrink-0" />
                  ) : null}
                  <span>{mover.deltaLabel}</span>
                </button>
              </TooltipTrigger>
              <TooltipContent side="left" className="font-mono text-[11px]">
                {mover.tooltipText}
              </TooltipContent>
            </Tooltip>
          </div>
          <div className="relative h-1.5 mt-1.5 rounded-full bg-muted overflow-hidden">
            <div className="absolute inset-y-0 left-1/2 w-px bg-border dark:bg-slate-600" />
            {mover.sharePct > 0 && (
              <div
                className={`absolute inset-y-0 rounded-full ${
                  neg ? 'bg-sky-500/80 dark:bg-sky-400/80' : 'bg-amber-500/80 dark:bg-amber-400/80'
                }`}
                style={neg ? { right: '50%', width: halfWidth } : { left: '50%', width: halfWidth }}
              />
            )}
          </div>
        </li>
      )
    })}
  </ul>
)

const Panel: React.FC<{ title: string; hint: string; right?: React.ReactNode; children: React.ReactNode }> = ({ title, hint, right, children }) => (
  <section className="bg-card border border-border rounded-xl p-4">
    <div className="mb-3 flex items-start justify-between gap-2">
      <div>
        <h3 className="text-sm font-semibold text-foreground">{title}</h3>
        <p className="text-xs text-muted-foreground">{hint}</p>
      </div>
      {right}
    </div>
    {children}
  </section>
)
