import React, { useCallback, useEffect, useState } from 'react'
import { ArrowRight, LogIn, LogOut, RefreshCw, Repeat, TrendingUp } from 'lucide-react'
import type { AuctionSegment, Centroid, Cluster, SegmentMembershipTotals, SegmentStrategy } from '../types/clustering'
import { FEATURE_GROUPS } from '../types/clustering'
import { api } from '../api/client'
import { loadMovement } from '../api/movement'
import { programsApi, type StrategyProgram } from '../api/strategyPrograms'
import { href, navigate, useRoute } from '../router'
import { addDays, errorMessage, segmentColor, segmentName, yesterday } from '../utils/drift'
import { KEY_TRAITS, TRAITS, money, standsOut } from '../utils/featureFormat'
import type { MovementSummary } from '../utils/segmentMovement'
import { MembershipTrends } from './MembershipTrends'
import { ErrorBox, SegmentChip } from './ui'

const MOVEMENT_DAYS = 14
const COMPACT_TRAITS = ['priceLevel', 'competitors', 'spreadTop3']

const TEXT_SORTS = new Set(['segment', 'bestSellers', 'pricing'])

const TOTAL_SORTS: { key: 'offers' | 'unitsSold' | 'profit'; label: string }[] = [
  { key: 'offers', label: 'Offers' },
  { key: 'unitsSold', label: 'Units' },
  { key: 'profit', label: 'Profit' },
]

// amber = above a typical offer, sky = below; stronger colour = further away
const heat = (scaled: number) => ({
  backgroundColor: `rgba(${scaled > 0 ? '245,158,11' : '14,165,233'},${(Math.min(Math.abs(scaled), 3) / 3) * 0.5})`,
})

