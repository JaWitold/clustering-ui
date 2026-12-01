import React, { useEffect, useMemo, useState } from 'react'
import { ArrowRight, Radar, Repeat, TrendingDown, TrendingUp } from 'lucide-react'
import type { AssignmentChange, AssignmentChangeType, AssignmentDrift, AuctionDynamics, AuctionSegment, SegmentTransition } from '../types/clustering'
import { api } from '../api/client'
import { href, navigate, useRoute } from '../router'
import { CHANGE_TYPES, addDays, errorMessage, segmentColor, segmentName, signed, urgencyClass, yesterday } from '../utils/drift'
import { PlotlyChart } from './PlotlyChart'
import { EmptyRow, ErrorBox, INPUT, OfferCell, SegmentChip, SegmentSelect, TableCard, Tile, Toolbar } from './ui'

const PER_PAGE = 20

const FORECAST_SORTS = [
  { value: 'daysToSwitch', label: 'Soonest switch' },
  { value: 'switchMargin', label: 'Smallest margin' },
  { value: 'switchMarginVelocity', label: 'Margin shrinking fastest' },
  { value: '-speed', label: 'Moving fastest' },
  { value: 'productName', label: 'Product name A–Z' },
]

/** Segment movement: upcoming switch forecast and cycle tracking. */
export const MovementView: React.FC<{ tab: 'upcoming' | 'cycles' }> = ({ tab }) => {
  const { query } = useRoute()
  const [segments, setSegments] = useState<AuctionSegment[]>([])

  const defaultDay = yesterday()
  const day = query.day || defaultDay
  const to = query.to || defaultDay
  const from = query.from || addDays(to, -29)

  useEffect(() => {
    api.listAllSegments().then(setSegments).catch(console.error)
  }, [])

  const updateQuery = (nextPath: string[], nextQuery: Record<string, string | number | null | undefined>, replace = true) => {
    navigate(href(nextPath, nextQuery), replace)
  }

  const setPreset = (days: number) => {
    const end = yesterday()
    const start = addDays(end, -(days - 1))
    updateQuery(['movement', 'cycles'], { from: start, to: end })
  }

  const span = Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1

  return (
    <div className="flex flex-col gap-6">
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-xl flex flex-col gap-5">
        <div className="flex flex-col xl:flex-row xl:items-end justify-between gap-4">
          <div>
            <h1 className="text-xl font-bold text-slate-100 flex items-center gap-2">
              <TrendingUp className="size-5 text-purple-400" />
              <span>Movement</span>
            </h1>
            <p className="text-xs text-slate-400 mt-1 max-w-2xl">
              Which offers are about to switch segments and which keep cycling back and forth. Click any row for the full offer page.
            </p>
          </div>

          {tab === 'upcoming' ? (
            <div className="flex flex-wrap items-center gap-2">
              <label className="text-[11px] uppercase tracking-wider text-slate-500" htmlFor="movement-day">
                Day
              </label>
              <input
                id="movement-day"
                type="date"
                value={day}
                max={defaultDay}
                onChange={(e) => e.target.value && updateQuery(['movement'], { day: e.target.value === defaultDay ? undefined : e.target.value })}
                className={INPUT}
              />
              <button
                onClick={() => updateQuery(['movement'], {})}
                className="px-2.5 py-1.5 rounded-lg text-xs text-slate-300 bg-slate-800 hover:bg-slate-700"
              >
                Yesterday
              </button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              {[7, 14, 30].map((days) => (
                <button
                  key={days}
                  onClick={() => setPreset(days)}
                  className={`px-2.5 py-1.5 rounded-lg text-xs border ${
                    span === days && to === defaultDay
                      ? 'bg-purple-600/20 text-purple-200 border-purple-500/40'
                      : 'text-slate-300 bg-slate-800 border-transparent hover:bg-slate-700'
                  }`}
                >
                  {days} days
                </button>
              ))}
              <input
                type="date"
                aria-label="First day"
                value={from}
                max={to}
                onChange={(e) => e.target.value && updateQuery(['movement', 'cycles'], { from: e.target.value, to })}
                className={INPUT}
              />
              <span className="text-slate-600 text-xs">to</span>
              <input
                type="date"
                aria-label="Last day"
                value={to}
                min={from}
                max={defaultDay}
                onChange={(e) => e.target.value && updateQuery(['movement', 'cycles'], { from, to: e.target.value })}
                className={INPUT}
              />
            </div>
          )}
        </div>

        <div className="flex flex-wrap border-b border-slate-800 gap-2" role="tablist" aria-label="Movement views">
          <a
            href={href(['movement'])}
            role="tab"
            aria-selected={tab === 'upcoming'}
            className={`inline-flex items-center gap-2 px-3 py-2 text-sm font-medium border-b-2 transition-colors ${
              tab === 'upcoming' ? 'border-purple-500 text-slate-100' : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <Radar className="size-4" />
            <span>Upcoming</span>
          </a>
          <a
            href={href(['movement', 'cycles'], { from: query.from, to: query.to })}
            role="tab"
            aria-selected={tab === 'cycles'}
            className={`inline-flex items-center gap-2 px-3 py-2 text-sm font-medium border-b-2 transition-colors ${
              tab === 'cycles' ? 'border-purple-500 text-slate-100' : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <Repeat className="size-4" />
            <span>Cycles</span>
          </a>
        </div>
      </div>

      {tab === 'upcoming' ? (
        <UpcomingSection day={day} segments={segments} />
      ) : (
        <BouncingSection key={`cycles-${from}|${to}`} from={from} to={to} segments={segments} />
      )}
    </div>
  )
}

// ---------------- Upcoming (Forecast) ----------------

const UpcomingSection: React.FC<{ day: string; segments: AuctionSegment[] }> = ({ day, segments }) => {
  const [rows, setRows] = useState<AuctionDynamics[]>([])
  const [soon, setSoon] = useState<AuctionDynamics[]>([])
  const [totalCount, setTotalCount] = useState<number>()
  const [totalPages, setTotalPages] = useState<number>()
  const [sort, setSort] = useState('daysToSwitch')
  const [segment, setSegment] = useState('')
  const [search, setSearch] = useState('')
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(0)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [reload, setReload] = useState(0)

  useEffect(() => {
    let cancelled = false
    Promise.resolve()
      .then(() => {
        if (!cancelled) {
          setLoading(true)
          setError(null)
        }
        return api.listAuctionDynamics({ day, sort, search: query || undefined, segment: segment ? Number(segment) : undefined, page, 'per-page': PER_PAGE })
      })
      .then((res) => {
        if (cancelled) return
        setRows(res.dynamics)
        setTotalCount(res.totalCount)
        setTotalPages(res.totalPages)
      })
      .catch((err) => !cancelled && setError(errorMessage(err)))
      .finally(() => !cancelled && setLoading(false))

    return () => {
      cancelled = true
    }
  }, [day, sort, segment, query, page, reload])

  useEffect(() => {
    let cancelled = false
    api
      .listAuctionDynamics({ day, sort: 'daysToSwitch', 'per-page': 100 })
      .then((res) => !cancelled && setSoon(res.dynamics.filter((row) => row.daysToSwitch !== null)))
      .catch(() => !cancelled && setSoon([]))

    return () => {
      cancelled = true
    }
  }, [day, reload])

  const capped = soon.length === 100
  const bucket = (min: number, max: number) => soon.filter((row) => row.daysToSwitch! >= min && row.daysToSwitch! <= max).length
  const maxMargin = Math.max(...rows.map((row) => Math.abs(row.switchMargin ?? 0)), 1e-9)

  return (
    <div className="flex flex-col gap-6">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Tile label="Switching tomorrow" value={bucket(1, 1)} capped={capped} tone="rose" hint="forecast or already nearer another segment" />
        <Tile label="In 2–3 days" value={bucket(2, 3)} capped={capped} tone="amber" hint="at the pace of the last day" />
        <Tile label="In 4–7 days" value={bucket(4, 99)} capped={capped} tone="sky" hint="inside the forecast horizon" />
        <Tile label="Offers on the day" value={totalCount ?? 0} tone="slate" hint={segment || query ? 'matching the filters' : `with a vector on ${day}`} />
      </div>

      <Toolbar
        search={search}
        placeholder="Product name, offer or product ID…"
        onSearch={setSearch}
        onSubmit={() => {
          setPage(0)
          setQuery(search.trim())
        }}
        loading={loading}
        onRefresh={() => setReload((n) => n + 1)}
      >
        <SegmentSelect value={segment} segments={segments} label="All segments" onChange={(value) => (setSegment(value), setPage(0))} />
        <select value={sort} onChange={(e) => (setSort(e.target.value), setPage(0))} aria-label="Sort forecast" className={INPUT}>
          {FORECAST_SORTS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </Toolbar>

      {error && <ErrorBox message={error} />}

      <TableCard page={page} totalPages={totalPages} loading={loading} onPage={setPage}>
        <thead className="bg-slate-950/80 text-slate-400 font-semibold uppercase tracking-wider">
          <tr>
            <th className="px-4 py-3">Offer</th>
            <th className="px-4 py-3">Now</th>
            <th className="px-4 py-3">Forecast</th>
            <th className="px-4 py-3">Switch margin</th>
            <th className="px-4 py-3 whitespace-nowrap">Margin / day</th>
            <th className="px-4 py-3">Speed</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-800/80 bg-slate-900/40">
          {rows.map((row) => (
            <tr
              key={row.offerId}
              onClick={() => navigate(href(['offers', row.offerId]))}
              className="hover:bg-slate-800/50 transition-colors cursor-pointer"
            >
              <OfferCell productName={row.productName} offerId={row.offerId} />
              <td className="px-4 py-3">
                <SegmentChip id={row.segment} segments={segments} />
              </td>
              <td className="px-4 py-3 whitespace-nowrap">
                {row.daysToSwitch !== null && row.predictedSegment !== null ? (
                  <div className="flex items-center gap-2">
                    <ArrowRight className="size-3.5 text-slate-600" />
                    <SegmentChip id={row.predictedSegment} segments={segments} />
                    <span className={`px-1.5 py-0.5 rounded border text-[11px] font-semibold ${urgencyClass(row.daysToSwitch)}`}>
                      {row.daysToSwitch === 1 ? 'tomorrow' : `${row.daysToSwitch} days`}
                    </span>
                  </div>
                ) : (
                  <span className="text-slate-500">stays</span>
                )}
              </td>
              <td className="px-4 py-3">
                {row.switchMargin === null ? (
                  <span className="text-slate-500">—</span>
                ) : (
                  <div className="w-36" title={row.switchMargin < 0 ? 'Another segment is already nearer' : `Runner-up: ${segmentName(row.runnerUpSegment, segments)}`}>
                    <div className={`font-mono font-semibold ${row.switchMargin < 0 ? 'text-rose-300' : 'text-slate-200'}`}>{row.switchMargin.toFixed(3)}</div>
                    <div className="h-1.5 mt-1 rounded-full bg-slate-800 overflow-hidden">
                      <div
                        className={`h-full rounded-full ${row.switchMargin < 0 ? 'bg-rose-500/80' : 'bg-slate-400/70'}`}
                        style={{ width: `${(Math.abs(row.switchMargin) / maxMargin) * 100}%` }}
                      />
                    </div>
                  </div>
                )}
              </td>
              <td className="px-4 py-3 whitespace-nowrap font-mono">
                {row.switchMarginVelocity === null ? (
                  <span className="text-slate-500">—</span>
                ) : (
                  <span className={`inline-flex items-center gap-1 ${row.switchMarginVelocity < 0 ? 'text-rose-300' : 'text-slate-300'}`}>
                    {row.switchMarginVelocity < 0 ? <TrendingDown className="size-3.5" /> : <TrendingUp className="size-3.5" />}
                    {signed(row.switchMarginVelocity)}
                  </span>
                )}
              </td>
              <td className="px-4 py-3 font-mono text-slate-400">{row.speed !== null ? row.speed.toFixed(3) : '—'}</td>
            </tr>
          ))}
          {rows.length === 0 && loading && <EmptyRow columns={6}>Loading…</EmptyRow>}
          {rows.length === 0 && !loading && (
            <EmptyRow columns={6}>
              No forecast recorded for {day}. Try yesterday or check System to see if the daily assignment ran.
            </EmptyRow>
          )}
        </tbody>
      </TableCard>
    </div>
  )
}

// ---------------- Past (Flows + Moves + Bouncing) ----------------

type Path = { spans: { segment: number; left: number; width: number; from: string; to: string }[]; ticks: { left: number; type: AssignmentChangeType; day: string }[] }

const dayNumber = (day: string): number => Date.parse(`${day}T00:00:00Z`) / 86_400_000

const pathOf = (events: AssignmentChange[], current: number, from: string, to: string): Path => {
  const total = dayNumber(to) - dayNumber(from) + 1
  const share = (day: string): number => ((dayNumber(day) - dayNumber(from)) / total) * 100
  const moves = events.filter((e) => (e.type === 'Switched' || e.type === 'Promoted') && e.fromSegment !== null && e.fromSegment.id !== e.toSegment.id)
  const spans: Path['spans'] = []
  let segment = moves[0]?.fromSegment?.id ?? current
  let start = from

  for (const move of moves) {
    spans.push({ segment, left: share(start), width: share(move.day) - share(start), from: start, to: addDays(move.day, -1) })
    segment = move.toSegment.id
    start = move.day
  }
  spans.push({ segment, left: share(start), width: 100 - share(start), from: start, to })

  return {
    spans: spans.filter((span) => span.width > 0),
    ticks: events.filter((e) => e.type === 'Proposed' || e.type === 'Restarted' || e.type === 'Cancelled').map((e) => ({ left: share(e.day), type: e.type, day: e.day })),
  }
}

const BouncingSection: React.FC<{ from: string; to: string; segments: AuctionSegment[] }> = ({ from, to, segments }) => {
  const [rows, setRows] = useState<AssignmentDrift[]>([])
  const [events, setEvents] = useState<Record<string, AssignmentChange[]>>({})
  const [transitions, setTransitions] = useState<SegmentTransition[]>([])
  const [totalCount, setTotalCount] = useState<number>()
  const [totalPages, setTotalPages] = useState<number>()
  const [page, setPage] = useState(0)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    Promise.resolve()
      .then(() => {
        if (!cancelled) {
          setLoading(true)
          setError(null)
        }
        return api.listAssignmentDrifts({ from, to, page, 'per-page': PER_PAGE })
      })
      .then(async (res) => {
        const byOffer: Record<string, AssignmentChange[]> = {}
        for (let historyPage = 0; res.drifts.length > 0 && historyPage < 5; historyPage++) {
          const history = await api.listAssignmentChanges({ offerIds: res.drifts.map((row) => row.offerId), dayFrom: from, dayTo: to, sort: 'day', page: historyPage, 'per-page': 100 })
          for (const change of history.changes) (byOffer[change.offerId] ??= []).push(change)
          if (history.totalPages === undefined || historyPage + 1 >= history.totalPages) break
        }
        if (cancelled) return
        setRows(res.drifts)
        setEvents(byOffer)
        setTotalCount(res.totalCount)
        setTotalPages(res.totalPages)
      })
      .catch((err) => !cancelled && setError(errorMessage(err)))
      .finally(() => !cancelled && setLoading(false))

    return () => {
      cancelled = true
    }
  }, [from, to, page])

  useEffect(() => {
    let cancelled = false
    api
      .listSegmentTransitions({ from, to })
      .then((res) => !cancelled && setTransitions(res))
      .catch(() => !cancelled && setTransitions([]))
    return () => {
      cancelled = true
    }
  }, [from, to])

  const traffic = useMemo(() => {
    const pairs = new Map<string, { a: number; b: number; there: number; back: number }>()
    for (const row of transitions) {
      const [a, b] = row.fromSegmentId < row.toSegmentId ? [row.fromSegmentId, row.toSegmentId] : [row.toSegmentId, row.fromSegmentId]
      const entry = pairs.get(`${a}-${b}`) ?? { a, b, there: 0, back: 0 }
      if (row.fromSegmentId === a) entry.there += row.moves
      else entry.back += row.moves
      pairs.set(`${a}-${b}`, entry)
    }
    const twoWay = [...pairs.values()]
      .filter((entry) => entry.there > 0 && entry.back > 0)
      .sort((x, y) => Math.min(y.there, y.back) - Math.min(x.there, x.back))
      .slice(0, 8)
      .reverse()
    const labels = twoWay.map((entry) => `${segmentName(entry.a, segments)} ⇄ ${segmentName(entry.b, segments)}`)
    return {
      count: twoWay.length,
      data: [
        { type: 'bar', orientation: 'h', y: labels, x: twoWay.map((entry) => -entry.back), customdata: twoWay.map((entry) => entry.back), name: 'back', marker: { color: '#38bdf8' }, hovertemplate: '%{customdata} moves back<extra></extra>' },
        { type: 'bar', orientation: 'h', y: labels, x: twoWay.map((entry) => entry.there), name: 'there', marker: { color: '#a78bfa' }, hovertemplate: '%{x} moves there<extra></extra>' },
      ],
      layout: {
        barmode: 'relative',
        bargap: 0.35,
        showlegend: false,
        margin: { l: 200, r: 16, t: 8, b: 36 },
        xaxis: { tickformat: ',d', zerolinecolor: '#64748b', title: { text: '← moves back · moves there →', font: { size: 10 } } },
        yaxis: { automargin: true, tickfont: { size: 11 } },
      },
    }
  }, [transitions, segments])

  const maxMoves = Math.max(...rows.map((row) => row.moves), 1)
  const legend = [...new Set(rows.flatMap((row) => pathOf(events[row.offerId] ?? [], row.segmentId, from, to).spans.map((span) => span.segment)))]

  return (
    <section className="flex flex-col gap-6" aria-label="Cycle tracking">
      <div className="grid grid-cols-1 xl:grid-cols-5 gap-6">
        <div className="xl:col-span-2 bg-slate-900 border border-slate-800 rounded-2xl p-5 shadow-xl flex flex-col gap-3">
          <h2 className="text-sm font-semibold text-slate-200 flex items-center gap-2">
            <Repeat className="size-4 text-purple-400" />
            <span>How to read cycle tracking</span>
          </h2>
          <p className="text-xs text-slate-400">
            <span className="font-semibold text-slate-200 font-mono">{totalCount ?? '…'}</span> offers changed between {from} and {to}.
          </p>
          <ul className="text-xs text-slate-400 flex flex-col gap-2">
            <li>
              <span className="text-slate-200 font-medium">Path</span> shows the segment each offer held day by day. A repeating colour pattern is a{' '}
              <span className="text-purple-300 font-medium">cycle</span>: the offer moved back into a segment it had left.
            </li>
            <li className="flex items-center gap-2">
              <span className="inline-block w-0.5 h-3 bg-amber-400" /> proposed candidate
              <span className="inline-block w-0.5 h-3 bg-slate-300 ml-2" /> cancelled
            </li>
            <li>Cycling offers appear first, followed by those that moved most. Click any row for the full offer page.</li>
          </ul>
        </div>

        <div className="xl:col-span-3 bg-slate-900 border border-slate-800 rounded-2xl p-5 shadow-xl">
          <h2 className="text-sm font-semibold text-slate-200">Where the cycling happens</h2>
          <p className="text-[11px] text-slate-500 mb-1">Segment pairs with moves in both directions; balanced bars show pairs offers bounce between.</p>
          {traffic.count > 0 ? (
            <div className="overflow-x-auto">
              <div className="min-w-[460px]">
                <PlotlyChart data={traffic.data} layout={traffic.layout} className="w-full h-56" />
              </div>
            </div>
          ) : (
            <div className="h-56 flex items-center justify-center text-xs text-slate-500">No pair of segments has moves in both directions in this period.</div>
          )}
        </div>
      </div>

      {error && <ErrorBox message={error} />}

      {legend.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-1">
          {legend.map((id) => (
            <SegmentChip key={id} id={id} segments={segments} />
          ))}
        </div>
      )}

      <TableCard page={page} totalPages={totalPages} loading={loading} onPage={setPage}>
        <thead className="bg-slate-950/80 text-slate-400 font-semibold uppercase tracking-wider">
          <tr>
            <th className="px-4 py-3">Offer</th>
            <th className="px-4 py-3 w-[34%]">
              <div className="flex justify-between font-mono normal-case tracking-normal text-[10px] text-slate-500">
                <span>{from}</span>
                <span className="uppercase tracking-wider text-xs font-semibold text-slate-400">Path</span>
                <span>{to}</span>
              </div>
            </th>
            <th className="px-4 py-3">Cycles</th>
            <th className="px-4 py-3">Moves</th>
            <th className="px-4 py-3 whitespace-nowrap">Proposed / cancelled</th>
            <th className="px-4 py-3 whitespace-nowrap">Last change</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-800/80 bg-slate-900/40">
          {rows.map((row) => {
            const path = pathOf(events[row.offerId] ?? [], row.segmentId, from, to)
            return (
              <tr
                key={row.offerId}
                onClick={() => navigate(href(['offers', row.offerId]))}
                className="hover:bg-slate-800/50 transition-colors cursor-pointer"
              >
                <OfferCell productName={row.productName} offerId={row.offerId} />
                <td className="px-4 py-3">
                  <div className="relative h-5 rounded bg-slate-800 overflow-hidden" role="img" aria-label={`Segment path: ${path.spans.map((span) => segmentName(span.segment, segments)).join(' then ')}`}>
                    {path.spans.map((span, index) => (
                      <div
                        key={index}
                        className="absolute inset-y-0 border-r border-slate-950/70"
                        style={{ left: `${span.left}%`, width: `${span.width}%`, backgroundColor: segmentColor(span.segment, segments) }}
                        title={`${segmentName(span.segment, segments)} · ${span.from} to ${span.to}`}
                      />
                    ))}
                    {path.ticks.map((tick, index) => (
                      <div
                        key={`tick-${index}`}
                        className={`absolute -inset-y-0.5 w-0.5 ${tick.type === 'Cancelled' ? 'bg-slate-300' : 'bg-amber-300'} mix-blend-normal`}
                        style={{ left: `${tick.left}%` }}
                        title={`${CHANGE_TYPES[tick.type].label} · ${tick.day}`}
                      />
                    ))}
                  </div>
                </td>
                <td className="px-4 py-3">
                  {row.cycles > 0 ? (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded border bg-purple-950/70 text-purple-200 border-purple-700 font-semibold">
                      <Repeat className="size-3" />
                      {row.cycles}
                    </span>
                  ) : (
                    <span className="text-slate-600">—</span>
                  )}
                </td>
                <td className="px-4 py-3">
                  <div className="flex items-center gap-2 w-24">
                    <span className="font-mono text-slate-200 w-4">{row.moves}</span>
                    <div className="h-1.5 flex-1 rounded-full bg-slate-800 overflow-hidden">
                      <div className="h-full rounded-full bg-sky-500/70" style={{ width: `${(row.moves / maxMoves) * 100}%` }} />
                    </div>
                  </div>
                </td>
                <td className="px-4 py-3 font-mono text-slate-400">
                  {row.proposals} / {row.cancellations}
                </td>
                <td className="px-4 py-3 font-mono text-slate-400 whitespace-nowrap">{row.lastChangeDay}</td>
              </tr>
            )
          })}
          {rows.length === 0 && loading && <EmptyRow columns={6}>Loading…</EmptyRow>}
          {rows.length === 0 && !loading && <EmptyRow columns={6}>No offer changed in this period.</EmptyRow>}
        </tbody>
      </TableCard>
    </section>
  )
}
