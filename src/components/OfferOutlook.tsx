import React, { useMemo } from 'react'
import { ArrowRight, Repeat, TrendingDown, TrendingUp } from 'lucide-react'
import type { AssignmentChange, AuctionDynamics, AuctionSegment } from '../types/clustering'
import { TRAITS } from '../utils/featureFormat'
import { CHANGE_TYPES, addDays, featureLabel, segmentName, signed, yesterday } from '../utils/drift'
import { summarizeOfferCycles } from '../utils/segmentMovement'
import { PlotlyChart } from './PlotlyChart'
import { Badge } from './ui'

export const TRAIL_DAYS = 30
const CHART_MARGIN = { l: 48, r: 16, t: 16, b: 36 }

const EVENT_DOT: Record<string, string> = {
  Switched: 'bg-purple-400',
  Promoted: 'bg-purple-400',
  Proposed: 'bg-amber-400',
  Restarted: 'bg-amber-400',
  Cancelled: 'bg-slate-400',
  New: 'bg-slate-500',
}

/** One offer over the last 30 days: switch margin, restrained distances, neutral trait movers, segment path, and dot timeline. */
export const OfferOutlook: React.FC<{
  trail: AuctionDynamics[]
  changes: AssignmentChange[]
  segments: AuctionSegment[]
  currentSegmentId?: number
  asOfDay?: string
}> = ({ trail, changes, segments, currentSegmentId, asOfDay }) => {
  const latest = trail.length > 0 ? trail[trail.length - 1] : null
  const previous = trail.length > 1 ? trail[trail.length - 2] : null
  const acceleration =
    latest?.switchMarginVelocity != null && previous?.switchMarginVelocity != null ? latest.switchMarginVelocity - previous.switchMarginVelocity : null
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

    return {
      data: [
        {
          x: days,
          y: trail.map((row) => row.switchMargin),
          type: 'scatter',
          mode: 'lines',
          name: 'Switch margin',
          line: { color: '#cbd5e1', width: 2, shape: 'spline' },
          fill: 'tozeroy',
          fillcolor: 'rgba(148,163,184,0.06)',
          hovertemplate: '%{x}<br>margin %{y:.3f}<extra></extra>',
        },
        {
          x: signals.map((c) => c.day),
          y: signals.map((c) => trail.find((row) => row.day === c.day)?.switchMargin ?? 0),
          text: signals.map((c) => `${c.type}: ${c.fromSegment?.name ?? '—'} → ${c.toSegment.name ?? `#${c.toSegment.id}`}`),
          type: 'scatter',
          mode: 'markers',
          name: 'Proposed / cancelled',
          marker: { size: 7, symbol: 'diamond-open', color: '#94a3b8', line: { color: '#94a3b8', width: 1.5 } },
          hovertemplate: '%{x}<br>%{text}<extra></extra>',
        },
        {
          x: moves.map((c) => c.day),
          y: moves.map((c) => trail.find((row) => row.day === c.day)?.switchMargin ?? 0),
          text: moves.map((c) => `${c.type}: ${c.fromSegment?.name ?? '—'} → ${c.toSegment.name ?? `#${c.toSegment.id}`}`),
          type: 'scatter',
          mode: 'markers',
          name: 'Switched',
          marker: { size: 9, symbol: 'circle', color: '#c084fc', line: { color: '#0f172a', width: 1.5 } },
          hovertemplate: '%{x}<br>%{text}<extra></extra>',
        },
      ],
      layout: {
        margin: CHART_MARGIN,
        showlegend: false,
        yaxis: { title: { text: 'margin', font: { size: 11 } }, zeroline: false },
        xaxis: { type: 'date', tickformat: '%b %d' },
        shapes: [
          {
            type: 'line',
            xref: 'paper',
            x0: 0,
            x1: 1,
            yref: 'y',
            y0: 0,
            y1: 0,
            line: { color: 'rgba(251, 113, 133, 0.55)', width: 1.2, dash: 'dot' },
          },
        ],
      },
    }
  }, [trail, changes])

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
          name: `${segmentName(segmentId, segments)}${isHeld ? ' (held)' : isChallenger ? ' (nearest rival)' : ''}`,
          line: isHeld
            ? { color: '#f8fafc', width: 2.5, dash: 'solid' }
            : isChallenger
              ? { color: '#c084fc', width: 2, dash: 'dash' }
              : { color: '#64748b', width: 1.2, dash: 'dot' },
          opacity: isHeld || isChallenger ? 1 : 0.45,
          hovertemplate: '%{x}<br>distance %{y:.3f}<extra>%{fullData.name}</extra>',
        }
      }),
      layout: {
        margin: CHART_MARGIN,
        legend: { orientation: 'h', y: -0.25, font: { size: 10 } },
        yaxis: { title: { text: 'distance to segment centre', font: { size: 11 } } },
        xaxis: { type: 'date', tickformat: '%b %d' },
      },
    }
  }, [trail, latest, segments])

  const movers = useMemo(() => {
    const top = [...(latest?.velocity ?? [])].sort((a, b) => Math.abs(b.value) - Math.abs(a.value)).slice(0, 8)
    const max = Math.max(...top.map((v) => Math.abs(v.value)), 1e-9)
    return top.map((v) => ({ ...v, share: (Math.abs(v.value) / max) * 100 }))
  }, [latest])

  return (
    <div className="space-y-4">
      {latest && (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-card/70 border border-border rounded-xl px-4 py-2.5">
            <Stat
              label="Switch margin"
              value={latest.switchMargin !== null ? latest.switchMargin.toFixed(3) : '—'}
              warn={latest.switchMargin !== null && latest.switchMargin < 0}
              hint="distance to the runner-up minus distance to the held segment"
            />
            <Stat
              label="Margin per day"
              value={latest.switchMarginVelocity !== null ? signed(latest.switchMarginVelocity) : '—'}
              warn={latest.switchMarginVelocity !== null && latest.switchMarginVelocity < 0}
              hint="negative = closing in on another segment"
            />
            <Stat
              label="Acceleration"
              value={acceleration !== null ? signed(acceleration) : '—'}
              hint="change of the daily margin move since the day before"
            />
            <Stat label="Runner-up" value={segmentName(latest.runnerUpSegment, segments)} hint="nearest other segment today" />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Panel title="Switch margin" hint="Below the dashed line another segment is nearer. Purple dots mark switches; hollow diamonds mark proposals.">
              <PlotlyChart data={marginChart.data} layout={marginChart.layout} className="w-full h-64" />
            </Panel>
            <Panel title="Distance to nearest segments" hint="Held segment is solid white; nearest challenger is dashed purple; others are muted.">
              <PlotlyChart data={distanceChart.data} layout={distanceChart.layout} className="w-full h-64" />
            </Panel>
          </div>
        </>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {latest && (
          <Panel title="What moved it" hint={`Largest trait shifts on ${latest.day}, in scaled units.`}>
            {movers.length === 0 ? (
              <div className="py-8 text-center text-xs text-muted-foreground">No prior day recorded for comparison.</div>
            ) : (
              <ul className="space-y-2.5">
                {movers.map((mover) => (
                  <li key={mover.feature} className="text-xs">
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-foreground/90 truncate" title={TRAITS[mover.feature]?.hint}>
                        {featureLabel(mover.feature)}
                      </span>
                      <span className="font-mono text-muted-foreground flex items-center gap-1 tabular-nums">
                        {mover.value < 0 ? <TrendingDown className="w-3 h-3" /> : <TrendingUp className="w-3 h-3" />}
                        <span className="text-foreground">{signed(mover.value)}</span>
                      </span>
                    </div>
                    <div className="h-1.5 mt-1 rounded-full bg-slate-800/80 overflow-hidden">
                      <div className="h-full rounded-full bg-slate-500/75" style={{ width: `${mover.share}%` }} />
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        )}

        <Panel title="Segment path, cycles & history" hint={`Last ${TRAIL_DAYS} days (${startDay} to ${endDay}) and event log, newest first.`}>
          <div className="mb-4 rounded-lg border border-border bg-background/60 p-3 flex flex-col gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                {cycleSummary.cycles > 0 ? (
                  <Badge variant="accent">
                    <Repeat className="size-3" />
                    {cycleSummary.cycles} {cycleSummary.cycles === 1 ? 'cycle' : 'cycles'}
                  </Badge>
                ) : (
                  <Badge variant="neutral">0 cycles</Badge>
                )}
                <span className="font-mono text-foreground">{cycleSummary.moves} {cycleSummary.moves === 1 ? 'move' : 'moves'}</span>
              </div>
              <span className="font-mono text-[11px] text-muted-foreground">
                Proposed / cancelled: {cycleSummary.proposals} / {cycleSummary.cancellations}
              </span>
            </div>

            <div
              className="relative h-4 rounded bg-slate-800/70 overflow-hidden"
              role="img"
              aria-label={`Segment path: ${cycleSummary.spans.map((span) => segmentName(span.segment, segments)).join(' then ')}`}
            >
              {cycleSummary.spans.map((span, index) => {
                const isHeld = span.segment === heldSegmentId
                return (
                  <div
                    key={index}
                    className="absolute inset-y-0 border-r border-slate-950/80"
                    style={{
                      left: `${span.left}%`,
                      width: `${span.width}%`,
                      backgroundColor: isHeld ? '#334155' : 'rgba(168, 85, 247, 0.5)',
                    }}
                    title={`${segmentName(span.segment, segments)} · ${span.from} to ${span.to}`}
                  />
                )
              })}
              {cycleSummary.ticks.map((tick, index) => (
                <div
                  key={`tick-${index}`}
                  className={`absolute inset-y-0 w-px ${tick.type === 'Cancelled' ? 'bg-slate-300/70' : 'bg-amber-300/80'}`}
                  style={{ left: `${tick.left}%` }}
                  title={`${CHANGE_TYPES[tick.type].label} · ${tick.day}`}
                />
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-muted-foreground font-mono">
              <span>{startDay}</span>
              <span className="font-sans">slate = held · purple = other segment · ticks = proposals</span>
              <span>{endDay}</span>
            </div>
          </div>

          {changes.length === 0 ? (
            <div className="py-6 text-center text-xs text-muted-foreground">No recorded events yet.</div>
          ) : (
            <ol className="divide-y divide-border/50 max-h-60 overflow-y-auto pr-1 [scrollbar-color:#334155_transparent] [scrollbar-width:thin]">
              {changes.map((change) => (
                <li key={change.id} className="py-1.5 flex items-center gap-2.5 text-xs">
                  <span className="font-mono text-muted-foreground w-20 shrink-0">{change.day}</span>
                  <span className="inline-flex items-center gap-1.5 w-20 shrink-0 text-foreground/90 font-medium" title={CHANGE_TYPES[change.type].hint}>
                    <span className={`size-1.5 rounded-full shrink-0 ${EVENT_DOT[change.type] ?? 'bg-slate-400'}`} />
                    <span>{CHANGE_TYPES[change.type].label}</span>
                  </span>
                  <span className="text-muted-foreground truncate">
                    {change.fromSegment ? (
                      <>
                        {segmentName(change.fromSegment.id, segments)}
                        <ArrowRight className="w-3 h-3 inline mx-1 text-slate-600" />
                      </>
                    ) : null}
                    <span className="text-foreground">{segmentName(change.toSegment.id, segments)}</span>
                  </span>
                </li>
              ))}
            </ol>
          )}
        </Panel>
      </div>
    </div>
  )
}

const Stat: React.FC<{ label: string; value: string; hint: string; warn?: boolean }> = ({ label, value, hint, warn }) => (
  <div title={hint}>
    <div className="text-[11px] uppercase tracking-wider text-muted-foreground">{label}</div>
    <div className={`text-sm font-semibold font-mono truncate ${warn ? 'text-destructive' : 'text-foreground'}`}>{value}</div>
  </div>
)

const Panel: React.FC<{ title: string; hint: string; children: React.ReactNode }> = ({ title, hint, children }) => (
  <section className="bg-card border border-border rounded-xl p-4">
    <h3 className="text-sm font-semibold text-foreground">{title}</h3>
    <p className="text-[11px] text-muted-foreground mb-3">{hint}</p>
    {children}
  </section>
)
