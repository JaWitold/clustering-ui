import React, { useCallback, useEffect, useState } from 'react'
import { ArrowLeft, ArrowRight, ChevronRight, Edit2, RefreshCw, Repeat } from 'lucide-react'
import type {
  AuctionDynamics,
  Centroid,
  Cluster,
  ClusterMembership,
  SegmentMembershipTotals,
  SegmentStrategy,
} from '../types/clustering'
import { FEATURE_GROUPS } from '../types/clustering'
import { api } from '../api/client'
import { loadMovement } from '../api/movement'
import { programsApi, type StrategyProgram } from '../api/strategyPrograms'
import { href, navigate, useRoute } from '../router'
import { addDays, errorMessage, segmentColor, segmentName, yesterday } from '../utils/drift'
import { KEY_TRAITS, TRAITS, formatStrategyPair, level, money, suggestName } from '../utils/featureFormat'
import type { MovementSummary, SegmentFlow } from '../utils/segmentMovement'
import { SegmentPricing } from './SegmentPricing'
import { Badge, Button, CopyUuid, EmptyRow, ErrorBox, INPUT, OfferCell, SegmentChip, TableCard, UnderlineTabs } from './ui'

const PER_PAGE = 20
const MOVEMENT_DAYS = 14
const MOVEMENT_LIMIT = 12

type SegmentTab = 'products' | 'movement' | 'traits'

const MEMBER_SORTS = [
  { value: '-profit', label: 'Profit' },
  { value: '-revenue', label: 'Revenue' },
  { value: '-unitsSold', label: 'Units sold' },
  { value: '-priceChanges', label: 'Price changes' },
  { value: 'distance', label: 'Most typical first' },
]

const when = (days: number): string => (days === 1 ? 'tomorrow' : `in ${days} days`)

