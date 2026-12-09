import React, { useCallback, useEffect, useState } from 'react'
import { ArrowRight, ChevronRight, RefreshCw } from 'lucide-react'
import type { AuctionSegment, Centroid, Cluster, SegmentMembershipTotals, SegmentStrategy } from '../types/clustering'
import { FEATURE_GROUPS } from '../types/clustering'
import { api } from '../api/client'
import { loadMovement } from '../api/movement'
import { programsApi, type ProgramCard } from '../api/strategyPrograms'
import { href, navigate, useRoute } from '../router'
import { addDays, errorMessage, segmentColor, segmentName, yesterday } from '../utils/drift'
import { TRAITS, formatStrategyPair, money, standsOut } from '../utils/featureFormat'
import type { MovementSummary } from '../utils/segmentMovement'
import { MembershipTrends } from './MembershipTrends'
import { Badge, Button, ErrorBox, PageHeader, SegmentedControl, SelectField } from './ui'
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from './ui/table'

const MOVEMENT_DAYS = 14
const TEXT_SORTS = new Set(['segment', 'pricing'])

/** Live segments overview: 6-column performance, stability & pricing summary, plus daily trends. */
/** Pins a program to a segment's strategy mapping from the table; unpinning is reversible, so no confirmation. */
const ProgramPin: React.FC<{ mapping: SegmentStrategy; programs: ProgramCard[]; onPinned: () => void }> = ({ mapping, programs, onPinned }) => {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const pick = async (value: string) => {
    setBusy(true)
    setError(null)
    try {
      await programsApi.pin(mapping.id, value === '' ? null : Number(value))
      onPinned()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }
  return (
    <span className={`inline-flex flex-col items-start gap-1 ${busy ? 'opacity-60 pointer-events-none' : ''}`}>
      <SelectField
        value={mapping.strategyProgram ? String(mapping.strategyProgram.id) : ''}
        onChange={pick}
        ariaLabel={`Program pinned to ${mapping.segment.name ?? `segment ${mapping.segment.id}`}`}
        className="max-w-[15rem]"
        options={[
          { value: '', label: `No program · ${formatStrategyPair(mapping.cutStrategy, mapping.hikeStrategy)}` },
          ...programs.map((program) => ({ value: String(program.id), label: `${program.name}${program.fixRequired ? ' · needs fix, cannot be pinned' : ''}` })),
        ]}
      />
      {error && <span className="text-[11px] text-destructive">{error}</span>}
    </span>
  )
}

export const SegmentsView: React.FC = () => {
  const { query } = useRoute()
  const view = query.view === 'trends' ? 'trends' : 'compare'

  const [cluster, setCluster] = useState<Cluster | null | undefined>()
  const [totals, setTotals] = useState<SegmentMembershipTotals[]>([])
  const [strategies, setStrategies] = useState<SegmentStrategy[]>([])
  const [programs, setPrograms] = useState<ProgramCard[]>([])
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
        const current = versions.find((v) => v.current)?.number ?? versions[0]?.number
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

  const pricingLabel = (segmentId: number): string => {
    const strategy = strategyBySegment.get(segmentId)
    if (strategy?.strategyProgram) return strategy.strategyProgram.name
    if (strategy) return formatStrategyPair(strategy.cutStrategy, strategy.hikeStrategy)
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
      <TableHead key={key} title={hint} className={`px-3 py-3 font-medium whitespace-nowrap ${align === 'left' ? 'text-left' : 'text-right'} ${key === 'segment' ? 'pl-4' : ''}`}>
        <button
          onClick={() => toggleSort(key)}
          className={`inline-flex items-center gap-1 transition-colors ${active ? 'text-primary' : 'hover:text-foreground'}`}
        >
          <span>{label}</span>
          <span className="text-[10px]">{active ? (sort.dir === 'desc' ? '▼' : '▲') : ''}</span>
        </button>
      </TableHead>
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
    const strategy = strategyBySegment.get(segmentId)
    if (strategy && programs.length > 0) {
      return (
        <span className="inline-flex flex-wrap items-center gap-2">
          <ProgramPin mapping={strategy} programs={programs} onPinned={load} />
          {!strategy.enabled && <Badge variant="warning">Paused</Badge>}
        </span>
      )
    }
    if (strategy) {
      const label = formatStrategyPair(strategy.cutStrategy, strategy.hikeStrategy)
      return (
        <span className={`inline-flex items-center gap-2 ${strategy.enabled ? 'text-foreground' : 'text-muted-foreground'}`}>
          <span className="truncate" title={`${strategy.cutStrategy} / ${strategy.hikeStrategy}`}>
            {label}
          </span>
          {!strategy.enabled && <Badge variant="warning">Paused</Badge>}
        </span>
      )
    }
    return <span className="text-muted-foreground">Global default</span>
  }

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="Segments"
        subtitle={
          cluster
            ? view === 'trends'
              ? `Live grouping #${cluster.id} · ${cluster.segmentCount} segments · Daily sales & price changes.`
              : `Live grouping #${cluster.id} · ${cluster.segmentCount} segments · 14-day sales, stability & pricing.`
            : 'Offers grouped by market behaviour, 14-day sales, and pricing rules.'
        }
        actions={
          <>
            <SegmentedControl
              value={view}
              ariaLabel="Segments view"
              options={[
                { value: 'compare', label: 'Compare' },
                { value: 'trends', label: 'Trends' },
              ]}
              onChange={setView}
            />
            <button
              type="button"
              onClick={load}
              disabled={loading}
              title="Reload"
              aria-label="Reload segments"
              className="p-2 rounded-lg border border-border bg-card hover:bg-muted text-muted-foreground hover:text-foreground disabled:opacity-50 disabled:pointer-events-none"
            >
              <RefreshCw className={`size-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </>
        }
      />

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
        <div className="p-4 rounded-xl border border-amber-500/35 bg-amber-500/10 text-xs text-amber-800 dark:text-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <span>Sales figures and product lists are not recorded for this grouping yet.</span>
          <Button variant="outline" onClick={() => recordSales(cluster.id)} className="self-start sm:self-auto">
            Record now
          </Button>
        </div>
      )}

      {cluster && view === 'compare' && movement && (
        <div className="rounded-xl border border-border bg-card/50 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="text-muted-foreground">
            <span className="font-mono font-medium text-foreground">
              {movement.switchingSoon}
              {movement.capped ? '+' : ''}
            </span>{' '}
            switching within a week · <span className="font-mono font-medium text-foreground">{movement.cycling}</span> bouncing ({MOVEMENT_DAYS}d)
          </span>
          <a href={href(['movement'])} className="text-primary hover:underline font-medium inline-flex items-center gap-1">
            <span>View Movement</span>
            <ArrowRight className="size-3.5" />
          </a>
        </div>
      )}

      {cluster && view === 'trends' && <MembershipTrends clusterId={cluster.id} segments={segments} reloadKey={reload} />}

      {cluster && view === 'compare' && (
        <div className={`rounded-xl border border-border bg-card/60 overflow-hidden transition-opacity ${loading ? 'opacity-60' : ''}`}>
          <div className="lg:hidden">
            <div className="px-3 py-2 border-b border-border bg-background/60 flex items-center justify-between gap-2 text-xs">
              <label className="flex items-center gap-2 text-muted-foreground min-w-0">
                <span className="shrink-0">Sort</span>
                <SelectField
                  ariaLabel="Sort segments"
                  value={sort.key}
                  onChange={(key) => setSort({ key, dir: TEXT_SORTS.has(key) ? 'asc' : 'desc' })}
                  options={[
                    { value: 'offers', label: 'Offers' },
                    { value: 'unitsSold', label: 'Units (14d)' },
                    { value: 'profit', label: 'Profit (14d)' },
                    { value: 'stability', label: 'Stability' },
                    { value: 'segment', label: 'Segment' },
                    { value: 'pricing', label: 'Pricing' },
                  ]}
                />
              </label>
              <button
                type="button"
                onClick={() => toggleSort(sort.key)}
                className="px-2 py-1 rounded-md border border-border bg-card text-muted-foreground hover:text-foreground shrink-0"
                title="Toggle sort direction"
                aria-label="Toggle sort direction"
              >
                {sort.dir === 'desc' ? 'High → Low' : 'Low → High'}
              </button>
            </div>
            <div className="divide-y divide-border/60">
              {rows.map((centroid) => {
                const segment = centroid.segment
                const t = totalsBySegment.get(segment.id)
                const destination = href(['segments', segment.id])
                const traitsHint = standsOut(featureNames, centroid.scaled, 2)
                  .map((o) => TRAITS[o.name]?.words[o.scaled > 0 ? 1 : 0])
                  .filter(Boolean)
                  .join(' · ')
                return (
                  <div
                    key={centroid.id}
                    onClick={(e) => {
                      if ((e.target as HTMLElement).closest('a, button')) return
                      navigate(destination)
                    }}
                    className="group p-3.5 hover:bg-muted/50 transition-colors cursor-pointer flex flex-col gap-2 text-xs"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <a href={destination} className="inline-flex items-start gap-2 font-semibold text-foreground min-w-0">
                        <span className="size-2.5 rounded-full shrink-0 mt-1" style={{ backgroundColor: segmentColor(segment.id, segments) }} />
                        <span className="break-words">{segmentName(segment.id, segments)}</span>
                      </a>
                      <span className="inline-flex items-center gap-1 font-mono tabular-nums text-muted-foreground shrink-0">
                        <span>{(t?.offers ?? centroid.size).toLocaleString('en-US')} offers</span>
                        <ChevronRight className="size-3.5 group-hover:text-foreground group-hover:translate-x-0.5 transition-all" />
                      </span>
                    </div>
                    {traitsHint && <div className="text-[11px] text-muted-foreground pl-4.5 leading-snug">{traitsHint}</div>}
                    <div className="grid grid-cols-2 gap-2 rounded-lg bg-background/50 border border-border/50 px-2.5 py-1.5 text-[11px]">
                      <div>
                        <div className="text-muted-foreground">Units (14d)</div>
                        <div className="font-mono tabular-nums text-foreground font-medium">
                          {t ? t.unitsSold.toLocaleString('en-US') : '—'}
                        </div>
                      </div>
                      <div>
                        <div className="text-muted-foreground">Profit (14d)</div>
                        <div className={`font-mono tabular-nums font-medium ${(t?.profit ?? 0) < 0 ? 'text-destructive font-semibold' : 'text-foreground'}`}>
                          {t ? money(t.profit) : '—'}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center justify-between gap-3 text-[11px] text-muted-foreground">
                      <span className="shrink-0">Stability</span>
                      <span className="text-foreground text-right">{stabilitySummary(segment)}</span>
                    </div>
                    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
                      <span className="shrink-0">Pricing</span>
                      <div className="min-w-0 flex flex-wrap items-center justify-end gap-1.5 text-right">{pricingCell(segment.id)}</div>
                    </div>
                  </div>
                )
              })}
            </div>
          </div>

          <div className="hidden lg:block">
            <Table>
              <TableHeader>
                <TableRow>
                  {sortHeader('segment', 'Segment', 'left')}
                  {sortHeader('offers', 'Offers', 'right')}
                  {sortHeader('unitsSold', 'Units (14d)', 'right')}
                  {sortHeader('profit', 'Profit (14d)', 'right')}
                  {sortHeader('stability', 'Stability', 'left', `Leaving soon or bouncing over the last ${MOVEMENT_DAYS} days`)}
                  {sortHeader('pricing', 'Pricing', 'left')}
                  <TableHead className="w-8 pr-4" aria-hidden="true" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((centroid) => {
                  const segment = centroid.segment
                  const t = totalsBySegment.get(segment.id)
                  const destination = href(['segments', segment.id])
                  const traitsHint = standsOut(featureNames, centroid.scaled, 2)
                    .map((o) => TRAITS[o.name]?.words[o.scaled > 0 ? 1 : 0])
                    .filter(Boolean)
                    .join(' · ')
                  return (
                    <TableRow
                      key={centroid.id}
                      onClick={(e) => {
                        if ((e.target as HTMLElement).closest('a, button')) return
                        navigate(destination)
                      }}
                      className="group cursor-pointer align-middle"
                    >
                      <TableCell className="px-3 py-3 pl-4 min-w-[14rem] max-w-[24rem]">
                        <a href={destination} className="inline-flex items-start gap-2 font-semibold text-foreground max-w-full leading-snug">
                          <span className="size-2.5 rounded-full shrink-0 mt-1" style={{ backgroundColor: segmentColor(segment.id, segments) }} />
                          <span className="break-words" title={segmentName(segment.id, segments)}>
                            {segmentName(segment.id, segments)}
                          </span>
                        </a>
                        {traitsHint && <div className="text-[11px] text-muted-foreground mt-0.5 pl-4.5 truncate">{traitsHint}</div>}
                      </TableCell>
                      <TableCell className="px-3 py-3 text-right font-mono tabular-nums text-foreground whitespace-nowrap">
                        {(t?.offers ?? centroid.size).toLocaleString('en-US')}
                      </TableCell>
                      <TableCell className="px-3 py-3 text-right font-mono tabular-nums text-foreground whitespace-nowrap">
                        {t ? t.unitsSold.toLocaleString('en-US') : '—'}
                      </TableCell>
                      <TableCell className={`px-3 py-3 text-right font-mono tabular-nums whitespace-nowrap ${(t?.profit ?? 0) < 0 ? 'text-destructive font-semibold' : 'text-foreground'}`}>
                        {t ? money(t.profit) : '—'}
                      </TableCell>
                      <TableCell className="px-3 py-3 text-muted-foreground whitespace-nowrap">{stabilitySummary(segment)}</TableCell>
                      <TableCell className="px-3 py-3 max-w-[16rem]">{pricingCell(segment.id)}</TableCell>
                      <TableCell className="pr-4 py-3 text-right text-muted-foreground">
                        <ChevronRight className="size-4 inline group-hover:text-foreground group-hover:translate-x-0.5 transition-all" />
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
              {rows.length > 0 && (() => {
                const totalOffers = rows.reduce((sum, c) => sum + (totalsBySegment.get(c.segment.id)?.offers ?? c.size), 0)
                const hasTotals = totals.length > 0
                const totalUnits = totals.reduce((sum, t) => sum + t.unitsSold, 0)
                const totalProfit = totals.reduce((sum, t) => sum + t.profit, 0)
                return (
                  <TableFooter className="border-t border-border bg-background/60 font-semibold text-foreground">
                    <TableRow className="hover:bg-transparent">
                      <TableCell className="px-3 py-2.5 pl-4">Total ({rows.length} segments)</TableCell>
                      <TableCell className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">{totalOffers.toLocaleString('en-US')}</TableCell>
                      <TableCell className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">{hasTotals ? totalUnits.toLocaleString('en-US') : '—'}</TableCell>
                      <TableCell className={`px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap ${hasTotals && totalProfit < 0 ? 'text-destructive' : ''}`}>
                        {hasTotals ? money(totalProfit) : '—'}
                      </TableCell>
                      <TableCell className="px-3 py-2.5 text-muted-foreground font-normal" colSpan={3}>
                        {movement ? `${movement.switchingSoon}${movement.capped ? '+' : ''} switching · ${movement.cycling} bouncing` : ''}
                      </TableCell>
                    </TableRow>
                  </TableFooter>
                )
              })()}
            </Table>
          </div>
        </div>
      )}
    </div>
  )
}
