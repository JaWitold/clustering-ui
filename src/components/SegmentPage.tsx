import React, { useCallback, useEffect, useState } from 'react'
import { ArrowLeft, ArrowRight, ChevronDown, ChevronRight, Edit2, LogIn, LogOut, RefreshCw, Repeat } from 'lucide-react'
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
import { href, navigate } from '../router'
import { addDays, errorMessage, segmentColor, segmentName, urgencyClass, yesterday } from '../utils/drift'
import { KEY_TRAITS, TRAITS, level, money, suggestName, type Level } from '../utils/featureFormat'
import type { MovementSummary, SegmentFlow } from '../utils/segmentMovement'
import { SegmentPricing } from './SegmentPricing'
import { EmptyRow, ErrorBox, INPUT, OfferCell, SegmentChip, TableCard, Tile } from './ui'

const PER_PAGE = 20
const MOVEMENT_DAYS = 14
const MOVEMENT_LIMIT = 12

const LEVEL_STYLE: Record<Level, string> = {
  High: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  Typical: 'bg-slate-800 text-slate-400 border-slate-700',
  Low: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
}

const MEMBER_SORTS = [
  { value: '-profit', label: 'Profit' },
  { value: '-revenue', label: 'Revenue' },
  { value: '-unitsSold', label: 'Units sold' },
  { value: '-priceChanges', label: 'Price changes' },
  { value: 'distance', label: 'Most typical first' },
]

const when = (days: number): string => (days === 1 ? 'tomorrow' : `in ${days} days`)