/** Live segments overview: compare metrics, market traits, pricing rules, movement summary, and daily trends. */
export const SegmentsView: React.FC = () => {
  const { query } = useRoute()
  const view = query.view === 'trends' ? 'trends' : 'compare'

  const [cluster, setCluster] = useState<Cluster | null | undefined>()
  const [totals, setTotals] = useState<SegmentMembershipTotals[]>([])
  const [strategies, setStrategies] = useState<SegmentStrategy[]>([])
  const [programs, setPrograms] = useState<StrategyProgram[]>([])
  const [topGames, setTopGames] = useState<Map<number, string[]>>(new Map())
  const [movement, setMovement] = useState<MovementSummary | null>(null)
  const [allTraits, setAllTraits] = useState(false)
  const [sort, setSort] = useState<{ key: string; dir: 'asc' | 'desc' }>({ key: 'offers', dir: 'desc' })
  const [reload, setReload] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const refreshData = useCallback(async () => {
    const promoted = await api.listClusters({ marking: 'Promoted', 'per-page': 100 })
    const live = promoted[0] ?? null
    if (!live) {
      setCluster(null)
      return
    }
    const [detail, segmentTotals, mappings] = await Promise.all([
      api.getCluster(live.id),
      api.getMembershipTotals(live.id),
      api.listSegmentStrategies(),
    ])
    setCluster(detail)
    setTotals(segmentTotals)
    setStrategies(mappings)

    const games = segmentTotals.length
      ? await Promise.all(
          (detail.centroids ?? []).map((c) =>
            api
              .listMemberships({ cluster: live.id, segment: c.segment.id, sort: '-unitsSold', 'per-page': 10 })
              .then((r): [number, string[]] => [c.segment.id, r.memberships.slice(0, 3).map((m) => m.productName ?? m.productId)])
              .catch((): [number, string[]] => [c.segment.id, []]),
          ),
        )
      : []
    setTopGames(new Map(games))

    // Movement and strategy programs are optional on older backends: keep the table working without them.
    const day = yesterday()
    loadMovement(day, addDays(day, -(MOVEMENT_DAYS - 1)), day)
      .then(setMovement)
      .catch(() => setMovement(null))

    programsApi
      .versions()
      .then((versions) => {
        const current = versions.find((v) => v.current)?.version ?? versions[0]?.version
        return current ? programsApi.list({ languageVersion: current }) : []
      })
      .then(setPrograms)
      .catch(() => setPrograms([]))
  }, [])

  useEffect(() => {
    let stale = false
    Promise.resolve()
      .then(() => {
        if (!stale) {
          setLoading(true)
          setError(null)
        }
        return refreshData()
      })
      .catch((err) => !stale && setError(errorMessage(err)))
      .finally(() => !stale && setLoading(false))
    return () => {
      stale = true
    }
  }, [refreshData, reload])

  const load = () => setReload((n) => n + 1)

  const recordSales = async (clusterId: number) => {
    setError(null)
    setNotice(null)
    try {
      await api.recordMemberships(clusterId)
      setNotice('Recording queued — reload in a minute or two.')
      load()
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  const featureNames = cluster?.featureNames ?? Object.keys(FEATURE_GROUPS)
  const segments = (cluster?.centroids ?? []).map((c) => c.segment)
  const totalsBySegment = new Map(totals.map((t) => [t.segmentId, t]))
  const strategyBySegment = new Map(strategies.map((s) => [s.segment.id, s]))
  const programBySegment = new Map<number, StrategyProgram>()
  for (const program of programs) {
    for (const seg of program.segments) programBySegment.set(seg.id, program)
  }

  const pricingLabel = (segmentId: number): string => {
    const program = programBySegment.get(segmentId)
    if (program) return program.name
    const strategy = strategyBySegment.get(segmentId)
    if (strategy) return `${strategy.cutStrategy} / ${strategy.hikeStrategy}`
    return 'Global default'
  }

  const sortBy = (c: Centroid): string | number => {
    const segId = c.segment.id
    if (sort.key === 'segment') return segmentName(segId, segments)
    if (sort.key === 'bestSellers') return topGames.get(segId)?.[0] ?? ''
    if (sort.key === 'pricing') return pricingLabel(segId)
    if (sort.key === 'movement') {
      const m = movement?.bySegment.get(segId)
      return m ? (m.leaving.length + m.arriving.length + m.cycling.length) * 1000 + m.movedOut + m.movedIn : -1
    }
    const i = featureNames.indexOf(sort.key)
    if (i >= 0) return c.scaled[i]
    const t = totalsBySegment.get(segId)
    return sort.key === 'offers' ? (t?.offers ?? c.size) : (t?.[sort.key as 'unitsSold' | 'profit'] ?? 0)
  }

  const rows = [...(cluster?.centroids ?? [])].sort((a, b) => {
    const av = sortBy(a)
    const bv = sortBy(b)
    const cmp = typeof av === 'string' && typeof bv === 'string' ? av.localeCompare(bv) : Number(av) - Number(bv)
    return sort.dir === 'asc' ? cmp : -cmp
  })

  const defaultTraits = COMPACT_TRAITS.every((n) => featureNames.includes(n)) ? COMPACT_TRAITS : KEY_TRAITS
  const traitColumns = (allTraits ? featureNames : defaultTraits).filter((n) => featureNames.includes(n) && TRAITS[n])

  const setView = (next: 'compare' | 'trends') => {
    navigate(href(['segments'], { view: next === 'trends' ? 'trends' : undefined }), true)
  }

  const toggleSort = (key: string) => {
    setSort((prev) =>
      prev.key === key
        ? { key, dir: prev.dir === 'desc' ? 'asc' : 'desc' }
        : { key, dir: TEXT_SORTS.has(key) ? 'asc' : 'desc' },
    )
  }

  const sortHeader = (key: string, label: string, align: 'left' | 'right' = 'right', hint?: string) => {
    const active = sort.key === key
    return (
      <th key={key} title={hint} className={`px-2 py-2.5 font-medium whitespace-nowrap ${align === 'left' ? 'text-left' : 'text-right'} ${key === 'segment' ? 'pl-3' : ''}`}>
        <button
          onClick={() => toggleSort(key)}
          className={`inline-flex items-center gap-1 ${active ? 'text-purple-300' : 'hover:text-slate-200'}`}
        >
          <span>{label}</span>
          <span className="text-[10px]">{active ? (sort.dir === 'desc' ? '▼' : '▲') : ''}</span>
        </button>
      </th>
    )
  }

  const movementCell = (segment: AuctionSegment) => {
    const m = movement?.bySegment.get(segment.id)
    if (!m || (m.leaving.length === 0 && m.arriving.length === 0 && m.cycling.length === 0 && m.movedOut === 0 && m.movedIn === 0)) {
      return <span className="text-slate-500">{movement ? 'Steady' : '—'}</span>
    }
    return (
      <div className="flex flex-col items-start gap-0.5">
        {m.leaving.length > 0 && (
          <span className="inline-flex items-center gap-1 text-rose-300 whitespace-nowrap">
            <LogOut className="size-3" />
            {m.leaving.length} leaving soon
          </span>
        )}
        {m.arriving.length > 0 && (
          <span className="inline-flex items-center gap-1 text-sky-300 whitespace-nowrap">
            <LogIn className="size-3" />
            {m.arriving.length} joining soon
          </span>
        )}
        {m.cycling.length > 0 && (
          <span className="inline-flex items-center gap-1 text-purple-300 whitespace-nowrap">
            <Repeat className="size-3" />
            {m.cycling.length} bouncing
          </span>
        )}
        {m.leaving.length === 0 && m.arriving.length === 0 && m.cycling.length === 0 && (
          <span className="text-slate-400 whitespace-nowrap">
            {m.movedOut} left · {m.movedIn} joined
          </span>
        )}
      </div>
    )
  }

  const pricingCell = (segmentId: number) => {
    const program = programBySegment.get(segmentId)
    if (program) {
      return (
        <span className="inline-flex items-center gap-1.5 text-slate-200">
          <span>{program.name}</span>
          {program.needsFix && <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-300">needs fix</span>}
        </span>
      )
    }
    const strategy = strategyBySegment.get(segmentId)
    if (strategy) {
      return (
        <span className={strategy.enabled ? 'text-slate-300' : 'text-amber-300'}>
          {strategy.cutStrategy} / {strategy.hikeStrategy}
          {!strategy.enabled && ' (paused)'}
        </span>
      )
    }
    return <span className="text-slate-500">Global default</span>
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-100">Segments</h1>
          <p className="text-xs text-slate-400 mt-1">
            {cluster
              ? `Live grouping #${cluster.id} · ${cluster.segmentCount} segments · levels compare each segment with a typical offer.`
              : 'Offers grouped by market behaviour, their 14-day sales and pricing rules.'}
          </p>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-auto">
          <div className="flex rounded-lg bg-slate-800 p-0.5 text-xs" role="tablist" aria-label="Segments view">
            {(['compare', 'trends'] as const).map((v) => (
              <button
                key={v}
                role="tab"
                aria-selected={view === v}
                onClick={() => setView(v)}
                className={`px-3 py-1.5 rounded-md capitalize ${view === v ? 'bg-slate-950 text-purple-300' : 'text-slate-400 hover:text-slate-200'}`}
              >
                {v}
              </button>
            ))}
          </div>
          <button onClick={load} disabled={loading} title="Reload" aria-label="Reload segments" className="p-2 rounded-lg bg-slate-800 text-slate-300 hover:text-white disabled:opacity-50">
            <RefreshCw className={`size-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {error && <ErrorBox message={error} />}
      {notice && <div className="p-3 rounded-xl bg-slate-900 border border-slate-700 text-slate-200 text-xs">{notice}</div>}

      {cluster === null && !loading && !error && (
        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-8 text-center flex flex-col items-center gap-3">
          <h2 className="text-base font-semibold text-slate-100">No live grouping yet</h2>
          <p className="text-xs text-slate-400 max-w-md">Review a trained draft grouping in System and make it live to see segments here.</p>
          <a href={href(['system'])} className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-purple-600 hover:bg-purple-500 text-white text-xs font-semibold">
            Open System <ArrowRight className="size-3.5" />
          </a>
        </div>
      )}

      {cluster && totals.length === 0 && !loading && (
        <div className="p-4 rounded-xl border border-amber-800/60 bg-amber-950/30 text-sm text-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <span>Sales figures and product lists are not recorded for this grouping yet.</span>
          <button
            onClick={() => recordSales(cluster.id)}
            className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold self-start sm:self-auto"
          >
            Record now
          </button>
        </div>
      )}

      {cluster && movement && (
        <div className="rounded-xl border border-slate-800 bg-slate-900/60 px-4 py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs">
            <span className="flex items-center gap-2 text-slate-200 font-semibold">
              <TrendingUp className="size-4 text-purple-400" />
              Segment stability
            </span>
            <a href={href(['movement'])} className="text-slate-400 hover:text-slate-200">
              <span className="text-rose-300 font-semibold text-sm font-mono">
                {movement.switchingSoon}
                {movement.capped ? '+' : ''}
              </span>{' '}
              offers switching within a week
            </a>
            <a href={href(['movement', 'cycles'])} className="text-slate-400 hover:text-slate-200">
              <span className="text-purple-300 font-semibold text-sm font-mono">{movement.cycling}</span> bouncing ({MOVEMENT_DAYS} days)
            </a>
            {movement.busiest && (
              <a
                href={href(['movement', 'cycles'])}
                className="inline-flex flex-wrap items-center gap-1.5 max-w-full text-slate-400 hover:text-slate-200"
              >
                <span>busiest route:</span>
                <SegmentChip id={movement.busiest.fromSegmentId} segments={segments} />
                <ArrowRight className="size-3 text-slate-500" />
                <SegmentChip id={movement.busiest.toSegmentId} segments={segments} />
                <span className="font-mono text-slate-300">({movement.busiest.moves})</span>
              </a>
            )}
          </div>
          <a href={href(['movement'])} className="text-xs text-purple-300 hover:text-purple-200 shrink-0 self-start lg:self-auto inline-flex items-center gap-1">
            Movement <ArrowRight className="size-3.5" />
          </a>
        </div>
      )}

      {cluster && view === 'trends' && <MembershipTrends clusterId={cluster.id} segments={segments} />}

      {cluster && view === 'compare' && (
        <div className="rounded-xl border border-slate-800 bg-slate-900/60 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="text-slate-400 border-b border-slate-800 bg-slate-950/60">
                <tr>
                  {sortHeader('segment', 'Segment', 'left')}
                  {sortHeader('bestSellers', 'Best sellers', 'left')}
                  {TOTAL_SORTS.map((c) => sortHeader(c.key, c.label, 'right'))}
                  {sortHeader('movement', 'Movement', 'left', `Offers expected to switch within a week or bouncing over the last ${MOVEMENT_DAYS} days`)}
                  {sortHeader('pricing', 'Pricing', 'left')}
                  {traitColumns.map((n) => sortHeader(n, TRAITS[n].label, 'right', TRAITS[n].hint))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {rows.map((centroid) => {
                  const segment = centroid.segment
                  const t = totalsBySegment.get(segment.id)
                  const games = topGames.get(segment.id) ?? []
                  const destination = href(['segments', segment.id])
                  return (
                    <tr
                      key={centroid.id}
                      onClick={(e) => {
                        if ((e.target as HTMLElement).closest('a, button')) return
                        navigate(destination)
                      }}
                      className="hover:bg-slate-800/40 transition-colors cursor-pointer align-top"
                    >
                      <td className="px-2 py-2.5 pl-3 max-w-[13.5rem]">
                        <a href={destination} className="inline-flex items-center gap-1.5 font-semibold text-slate-100 hover:underline max-w-full">
                          <span className="size-2.5 rounded-full shrink-0" style={{ backgroundColor: segmentColor(segment.id, segments) }} />
                          <span className="leading-snug">{segmentName(segment.id, segments)}</span>
                        </a>
                        <div className="flex flex-wrap gap-1 mt-1">
                          {standsOut(featureNames, centroid.scaled, 3).map((o) => (
                            <span key={o.name} style={heat(o.scaled)} className="px-1.5 py-0.5 rounded text-[10px] text-slate-100">
                              {TRAITS[o.name].words[o.scaled > 0 ? 1 : 0]}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td className="px-2 py-2.5 max-w-[11.5rem]">
                        {games.length > 0 ? (
                          games.map((g) => (
                            <div key={g} className="text-slate-200 truncate" title={g}>
                              {g}
                            </div>
                          ))
                        ) : (
                          <span className="text-slate-500">—</span>
                        )}
                      </td>
                      <td className="px-2 py-2.5 text-right font-mono text-slate-200 whitespace-nowrap">{(t?.offers ?? centroid.size).toLocaleString('en-US')}</td>
                      <td className="px-2 py-2.5 text-right font-mono text-slate-200 whitespace-nowrap">{t ? t.unitsSold.toLocaleString('en-US') : '—'}</td>
                      <td className={`px-2 py-2.5 text-right font-mono whitespace-nowrap ${(t?.profit ?? 0) < 0 ? 'text-rose-300' : 'text-slate-100'}`}>{t ? money(t.profit) : '—'}</td>
                      <td className="px-2 py-2.5 whitespace-nowrap">{movementCell(segment)}</td>
                      <td className="px-2 py-2.5 max-w-[9.5rem]">{pricingCell(segment.id)}</td>
                      {traitColumns.map((n) => {
                        const i = featureNames.indexOf(n)
                        return (
                          <td key={n} style={heat(centroid.scaled[i])} className="px-2 py-2.5 text-right font-mono text-slate-100 whitespace-nowrap">
                            {TRAITS[n].format(centroid.source[i])}
                          </td>
                        )
                      })}
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 border-t border-slate-800/80 text-[11px] text-slate-500">
            <span>Amber = above a typical offer, blue = below; stronger colour = further from typical. Click any column header to sort, or a row to inspect.</span>
            <button onClick={() => setAllTraits(!allTraits)} className="text-slate-300 hover:text-white shrink-0 font-medium">
              {allTraits ? `Key traits (${defaultTraits.length})` : 'All 19 traits'}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
