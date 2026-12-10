import React, { useCallback, useEffect, useState } from 'react'
import { ArrowLeft, ArrowRight, ChevronRight, Edit2, RefreshCw, Repeat, Search, X } from 'lucide-react'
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
import { programsApi, type ProgramCard } from '../api/strategyPrograms'
import { href, navigate, useRoute } from '../router'
import { addDays, errorMessage, segmentColor, segmentName, yesterday } from '../utils/drift'
import { TRAITS, formatStrategyPair, money, suggestName } from '../utils/featureFormat'
import { rankSegmentTraits } from '../utils/fingerprint'
import type { MovementSummary, SegmentFlow } from '../utils/segmentMovement'
import { SegmentFingerprintRadar } from './SegmentFingerprintRadar'
import { SegmentPricing } from './SegmentPricing'
import { Badge, Button, CopyUuid, EmptyRow, ErrorBox, OfferCell, SegmentChip, SegmentedControl, SelectField, TableCard, UnderlineTabs } from './ui'
import { Card } from './ui/card'
import { Input } from './ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './ui/table'

const PER_PAGE = 20
const MOVEMENT_DAYS = 14
const MOVEMENT_PAGE_SIZE = 10

type SegmentTab = 'products' | 'movement' | 'traits'
type MovementSubTab = 'leaving' | 'joining' | 'bouncing'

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
  const movementSub: MovementSubTab = query.sub === 'joining' ? 'joining' : query.sub === 'bouncing' ? 'bouncing' : 'leaving'

  const [cluster, setCluster] = useState<Cluster | null | undefined>()
  const [totals, setTotals] = useState<SegmentMembershipTotals | null>(null)
  const [strategy, setStrategy] = useState<SegmentStrategy | null>(null)
  const [allStrategies, setAllStrategies] = useState<SegmentStrategy[]>([])
  const [programs, setPrograms] = useState<ProgramCard[] | null>(null)
  const [currentVersion, setCurrentVersion] = useState<number | null>(null)
  const [movement, setMovement] = useState<MovementSummary | null>(null)

  const [renaming, setRenaming] = useState<string | null>(null)
  const [renameBusy, setRenameBusy] = useState(false)
  const [renameError, setRenameError] = useState<string | null>(null)
  const [allTraits, setAllTraits] = useState(false)
  const [hoveredTraitGroup, setHoveredTraitGroup] = useState<string | null>(null)
  const [movementSearch, setMovementSearch] = useState('')
  const [movementPage, setMovementPage] = useState(0)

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
          const current = versions.find((v) => v.current)?.number ?? versions[0]?.number ?? null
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
        <a href={href(['segments'])} className="text-sm text-primary hover:underline inline-flex items-center gap-1">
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

  const switchMovementSub = (next: MovementSubTab) => {
    setMovementPage(0)
    navigate(href(['segments', segmentId], next === 'leaving' ? { tab: 'movement' } : { tab: 'movement', sub: next }), true)
  }

  const ownProgram = strategy?.strategyProgram
  const ownPricingLabel = ownProgram ? ownProgram.name : strategy && strategy.enabled ? formatStrategyPair(strategy.cutStrategy, strategy.hikeStrategy) : 'Global default'
  const pricingName = (id: number): string => {
    const strat = allStrategies.find((s) => s.segment.id === id)
    if (strat?.strategyProgram) return strat.strategyProgram.name
    if (strat && strat.enabled) return formatStrategyPair(strat.cutStrategy, strat.hikeStrategy)
    return 'Global default'
  }

  const flowList = (rows: SegmentFlow[], emptyText: string) => {
    const max = Math.max(...rows.map((r) => r.moves), 1)
    return rows.length === 0 ? (
      <p className="text-xs text-muted-foreground">{emptyText}</p>
    ) : (
      <ul className="space-y-2">
        {rows.slice(0, 6).map((row) => (
          <li key={row.segmentId} className="text-xs">
            <div className="flex items-start justify-between gap-3">
              <SegmentChip id={row.segmentId} segments={segments} full />
              <span className="font-mono tabular-nums text-foreground shrink-0">{row.moves}</span>
            </div>
            <div className="h-1 mt-1 rounded-full bg-muted overflow-hidden">
              <div className="h-full rounded-full bg-muted-foreground/60" style={{ width: `${(row.moves / max) * 100}%` }} />
            </div>
          </li>
        ))}
      </ul>
    )
  }

  const { allRanked: rankedTraits, keyShifts: keyTraitShifts } = rankSegmentTraits(featureNames, centroid.scaled, 0.15)
  const traitList = allTraits ? rankedTraits : keyTraitShifts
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
              <Input
                autoFocus
                maxLength={100}
                value={renaming}
                onChange={(e) => setRenaming(e.target.value)}
                aria-label="Segment name"
                className="h-9 text-base font-semibold min-w-64 flex-1 max-w-md"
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
                className="self-start text-xs text-muted-foreground hover:text-primary"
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
            <TableHead className={`px-4 py-3 font-medium whitespace-nowrap ${align === 'left' ? 'text-left' : 'text-right'}`}>
              <button
                type="button"
                onClick={() => toggleMemberSort(field, defaultDesc)}
                className={`inline-flex items-center gap-1 transition-colors ${active ? 'text-primary' : 'hover:text-foreground'}`}
              >
                <span>{label}</span>
                {active && <span className="text-[10px]">{desc ? '▼' : '▲'}</span>}
              </button>
            </TableHead>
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
              <SelectField
                value={sort}
                onChange={(next) => {
                  setSort(next)
                  setPage(0)
                }}
                ariaLabel="Sort products"
                options={MEMBER_SORTS}
              />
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
                    className="group p-3 hover:bg-muted/50 transition-colors cursor-pointer flex flex-col gap-1.5 text-xs"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <a
                        href={href(['offers', m.offerId])}
                        onClick={(e) => e.stopPropagation()}
                        className="font-medium text-foreground line-clamp-2 min-w-0 flex-1 leading-snug"
                      >
                        {m.productName}
                      </a>
                      <ChevronRight className="size-3.5 mt-0.5 shrink-0 text-muted-foreground group-hover:text-foreground group-hover:translate-x-0.5 transition-all" />
                    </div>
                    {/* the sort key (profit) leads the stats line, so the title keeps the full width */}
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted-foreground">
                      <span className="font-mono tabular-nums font-semibold">
                        <span className={m.profit < 0 ? 'text-destructive' : 'text-foreground'}>{money(m.profit)}</span> profit
                      </span>
                      <span>·</span>
                      <span className="font-mono tabular-nums">{m.unitsSold.toLocaleString('en-US')} {m.unitsSold === 1 ? 'unit' : 'units'}</span>
                      <span>·</span>
                      <span className="font-mono tabular-nums">{money(m.revenue)} rev</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted-foreground">
                      <CopyUuid id={m.offerId} />
                      <span>·</span>
                      <span className="font-mono tabular-nums">
                        {m.priceChanges} {m.priceChanges === 1 ? 'change' : 'changes'} ({m.paidPriceChanges} paid)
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
            <TableHeader>
              <TableRow>
                {memberSortHeader('productName', 'Product', 'left', false)}
                {memberSortHeader('unitsSold', 'Units')}
                {memberSortHeader('revenue', 'Revenue')}
                {memberSortHeader('profit', 'Profit')}
                {memberSortHeader('priceChanges', 'Price changes')}
              </TableRow>
            </TableHeader>
            <TableBody className="bg-card/40">
              {members.map((m) => (
                <TableRow
                  key={m.id}
                  onClick={() => navigate(href(['offers', m.offerId]))}
                  className="cursor-pointer"
                >
                  <OfferCell productName={m.productName} offerId={m.offerId} />
                  <TableCell className="px-4 py-3 text-right font-mono tabular-nums text-foreground">{m.unitsSold.toLocaleString('en-US')}</TableCell>
                  <TableCell className="px-4 py-3 text-right font-mono tabular-nums text-foreground">{money(m.revenue)}</TableCell>
                  <TableCell className={`px-4 py-3 text-right font-mono tabular-nums ${m.profit < 0 ? 'text-destructive font-semibold' : 'text-foreground'}`}>
                    {money(m.profit)}
                  </TableCell>
                  <TableCell className="px-4 py-3 text-right font-mono tabular-nums text-muted-foreground">
                    {m.priceChanges} ({m.paidPriceChanges} paid)
                  </TableCell>
                </TableRow>
              ))}
              {members.length === 0 && membersLoading && <EmptyRow columns={5}>Loading products…</EmptyRow>}
              {members.length === 0 && !membersLoading && <EmptyRow columns={5}>No sales figures recorded for this segment yet.</EmptyRow>}
            </TableBody>
          </TableCard>
        </section>
        )
      })()}

      {activeTab === 'movement' && (() => {
        if (!segMovement) {
          return (
            <section className="flex flex-col gap-4" aria-label="Movement">
              <div className="rounded-xl border border-border bg-card/60 p-6 text-xs text-muted-foreground">No movement data recorded for this segment yet.</div>
            </section>
          )
        }

        const q = movementSearch.trim().toLowerCase()
        const matchesDynamics = (row: AuctionDynamics, otherSegId: number) =>
          !q ||
          (row.productName ?? '').toLowerCase().includes(q) ||
          row.offerId.toLowerCase().includes(q) ||
          segmentName(otherSegId, segments).toLowerCase().includes(q)
        const filteredLeaving = segMovement.leaving.filter((r) => matchesDynamics(r, r.predictedSegment!))
        const filteredJoining = segMovement.arriving.filter((r) => matchesDynamics(r, r.segment))
        const filteredBouncing = segMovement.cycling.filter(
          (r) => !q || (r.productName ?? '').toLowerCase().includes(q) || r.offerId.toLowerCase().includes(q),
        )

        const activeTotal =
          movementSub === 'leaving' ? filteredLeaving.length : movementSub === 'joining' ? filteredJoining.length : filteredBouncing.length
        const totalPages = Math.max(1, Math.ceil(activeTotal / MOVEMENT_PAGE_SIZE))
        const safePage = Math.min(movementPage, totalPages - 1)
        const start = safePage * MOVEMENT_PAGE_SIZE
        const end = start + MOVEMENT_PAGE_SIZE

        const pageLeaving = movementSub === 'leaving' ? filteredLeaving.slice(start, end) : []
        const pageJoining = movementSub === 'joining' ? filteredJoining.slice(start, end) : []
        const pageBouncing = movementSub === 'bouncing' ? filteredBouncing.slice(start, end) : []

        const emptyQueueText = q
          ? `No offers match “${movementSearch.trim()}”.`
          : movementSub === 'leaving'
            ? 'No offers are expected to leave in the next 7 days.'
            : movementSub === 'joining'
              ? 'No offers are expected to join in the next 7 days.'
              : `No offer in this segment bounced in the last ${MOVEMENT_DAYS} days.`

        return (
          <section className="flex flex-col gap-4" aria-label="Movement">
            {/* Compact full-width 14-day flows strip */}
            <div className="rounded-xl border border-border bg-card/60 p-4 flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs border-b border-border/60 pb-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">14-day flows</span>
                  <span className="text-muted-foreground">
                    <strong className="font-mono text-foreground">{segMovement.movedOut}</strong> left ·{' '}
                    <strong className="font-mono text-foreground">{segMovement.movedIn}</strong> joined
                  </span>
                </div>
                <a href={href(['movement'])} className="text-primary hover:underline font-medium inline-flex items-center gap-1">
                  <span>Open Movement</span>
                  <ArrowRight className="size-3.5" />
                </a>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-5 items-start">
                <div>
                  <div className="text-[11px] uppercase tracking-wider text-muted-foreground mb-2">
                    Outgoing ({segMovement.movedOut})
                  </div>
                  {flowList(segMovement.destinations, 'None left.')}
                </div>
                <div>
                  <div className="text-[11px] uppercase tracking-wider text-muted-foreground mb-2">
                    Incoming ({segMovement.movedIn})
                  </div>
                  {flowList(segMovement.origins, 'None joined.')}
                </div>
              </div>
            </div>

            {/* Sub-tabs + single search bar */}
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5">
              <SegmentedControl<MovementSubTab>
                value={movementSub}
                ariaLabel="Movement queues"
                options={[
                  { value: 'leaving', label: `Leaving soon (${segMovement.leaving.length})` },
                  { value: 'joining', label: `Joining soon (${segMovement.arriving.length})` },
                  { value: 'bouncing', label: `Bouncing (${segMovement.cycling.length})` },
                ]}
                onChange={switchMovementSub}
              />

              <div className="relative w-full md:w-72">
                <Search className="w-4 h-4 text-muted-foreground absolute left-3 top-2 pointer-events-none" />
                <Input
                  type="text"
                  value={movementSearch}
                  onChange={(e) => {
                    setMovementSearch(e.target.value)
                    setMovementPage(0)
                  }}
                  placeholder="Filter by offer or segment…"
                  aria-label="Filter movement offers"
                  className="w-full pl-9 pr-8 text-xs"
                />
                {movementSearch && (
                  <button
                    type="button"
                    onClick={() => {
                      setMovementSearch('')
                      setMovementPage(0)
                    }}
                    aria-label="Clear filter"
                    className="absolute right-2 top-1.5 p-0.5 rounded text-muted-foreground hover:text-foreground hover:bg-muted/70"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            {/* Single full-width paginated table / narrow 2-line cards */}
            <TableCard
              page={safePage}
              totalPages={totalPages}
              totalCount={activeTotal}
              pageSize={MOVEMENT_PAGE_SIZE}
              loading={false}
              onPage={setMovementPage}
              cards={
                <div className="divide-y divide-border/60 bg-card/40">
                  {movementSub !== 'bouncing' &&
                    (movementSub === 'leaving' ? pageLeaving : pageJoining).map((row) => {
                      const other = movementSub === 'leaving' ? row.predictedSegment! : row.segment
                      const otherLabel = pricingName(other)
                      const ruleChanges = ownPricingLabel !== otherLabel
                      const days = row.daysToSwitch ?? 7
                      return (
                        <div
                          key={row.offerId}
                          onClick={() => navigate(href(['offers', row.offerId]))}
                          className="p-3 hover:bg-muted/50 transition-colors cursor-pointer flex flex-col gap-1.5 text-xs"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <a
                              href={href(['offers', row.offerId])}
                              onClick={(e) => e.stopPropagation()}
                              className="font-medium text-foreground line-clamp-2 leading-snug min-w-0 flex-1"
                            >
                              {row.productName ?? row.offerId}
                            </a>
                            <Badge variant={days <= 2 ? 'destructive' : 'warning'} className="shrink-0">
                              {when(days)}
                            </Badge>
                          </div>
                          <div className="flex flex-col gap-0.5 text-[11px]">
                            <div className="flex items-start gap-1.5">
                              <span className="text-muted-foreground shrink-0">{movementSub === 'leaving' ? '→' : '←'}</span>
                              <SegmentChip id={other} segments={segments} full />
                            </div>
                            {ruleChanges && (
                              <span className="text-warning pl-4">
                                {movementSub === 'leaving' ? `→ ${otherLabel}` : `From ${otherLabel}`}
                              </span>
                            )}
                          </div>
                        </div>
                      )
                    })}

                  {movementSub === 'bouncing' &&
                    pageBouncing.map((row) => (
                      <div
                        key={row.offerId}
                        onClick={() => navigate(href(['offers', row.offerId]))}
                        className="p-3 hover:bg-muted/50 transition-colors cursor-pointer flex flex-col gap-1.5 text-xs"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <a
                            href={href(['offers', row.offerId])}
                            onClick={(e) => e.stopPropagation()}
                            className="font-medium text-foreground line-clamp-2 leading-snug min-w-0 flex-1"
                          >
                            {row.productName ?? row.offerId}
                          </a>
                          <Badge variant="neutral" className="shrink-0 font-mono">
                            <Repeat className="size-3" />
                            {row.cycles} {row.cycles === 1 ? 'switch' : 'switches'}
                          </Badge>
                        </div>
                        <div className="flex flex-wrap items-center gap-x-2 text-[11px] text-muted-foreground font-mono">
                          <span>{row.moves} moves</span>
                          <span>·</span>
                          <span>{row.segments} segments</span>
                          <span>·</span>
                          <span>last {row.lastChangeDay}</span>
                        </div>
                      </div>
                    ))}

                  {activeTotal === 0 && (
                    <div className="p-6 text-center text-xs text-muted-foreground flex flex-col items-center gap-2">
                      <span>{emptyQueueText}</span>
                      {q && (
                        <Button
                          variant="outline"
                          onClick={() => {
                            setMovementSearch('')
                            setMovementPage(0)
                          }}
                        >
                          Clear filter
                        </Button>
                      )}
                    </div>
                  )}
                </div>
              }
            >
              <TableHeader>
                {movementSub === 'bouncing' ? (
                  <TableRow>
                    <TableHead className="px-4 py-3">Offer</TableHead>
                    <TableHead className="px-4 py-3">Activity</TableHead>
                    <TableHead className="px-4 py-3 whitespace-nowrap">Last change</TableHead>
                    <TableHead className="px-4 py-3 text-right whitespace-nowrap">Cycles</TableHead>
                  </TableRow>
                ) : (
                  <TableRow>
                    <TableHead className="px-4 py-3">Offer</TableHead>
                    <TableHead className="px-4 py-3">{movementSub === 'leaving' ? 'Moving to' : 'Coming from'}</TableHead>
                    <TableHead className="px-4 py-3">{movementSub === 'leaving' ? 'New strategy' : 'Incoming strategy'}</TableHead>
                    <TableHead className="px-4 py-3 text-right whitespace-nowrap">ETA</TableHead>
                  </TableRow>
                )}
              </TableHeader>
              <TableBody className="bg-card/40">
                {movementSub !== 'bouncing' &&
                  (movementSub === 'leaving' ? pageLeaving : pageJoining).map((row) => {
                    const other = movementSub === 'leaving' ? row.predictedSegment! : row.segment
                    const otherLabel = pricingName(other)
                    const ruleChanges = ownPricingLabel !== otherLabel
                    const days = row.daysToSwitch ?? 7
                    return (
                      <TableRow
                        key={row.offerId}
                        onClick={() => navigate(href(['offers', row.offerId]))}
                        className="cursor-pointer align-middle"
                      >
                        <OfferCell productName={row.productName} offerId={row.offerId} />
                        <TableCell className="px-4 py-3">
                          <SegmentChip id={other} segments={segments} full />
                        </TableCell>
                        <TableCell className="px-4 py-3 whitespace-nowrap">
                          {ruleChanges ? (
                            <span className="text-warning font-medium">
                              {movementSub === 'leaving' ? `→ ${otherLabel}` : `From ${otherLabel}`}
                            </span>
                          ) : (
                            <span className="text-muted-foreground">No change</span>
                          )}
                        </TableCell>
                        <TableCell className="px-4 py-3 text-right whitespace-nowrap">
                          <Badge variant={days <= 2 ? 'destructive' : 'warning'}>{when(days)}</Badge>
                        </TableCell>
                      </TableRow>
                    )
                  })}

                {movementSub === 'bouncing' &&
                  pageBouncing.map((row) => (
                    <TableRow
                      key={row.offerId}
                      onClick={() => navigate(href(['offers', row.offerId]))}
                      className="cursor-pointer align-middle"
                    >
                      <OfferCell productName={row.productName} offerId={row.offerId} />
                      <TableCell className="px-4 py-3 font-mono text-muted-foreground whitespace-nowrap">
                        {row.moves} moves · {row.segments} segments
                      </TableCell>
                      <TableCell className="px-4 py-3 font-mono text-muted-foreground whitespace-nowrap">{row.lastChangeDay}</TableCell>
                      <TableCell className="px-4 py-3 text-right whitespace-nowrap">
                        <Badge variant="neutral" className="font-mono">
                          <Repeat className="size-3" />
                          {row.cycles} {row.cycles === 1 ? 'switch' : 'switches'}
                        </Badge>
                      </TableCell>
                    </TableRow>
                  ))}

                {activeTotal === 0 && (
                  <EmptyRow columns={4}>
                    <div className="flex flex-col items-center gap-2">
                      <span>{emptyQueueText}</span>
                      {q && (
                        <Button
                          variant="outline"
                          onClick={() => {
                            setMovementSearch('')
                            setMovementPage(0)
                          }}
                        >
                          Clear filter
                        </Button>
                      )}
                    </div>
                  </EmptyRow>
                )}
              </TableBody>
            </TableCard>
          </section>
        )
      })()}

      {activeTab === 'traits' && (() => {
        const scales = (cluster.scalerStats && 'scales' in cluster.scalerStats ? cluster.scalerStats.scales : cluster.scalerStats) as
          | Record<string, { center: number; scale: number }>
          | undefined
        return (
        <div className="grid grid-cols-1 lg:grid-cols-[340px_minmax(0,1fr)] gap-4 items-start">
          <Card role="region" aria-label="Segment fingerprint" className="border border-border ring-0 bg-card/60 p-4 gap-3">
            <div>
              <h2 className="text-sm font-semibold text-foreground">Segment fingerprint</h2>
              <p className="text-xs text-muted-foreground">Profile vs typical market offer.</p>
            </div>
            <SegmentFingerprintRadar
              current={{
                label: 'This segment',
                featureNames,
                scaled: centroid.scaled,
                source: centroid.source,
              }}
              useMedianBaseline
              accentColor={segmentColor(segmentId, segments)}
              compactLabels
              compactDriversList
              activeGroup={hoveredTraitGroup}
              onHoveredGroupChange={setHoveredTraitGroup}
              ariaLabel="Segment 5-axis profile compared to market median"
            />
          </Card>

          <section className="rounded-xl border border-border bg-card/60 overflow-hidden min-w-0" aria-label="Market traits">
          <div className="px-4 py-3 border-b border-border flex items-start sm:items-center justify-between gap-2">
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-foreground">Market traits</h2>
              <p className="text-xs text-muted-foreground">
                {allTraits
                  ? `All ${rankedTraits.length} traits compared with typical offer (median).`
                  : `${keyTraitShifts.length} key ${keyTraitShifts.length === 1 ? 'shift' : 'shifts'} from typical market offer (median).`}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setAllTraits((v) => !v)}
              className="shrink-0 text-xs text-primary hover:underline font-medium"
            >
              {allTraits ? 'Key shifts only' : `Show all ${featureNames.length} traits`}
            </button>
          </div>

          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="py-2.5 pl-3 sm:pl-4 pr-2 sm:pr-3">Feature</TableHead>
                <TableHead className="px-2 sm:px-3 py-2.5 text-right whitespace-nowrap">Segment avg</TableHead>
                <TableHead className="hidden sm:table-cell px-2 sm:px-3 py-2.5 text-right whitespace-nowrap">Typical</TableHead>
                <TableHead className="py-2.5 pl-2 sm:pl-3 pr-3 sm:pr-4 text-right whitespace-nowrap">vs Typical</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {traitList.map((item) => {
                const center = scales?.[item.name]?.center
                const isGroupActive = Boolean(item.group && item.group === hoveredTraitGroup)
                const isDimmedTypical = allTraits && item.direction === 'flat'
                return (
                  <TableRow
                    key={item.name}
                    title={TRAITS[item.name].hint}
                    onMouseEnter={() => setHoveredTraitGroup(item.group)}
                    onMouseLeave={() => setHoveredTraitGroup((prev) => (prev === item.group ? null : prev))}
                    className={`${isGroupActive ? 'bg-muted/65' : ''} ${isDimmedTypical ? 'opacity-60' : ''} transition-colors`}
                  >
                    <TableCell className="py-2.5 pl-3 sm:pl-4 pr-2 sm:pr-3 text-foreground">
                      <div className="font-medium sm:font-normal">{TRAITS[item.name].label}</div>
                      <div className="sm:hidden text-[11px] text-muted-foreground font-mono tabular-nums mt-0.5">
                        Typical {center !== undefined ? TRAITS[item.name].format(center) : '—'}
                      </div>
                    </TableCell>
                    <TableCell className="px-2 sm:px-3 py-2.5 text-right font-mono tabular-nums text-foreground whitespace-nowrap">
                      {TRAITS[item.name].format(centroid.source[item.index])}
                    </TableCell>
                    <TableCell className="hidden sm:table-cell px-2 sm:px-3 py-2.5 text-right font-mono tabular-nums text-muted-foreground whitespace-nowrap">
                      {center !== undefined ? TRAITS[item.name].format(center) : '—'}
                    </TableCell>
                    <TableCell className="py-2.5 pl-2 sm:pl-3 pr-3 sm:pr-4 text-right whitespace-nowrap font-medium">
                      {item.direction === 'up' ? (
                        <span className="text-amber-700 dark:text-amber-400">
                          ↑ Above<span className="hidden sm:inline"> typical</span>
                        </span>
                      ) : item.direction === 'down' ? (
                        <span className="text-sky-700 dark:text-sky-400">
                          ↓ Below<span className="hidden sm:inline"> typical</span>
                        </span>
                      ) : (
                        <span className="text-muted-foreground">Typical</span>
                      )}
                    </TableCell>
                  </TableRow>
                )
              })}
              {traitList.length === 0 && (
                <EmptyRow columns={4}>
                  <div className="flex flex-col items-center gap-2 text-xs">
                    <span>No traits shifted materially from a typical market offer.</span>
                    <Button variant="outline" onClick={() => setAllTraits(true)}>
                      Show all {featureNames.length} traits
                    </Button>
                  </div>
                </EmptyRow>
              )}
            </TableBody>
          </Table>
        </section>
        </div>
        )
      })()}
    </div>
  )
}