/** One live segment: rename, pricing rules, market traits, products, and movement. */
export const SegmentPage: React.FC<{ segmentId: number }> = ({ segmentId }) => {
  const [cluster, setCluster] = useState<Cluster | null | undefined>()
  const [totals, setTotals] = useState<SegmentMembershipTotals | null>(null)
  const [strategy, setStrategy] = useState<SegmentStrategy | null>(null)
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
      <div className="flex items-center justify-center gap-2 py-24 text-sm text-slate-400">
        <RefreshCw className="size-4 animate-spin" />
        <span>Loading segment…</span>
      </div>
    )
  }

  const centroid: Centroid | undefined = cluster?.centroids?.find((c) => c.segment.id === segmentId)
  if (!cluster || !centroid) {
    return (
      <div className="py-24 text-center flex flex-col items-center gap-3">
        <h1 className="text-lg font-semibold text-slate-100">Segment #{segmentId} is not in the live grouping</h1>
        <p className="text-sm text-slate-400">It may belong to a draft or retired grouping.</p>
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

  const traitItem = (name: string) => {
    const i = featureNames.indexOf(name)
    if (i < 0 || !TRAITS[name]) return null
    const lvl = level(centroid.scaled[i])
    return (
      <div key={name} title={TRAITS[name].hint} className="flex items-center justify-between gap-3 rounded-lg bg-slate-950/50 border border-slate-800/70 px-3 py-2 text-xs">
        <span className="text-slate-300 truncate">{TRAITS[name].label}</span>
        <span className="flex items-center gap-2 shrink-0">
          <span className="font-mono font-semibold text-slate-100">{TRAITS[name].format(centroid.source[i])}</span>
          <span className={`px-1.5 py-0.5 rounded border text-[10px] ${LEVEL_STYLE[lvl]}`}>{lvl}</span>
        </span>
      </div>
    )
  }

  const pricingName = (id: number): string => {
    const program = programs?.find((p) => p.segments.some((s) => s.id === id))
    if (program) return program.name
    return 'another rule'
  }

  const ownProgram = programs?.find((p) => p.segments.some((s) => s.id === segmentId))
  const ownPricingLabel = ownProgram ? ownProgram.name : strategy && strategy.enabled ? `${strategy.cutStrategy} / ${strategy.hikeStrategy}` : 'Global default'

  const movementRow = (row: AuctionDynamics, other: number, direction: 'out' | 'in') => {
    const otherProgram = programs?.find((p) => p.segments.some((s) => s.id === other))
    const changes = ownProgram || otherProgram ? ownProgram?.id !== otherProgram?.id : false
    return (
      <li key={row.offerId}>
        <a
          href={href(['offers', row.offerId])}
          className="block rounded-lg border border-slate-800 bg-slate-950/50 hover:border-purple-500/40 px-3 py-2 transition-colors"
        >
          <div className="flex items-center justify-between gap-3">
            <span className="text-xs text-slate-100 truncate">{row.productName ?? row.offerId}</span>
            <span className={`px-1.5 py-0.5 rounded border text-[11px] font-semibold shrink-0 ${urgencyClass(row.daysToSwitch ?? 7)}`}>
              {when(row.daysToSwitch ?? 7)}
            </span>
          </div>
          <div className="flex items-center gap-1.5 mt-1 text-[11px] text-slate-400">
            {direction === 'out' ? <ArrowRight className="size-3 text-slate-500" /> : <span className="text-slate-500">from</span>}
            <SegmentChip id={other} segments={segments} />
          </div>
          {changes && (
            <div className="text-[11px] text-amber-300/90 mt-1">
              Pricing changes: {direction === 'out' ? `${ownPricingLabel} → ${otherProgram?.name ?? pricingName(other)}` : `${otherProgram?.name ?? pricingName(other)} → ${ownPricingLabel}`}
            </div>
          )}
        </a>
      </li>
    )
  }

  const flowList = (rows: SegmentFlow[], emptyText: string) => {
    const max = Math.max(...rows.map((r) => r.moves), 1)
    return rows.length === 0 ? (
      <p className="text-xs text-slate-500">{emptyText}</p>
    ) : (
      <ul className="flex flex-col gap-2">
        {rows.slice(0, 6).map((row) => (
          <li key={row.segmentId} className="text-xs">
            <div className="flex items-center justify-between gap-2">
              <SegmentChip id={row.segmentId} segments={segments} />
              <span className="font-mono text-slate-300">{row.moves}</span>
            </div>
            <div className="h-1.5 mt-1 rounded-full bg-slate-800 overflow-hidden">
              <div className="h-full rounded-full bg-slate-400/70" style={{ width: `${(row.moves / max) * 100}%` }} />
            </div>
          </li>
        ))}
      </ul>
    )
  }

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-3">
        <a href={href(['segments'])} className="inline-flex items-center gap-1.5 text-xs text-slate-400 hover:text-slate-200 self-start">
          <ArrowLeft className="size-3.5" /> Segments
        </a>

        {renaming !== null ? (
          <form onSubmit={saveRename} className="flex flex-wrap items-center gap-2">
            <input
              autoFocus
              maxLength={100}
              value={renaming}
              onChange={(e) => setRenaming(e.target.value)}
              aria-label="Segment name"
              className={`${INPUT} text-base font-semibold min-w-64 flex-1 max-w-md py-1.5`}
            />
            <button
              type="submit"
              disabled={renameBusy}
              className="px-3 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-500 text-white text-xs font-semibold disabled:opacity-50"
            >
              {renameBusy ? 'Saving…' : 'Save'}
            </button>
            <button
              type="button"
              onClick={() => {
                setRenaming(null)
                setRenameError(null)
              }}
              className="px-3 py-1.5 rounded-lg border border-slate-700 text-xs text-slate-300 hover:bg-slate-800"
            >
              Cancel
            </button>
          </form>
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            <span className="size-3.5 rounded-full shrink-0" style={{ backgroundColor: segmentColor(segmentId, segments) }} />
            <h1 className="text-xl font-bold text-slate-100">{segmentName(segmentId, segments)}</h1>
            <button
              onClick={() => {
                setRenameError(null)
                setRenaming(segment.name ?? '')
              }}
              title="Rename segment"
              aria-label="Rename segment"
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800"
            >
              <Edit2 className="size-4" />
            </button>
            {suggestion !== segment.name && (
              <button
                onClick={() => {
                  setRenameError(null)
                  setRenaming(suggestion)
                }}
                className="text-xs text-slate-400 hover:text-purple-300"
                title="Name built from the traits that stand out most; click to edit and save"
              >
                Suggest: {suggestion}
              </button>
            )}
          </div>
        )}
        {renameError && <ErrorBox message={renameError} />}

        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-slate-400">
          <span>
            <strong className="font-mono text-slate-200">{(totals?.offers ?? centroid.size).toLocaleString('en-US')}</strong> offers in live grouping #{cluster.id}
          </span>
          {totals ? (
            <>
              <span>
                14d units: <strong className="font-mono text-slate-200">{totals.unitsSold.toLocaleString('en-US')}</strong>
              </span>
              <span>
                Revenue: <strong className="font-mono text-slate-200">{money(totals.revenue)}</strong>
              </span>
              <span>
                Profit: <strong className={`font-mono ${totals.profit < 0 ? 'text-rose-300' : 'text-slate-200'}`}>{money(totals.profit)}</strong>
              </span>
              <span>
                Price changes: <strong className="font-mono text-slate-200">{totals.priceChanges.toLocaleString('en-US')}</strong>{' '}
                <span className="text-slate-500">({totals.paidPriceChanges.toLocaleString('en-US')} paid)</span>
              </span>
            </>
          ) : (
            <span className="text-slate-500">14-day sales figures are not recorded yet.</span>
          )}
        </div>
      </header>

      <SegmentPricing segment={segment} strategy={strategy} programs={programs} currentVersion={currentVersion} onChanged={load} />

      <section className="bg-slate-900 border border-slate-800 rounded-xl p-5 flex flex-col gap-3" aria-label="Market traits">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-100">Market traits</h2>
            <p className="text-xs text-slate-400">Average market conditions compared with a typical offer.</p>
          </div>
          <button
            onClick={() => setAllTraits((v) => !v)}
            className="inline-flex items-center gap-1 text-xs text-slate-300 hover:text-white"
          >
            {allTraits ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
            {allTraits ? 'Key traits only' : 'All 19 traits'}
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
          {KEY_TRAITS.map((name) => traitItem(name))}
          {allTraits && featureNames.filter((n) => !KEY_TRAITS.includes(n)).map((name) => traitItem(name))}
        </div>
      </section>

      <section className="flex flex-col gap-3" aria-label="Products">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-100">Products</h2>
            <p className="text-xs text-slate-400">
              {memberTotal !== undefined ? `${memberTotal.toLocaleString('en-US')} offers` : 'Offers'} · sales over the 14 days before the grouping was made.
            </p>
          </div>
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
                Sort: {s.label}
              </option>
            ))}
          </select>
        </div>

        {membersError && <ErrorBox message={membersError} />}

        <TableCard page={page} totalPages={memberPages} loading={membersLoading} onPage={setPage}>
          <thead className="bg-slate-950/80 text-slate-400 font-semibold uppercase tracking-wider">
            <tr>
              <th className="px-4 py-3">Product</th>
              <th className="px-4 py-3 text-right">Units</th>
              <th className="px-4 py-3 text-right">Revenue</th>
              <th className="px-4 py-3 text-right">Profit</th>
              <th className="px-4 py-3 text-right">Price changes</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/80 bg-slate-900/40">
            {members.map((m) => (
              <tr
                key={m.id}
                onClick={() => navigate(href(['offers', m.offerId]))}
                className="hover:bg-slate-800/50 transition-colors cursor-pointer"
              >
                <OfferCell productName={m.productName} offerId={m.offerId} />
                <td className="px-4 py-3 text-right font-mono text-slate-200">{m.unitsSold.toLocaleString('en-US')}</td>
                <td className="px-4 py-3 text-right font-mono text-slate-200">{money(m.revenue)}</td>
                <td className={`px-4 py-3 text-right font-mono ${m.profit < 0 ? 'text-rose-300' : 'text-slate-100'}`}>{money(m.profit)}</td>
                <td className="px-4 py-3 text-right font-mono text-slate-300">
                  {m.priceChanges} <span className="text-slate-500">({m.paidPriceChanges} paid)</span>
                </td>
              </tr>
            ))}
            {members.length === 0 && membersLoading && <EmptyRow columns={5}>Loading products…</EmptyRow>}
            {members.length === 0 && !membersLoading && <EmptyRow columns={5}>No sales figures recorded for this segment yet.</EmptyRow>}
          </tbody>
        </TableCard>
      </section>

      {segMovement && (
        <section className="bg-slate-900 border border-slate-800 rounded-xl p-5 flex flex-col gap-5" aria-label="Movement">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-slate-100">Movement</h2>
              <p className="text-xs text-slate-400">Offers predicted to leave or join within a week, recent flows, and bouncing offers ({MOVEMENT_DAYS} days).</p>
            </div>
            <a href={href(['movement'])} className="text-xs text-purple-300 hover:text-purple-200 hover:underline inline-flex items-center gap-1">
              Open Movement <ArrowRight className="size-3.5" />
            </a>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            <Tile label="Leaving soon" value={segMovement.leaving.length} hint="within 7 days" tone={segMovement.leaving.length > 0 ? 'rose' : 'slate'} />
            <Tile label="Joining soon" value={segMovement.arriving.length} hint="heading here" tone={segMovement.arriving.length > 0 ? 'sky' : 'slate'} />
            <Tile label={`Left (${MOVEMENT_DAYS}d)`} value={segMovement.movedOut} hint="confirmed switches out" tone="slate" />
            <Tile label={`Joined (${MOVEMENT_DAYS}d)`} value={segMovement.movedIn} hint="confirmed switches in" tone="slate" />
            <Tile label="Bouncing" value={segMovement.cycling.length} hint={`returned within ${MOVEMENT_DAYS}d`} tone={segMovement.cycling.length > 0 ? 'amber' : 'slate'} />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5 mb-2">
                <LogOut className="size-3.5 text-rose-300" /> About to leave
              </h3>
              {segMovement.leaving.length === 0 ? (
                <p className="text-xs text-slate-500">No offers are expected to leave.</p>
              ) : (
                <ul className="flex flex-col gap-2">{segMovement.leaving.slice(0, MOVEMENT_LIMIT).map((row) => movementRow(row, row.predictedSegment!, 'out'))}</ul>
              )}
            </div>

            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5 mb-2">
                <LogIn className="size-3.5 text-sky-300" /> About to join
              </h3>
              {segMovement.arriving.length === 0 ? (
                <p className="text-xs text-slate-500">No offers are expected to join.</p>
              ) : (
                <ul className="flex flex-col gap-2">{segMovement.arriving.slice(0, MOVEMENT_LIMIT).map((row) => movementRow(row, row.segment, 'in'))}</ul>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2">Where they went ({MOVEMENT_DAYS} days)</h3>
              {flowList(segMovement.destinations, 'No offer left this segment.')}
            </div>
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2">Where they came from ({MOVEMENT_DAYS} days)</h3>
              {flowList(segMovement.origins, 'No offer joined this segment.')}
            </div>
          </div>

          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5 mb-2">
              <Repeat className="size-3.5 text-amber-300" /> Bouncing offers
            </h3>
            {segMovement.cycling.length === 0 ? (
              <p className="text-xs text-slate-500">No offer in this segment bounced.</p>
            ) : (
              <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {segMovement.cycling.slice(0, MOVEMENT_LIMIT).map((row) => (
                  <li key={row.offerId}>
                    <a
                      href={href(['offers', row.offerId])}
                      className="flex items-center justify-between gap-3 rounded-lg border border-slate-800 bg-slate-950/50 hover:border-purple-500/40 px-3 py-2 text-left transition-colors"
                    >
                      <span className="text-xs text-slate-100 truncate">{row.productName ?? row.offerId}</span>
                      <span
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border bg-amber-950/60 text-amber-200 border-amber-700 text-[11px] font-semibold shrink-0"
                        title={`${row.moves} moves, came back ${row.cycles} times`}
                      >
                        <Repeat className="size-3" />
                        {row.cycles}
                      </span>
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      )}
    </div>
  )
}
