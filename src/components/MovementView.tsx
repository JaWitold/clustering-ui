import React, { useEffect, useState } from 'react'
import { ArrowRight, Radar, TrendingDown, TrendingUp } from 'lucide-react'
import type { AuctionDynamics, AuctionSegment } from '../types/clustering'
import { api } from '../api/client'
import { href, navigate, useRoute } from '../router'
import { errorMessage, segmentName, signed, urgencyClass, yesterday } from '../utils/drift'
import { EmptyRow, ErrorBox, INPUT, OfferCell, SegmentChip, SegmentSelect, TableCard, Tile, Toolbar } from './ui'

const PER_PAGE = 20

const FORECAST_SORTS = [
  { value: 'daysToSwitch', label: 'Soonest switch' },
  { value: 'switchMargin', label: 'Smallest margin' },
  { value: 'switchMarginVelocity', label: 'Margin shrinking fastest' },
  { value: '-speed', label: 'Moving fastest' },
  { value: 'productName', label: 'Product name A–Z' },
]

/** Segment movement: upcoming switch forecast for a selected day. */
export const MovementView: React.FC = () => {
  const { query } = useRoute()
  const [segments, setSegments] = useState<AuctionSegment[]>([])

  const defaultDay = yesterday()
  const day = query.day || defaultDay

  useEffect(() => {
    api.listAllSegments().then(setSegments).catch(console.error)
  }, [])

  const updateDay = (nextDay?: string) => {
    navigate(href(['movement'], nextDay && nextDay !== defaultDay ? { day: nextDay } : {}), true)
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-xl flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-100 flex items-center gap-2">
            <Radar className="size-5 text-purple-400" />
            <span>Movement</span>
          </h1>
          <p className="text-xs text-slate-400 mt-1 max-w-2xl">
            Offers nearing a segment switch based on recent drift velocity. Click any row for the full offer outlook, 30-day segment path, and cycles.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="text-[11px] uppercase tracking-wider text-slate-500" htmlFor="movement-day">
            Day
          </label>
          <input
            id="movement-day"
            type="date"
            value={day}
            max={defaultDay}
            onChange={(e) => e.target.value && updateDay(e.target.value)}
            className={INPUT}
          />
          <button
            onClick={() => updateDay()}
            className="px-2.5 py-1.5 rounded-lg text-xs text-slate-300 bg-slate-800 hover:bg-slate-700"
          >
            Yesterday
          </button>
        </div>
      </div>

      <UpcomingSection day={day} segments={segments} />
    </div>
  )
}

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
