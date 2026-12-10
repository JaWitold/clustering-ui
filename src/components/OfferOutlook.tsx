import React, { useMemo, useState } from 'react'
import { ArrowRight, CheckCircle2, ChevronDown, ChevronUp, Repeat, TrendingDown, TrendingUp } from 'lucide-react'
import type { AssignmentChange, AuctionDynamics, AuctionSegment, FeatureVectorRow, ScalerStat } from '../types/clustering'
import { CHANGE_TYPES, addDays, segmentColor, segmentName, yesterday } from '../utils/drift'
import { MAX_OFFER_SHIFTS, buildOfferFeatureShifts, type OfferFeatureShift } from '../utils/offerFeatureShifts'
import { summarizeOfferCycles } from '../utils/segmentMovement'
import { PlotlyChart } from './PlotlyChart'
import { useTheme } from './theme-provider'
import { Badge, SegmentChip, SegmentedControl } from './ui'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from './ui/collapsible'
import { Tooltip, TooltipContent, TooltipTrigger } from './ui/tooltip'

export const TRAIL_DAYS = 30

/** Date axis ticking whole days from the first one, at most ~5 labels: `nticks` alone ticks every 12 h on short windows and repeats dates. */
const dayAxis = (days: string[]) => ({
  type: 'date' as const,
  tickformat: '%Y-%m-%d',
  tick0: days[0],
  dtick: 86_400_000 * Math.max(1, Math.ceil((days.length - 1) / 4)),
})
const CHART_MARGIN = { l: 44, r: 12, t: 12, b: 32 }
const INITIAL_HISTORY_LIMIT = 5

export const EventMark: React.FC<{ type: string }> = ({ type }) =>
  type === 'Switched' || type === 'Promoted' ? (
    <span aria-hidden className="size-2.5 shrink-0 rounded-full bg-purple-600 dark:bg-purple-400" />
  ) : type === 'Cancelled' ? (
    <span aria-hidden className="w-2.5 shrink-0 text-center text-[11px] leading-none font-bold text-slate-400">
      ✕
    </span>
  ) : type === 'New' ? (
    <span aria-hidden className="size-2.5 shrink-0 rounded-full border border-slate-400" />
  ) : (
    <span aria-hidden className="mx-px size-2 shrink-0 rotate-45 border-2 border-amber-600 bg-card dark:border-amber-400" />
  )