/** One live segment: header + pricing rule at top, URL-synced tabs for Products, Movement, and Market traits. */
export const SegmentPage: React.FC<{ segmentId: number }> = ({ segmentId }) => {
  const { query } = useRoute()
  const activeTab: SegmentTab = query.tab === 'movement' ? 'movement' : query.tab === 'traits' ? 'traits' : 'products'

  const [cluster, setCluster] = useState<Cluster | null | undefined>()
  const [totals, setTotals] = useState<SegmentMembershipTotals | null>(null)
  const [strategy, setStrategy] = useState<SegmentStrategy | null>(null)
  const [allStrategies, setAllStrategies] = useState<SegmentStrategy[]>([])
  const [programs, setPrograms] = useState<StrategyProgram[] | null>(null)
  const [currentVersion, setCurrentVersion] = useState<number | null>(null)
  const [movement, setMovement] = useState<MovementSummary | null>(null)

  const [renaming, setRenaming] = useState<string | null>(null)
  const [renameBusy, setRenameBusy] = useState(false)
  const [renameError, setRenameError] = useState<string | null>(null)
  const [allTraits, setAllTraits] = useState(false)

  const [sort, setSort] = useState('-profit')
  const [page, setPage] = useState(0)
  const [members, setMembers] = useState<ClusterMembership[]>([])
  const [memberPages, setMemberPages] = useState<number | undefined>()
  const [memberTotal, setMemberTotal] = useState<number | undefined>()
  const [membersLoading, setMembersLoading] = useState(false)
  const [membersError, setMembersError] = useState<string | null>(null)

  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const promoted = await api.listClusters({ marking: 'Promoted', 'per-page': 100 })
      const live = promoted[0] ?? null
      if (!live) {
        setCluster(null)
        return
      }
      const [detail, allTotals, mappings] = await Promise.all([
        api.getCluster(live.id),
        api.getMembershipTotals(live.id),
        api.listSegmentStrategies(),
      ])
      setCluster(detail)
      setTotals(allTotals.find((t) => t.segmentId === segmentId) ?? null)
      setAllStrategies(mappings)
      setStrategy(mappings.find((s) => s.segment.id === segmentId) ?? null)

      const day = yesterday()
      loadMovement(day, addDays(day, -(MOVEMENT_DAYS - 1)), day)
        .then(setMovement)
        .catch(() => setMovement(null))

      programsApi
        .versions()
        .then(async (versions) => {
          const current = versions.find((v) => v.current)?.version ?? versions[0]?.version ?? null
          setCurrentVersion(current)
          setPrograms(current ? await programsApi.list({ languageVersion: current }) : [])
        })
        .catch(() => {
          setCurrentVersion(null)
          setPrograms(null)
        })
    } catch (err) {
      setError(errorMessage(err))
    }
  }, [segmentId])

  useEffect(() => {
    Promise.resolve().then(() => load())
  }, [load])

  useEffect(() => {
    if (!cluster) return
    let stale = false
    Promise.resolve()
      .then(() => {
        if (!stale) {
          setMembersLoading(true)
          setMembersError(null)
        }
        return api.listMemberships({ cluster: cluster.id, segment: segmentId, sort, page, 'per-page': PER_PAGE })
      })
      .then((res) => {
        if (stale) return
        setMembers(res.memberships)
        setMemberPages(res.totalPages)
        setMemberTotal(res.totalCount)
      })
      .catch((err) => !stale && setMembersError(errorMessage(err)))
      .finally(() => !stale && setMembersLoading(false))
    return () => {
      stale = true
    }
  }, [cluster, segmentId, sort, page])

  if (error) return <ErrorBox message={error} />

  if (cluster === undefined) {
    return (
      <div className="flex items-center justify-center gap-2 py-24 text-sm text-muted-foreground">
        <RefreshCw className="size-4 animate-spin" />
        <span>Loading segment…</span>
      </div>
    )
  }

  const centroid: Centroid | undefined = cluster?.centroids?.find((c) => c.segment.id === segmentId)
  if (!cluster || !centroid) {
    return (
      <div className="py-24 text-center flex flex-col items-center gap-3">
        <h1 className="text-lg font-semibold text-foreground">Segment #{segmentId} is not in the live grouping</h1>
        <p className="text-sm text-muted-foreground">It may belong to a draft or retired grouping.</p>
        <a href={href(['segments'])} className="text-sm text-purple-300 hover:underline inline-flex items-center gap-1">
          <ArrowLeft className="size-3.5" /> Back to Segments
        </a>
      </div>
    )
  }

  const segments = (cluster.centroids ?? []).map((c) => c.segment)
  const segment = centroid.segment
  const featureNames = cluster.featureNames ?? Object.keys(FEATURE_GROUPS)
  const suggestion = suggestName(featureNames, centroid.scaled)
  const segMovement = movement?.bySegment.get(segmentId)

  const switchTab = (next: SegmentTab) => {
    navigate(href(['segments', segmentId], next === 'products' ? {} : { tab: next }), true)
  }

  const saveRename = async (e: React.FormEvent) => {
    e.preventDefault()
    if (renaming === null) return
    setRenameBusy(true)
    setRenameError(null)
    try {
      await api.updateSegment(segmentId, renaming.trim())
      await load()
      setRenaming(null)
    } catch (err) {
      setRenameError(errorMessage(err))
    } finally {
      setRenameBusy(false)
    }
  }

  const ownProgram = programs?.find((p) => p.segments.some((s) => s.id === segmentId))
  const ownPricingLabel = ownProgram ? ownProgram.name : strategy && strategy.enabled ? formatStrategyPair(strategy.cutStrategy, strategy.hikeStrategy) : 'Global default'
  const pricingName = (id: number): string => {
    const prog = programs?.find((p) => p.segments.some((s) => s.id === id))
    if (prog) return prog.name
    const strat = allStrategies.find((s) => s.segment.id === id)
    if (strat && strat.enabled) return formatStrategyPair(strat.cutStrategy, strat.hikeStrategy)
    return 'Global default'
  }

  const movementRow = (row: AuctionDynamics, other: number, direction: 'out' | 'in') => {
    const otherProgram = programs?.find((p) => p.segments.some((s) => s.id === other))
    const changes = ownProgram || otherProgram ? ownProgram?.id !== otherProgram?.id : false
    const days = row.daysToSwitch ?? 7
    const otherLabel = otherProgram?.name ?? pricingName(other)
    return (
      <li key={row.offerId}>
        <a href={href(['offers', row.offerId])} className="flex items-start justify-between gap-3 py-2.5 px-3 hover:bg-muted/35 transition-colors">
          <div className="min-w-0">
            <div className="text-xs font-medium text-foreground line-clamp-2 leading-snug">{row.productName ?? row.offerId}</div>
            <div className="flex flex-wrap items-center gap-1.5 mt-1 text-[11px] text-muted-foreground">
              <span>{direction === 'out' ? 'to' : 'from'}</span>
              <SegmentChip id={other} segments={segments} />
            </div>
            {changes && (
              <div className="mt-1 text-[11px] text-amber-300/90">
                {direction === 'out' ? `${ownPricingLabel} → ${otherLabel}` : `${otherLabel} → ${ownPricingLabel}`}
              </div>
            )}
          </div>
          <Badge variant={days <= 2 ? 'destructive' : 'warning'} className="shrink-0">
            {when(days)}
          </Badge>
        </a>
      </li>
    )
  }

  const flowList = (rows: SegmentFlow[], emptyText: string) => {
    const max = Math.max(...rows.map((r) => r.moves), 1)
    return rows.length === 0 ? (
      <p className="text-xs text-muted-foreground">{emptyText}</p>
    ) : (
      <ul className="space-y-2.5">
        {rows.slice(0, 6).map((row) => (
          <li key={row.segmentId} className="text-xs">
            <div className="flex items-center justify-between gap-2">
              <SegmentChip id={row.segmentId} segments={segments} />
              <span className="font-mono text-muted-foreground">{row.moves}</span>
            </div>
            <div className="h-1.5 mt-1 rounded-full bg-slate-800/80 overflow-hidden">
              <div className="h-full rounded-full bg-slate-500/75" style={{ width: `${(row.moves / max) * 100}%` }} />
            </div>
          </li>
        ))}
      </ul>
    )
  }

  const defining = featureNames.filter((n, idx) => KEY_TRAITS.includes(n) || level(centroid.scaled[idx]) !== 'Typical')
  const traitList = allTraits ? featureNames : defining
  const offerCount = totals?.offers ?? centroid.size

  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-col gap-3">
        <a href={href(['segments'])} className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground self-start">
          <ArrowLeft className="size-3.5" />
          <span>Segments</span>
        </a>

        {renaming !== null ? (
          <form onSubmit={saveRename} className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <input
                autoFocus
                maxLength={100}
                value={renaming}
                onChange={(e) => setRenaming(e.target.value)}
                aria-label="Segment name"
                className={`${INPUT} text-base font-semibold min-w-64 flex-1 max-w-md py-1.5`}
              />
              <Button type="submit" disabled={renameBusy} variant="default">
                {renameBusy ? 'Saving…' : 'Save'}
              </Button>
              <Button
                type="button"
                onClick={() => {
                  setRenaming(null)
                  setRenameError(null)
                }}
                variant="outline"
              >
                Cancel
              </Button>
            </div>
            {suggestion !== segment.name && (
              <button
                type="button"
                onClick={() => {
                  setRenameError(null)
                  setRenaming(suggestion)
                }}
                className="self-start text-xs text-muted-foreground hover:text-purple-300"
              >
                Use suggested: <span className="underline">{suggestion}</span>
              </button>
            )}
          </form>
        ) : (
          <div className="flex items-start gap-2.5">
            <span className="size-3.5 rounded-full shrink-0 mt-1.5" style={{ backgroundColor: segmentColor(segmentId, segments) }} />
            <h1 className="text-lg sm:text-xl font-bold text-foreground min-w-0 flex-1 leading-snug">{segmentName(segmentId, segments)}</h1>
            <button
              onClick={() => {
                setRenameError(null)
                setRenaming(segment.name ?? '')
              }}
              title="Rename segment"
              aria-label="Rename segment"
              className="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted/60 shrink-0 mt-0.5"
            >
              <Edit2 className="size-4" />
            </button>
          </div>
        )}
        {renameError && <ErrorBox message={renameError} />}

        <div className="flex flex-wrap items-center gap-x-6 gap-y-1.5 text-xs text-muted-foreground">
          <span>
            <strong className="font-mono text-foreground">{offerCount.toLocaleString('en-US')}</strong> offers · grouping #{cluster.id}
          </span>
          {totals ? (
            <>
              <span>
                14d units: <strong className="font-mono text-foreground">{totals.unitsSold.toLocaleString('en-US')}</strong>
              </span>
              <span>
                Revenue: <strong className="font-mono text-foreground">{money(totals.revenue)}</strong>
              </span>
              <span>
                Profit: <strong className={`font-mono ${totals.profit < 0 ? 'text-destructive' : 'text-foreground'}`}>{money(totals.profit)}</strong>
              </span>
            </>
          ) : (
            <span>14-day sales figures are not recorded yet.</span>
          )}
        </div>
      </header>

      <SegmentPricing segment={segment} strategy={strategy} programs={programs} currentVersion={currentVersion} onChanged={load} />

      <UnderlineTabs<SegmentTab>
        value={activeTab}
        ariaLabel="Segment sections"
        tabs={[
          { id: 'products', label: 'Products', count: memberTotal ?? offerCount },
          { id: 'movement', label: 'Movement' },
          { id: 'traits', label: 'Market traits', count: featureNames.length },
        ]}
        onChange={switchTab}
      />

      {activeTab === 'products' && (() => {
        const toggleMemberSort = (field: string, defaultDesc = true) => {
          const next = sort === `-${field}` ? field : sort === field ? `-${field}` : defaultDesc ? `-${field}` : field
          setSort(next)
          setPage(0)
        }
        const memberSortHeader = (field: string, label: string, align: 'left' | 'right' = 'right', defaultDesc = true) => {
          const desc = sort === `-${field}`
          const asc = sort === field
          const active = desc || asc
          return (
            <th className={`px-4 py-3 font-medium whitespace-nowrap ${align === 'left' ? 'text-left' : 'text-right'}`}>
              <button
                type="button"
                onClick={() => toggleMemberSort(field, defaultDesc)}
                className={`inline-flex items-center gap-1 transition-colors ${active ? 'text-purple-300' : 'hover:text-foreground'}`}
              >
                <span>{label}</span>
                {active && <span className="text-[10px]">{desc ? '▼' : '▲'}</span>}
              </button>
            </th>
          )
        }
        return (
        <section className="flex flex-col gap-3" aria-label="Products">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-muted-foreground">
              {memberTotal !== undefined ? `${memberTotal.toLocaleString('en-US')} offers` : 'Offers'} · sales in the 14 days before the grouping was made.
            </p>
            <label className="md:hidden flex items-center gap-2 text-xs text-muted-foreground shrink-0">
              <span>Sort</span>
              <select
                value={sort}
                onChange={(e) => {
                  setSort(e.target.value)
                  setPage(0)
                }}
                aria-label="Sort products"
                className={INPUT}
              >
                {MEMBER_SORTS.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {membersError && <ErrorBox message={membersError} />}

          <TableCard
            page={page}
            totalPages={memberPages}
            loading={membersLoading}
            onPage={setPage}
            cards={
              <div className="divide-y divide-border/60 bg-card/40">
                {members.map((m) => (
                  <div
                    key={m.id}
                    onClick={() => navigate(href(['offers', m.offerId]))}
                    className="p-3 hover:bg-muted/35 transition-colors cursor-pointer flex flex-col gap-1.5 text-xs"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <a
                        href={href(['offers', m.offerId])}
                        onClick={(e) => e.stopPropagation()}
                        className="font-medium text-foreground hover:underline line-clamp-2 min-w-0 flex-1 leading-snug"
                      >
                        {m.productName}
                      </a>
                      <span className="inline-flex items-center gap-1 shrink-0 font-mono tabular-nums font-semibold">
                        <span className="text-[11px] font-sans font-normal text-muted-foreground">Profit</span>
                        <span className={m.profit < 0 ? 'text-destructive' : 'text-foreground'}>{money(m.profit)}</span>
                        <ChevronRight className="size-3.5 text-muted-foreground" />
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted-foreground">
                      <CopyUuid id={m.offerId} />
                      <span>·</span>
                      <span className="font-mono tabular-nums">{m.unitsSold.toLocaleString('en-US')} units</span>
                      <span>·</span>
                      <span className="font-mono tabular-nums">{money(m.revenue)} rev</span>
                      <span>·</span>
                      <span className="font-mono tabular-nums">
                        {m.priceChanges} changes ({m.paidPriceChanges} paid)
                      </span>
                    </div>
                  </div>
                ))}
                {members.length === 0 && (
                  <div className="p-6 text-center text-xs text-muted-foreground">
                    {membersLoading ? 'Loading products…' : 'No sales figures recorded for this segment yet.'}
                  </div>
                )}
              </div>
            }
          >
            <thead className="bg-background/60 text-muted-foreground font-medium">
              <tr>
                {memberSortHeader('productName', 'Product', 'left', false)}
                {memberSortHeader('unitsSold', 'Units')}
                {memberSortHeader('revenue', 'Revenue')}
                {memberSortHeader('profit', 'Profit')}
                {memberSortHeader('priceChanges', 'Price changes')}
              </tr>
            </thead>
            <tbody className="divide-y divide-border/60 bg-card/40">
              {members.map((m) => (
                <tr
                  key={m.id}
                  onClick={() => navigate(href(['offers', m.offerId]))}
                  className="hover:bg-muted/35 transition-colors cursor-pointer"
                >
                  <OfferCell productName={m.productName} offerId={m.offerId} />
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-foreground">{m.unitsSold.toLocaleString('en-US')}</td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-foreground">{money(m.revenue)}</td>
                  <td className={`px-4 py-3 text-right font-mono tabular-nums ${m.profit < 0 ? 'text-destructive font-semibold' : 'text-foreground'}`}>
                    {money(m.profit)}
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-muted-foreground">
                    {m.priceChanges} ({m.paidPriceChanges} paid)
                  </td>
                </tr>
              ))}
              {members.length === 0 && membersLoading && <EmptyRow columns={5}>Loading products…</EmptyRow>}
              {members.length === 0 && !membersLoading && <EmptyRow columns={5}>No sales figures recorded for this segment yet.</EmptyRow>}
            </tbody>
          </TableCard>
        </section>
        )
      })()}

      {activeTab === 'movement' && (
        <section className="flex flex-col gap-4" aria-label="Movement">
          {!segMovement ? (
            <div className="rounded-xl border border-border bg-card/60 p-6 text-xs text-muted-foreground">No movement data recorded for this segment yet.</div>
          ) : (
            <>
              <div className="rounded-xl border border-border bg-card/60 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-muted-foreground">
                  <strong className="font-mono text-foreground">{segMovement.leaving.length}</strong> leaving soon ·{' '}
                  <strong className="font-mono text-foreground">{segMovement.arriving.length}</strong> joining soon ·{' '}
                  <strong className="font-mono text-foreground">{segMovement.movedOut}</strong> left /{' '}
                  <strong className="font-mono text-foreground">{segMovement.movedIn}</strong> joined ·{' '}
                  <strong className="font-mono text-foreground">{segMovement.cycling.length}</strong> bouncing ({MOVEMENT_DAYS}d)
                </span>
                <a href={href(['movement'])} className="text-purple-300 hover:underline font-medium inline-flex items-center gap-1">
                  <span>Open Movement</span>
                  <ArrowRight className="size-3.5" />
                </a>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
                <div className="rounded-xl border border-border bg-card/60 overflow-hidden">
                  <div className="px-4 py-3 border-b border-border text-xs font-semibold text-foreground">About to leave (7d)</div>
                  {segMovement.leaving.length === 0 ? (
                    <p className="p-4 text-xs text-muted-foreground">No offers are expected to leave.</p>
                  ) : (
                    <ul className="divide-y divide-border/60">{segMovement.leaving.slice(0, MOVEMENT_LIMIT).map((row) => movementRow(row, row.predictedSegment!, 'out'))}</ul>
                  )}
                </div>

                <div className="rounded-xl border border-border bg-card/60 overflow-hidden">
                  <div className="px-4 py-3 border-b border-border text-xs font-semibold text-foreground">About to join (7d)</div>
                  {segMovement.arriving.length === 0 ? (
                    <p className="p-4 text-xs text-muted-foreground">No offers are expected to join.</p>
                  ) : (
                    <ul className="divide-y divide-border/60">{segMovement.arriving.slice(0, MOVEMENT_LIMIT).map((row) => movementRow(row, row.segment, 'in'))}</ul>
                  )}
                </div>
              </div>

              {(segMovement.cycling.length > 0 || segMovement.destinations.length > 0 || segMovement.origins.length > 0) && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
                  <div className="rounded-xl border border-border bg-card/60 p-4">
                    <h3 className="text-xs font-semibold text-foreground mb-3">14-day flows</h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <div className="text-[11px] uppercase tracking-wider text-muted-foreground mb-2">Where they went</div>
                        {flowList(segMovement.destinations, 'None left.')}
                      </div>
                      <div>
                        <div className="text-[11px] uppercase tracking-wider text-muted-foreground mb-2">Where they came from</div>
                        {flowList(segMovement.origins, 'None joined.')}
                      </div>
                    </div>
                  </div>

                  <div className="rounded-xl border border-border bg-card/60 overflow-hidden">
                    <div className="px-4 py-3 border-b border-border text-xs font-semibold text-foreground">Bouncing offers ({MOVEMENT_DAYS}d)</div>
                    {segMovement.cycling.length === 0 ? (
                      <p className="p-4 text-xs text-muted-foreground">No offer in this segment bounced.</p>
                    ) : (
                      <ul className="divide-y divide-border/60">
                        {segMovement.cycling.slice(0, MOVEMENT_LIMIT).map((row) => (
                          <li key={row.offerId}>
                            <a href={href(['offers', row.offerId])} className="flex items-start justify-between gap-3 px-4 py-2.5 hover:bg-muted/35 transition-colors">
                              <span className="text-xs text-foreground line-clamp-2 leading-snug min-w-0">{row.productName ?? row.offerId}</span>
                              <Badge variant="neutral" className="shrink-0 font-mono">
                                <Repeat className="size-3" />
                                {row.cycles} {row.cycles === 1 ? 'switch' : 'switches'}
                              </Badge>
                            </a>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              )}
            </>
          )}
        </section>
      )}

      {activeTab === 'traits' && (() => {
        const scales = (cluster.scalerStats && 'scales' in cluster.scalerStats ? cluster.scalerStats.scales : cluster.scalerStats) as
          | Record<string, { center: number; scale: number }>
          | undefined
        return (
        <section className="rounded-xl border border-border bg-card/60 overflow-hidden" aria-label="Market traits">
          <div className="px-4 py-3 border-b border-border flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-foreground">Market traits</h2>
              <p className="text-xs text-muted-foreground">Average market conditions compared with a typical offer (median).</p>
            </div>
            <button onClick={() => setAllTraits((v) => !v)} className="text-xs text-purple-300 hover:underline font-medium">
              {allTraits ? 'Key traits only' : `Show all ${featureNames.length} traits`}
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="border-b border-border bg-background/60 text-muted-foreground">
                <tr>
                  <th className="py-2.5 pl-3 sm:pl-4 pr-2 sm:pr-3 font-medium">Feature</th>
                  <th className="px-2 sm:px-3 py-2.5 font-medium text-right whitespace-nowrap">Segment avg</th>
                  <th className="hidden sm:table-cell px-2 sm:px-3 py-2.5 font-medium text-right whitespace-nowrap">Typical</th>
                  <th className="py-2.5 pl-2 sm:pl-3 pr-3 sm:pr-4 font-medium text-right whitespace-nowrap">vs Typical</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {traitList.map((name) => {
                  const i = featureNames.indexOf(name)
                  if (i < 0 || !TRAITS[name]) return null
                  const lvl = level(centroid.scaled[i])
                  const center = scales?.[name]?.center
                  return (
                    <tr key={name} title={TRAITS[name].hint} className="hover:bg-muted/25">
                      <td className="py-2.5 pl-3 sm:pl-4 pr-2 sm:pr-3 text-foreground">{TRAITS[name].label}</td>
                      <td className="px-2 sm:px-3 py-2.5 text-right font-mono tabular-nums text-foreground whitespace-nowrap">{TRAITS[name].format(centroid.source[i])}</td>
                      <td className="hidden sm:table-cell px-2 sm:px-3 py-2.5 text-right font-mono tabular-nums text-muted-foreground whitespace-nowrap">
                        {center !== undefined ? TRAITS[name].format(center) : '—'}
                      </td>
                      <td className="py-2.5 pl-2 sm:pl-3 pr-3 sm:pr-4 text-right whitespace-nowrap font-medium">
                        {lvl === 'High' ? (
                          <span className="text-foreground">↑ Above typical</span>
                        ) : lvl === 'Low' ? (
                          <span className="text-foreground/80">↓ Below typical</span>
                        ) : (
                          <span className="text-muted-foreground">Typical</span>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </section>
        )
      })()}
    </div>
  )
}
