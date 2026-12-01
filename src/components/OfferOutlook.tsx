import React, { useMemo } from 'react'
import { ArrowRight, Repeat, TrendingDown, TrendingUp } from 'lucide-react'
import type { AssignmentChange, AuctionDynamics, AuctionSegment } from '../types/clustering'
import { TRAITS } from '../utils/featureFormat'
import { CHANGE_TYPES, addDays, featureLabel, segmentColor, segmentName, signed, yesterday } from '../utils/drift'
import { summarizeOfferCycles } from '../utils/segmentMovement'
import { PlotlyChart } from './PlotlyChart'

export const TRAIL_DAYS = 30
const CHART_MARGIN = { l: 48, r: 16, t: 16, b: 36 }

/** One offer over the last days: where its switch margin is heading, which segments it approaches, which features move it, segment path & cycles, and event history. */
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
  const cycleSummary = useMemo(
    () => summarizeOfferCycles(changes, currentSegmentId ?? latest?.segment ?? 0, startDay, endDay),
    [changes, currentSegmentId, latest?.segment, startDay, endDay],
  )

  const marginChart = useMemo(() => {
    const days = trail.map((row) => row.day)
    const eventDays = changes.filter((c) => c.type !== 'New' && days.includes(c.day))
    return {
      data: [
        {
          x: days,
          y: trail.map((row) => row.switchMargin),
          type: 'scatter',
          mode: 'lines+markers',
          name: 'Switch margin',
          line: { color: '#38bdf8', width: 2.5, shape: 'spline' },
          marker: { size: 4 },
          fill: 'tozeroy',
          fillcolor: 'rgba(56,189,248,0.08)',
          hovertemplate: '%{x}<br>margin %{y:.3f}<extra></extra>',
        },
        {
          x: eventDays.map((c) => c.day),
          y: eventDays.map((c) => trail.find((row) => row.day === c.day)?.switchMargin ?? 0),
          text: eventDays.map((c) => `${c.type}: ${c.fromSegment?.name ?? '—'} → ${c.toSegment.name ?? `#${c.toSegment.id}`}`),
          type: 'scatter',
          mode: 'markers',
          name: 'Events',
          marker: { size: 11, symbol: 'diamond', color: '#fbbf24', line: { color: '#0b1120', width: 1.5 } },
          hovertemplate: '%{x}<br>%{text}<extra></extra>',
        },
      ],
      layout: {
        margin: CHART_MARGIN,
        showlegend: false,
        yaxis: { title: { text: 'margin', font: { size: 11 } }, zerolinecolor: '#f43f5e', zerolinewidth: 2 },
        xaxis: { type: 'date', tickformat: '%b %d' },
      },
    }
  }, [trail, changes])

  const distanceChart = useMemo(() => {
    if (!latest) return { data: [], layout: {} }
    const nearest = [...latest.distances].sort((a, b) => a.distance - b.distance).slice(0, 4).map((d) => d.segmentId)
    return {
      data: nearest.map((segmentId) => ({
        x: trail.map((row) => row.day),
        y: trail.map((row) => row.distances.find((d) => d.segmentId === segmentId)?.distance ?? null),
        type: 'scatter',
        mode: 'lines',
        name: `${segmentName(segmentId, segments)}${segmentId === latest.segment ? ' (held)' : ''}`,
        line: { color: segmentColor(segmentId, segments), width: segmentId === latest.segment ? 3.5 : 1.8, dash: segmentId === latest.segment ? 'solid' : 'dot' },
        hovertemplate: '%{x}<br>distance %{y:.3f}<extra>%{fullData.name}</extra>',
      })),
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
    <div className="space-y-5">
      {latest && (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-slate-900/70 border border-slate-800 rounded-xl px-4 py-3">
            <Stat label="Switch margin" value={latest.switchMargin !== null ? latest.switchMargin.toFixed(3) : '—'} hint="distance to the runner-up minus distance to the held segment" />
            <Stat
              label="Margin per day"
              value={latest.switchMarginVelocity !== null ? signed(latest.switchMarginVelocity) : '—'}
              bad={latest.switchMarginVelocity !== null && latest.switchMarginVelocity < 0}
              hint="negative = closing in on another segment"
            />
            <Stat label="Acceleration" value={acceleration !== null ? signed(acceleration) : '—'} bad={acceleration !== null && acceleration < 0} hint="change of the daily margin move since the day before" />
            <Stat label="Runner-up" value={segmentName(latest.runnerUpSegment, segments)} hint="nearest other segment today" />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <Panel title="Switch margin" hint="Below the red line another segment is nearer. Diamonds mark recorded events.">
              <PlotlyChart data={marginChart.data} layout={marginChart.layout} className="w-full h-64" />
            </Panel>
            <Panel title="Distance to the nearest segments" hint="The held segment is the solid line; a dotted line crossing under it is a switch in the making.">
              <PlotlyChart data={distanceChart.data} layout={distanceChart.layout} className="w-full h-64" />
            </Panel>
          </div>
        </>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {latest && (
          <Panel title="What moved it" hint={`Largest trait moves on ${latest.day}, in scaled units.`}>
            {movers.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-500">No data the day before, so nothing to compare.</div>
            ) : (
              <ul className="space-y-2">
                {movers.map((mover) => (
                  <li key={mover.feature} className="text-xs">
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-slate-300 truncate" title={TRAITS[mover.feature]?.hint}>
                        {featureLabel(mover.feature)}
                      </span>
                      <span className={`font-mono flex items-center gap-1 ${mover.value < 0 ? 'text-sky-300' : 'text-amber-300'}`}>
                        {mover.value < 0 ? <TrendingDown className="w-3 h-3" /> : <TrendingUp className="w-3 h-3" />}
                        {signed(mover.value)}
                      </span>
                    </div>
                    <div className="h-1.5 mt-1 rounded-full bg-slate-800 overflow-hidden">
                      <div className={`h-full rounded-full ${mover.value < 0 ? 'bg-sky-500/70' : 'bg-amber-500/70'}`} style={{ width: `${mover.share}%` }} />
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        )}

        <Panel title="Segment path, cycles & history" hint={`Last ${TRAIL_DAYS} days (${startDay} to ${endDay}) plus full event history, newest first.`}>
          <div className="mb-4 rounded-lg border border-slate-800 bg-slate-950/50 p-3 flex flex-col gap-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                {cycleSummary.cycles > 0 ? (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded border bg-purple-950/70 text-purple-200 border-purple-700 font-semibold">
                    <Repeat className="size-3" />
                    {cycleSummary.cycles} {cycleSummary.cycles === 1 ? 'cycle' : 'cycles'}
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-slate-800 bg-slate-900 text-slate-400">
                    0 cycles
                  </span>
                )}
                <span className="font-mono text-slate-300">{cycleSummary.moves} {cycleSummary.moves === 1 ? 'move' : 'moves'}</span>
              </div>
              <span className="font-mono text-[11px] text-slate-400">
                Proposed / cancelled: {cycleSummary.proposals} / {cycleSummary.cancellations}
              </span>
            </div>

            <div
              className="relative h-5 rounded bg-slate-800 overflow-hidden"
              role="img"
              aria-label={`Segment path: ${cycleSummary.spans.map((span) => segmentName(span.segment, segments)).join(' then ')}`}
            >
              {cycleSummary.spans.map((span, index) => (
                <div
                  key={index}
                  className="absolute inset-y-0 border-r border-slate-950/70"
                  style={{ left: `${span.left}%`, width: `${span.width}%`, backgroundColor: segmentColor(span.segment, segments) }}
                  title={`${segmentName(span.segment, segments)} · ${span.from} to ${span.to}`}
                />
              ))}
              {cycleSummary.ticks.map((tick, index) => (
                <div
                  key={`tick-${index}`}
                  className={`absolute -inset-y-0.5 w-0.5 ${tick.type === 'Cancelled' ? 'bg-slate-300' : 'bg-amber-300'}`}
                  style={{ left: `${tick.left}%` }}
                  title={`${CHANGE_TYPES[tick.type].label} · ${tick.day}`}
                />
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-500 font-mono">
              <span>{startDay}</span>
              <span className="font-sans">
                <span className="inline-block w-0.5 h-2.5 bg-amber-300 align-middle mr-1" />proposed / restarted{' '}
                <span className="inline-block w-0.5 h-2.5 bg-slate-300 align-middle ml-2 mr-1" />cancelled
              </span>
              <span>{endDay}</span>
            </div>
          </div>

          {changes.length === 0 ? (
            <div className="py-6 text-center text-xs text-slate-500">No recorded events yet.</div>
          ) : (
            <ol className="space-y-2 max-h-60 overflow-y-auto pr-1 [scrollbar-color:#334155_transparent] [scrollbar-width:thin]">
              {changes.map((change) => (
                <li key={change.id} className="flex items-center gap-2 text-xs">
                  <span className="font-mono text-slate-500 w-20 shrink-0">{change.day}</span>
                  <span className={`px-1.5 py-0.5 rounded border text-[11px] font-medium w-20 text-center shrink-0 ${CHANGE_TYPES[change.type].className}`} title={CHANGE_TYPES[change.type].hint}>
                    {CHANGE_TYPES[change.type].label}
                  </span>
                  <span className="text-slate-400 truncate">
                    {change.fromSegment ? segmentName(change.fromSegment.id, segments) : 'start'}
                    <ArrowRight className="w-3 h-3 inline mx-1 text-slate-600" />
                    <span className="text-slate-200">{segmentName(change.toSegment.id, segments)}</span>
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

const Stat: React.FC<{ label: string; value: string; hint: string; bad?: boolean }> = ({ label, value, hint, bad }) => (
  <div title={hint}>
    <div className="text-[11px] uppercase tracking-wider text-slate-500">{label}</div>
    <div className={`text-sm font-semibold font-mono truncate ${bad ? 'text-rose-300' : 'text-slate-100'}`}>{value}</div>
  </div>
)

const Panel: React.FC<{ title: string; hint: string; children: React.ReactNode }> = ({ title, hint, children }) => (
  <section className="bg-slate-900 border border-slate-800 rounded-xl p-4">
    <h3 className="text-sm font-semibold text-slate-200">{title}</h3>
    <p className="text-[11px] text-slate-500 mb-3">{hint}</p>
    {children}
  </section>
)