/** Last 30 days: single switched trajectory chart (margin or distances), top 5 feature shifts, and segment history. */
export const OfferOutlook: React.FC<{
  trail: AuctionDynamics[]
  changes: AssignmentChange[]
  segments: AuctionSegment[]
  currentSegmentId?: number
  asOfDay?: string
  vectors?: FeatureVectorRow[]
  scalerStats?: Record<string, ScalerStat>
}> = ({ trail, changes: allChanges, segments, currentSegmentId, asOfDay, vectors, scalerStats }) => {
  const { resolvedTheme } = useTheme()
  const isDark = resolvedTheme === 'dark'
  const [chartMode, setChartMode] = useState<'margin' | 'distances'>('margin')
  const [expandedForChanges, setExpandedForChanges] = useState<AssignmentChange[] | null>(null)
  const [expandedMinorDay, setExpandedMinorDay] = useState<string | null>(null)
  const latest = trail.length > 0 ? trail[trail.length - 1] : null
  const endDay = latest?.day ?? asOfDay ?? yesterday()
  const startDay = addDays(endDay, -(TRAIL_DAYS - 1))
  // Only the window the history subtitle names: changes after the data day are not "as of" it.
  const changes = useMemo(() => allChanges.filter((c) => c.day >= startDay && c.day <= endDay), [allChanges, startDay, endDay])
  const showAllHistory = expandedForChanges === changes
  const visibleChanges = showAllHistory ? changes : changes.slice(0, INITIAL_HISTORY_LIMIT)
  const canExpandHistory = changes.length > INITIAL_HISTORY_LIMIT
  const heldSegmentId = currentSegmentId ?? latest?.segment ?? 0

  const cycleSummary = useMemo(() => summarizeOfferCycles(changes, heldSegmentId, startDay, endDay), [changes, heldSegmentId, startDay, endDay])

  const marginChart = useMemo(() => {
    const days = trail.map((row) => row.day)
    const eventRows = changes.filter((c) => c.type !== 'New' && days.includes(c.day))
    const moves = eventRows.filter((c) => c.type === 'Switched' || c.type === 'Promoted')
    const proposals = eventRows.filter((c) => c.type === 'Proposed' || c.type === 'Restarted')
    const cancellations = eventRows.filter((c) => c.type === 'Cancelled')
    const marginOn = (c: AssignmentChange) => trail.find((row) => row.day === c.day)?.switchMargin ?? 0
    const label = (c: AssignmentChange) => `${c.type}: ${c.fromSegment?.name ?? '—'} → ${c.toSegment.name ?? `#${c.toSegment.id}`}`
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
          line: {
            color: isDark ? '#cbd5e1' : '#64748b',
            width: 2,
            shape: 'spline',
          },
          fill: 'tozeroy',
          fillcolor: isDark ? 'rgba(148,163,184,0.06)' : 'rgba(100,116,139,0.08)',
          hovertemplate: '%{x}<br>margin %{y:.3f}<extra></extra>',
        },
        {
          x: cancellations.map((c) => c.day),
          y: cancellations.map(marginOn),
          text: cancellations.map(label),
          type: 'scatter',
          mode: 'markers',
          name: 'Cancelled',
          marker: { size: 9, symbol: 'x-thin', line: { color: '#94a3b8', width: 2 } },
          hovertemplate: '%{x}<br>%{text}<extra></extra>',
        },
        {
          x: proposals.map((c) => c.day),
          y: proposals.map(marginOn),
          text: proposals.map(label),
          type: 'scatter',
          mode: 'markers',
          name: 'Proposed',
          marker: {
            size: 9,
            symbol: 'diamond',
            color: isDark ? '#0f172a' : '#ffffff',
            line: { color: isDark ? '#fbbf24' : '#d97706', width: 2 },
          },
          hovertemplate: '%{x}<br>%{text}<extra></extra>',
        },
        {
          x: moves.map((c) => c.day),
          y: moves.map((c) => trail.find((row) => row.day === c.day)?.switchMargin ?? 0),
          text: moves.map((c) => `${c.type}: ${c.fromSegment?.name ?? '—'} → ${c.toSegment.name ?? `#${c.toSegment.id}`}`),
          type: 'scatter',
          mode: 'markers',
          name: 'Switched',
          marker: {
            size: 11,
            symbol: 'circle',
            color: isDark ? '#c084fc' : '#9333ea',
            line: { color: isDark ? '#f8fafc' : '#ffffff', width: 1.5 },
          },
          hovertemplate: '%{x}<br>%{text}<extra></extra>',
        },
      ],
      cancelled: cancellations.length,
      layout: {
        margin: CHART_MARGIN,
        showlegend: false,
        yaxis: {
          title: { text: 'margin', font: { size: 11 } },
          zeroline: false,
          range: [minY - span * 0.1, Math.max(0.15, maxY + span * 0.12)],
        },
        xaxis: dayAxis(days),
        shapes: [
          {
            type: 'line',
            xref: 'paper',
            x0: 0,
            x1: 1,
            yref: 'y',
            y0: 0,
            y1: 0,
            line: {
              color: 'rgba(251, 113, 133, 0.7)',
              width: 1.4,
              dash: 'dot',
            },
          },
        ],
      },
    }
  }, [trail, changes, isDark])

  const distanceChart = useMemo(() => {
    if (!latest) return { data: [], layout: {} }
    const nearest = [...latest.distances]
      .sort((a, b) => a.distance - b.distance)
      .slice(0, 4)
      .map((d) => d.segmentId)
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
            ? {
                color: isDark ? '#f8fafc' : '#0f172a',
                width: 2.5,
                dash: 'solid',
              }
            : isChallenger
              ? {
                  color: isDark ? '#c084fc' : '#9333ea',
                  width: 2,
                  dash: 'dash',
                }
              : { color: '#64748b', width: 1.2, dash: 'dot' },
          opacity: isHeld || isChallenger ? 1 : 0.45,
          hovertemplate: '%{x}<br>distance %{y:.3f}<extra>%{fullData.name}</extra>',
        }
      }),
      layout: {
        margin: CHART_MARGIN,
        legend: { orientation: 'h', y: -0.28, x: 0, font: { size: 10 } },
        yaxis: {
          title: { text: 'distance to centre', font: { size: 11 } },
          automargin: true,
        },
        xaxis: { ...dayAxis(trail.map((row) => row.day)), automargin: true },
      },
    }
  }, [trail, latest, segments, isDark])

  const shiftSummary = useMemo(() => {
    const latestVector = latest ? (vectors?.find((v) => v.day === latest.day) ?? vectors?.[vectors.length - 1]) : undefined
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
                Trajectory · {trail[0].day} – {latest.day}
              </h3>
              {chartMode === 'margin' ? (
                <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted-foreground" aria-label="Legend">
                  <span className="inline-flex items-center gap-1.5">
                    <EventMark type="Switched" /> Switched
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <EventMark type="Proposed" /> Proposed
                  </span>
                  {marginChart.cancelled > 0 && (
                    <span className="inline-flex items-center gap-1.5">
                      <EventMark type="Cancelled" /> Cancelled
                    </span>
                  )}
                  <span className="inline-flex items-center gap-1.5">
                    <span aria-hidden className="w-4 border-t-2 border-dotted border-rose-400" /> switches below 0
                  </span>
                </div>
              ) : (
                <p className="text-[11px] text-muted-foreground">Held segment is solid; runner-up is dashed purple; others are muted.</p>
              )}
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

      {latest &&
        (shiftSummary.totalFeatures === 0 ? (
          <p className="bg-card border border-border rounded-xl px-4 py-3 text-xs text-muted-foreground">No prior day recorded to compare feature shifts.</p>
        ) : shiftSummary.isQuietDay ? (
          <Collapsible
            open={showMinorShifts}
            onOpenChange={(isOpen) => setExpandedMinorDay(isOpen ? latest.day : null)}
            className="bg-card border border-border rounded-xl px-4 py-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <CheckCircle2 className="size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                <span className="font-medium text-foreground">
                  No material feature shifts on <span className="font-mono">{latest.day}</span>
                </span>
                <span className="text-muted-foreground">· all {shiftSummary.totalFeatures} features within daily noise</span>
              </span>
              <CollapsibleTrigger asChild>
                <button type="button" className="inline-flex items-center gap-1 font-medium text-muted-foreground hover:text-foreground">
                  {showMinorShifts ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
                  <span>{showMinorShifts ? 'Hide minor shifts' : `Show minor shifts (${shiftSummary.movers.length})`}</span>
                </button>
              </CollapsibleTrigger>
            </div>
            <CollapsibleContent className="pt-3">
              <ShiftList movers={shiftSummary.movers} />
            </CollapsibleContent>
          </Collapsible>
        ) : (
          <Panel title="Biggest feature shifts" hint={`Top ${MAX_OFFER_SHIFTS} feature changes on ${latest.day}.`}>
            <ShiftList movers={shiftSummary.movers} />
          </Panel>
        ))}

      <Panel
        title="Segment history"
        hint={`${TRAIL_DAYS} days · ${startDay} – ${endDay}`}
        right={
          hasCycles ? (
            <Badge variant="accent">
              <Repeat className="size-3" />
              {cycleSummary.cycles} {cycleSummary.cycles === 1 ? 'cycle' : 'cycles'} · {cycleSummary.moves} moves
            </Badge>
          ) : changes.length > 0 ? (
            <span className="font-mono text-[11px] text-muted-foreground tabular-nums shrink-0">
              {changes.length} {changes.length === 1 ? 'event' : 'events'}
            </span>
          ) : undefined
        }
      >
        {hasCycles && (
          <div
            className="mb-4 relative h-3 rounded bg-muted overflow-hidden"
            role="img"
            aria-label={`Segment path: ${cycleSummary.spans.map((span) => segmentName(span.segment, segments)).join(' then ')}`}
          >
            {cycleSummary.spans.map((span, index) => (
              <div
                key={index}
                className="absolute inset-y-0 border-r border-background/80"
                style={{ left: `${span.left}%`, width: `${span.width}%`, backgroundColor: segmentColor(span.segment, segments) }}
                title={`${segmentName(span.segment, segments)} · ${span.from} to ${span.to}`}
              />
            ))}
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
                    <span className="inline-flex items-center gap-1.5 w-24 shrink-0 text-foreground/90 font-medium" title={CHANGE_TYPES[change.type].hint}>
                      <EventMark type={change.type} />
                      <span>{CHANGE_TYPES[change.type].label}</span>
                    </span>
                  </div>
                  <span className="inline-flex flex-wrap items-center gap-1.5 leading-snug">
                    {change.fromSegment ? (
                      <>
                        <SegmentChip id={change.fromSegment.id} segments={segments} />
                        <ArrowRight className="w-3 h-3 text-muted-foreground" />
                      </>
                    ) : null}
                    <SegmentChip id={change.toSegment.id} segments={segments} />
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
  )
}

const ShiftList: React.FC<{ movers: OfferFeatureShift[] }> = ({ movers }) => (
  <ul className="grid gap-x-8 gap-y-3 sm:grid-cols-2">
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
                    neg ? 'text-sky-700 dark:text-sky-300' : pos ? 'text-amber-700 dark:text-amber-300' : 'text-muted-foreground'
                  }`}
                >
                  {neg ? <TrendingDown className="w-3 h-3 shrink-0" /> : pos ? <TrendingUp className="w-3 h-3 shrink-0" /> : null}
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
                className={`absolute inset-y-0 rounded-full ${neg ? 'bg-sky-500/80 dark:bg-sky-400/80' : pos ? 'bg-amber-500/80 dark:bg-amber-400/80' : 'bg-muted-foreground/50'}`}
                style={neg || (!pos && mover.iqrDelta < 0) ? { right: '50%', width: halfWidth } : { left: '50%', width: halfWidth }}
              />
            )}
          </div>
        </li>
      )
    })}
  </ul>
)

const Panel: React.FC<{
  title: string
  hint: string
  right?: React.ReactNode
  children: React.ReactNode
}> = ({ title, hint, right, children }) => (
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
