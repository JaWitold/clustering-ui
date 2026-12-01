import React, { useCallback, useEffect, useState } from 'react'
import { ArrowRight, RefreshCw } from 'lucide-react'
import type { AuctionSegment, Centroid, Cluster, SegmentMembershipTotals, SegmentStrategy } from '../types/clustering'
import { FEATURE_GROUPS } from '../types/clustering'
import { api } from '../api/client'
import { loadMovement } from '../api/movement'
import { programsApi, type StrategyProgram } from '../api/strategyPrograms'
import { href, navigate, useRoute } from '../router'
import { addDays, errorMessage, segmentColor, segmentName, yesterday } from '../utils/drift'
import { TRAITS, money, standsOut } from '../utils/featureFormat'
import type { MovementSummary } from '../utils/segmentMovement'
import { MembershipTrends } from './MembershipTrends'
import { Badge, Button, ErrorBox } from './ui'

const MOVEMENT_DAYS = 14
const TEXT_SORTS = new Set(['segment', 'pricing'])

/** Live segments overview: 6-column performance, stability & pricing summary, plus daily trends. */
export const SegmentsView: React.FC = () => {
  const { query } = useRoute()
  const view = query.view === 'trends' ? 'trends' : 'compare'

  const [cluster, setCluster] = useState<Cluster | null | undefined>()
  const [totals, setTotals] = useState<SegmentMembershipTotals[]>([])
  const [strategies, setStrategies] = useState<SegmentStrategy[]>([])
  const [programs, setPrograms] = useState<StrategyProgram[]>([])
  const [movement, setMovement] = useState<MovementSummary | null>(null)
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
    if (sort.key === 'pricing') return pricingLabel(segId)
    if (sort.key === 'stability') {
      const m = movement?.bySegment.get(segId)
      return m ? (m.leaving.length + m.cycling.length) * 1000 + m.arriving.length * 10 + m.movedOut + m.movedIn : -1
    }
    const t = totalsBySegment.get(segId)
    return sort.key === 'offers' ? (t?.offers ?? c.size) : (t?.[sort.key as 'unitsSold' | 'profit'] ?? 0)
  }

  const rows = [...(cluster?.centroids ?? [])].sort((a, b) => {
    const av = sortBy(a)
    const bv = sortBy(b)
    const cmp = typeof av === 'string' && typeof bv === 'string' ? av.localeCompare(bv) : Number(av) - Number(bv)
    return sort.dir === 'asc' ? cmp : -cmp
  })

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
      <th key={key} title={hint} className={`px-3 py-3 font-medium whitespace-nowrap ${align === 'left' ? 'text-left' : 'text-right'} ${key === 'segment' ? 'pl-4' : ''}`}>
        <button
          onClick={() => toggleSort(key)}
          className={`inline-flex items-center gap-1 transition-colors ${active ? 'text-purple-300' : 'hover:text-foreground'}`}
        >
          <span>{label}</span>
          <span className="text-[10px]">{active ? (sort.dir === 'desc' ? '▼' : '▲') : ''}</span>
        </button>
      </th>
    )
  }

  const stabilitySummary = (segment: AuctionSegment): string => {
    if (!movement) return '—'
    const m = movement.bySegment.get(segment.id)
    if (!m) return 'Steady'
    const parts: string[] = []
    if (m.leaving.length > 0) parts.push(`${m.leaving.length} leaving`)
    if (m.cycling.length > 0) parts.push(`${m.cycling.length} bouncing`)
    if (parts.length === 0 && m.arriving.length > 0) parts.push(`${m.arriving.length} joining`)
    if (parts.length === 0 && (m.movedOut > 0 || m.movedIn > 0)) parts.push(`${m.movedOut} left · ${m.movedIn} joined`)
    return parts.length > 0 ? parts.join(' · ') : 'Steady'
  }

  const pricingCell = (segmentId: number) => {
    const program = programBySegment.get(segmentId)
    if (program) {
      return (
        <span className="inline-flex items-center gap-2 text-foreground">
          <span className="truncate">{program.name}</span>
          {program.needsFix && <Badge variant="warning">Needs fix</Badge>}
        </span>
      )
    }
    const strategy = strategyBySegment.get(segmentId)
    if (strategy) {
      return (
        <span className="inline-flex items-center gap-2 text-muted-foreground">
          <span className="truncate">
            {strategy.cutStrategy} / {strategy.hikeStrategy}
          </span>
          {!strategy.enabled && <Badge variant="warning">Paused</Badge>}
        </span>
      )
    }
    return <span className="text-muted-foreground">Global default</span>
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-foreground">Segments</h1>
          <p className="text-xs text-muted-foreground mt-1">
            {cluster
              ? `Live grouping #${cluster.id} · ${cluster.segmentCount} segments · 14-day sales, stability & pricing.`
              : 'Offers grouped by market behaviour, 14-day sales, and pricing rules.'}
          </p>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-auto">
          <div className="flex rounded-lg bg-muted p-0.5 text-xs" role="tablist" aria-label="Segments view">
            {(['compare', 'trends'] as const).map((v) => (
              <button
                key={v}
                role="tab"
                aria-selected={view === v}
                onClick={() => setView(v)}
                className={`px-3 py-1.5 rounded-md capitalize transition-colors ${view === v ? 'bg-background text-purple-300' : 'text-muted-foreground hover:text-foreground'}`}
              >
                {v}
              </button>
            ))}
          </div>
          <button
            onClick={load}
            disabled={loading}
            title="Reload"
            aria-label="Reload segments"
            className="p-2 rounded-lg bg-muted text-muted-foreground hover:text-foreground disabled:opacity-50"
          >
            <RefreshCw className={`size-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {error && <ErrorBox message={error} />}
      {notice && <div className="p-3 rounded-xl bg-card border border-border text-foreground text-xs">{notice}</div>}

      {cluster === undefined && loading && !error && (
        <div className="rounded-xl border border-border bg-card/60 p-5 space-y-3" aria-label="Loading segments">
          {[1, 2, 3, 4, 5].map((n) => (
            <div key={n} className="h-9 rounded-lg bg-muted/40 animate-pulse" />
          ))}
        </div>
      )}

      {cluster === null && !loading && !error && (
        <div className="rounded-xl border border-border bg-card/60 p-8 text-center flex flex-col items-center gap-3">
          <h2 className="text-base font-semibold text-foreground">No live grouping yet</h2>
          <p className="text-xs text-muted-foreground max-w-md">Review a trained draft grouping in System and promote one to live to see segments here.</p>
          <Button href={href(['system'])} variant="default">
            <span>Open System</span>
            <ArrowRight className="size-3.5" />
          </Button>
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
        <div className="rounded-xl border border-border bg-card/50 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="text-muted-foreground">
            <span className="font-mono font-medium text-foreground">
              {movement.switchingSoon}
              {movement.capped ? '+' : ''}
            </span>{' '}
            switching within a week · <span className="font-mono font-medium text-foreground">{movement.cycling}</span> bouncing ({MOVEMENT_DAYS}d)
          </span>
          <a href={href(['movement'])} className="text-purple-300 hover:text-purple-200 hover:underline font-medium inline-flex items-center gap-1">
            <span>View Movement</span>
            <ArrowRight className="size-3.5" />
          </a>
        </div>
      )}

      {cluster && view === 'trends' && <MembershipTrends clusterId={cluster.id} segments={segments} />}

      {cluster && view === 'compare' && (
        <div className={`rounded-xl border border-border bg-card/60 overflow-hidden transition-opacity ${loading ? 'opacity-60' : ''}`}>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="text-muted-foreground border-b border-border bg-background/60">
                <tr>
                  {sortHeader('segment', 'Segment', 'left')}
                  {sortHeader('offers', 'Offers', 'right')}
                  {sortHeader('unitsSold', 'Units (14d)', 'right')}
                  {sortHeader('profit', 'Profit (14d)', 'right')}
                  {sortHeader('stability', 'Stability', 'left', `Leaving soon or bouncing over the last ${MOVEMENT_DAYS} days`)}
                  {sortHeader('pricing', 'Pricing', 'left')}
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {rows.map((centroid) => {
                  const segment = centroid.segment
                  const t = totalsBySegment.get(segment.id)
                  const destination = href(['segments', segment.id])
                  const traitsHint = standsOut(featureNames, centroid.scaled, 2)
                    .map((o) => TRAITS[o.name]?.words[o.scaled > 0 ? 1 : 0])
                    .filter(Boolean)
                    .join(' · ')
                  return (
                    <tr
                      key={centroid.id}
                      onClick={(e) => {
                        if ((e.target as HTMLElement).closest('a, button')) return
                        navigate(destination)
                      }}
                      className="hover:bg-muted/35 transition-colors cursor-pointer align-middle"
                    >
                      <td className="px-3 py-3 pl-4 max-w-[21rem]">
                        <a href={destination} className="inline-flex items-center gap-2 font-semibold text-foreground hover:underline max-w-full">
                          <span className="size-2.5 rounded-full shrink-0" style={{ backgroundColor: segmentColor(segment.id, segments) }} />
                          <span className="truncate" title={segmentName(segment.id, segments)}>
                            {segmentName(segment.id, segments)}
                          </span>
                        </a>
                        {traitsHint && <div className="text-[11px] text-muted-foreground mt-0.5 pl-4 truncate">{traitsHint}</div>}
                      </td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums text-foreground whitespace-nowrap">
                        {(t?.offers ?? centroid.size).toLocaleString('en-US')}
                      </td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums text-foreground whitespace-nowrap">
                        {t ? t.unitsSold.toLocaleString('en-US') : '—'}
                      </td>
                      <td className={`px-3 py-3 text-right font-mono tabular-nums whitespace-nowrap ${(t?.profit ?? 0) < 0 ? 'text-destructive font-semibold' : 'text-foreground'}`}>
                        {t ? money(t.profit) : '—'}
                      </td>
                      <td className="px-3 py-3 text-muted-foreground whitespace-nowrap">{stabilitySummary(segment)}</td>
                      <td className="px-3 py-3 max-w-[16rem]">{pricingCell(segment.id)}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <div className="px-4 py-2.5 border-t border-border/80 text-[11px] text-muted-foreground">
            Click any column to sort, or a row to inspect products, market traits, and pricing assignment.
          </div>
        </div>
      )}
    </div>
  )
}
