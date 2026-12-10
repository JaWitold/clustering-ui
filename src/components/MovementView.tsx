import React, { useEffect, useMemo, useState } from 'react'
import { ArrowRight, ChevronRight } from 'lucide-react'
import type { AuctionDynamics, AuctionSegment, SegmentStrategy } from '../types/clustering'
import { api } from '../api/client'
import { href, navigate, parseRoute, useRoute } from '../router'
import { errorMessage, segmentName, signed, yesterday } from '../utils/drift'
import { formatStrategyPair } from '../utils/featureFormat'
import { useDataDay } from '../hooks/useDataDay'
import { Badge, Button, CopyUuid, EmptyRow, ErrorBox, IsoDateInput, OfferCell, SegmentChip, SegmentSelect, SegmentedControl, SelectField, SummaryStrip, TableCard, Toolbar } from './ui'
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from './ui/table'

const PER_PAGE = 20

const FORECAST_SORTS = [
  { value: 'daysToSwitch', label: 'Soonest switch' },
  { value: 'switchMargin', label: 'Smallest margin' },
  { value: 'switchMarginVelocity', label: 'Margin shrinking fastest' },
  { value: '-speed', label: 'Moving fastest' },
  { value: 'productName', label: 'Product name A–Z' },
]

/** Segment movement triage: upcoming switches, cross-rule pricing impact, and tracked offer drift. */
export const MovementView: React.FC = () => {
  const { query } = useRoute()
  // the day the data is from (header badge); '' until known, so nothing is fetched for a day about to change
  const dataDay = useDataDay()
  const defaultDay = dataDay === undefined ? '' : (dataDay ?? yesterday())
  const day = query.day || defaultDay
  const scope = query.scope === 'all' ? 'all' : 'switching'
  const segmentFilter = query.segment && /^\d+$/.test(query.segment) ? query.segment : ''
  const sort = FORECAST_SORTS.some((s) => s.value === query.sort) ? query.sort : 'daysToSwitch'
  const searchQuery = query.q ?? ''
  const page = query.page && /^\d+$/.test(query.page) ? Number(query.page) : 0

  const [segments, setSegments] = useState<AuctionSegment[]>([])
  const [liveSegmentIds, setLiveSegmentIds] = useState<Set<number> | null>(null)
  const [strategies, setStrategies] = useState<SegmentStrategy[]>([])
  const [searchDraft, setSearchDraft] = useState<{ url: string; value: string }>({ url: searchQuery, value: searchQuery })
  const searchInput = searchDraft.url === searchQuery ? searchDraft.value : searchQuery
  const setSearchInput = (value: string) => setSearchDraft({ url: searchQuery, value })

  const [rows, setRows] = useState<AuctionDynamics[]>([])
  const [switchingAll, setSwitchingAll] = useState<AuctionDynamics[]>([])
  const [totalCount, setTotalCount] = useState<number>()
  const [totalPages, setTotalPages] = useState<number>()
  const [capped, setCapped] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [reload, setReload] = useState(0)

  const patchQuery = (patch: Record<string, string | number | undefined>, replace = true) => {
    const next = {
      day: day === defaultDay ? undefined : day,
      scope: scope === 'all' ? 'all' : undefined,
      segment: segmentFilter || undefined,
      sort: sort === 'daysToSwitch' ? undefined : sort,
      q: searchQuery || undefined,
      page: page > 0 ? page : undefined,
      ...patch,
    }
    if (next.day === defaultDay) next.day = undefined
    if (next.scope === 'switching') next.scope = undefined
    if (next.sort === 'daysToSwitch') next.sort = undefined
    if (!next.page || Number(next.page) <= 0) next.page = undefined
    navigate(href(['movement'], next), replace)
  }

  // Debounce search query changes into URL
  useEffect(() => {
    if (searchInput === searchQuery) return
    const timer = setTimeout(() => {
      // read the URL now, not the render that started the timer: a filter changed meanwhile must survive
      const current = parseRoute(window.location.hash).query
      navigate(href(['movement'], { ...current, q: searchInput.trim() || undefined, page: undefined }), true)
    }, 250)
    return () => clearTimeout(timer)
  }, [searchInput]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    api.listAllSegments().then(setSegments).catch(console.error)
    // the filter offers the live grouping's segments only; without one, every segment
    api
      .listClusters({ marking: 'Promoted', 'per-page': 10 })
      .then((promoted) => (promoted[0] ? api.getCluster(promoted[0].id) : null))
      .then((live) => live?.centroids && setLiveSegmentIds(new Set(live.centroids.map((centroid) => centroid.segment.id))))
      .catch(console.error)
    api.listSegmentStrategies().then(setStrategies).catch(() => setStrategies([]))
  }, [])

  // Fetch soonest switching offers (up to 3 pages of 100) for summary counts and the default triage scope
  useEffect(() => {
    if (!day) return
    let cancelled = false
    const loadSoon = async () => {
      const collected: AuctionDynamics[] = []
      let isCapped = false
      let trackedTotal: number | undefined
      for (let p = 0; p < 3; p++) {
        const res = await api.listAuctionDynamics({ day, sort: 'daysToSwitch', page: p, 'per-page': 100 })
        if (p === 0) trackedTotal = res.totalCount
        collected.push(...res.dynamics.filter((r) => r.daysToSwitch !== null))
        const exhausted = res.dynamics.length < 100 || res.dynamics.some((r) => r.daysToSwitch === null)
        if (exhausted) break
        if (p === 2) isCapped = true
      }
      if (cancelled) return
      setSwitchingAll(collected)
      setCapped(isCapped)
      if (scope === 'switching') setTotalCount(trackedTotal)
    }

    if (scope === 'switching') Promise.resolve().then(() => !cancelled && setLoading(true))
    loadSoon()
      .catch((err) => {
        if (!cancelled && scope === 'switching') setError(errorMessage(err))
      })
      .finally(() => {
        if (!cancelled && scope === 'switching') setLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [day, reload, scope])

  // Fetch server-paginated table when viewing all tracked offers
  useEffect(() => {
    if (scope !== 'all' || !day) return
    let cancelled = false
    Promise.resolve()
      .then(() => {
        if (!cancelled) {
          setLoading(true)
          setError(null)
        }
        return api.listAuctionDynamics({
          day,
          sort,
          search: searchQuery || undefined,
          segment: segmentFilter ? Number(segmentFilter) : undefined,
          page,
          'per-page': PER_PAGE,
        })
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
  }, [scope, day, sort, searchQuery, segmentFilter, page, reload])

  const pricingLabelOf = useMemo(() => {
    const bySeg = new Map<number, string>()
    for (const s of strategies) {
      bySeg.set(s.segment.id, s.strategyProgram ? s.strategyProgram.name : s.enabled ? formatStrategyPair(s.cutStrategy, s.hikeStrategy) : 'Global default')
    }
    return (segId: number) => bySeg.get(segId) ?? 'Global default'
  }, [strategies])

  const filteredSwitching = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    const segNum = segmentFilter ? Number(segmentFilter) : null
    const list = switchingAll.filter((r) => {
      if (segNum !== null && r.segment !== segNum && r.predictedSegment !== segNum) return false
      if (!q) return true
      return (r.productName ?? '').toLowerCase().includes(q) || r.offerId.toLowerCase().includes(q) || r.productId.toLowerCase().includes(q)
    })
    return [...list].sort((a, b) => {
      if (sort === 'productName') return (a.productName ?? a.offerId).localeCompare(b.productName ?? b.offerId)
      if (sort === 'switchMargin') return (a.switchMargin ?? Infinity) - (b.switchMargin ?? Infinity)
      if (sort === 'switchMarginVelocity') return (a.switchMarginVelocity ?? Infinity) - (b.switchMarginVelocity ?? Infinity)
      if (sort === '-speed') return (b.speed ?? -Infinity) - (a.speed ?? -Infinity)
      return (a.daysToSwitch ?? Infinity) - (b.daysToSwitch ?? Infinity)
    })
  }, [switchingAll, searchQuery, segmentFilter, sort])

  const visibleRows = useMemo(() => {
    if (scope === 'all') return rows
    const start = page * PER_PAGE
    return filteredSwitching.slice(start, start + PER_PAGE)
  }, [scope, rows, filteredSwitching, page])

  const computedTotalPages = scope === 'all' ? totalPages : Math.max(1, Math.ceil(filteredSwitching.length / PER_PAGE))

  const tomorrowCount = switchingAll.filter((r) => r.daysToSwitch === 1).length
  const twoToThreeCount = switchingAll.filter((r) => r.daysToSwitch !== null && r.daysToSwitch >= 2 && r.daysToSwitch <= 3).length
  const fourPlusCount = switchingAll.filter((r) => r.daysToSwitch !== null && r.daysToSwitch >= 4).length
  const ruleChangeCount = switchingAll.filter(
    (r) => r.predictedSegment !== null && pricingLabelOf(r.segment) !== pricingLabelOf(r.predictedSegment),
  ).length

  return (
    <div className="flex flex-col gap-3.5">
      <header className="flex flex-col gap-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-xl font-bold text-foreground">Movement</h1>
          <div className="flex items-center gap-2 shrink-0">
            <label className="hidden sm:inline text-[11px] uppercase tracking-wider text-muted-foreground" htmlFor="movement-day">
              Day
            </label>
            <IsoDateInput
              id="movement-day"
              value={day}
              max={yesterday()}
              ariaLabel="Forecast day"
              onChange={(next) => next && patchQuery({ day: next, page: undefined })}
              className="w-36"
            />
            {defaultDay && day !== defaultDay && (
              <Button variant="outline" onClick={() => patchQuery({ day: defaultDay, page: undefined })}>
                Latest data
              </Button>
            )}
          </div>
        </div>
        <p className="text-xs text-muted-foreground">Offers nearing a segment switch and whether their pricing rule will change.</p>
      </header>

      <SummaryStrip
        items={[
          { label: 'Tomorrow', value: `${tomorrowCount}${capped ? '+' : ''}`, tone: tomorrowCount > 0 ? 'warning' : 'neutral' },
          { label: '2–3 days', value: `${twoToThreeCount}${capped ? '+' : ''}` },
          { label: '4–7 days', value: `${fourPlusCount}${capped ? '+' : ''}` },
          { label: 'Rule changes', value: `${ruleChangeCount}${capped ? '+' : ''}`, tone: ruleChangeCount > 0 ? 'warning' : 'neutral' },
          { label: 'Tracked', value: totalCount !== undefined ? totalCount.toLocaleString('en-US') : '—' },
        ]}
      />

      <Toolbar
        search={searchInput}
        placeholder="Filter table by product or ID…"
        onSearch={setSearchInput}
        loading={loading}
        onRefresh={() => setReload((n) => n + 1)}
      >
        <div className="flex flex-col sm:flex-row sm:items-center gap-2 w-full sm:w-auto min-w-0">
          <div className="self-start sm:self-auto">
            <SegmentedControl
              value={scope}
              ariaLabel="Offer scope"
              options={[
                { value: 'switching', label: `Switching soon (${switchingAll.length}${capped ? '+' : ''})` },
                { value: 'all', label: `All tracked (${totalCount !== undefined ? totalCount.toLocaleString('en-US') : '…'})` },
              ]}
              onChange={(next) => patchQuery({ scope: next, page: undefined })}
            />
          </div>
          <div className="grid grid-cols-2 sm:flex items-center gap-2 w-full sm:w-auto min-w-0">
            <SegmentSelect
              value={segmentFilter}
              segments={liveSegmentIds ? segments.filter((segment) => liveSegmentIds.has(segment.id) || String(segment.id) === segmentFilter) : segments}
              label="All segments"
              onChange={(value) => patchQuery({ segment: value || undefined, page: undefined })}
            />
            <SelectField
              value={sort}
              onChange={(next) => patchQuery({ sort: next, page: undefined })}
              ariaLabel="Sort movement"
              options={FORECAST_SORTS}
            />
          </div>
        </div>
      </Toolbar>

      {error && <ErrorBox message={error} />}

      <TableCard
        page={page}
        totalPages={computedTotalPages}
        loading={loading}
        onPage={(nextPage) => patchQuery({ page: nextPage })}
        breakpoint="lg"
        cards={
          <div className="divide-y divide-border/60 bg-card/40">
            {visibleRows.map((row) => {
              const currentRule = pricingLabelOf(row.segment)
              const nextRule = row.predictedSegment !== null ? pricingLabelOf(row.predictedSegment) : null
              const ruleChanges = nextRule !== null && nextRule !== currentRule
              return (
                <div
                  key={row.offerId}
                  onClick={(e) => {
                    if ((e.target as HTMLElement).closest('a')) return
                    navigate(href(['offers', row.offerId]))
                  }}
                  className="group p-3.5 hover:bg-muted/50 transition-colors cursor-pointer flex flex-col gap-2 text-xs"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <a
                        href={href(['offers', row.offerId])}
                        onClick={(e) => e.stopPropagation()}
                        className="font-medium text-foreground line-clamp-2"
                      >
                        {row.productName}
                      </a>
                      <CopyUuid id={row.offerId} prefix="Offer " className="mt-0.5" />
                    </div>
                    <div className="shrink-0 flex items-center gap-1.5">
                      {row.daysToSwitch !== null ? (
                        <Badge variant={row.daysToSwitch <= 1 ? 'destructive' : row.daysToSwitch <= 3 ? 'warning' : 'neutral'}>
                          {row.daysToSwitch === 1 ? 'tomorrow' : `${row.daysToSwitch} days`}
                        </Badge>
                      ) : (
                        <span className="text-[11px] text-muted-foreground">Stays</span>
                      )}
                      <ChevronRight className="size-3.5 text-muted-foreground group-hover:text-foreground group-hover:translate-x-0.5 transition-all duration-150 motion-reduce:transform-none" />
                    </div>
                  </div>

                  <div className="flex flex-col gap-1 text-[11px]">
                    <SegmentChip id={row.segment} segments={segments} />
                    {row.daysToSwitch !== null && row.predictedSegment !== null ? (
                      <div className="flex items-center gap-1.5">
                        <ArrowRight className="size-3.5 text-muted-foreground shrink-0" />
                        <SegmentChip id={row.predictedSegment} segments={segments} />
                      </div>
                    ) : row.runnerUpSegment !== null ? (
                      <span className="text-muted-foreground">nearest {segmentName(row.runnerUpSegment, segments)}</span>
                    ) : null}
                  </div>

                  {row.daysToSwitch !== null && row.predictedSegment !== null && ruleChanges && (
                    <div className="text-[11px] text-warning leading-snug" title={`${currentRule} -> ${nextRule}`}>
                      Pricing: {currentRule} → {nextRule}
                    </div>
                  )}

                  {row.switchMargin !== null && (
                    <div className="flex items-center justify-between text-[11px] text-muted-foreground pt-1 border-t border-border/40">
                      <span>Margin / pace</span>
                      <span className="font-mono tabular-nums text-foreground">
                        {row.switchMargin.toFixed(3)}
                        {row.switchMarginVelocity !== null && (
                          <span className="text-muted-foreground"> · {signed(row.switchMarginVelocity)}/d</span>
                        )}
                      </span>
                    </div>
                  )}
                </div>
              )
            })}
            {visibleRows.length === 0 && loading && (
              <div className="p-8 text-center text-xs text-muted-foreground">Loading movement…</div>
            )}
            {visibleRows.length === 0 && !loading && (
              <div className="p-8 text-center text-xs text-muted-foreground flex flex-col items-center gap-2">
                <span>
                  {scope === 'switching'
                    ? `No offers matching these filters are forecast to switch within 7 days on ${day}.`
                    : `No forecast recorded for ${day}.`}
                </span>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  {(searchQuery || segmentFilter) && (
                    <Button variant="outline" onClick={() => patchQuery({ q: undefined, segment: undefined, page: undefined })}>
                      Reset filters
                    </Button>
                  )}
                  {scope === 'switching' && (
                    <Button variant="ghost" onClick={() => patchQuery({ scope: 'all', page: undefined })}>
                      View all tracked offers
                    </Button>
                  )}
                </div>
              </div>
            )}
          </div>
        }
      >
        <TableHeader>
          <TableRow>
            <TableHead className="px-4 py-3">Offer</TableHead>
            <TableHead className="px-4 py-3">Current segment</TableHead>
            <TableHead className="px-4 py-3">Forecast &amp; pricing impact</TableHead>
            <TableHead className="px-4 py-3 text-right whitespace-nowrap">Timing</TableHead>
            <TableHead className="px-4 py-3 text-right whitespace-nowrap">Margin / pace</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody className="bg-card/40">
          {visibleRows.map((row) => {
            const currentRule = pricingLabelOf(row.segment)
            const nextRule = row.predictedSegment !== null ? pricingLabelOf(row.predictedSegment) : null
            const ruleChanges = nextRule !== null && nextRule !== currentRule
            return (
              <TableRow
                key={row.offerId}
                onClick={() => navigate(href(['offers', row.offerId]))}
                className="cursor-pointer align-middle"
              >
                <OfferCell productName={row.productName} offerId={row.offerId} />
                <TableCell className="px-4 py-3">
                  <SegmentChip id={row.segment} segments={segments} full />
                </TableCell>
                <TableCell className="px-4 py-3">
                  {row.daysToSwitch !== null && row.predictedSegment !== null ? (
                    <div className="flex flex-col gap-1">
                      <div className="flex items-center gap-1.5">
                        <ArrowRight className="size-3.5 text-muted-foreground shrink-0" />
                        <SegmentChip id={row.predictedSegment} segments={segments} full />
                      </div>
                      {ruleChanges && (
                        <div className="text-[11px] text-warning pl-5 leading-snug" title={`${currentRule} -> ${nextRule}`}>
                          {currentRule} → {nextRule}
                        </div>
                      )}
                    </div>
                  ) : (
                    <span className="text-muted-foreground">
                      Stays{row.runnerUpSegment !== null ? ` · nearest ${segmentName(row.runnerUpSegment, segments)}` : ''}
                    </span>
                  )}
                </TableCell>
                <TableCell className="px-4 py-3 text-right whitespace-nowrap">
                  {row.daysToSwitch !== null ? (
                    <Badge variant={row.daysToSwitch <= 1 ? 'destructive' : row.daysToSwitch <= 3 ? 'warning' : 'neutral'}>
                      {row.daysToSwitch === 1 ? 'tomorrow' : `${row.daysToSwitch} days`}
                    </Badge>
                  ) : (
                    <span className="text-muted-foreground">—</span>
                  )}
                </TableCell>
                <TableCell className="px-4 py-3 text-right font-mono tabular-nums whitespace-nowrap">
                  {row.switchMargin !== null ? (
                    <div>
                      <span className="text-foreground font-medium">{row.switchMargin.toFixed(3)}</span>
                      {row.switchMarginVelocity !== null && (
                        <div className="text-[11px] text-muted-foreground">
                          {signed(row.switchMarginVelocity)}/d
                        </div>
                      )}
                    </div>
                  ) : (
                    <span className="text-muted-foreground">—</span>
                  )}
                </TableCell>
              </TableRow>
            )
          })}
          {visibleRows.length === 0 && loading && <EmptyRow columns={5}>Loading movement…</EmptyRow>}
          {visibleRows.length === 0 && !loading && (
            <EmptyRow columns={5}>
              <div className="flex flex-col items-center gap-2 py-2">
                <span>
                  {scope === 'switching'
                    ? `No offers matching these filters are forecast to switch within 7 days on ${day}.`
                    : `No forecast recorded for ${day}.`}
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  {(searchQuery || segmentFilter) && (
                    <Button variant="outline" onClick={() => patchQuery({ q: undefined, segment: undefined, page: undefined })}>
                      Reset filters
                    </Button>
                  )}
                  {scope === 'switching' && (
                    <Button variant="ghost" onClick={() => patchQuery({ scope: 'all', page: undefined })}>
                      View all tracked offers
                    </Button>
                  )}
                </div>
              </div>
            </EmptyRow>
          )}
        </TableBody>
      </TableCard>
    </div>
  )
}
