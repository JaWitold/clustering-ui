import React, { useEffect, useMemo, useState } from 'react'
import { ArrowLeft, ArrowRight, ChevronDown, RefreshCw } from 'lucide-react'
import type { AssignmentChange, AuctionDynamics, AuctionSegment, Cluster, ClusterAssignment, ClusterMembership, FeatureVectorRow } from '../types/clustering'
import { FEATURE_GROUPS } from '../types/clustering'
import { ApiError, api } from '../api/client'
import { programsApi, type OfferSegment, type ProgramCard, type ProgramEvaluation, type StrategyProgram } from '../api/strategyPrograms'
import type { Program } from '../strategyLanguage/ast'
import type { SystemFunction } from '../strategyLanguage/catalog'
import { runOf } from '../strategyLanguage/programs'
import { programAst } from '../utils/pricing'
import { href, navigate, useRoute } from '../router'
import { addDays, errorMessage, segmentColor, segmentName, signed, yesterday } from '../utils/drift'
import { money } from '../utils/featureFormat'
import { compareCategoryFingerprints, extractOfferVectorArrays } from '../utils/fingerprint'
import { extractScalerScales } from '../utils/vectorProjection'
import { OfferOutlook, TRAIL_DAYS } from './OfferOutlook'
import { ProgramOutline, Verdict } from './ProgramOutline'
import { SegmentFingerprintRadar } from './SegmentFingerprintRadar'
import { Badge, Button, CopyUuid, ErrorBox, SegmentChip, SelectField } from './ui'
import { OfferTestForm } from './pricingShared'
import { Card } from './ui/card'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from './ui/collapsible'

type Decision = { evaluation: ProgramEvaluation } | { none: string }

const CARD = 'bg-card/85 p-5'
const LABEL = 'text-[11px] uppercase tracking-wider text-muted-foreground'

/** One offer: price decision focal point, integrated segment & stability summary, restrained 30-day outlook, and historical sales baseline. */
export const OfferPage: React.FC<{ offerId: string }> = ({ offerId }) => {
  const { query } = useRoute()
  const typedGraphOffer = query.graphOffer && /^\d+$/.test(query.graphOffer) ? Number(query.graphOffer) : null
  const clusterId = query.cluster && /^\d+$/.test(query.cluster) ? Number(query.cluster) : undefined
  const [clusters, setClusters] = useState<Cluster[]>([])
  const [programs, setPrograms] = useState<ProgramCard[]>([])
  const [assignment, setAssignment] = useState<ClusterAssignment | null | undefined>()
  const [offerSegment, setOfferSegment] = useState<OfferSegment | null | string | undefined>()
  const deciding = typeof offerSegment === 'object' && offerSegment !== null ? offerSegment : null
  const programId = query.program && /^\d+$/.test(query.program) ? Number(query.program) : (deciding?.strategyProgram?.id ?? null)
  const graphOffer = typedGraphOffer ?? deciding?.platformOffer?.id ?? null
  const [rules, setRules] = useState<{ program: StrategyProgram; ast: Program | null; functions: SystemFunction[] } | null>(null)
  const [rulesOpen, setRulesOpen] = useState(false)
  const [evaluating, setEvaluating] = useState(false)
  const [membership, setMembership] = useState<ClusterMembership | null>(null)
  const [vectorData, setVectorData] = useState<{ offerId: string; cluster: Cluster | null; vectors: FeatureVectorRow[] }>({
    offerId,
    cluster: null,
    vectors: [],
  })
  const [segments, setSegments] = useState<AuctionSegment[]>([])
  const [trail, setTrail] = useState<AuctionDynamics[] | null>(null)
  const [changes, setChanges] = useState<AssignmentChange[]>([])
  const [decision, setDecision] = useState<Decision | null>(null)
  const [profileOpen, setProfileOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let stale = false
    const guard = <T,>(apply: (value: T) => void) => (value: T) => {
      if (!stale) apply(value)
    }

    const day = yesterday()

    api.listAllSegments().then(guard(setSegments)).catch(console.error)
    api
      .listAssignments({ offerId, 'per-page': 10 })
      .then(
        guard((res) => {
          const row = res.assignments[0] ?? null
          setAssignment(row)
          if (!row) return
          api
            .listMemberships({ cluster: row.cluster.id, search: offerId, 'per-page': 10 })
            .then(guard((found) => setMembership(found.memberships.find((m) => m.offerId === offerId) ?? null)))
            .catch(console.error)
          Promise.all([api.getCluster(row.cluster.id), api.listVectorVersions().catch(() => [])])
            .then(([loadedCluster, versions]) => {
              if (stale) return
              setVectorData({ offerId, cluster: loadedCluster, vectors: [] })
              const versionName =
                versions.find((v) => v.name === loadedCluster.vectorVersion)?.name ??
                versions.find((v) => v.name === 'v1')?.name ??
                versions.find((v) => v.marking === 'Promoted')?.name ??
                versions[0]?.name
              if (!versionName) return
              return api
                .offerVectors(versionName, offerId, { from: addDays(day, -(TRAIL_DAYS - 1)), to: day })
                .then((loadedVectors) => {
                  if (!stale) setVectorData({ offerId, cluster: loadedCluster, vectors: loadedVectors })
                })
            })
            .catch(console.error)
        }),
      )
      .catch(guard((err) => setError(errorMessage(err))))

    // The outlook and the decision are extras: when one is missing the rest of the page still answers.
    api.offerAuctionDynamics(offerId, { from: addDays(day, -(TRAIL_DAYS - 1)), to: day }).then(guard(setTrail)).catch(guard(() => setTrail([])))
    api.listAssignmentChanges({ offerId, 'per-page': 100 }).then(guard((res) => setChanges(res.changes))).catch(console.error)
    return () => {
      stale = true
    }
  }, [offerId])

  useEffect(() => {
    let stale = false
    api
      .listClusters({ 'per-page': 50 })
      .then((list) => !stale && setClusters(list.filter((cluster) => cluster.marking !== 'Retired')))
      .catch(console.error)
    programsApi
      .versions()
      .then(async (versions) => {
        const current = versions.find((v) => v.current)?.number ?? versions[0]?.number
        const list = current ? await programsApi.list({ languageVersion: current }) : []
        if (!stale) setPrograms(list)
      })
      .catch(console.error)
    return () => {
      stale = true
    }
  }, [])

  const productId = assignment?.productId
  useEffect(() => {
    if (!productId) return
    const controller = new AbortController()
    Promise.resolve().then(() => setOfferSegment(undefined))
    programsApi
      .offerSegments(productId, clusterId, controller.signal)
      .then((rows) => setOfferSegment(rows.find((row) => row.offerId === offerId) ?? null))
      .catch((err) => !controller.signal.aborted && setOfferSegment(errorMessage(err)))
    return () => controller.abort()
  }, [productId, clusterId, offerId])

  useEffect(() => {
    if (programId === null) return
    let stale = false
    programsApi
      .get(programId)
      .then(async (program) => {
        const [ast, functions] = await Promise.all([programAst(program), programsApi.systemFunctions(program.languageVersion)])
        if (!stale) setRules({ program, ast, functions })
      })
      .catch(console.error)
    return () => {
      stale = true
    }
  }, [programId])

  useEffect(() => {
    Promise.resolve().then(() => setDecision(null))
  }, [graphOffer, programId, clusterId])

  const evaluate = (id: number) => {
    if (programId === null) return
    if (id !== graphOffer) setDecisionQuery({ graphOffer: id })
    setEvaluating(true)
    programsApi
      .evaluate(programId, id)
      .then((evaluation) => setDecision({ evaluation }))
      .catch((err) =>
        setDecision({
          none:
            err instanceof ApiError && err.status === 409
              ? 'The price engine does not price this offer: nothing on sale, or the price rules exclude it.'
              : err instanceof ApiError && err.status === 422
                ? `Graph offer ${id} not found.`
                : errorMessage(err),
        }),
      )
      .finally(() => setEvaluating(false))
  }

  const setDecisionQuery = (next: { graphOffer?: number; program?: number; cluster?: number | null }) =>
    navigate(
      href(['offers', offerId], {
        graphOffer: next.graphOffer ?? typedGraphOffer ?? undefined,
        program: next.program ?? query.program,
        cluster: next.cluster === undefined ? clusterId : (next.cluster ?? undefined),
      }),
      true,
    )

  const offerComparison = useMemo(() => {
    if (!assignment || vectorData.offerId !== offerId || !vectorData.cluster || vectorData.vectors.length === 0) {
      return null
    }
    const centroid = vectorData.cluster.centroids?.find((c) => c.segment.id === assignment.segment.id)
    if (!centroid) return null
    const vector = vectorData.vectors.find((v) => v.day === assignment.day) ?? vectorData.vectors[vectorData.vectors.length - 1]
    const featureNames = vectorData.cluster.featureNames?.length ? vectorData.cluster.featureNames : Object.keys(FEATURE_GROUPS)
    const scales = extractScalerScales(vectorData.cluster)
    const { source: offerSource, scaled: offerScaled } = extractOfferVectorArrays(featureNames, vector.features, scales)
    const axes = compareCategoryFingerprints({
      featureNames,
      currentScaled: offerScaled,
      currentSource: offerSource,
      baselineScaled: centroid.scaled,
      baselineSource: centroid.source,
    })
    const biggest = [...axes].sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta))[0] ?? null
    return {
      featureNames,
      offerScaled,
      offerSource,
      centroid,
      biggest,
    }
  }, [assignment, offerId, vectorData])

  const corridor = useMemo(() => {
    if (decision && 'evaluation' in decision) {
      const { currentPrice: us, competitorPrice: rival, lowerPrice: rawFloor, upperPrice: rawCeiling } = decision.evaluation
      const minRef = Math.min(us, rival ?? us)
      const maxRef = Math.max(us, rival ?? us)
      const floor = rawFloor ?? Math.round(minRef * 0.82)
      const ceiling = rawCeiling ?? Math.round(maxRef * 1.22)
      return {
        us,
        rival,
        floor,
        ceiling,
      }
    }
    return null
  }, [decision])

  if (error) return <ErrorBox message={error} />
  if (assignment === undefined) {
    return (
      <div className="flex items-center justify-center gap-2 py-24 text-sm text-muted-foreground">
        <RefreshCw className="w-4 h-4 animate-spin" />
        <span>Loading the offer…</span>
      </div>
    )
  }
  if (assignment === null) {
    return (
      <div className="py-24 text-center flex flex-col items-center gap-2">
        <h1 className="text-lg font-semibold text-foreground">No offer “{offerId}” in the live grouping</h1>
        <p className="text-sm text-muted-foreground">Check the id, or search by product name in the box above (press /).</p>
        <a href={href(['segments'])} className="mt-2 text-xs text-primary hover:underline inline-flex items-center gap-1">
          <ArrowLeft className="w-3.5 h-3.5" /> Back to Segments
        </a>
      </div>
    )
  }

  const latest = trail && trail.length > 0 ? trail[trail.length - 1] : null
  const program = programs.find((candidate) => candidate.id === programId) ?? null
  const hasSales = !!membership && (membership.unitsSold !== 0 || membership.revenue !== 0 || membership.profit !== 0 || membership.priceChanges !== 0)
  const corridorBounds = corridor
    ? (() => {
        const minCents = Math.min(corridor.floor, corridor.us, corridor.rival ?? corridor.us) * 0.96
        const maxCents = Math.max(corridor.ceiling, corridor.us, corridor.rival ?? corridor.us) * 1.04
        const spanCents = Math.max(1, maxCents - minCents)
        const pct = (c: number) => Math.max(5, Math.min(95, ((c - minCents) / spanCents) * 100))
        return { pct }
      })()
    : null

  return (
    <div className="space-y-6">
      <header>
        <a href={href(['segments'])} className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground mb-2">
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Back to Segments</span>
        </a>
        <h1 className="text-xl font-bold text-foreground">{assignment.productName ?? 'Unnamed product'}</h1>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1">
          <CopyUuid id={assignment.offerId} prefix="Offer " />
          <span className="text-muted-foreground/50">·</span>
          <CopyUuid id={assignment.productId} prefix="Product " />
        </div>
      </header>

      <div className={`grid grid-cols-1 lg:grid-cols-12 gap-4 ${profileOpen ? 'lg:items-start' : ''}`}>
        {/* Primary focal element: current price decision & single primary CTA */}
        <Card role="region" className="lg:col-span-7 bg-card/85 p-5 flex flex-col justify-between gap-4" aria-label="Pricing now">
          <div>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className={LABEL}>Pricing now</div>
              {clusters.length > 1 && (
                <SelectField
                  value={clusterId === undefined ? '' : String(clusterId)}
                  ariaLabel="Cluster"
                  onChange={(value) => setDecisionQuery({ cluster: value === '' ? null : Number(value) })}
                  options={clusters.map((cluster) => ({
                    value: cluster.marking === 'Promoted' ? '' : String(cluster.id),
                    label: `Cluster #${cluster.id} · ${cluster.marking.toLowerCase()}`,
                  }))}
                />
              )}
            </div>
            <div className="mb-3 flex flex-col gap-3">
              {offerSegment === undefined ? (
                <p className="text-sm text-muted-foreground">Loading the segment…</p>
              ) : typeof offerSegment === 'string' ? (
                <p className="text-sm text-muted-foreground">Segment unknown: {offerSegment}</p>
              ) : offerSegment === null ? (
                <p className="text-sm text-muted-foreground">Not in this cluster.</p>
              ) : (
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <SegmentChip id={offerSegment.segment.id} segments={segments} />
                  {offerSegment.strategyProgram ? (
                    <>
                      <span className="text-muted-foreground">runs</span>
                      <a href={href(['pricing', offerSegment.strategyProgram.id])} className="font-medium text-foreground hover:underline">
                        {offerSegment.strategyProgram.name}
                      </a>
                      <Badge>{offerSegment.programSource === 'Pinned' ? 'Pinned' : 'Default'}</Badge>
                    </>
                  ) : (
                    <span className="text-muted-foreground">No program decides this segment.</span>
                  )}
                </div>
              )}
              {deciding && !deciding.platformOffer && typedGraphOffer === null && (
                <p className="text-sm text-muted-foreground">No Eneba offer found for this auction. Pick one to evaluate.</p>
              )}
              {programId !== null && (
                <OfferTestForm key={graphOffer ?? ''} initial={graphOffer} busy={evaluating} label="Evaluate" onSubmit={evaluate} />
              )}
              {programs.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  <span>Test another program</span>
                  <SelectField
                    value={programId === null ? '' : String(programId)}
                    ariaLabel="Program to evaluate"
                    onChange={(value) => setDecisionQuery({ program: Number(value) })}
                    options={programs.map((candidate) => ({
                      value: String(candidate.id),
                      label: `${candidate.name}${candidate.id === deciding?.strategyProgram?.id ? ' · runs this segment' : ''}`,
                    }))}
                  />
                </div>
              )}
              {rules && rules.program.id === programId && rules.ast && (
                <Collapsible open={rulesOpen} onOpenChange={setRulesOpen}>
                  <CollapsibleTrigger asChild>
                    <button type="button" className="group flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground">
                      <ChevronDown className="size-3.5 transition-transform duration-150 group-data-[state=open]:rotate-180 motion-reduce:transition-none" />
                      <span>Rules of {rules.program.name}</span>
                    </button>
                  </CollapsibleTrigger>
                  <CollapsibleContent className="pt-3">
                    <ProgramOutline
                      ast={rules.ast}
                      run={decision && 'evaluation' in decision ? runOf(decision.evaluation.trace, rules.program.slug) : null}
                      functions={rules.functions}
                    />
                  </CollapsibleContent>
                </Collapsible>
              )}
            </div>
            {decision === null ? null : 'evaluation' in decision ? (
              <>
                <Verdict evaluation={decision.evaluation} compact embedded />
                {corridor && corridorBounds ? (
                  <div className="mt-4 pt-3 border-t border-border/60">
                    <div className="relative h-20 px-4">
                      {corridor.rival !== null && (
                        <div
                          className="absolute top-0 -translate-x-1/2 pointer-events-none"
                          style={{ left: `${corridorBounds.pct(corridor.rival)}%` }}
                        >
                          <span className="text-[10px] font-mono font-medium text-amber-700 dark:text-amber-300 bg-card px-1.5 py-0.5 rounded border border-amber-500/35 whitespace-nowrap">
                            Rival {money(corridor.rival)}
                          </span>
                        </div>
                      )}

                      <div className="absolute left-4 right-4 top-1/2 -translate-y-1/2 h-1.5 rounded-full bg-slate-200 dark:bg-muted">
                        <div
                          className="absolute top-0 bottom-0 rounded-full bg-slate-300 dark:bg-slate-600/70"
                          style={{
                            left: `${corridorBounds.pct(corridor.floor)}%`,
                            width: `${Math.max(4, corridorBounds.pct(corridor.ceiling) - corridorBounds.pct(corridor.floor))}%`,
                          }}
                        />
                      </div>

                      <div
                        className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2"
                        style={{ left: `${corridorBounds.pct(corridor.floor)}%` }}
                      >
                        <div className="w-px h-4 bg-muted-foreground/60" />
                      </div>
                      <span
                        className="absolute top-[calc(50%+10px)] text-[10px] font-mono text-muted-foreground whitespace-nowrap"
                        style={{ left: `${Math.max(3, corridorBounds.pct(corridor.floor) - 2)}%` }}
                      >
                        {corridorBounds.pct(corridor.ceiling) - corridorBounds.pct(corridor.floor) < 20
                          ? `Allowed ${money(corridor.floor)}–${money(corridor.ceiling)}`
                          : `Floor ${money(corridor.floor)}`}
                      </span>

                      <div
                        className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2"
                        style={{ left: `${corridorBounds.pct(corridor.ceiling)}%` }}
                      >
                        <div className="w-px h-4 bg-muted-foreground/60" />
                      </div>
                      {corridorBounds.pct(corridor.ceiling) - corridorBounds.pct(corridor.floor) >= 20 && (
                        <span
                          className="absolute top-[calc(50%+10px)] -translate-x-full text-[10px] font-mono text-muted-foreground whitespace-nowrap"
                          style={{ left: `${Math.min(97, corridorBounds.pct(corridor.ceiling) + 2)}%` }}
                        >
                          Ceiling {money(corridor.ceiling)}
                        </span>
                      )}

                      {corridor.rival !== null && (
                        <div
                          className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-2.5 h-2.5 rounded-full bg-amber-400 border-2 border-card"
                          style={{ left: `${corridorBounds.pct(corridor.rival)}%` }}
                        />
                      )}

                      <div
                        className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3 h-3 rounded-full bg-sky-500 border-2 border-card"
                        style={{ left: `${corridorBounds.pct(corridor.us)}%` }}
                      />
                      <div
                        className="absolute bottom-0 -translate-x-1/2 pointer-events-none"
                        style={{ left: `${corridorBounds.pct(corridor.us)}%` }}
                      >
                        <span className="text-[10px] font-mono font-semibold text-sky-700 dark:text-sky-300 bg-card px-1.5 py-0.5 rounded border border-sky-500/35 whitespace-nowrap">
                          Us {money(corridor.us)}
                        </span>
                      </div>
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground mt-3">
                    our price <span className="text-foreground font-mono">{money(decision.evaluation.currentPrice)}</span> · cheapest rival{' '}
                    <span className="text-foreground font-mono">
                      {decision.evaluation.competitorPrice === null ? 'none' : money(decision.evaluation.competitorPrice)}
                    </span>
                  </p>
                )}
              </>
            ) : (
              <p className="text-sm text-muted-foreground">{decision.none}</p>
            )}
          </div>

          {decision !== null && (
            <div className="pt-3 border-t border-border/70 flex flex-wrap items-center justify-between gap-3">
              {program && 'evaluation' in decision && (
                <Button href={href(['pricing', program.id], { offer: graphOffer ?? undefined })} variant="ghost">
                  <span>Open “{program.name}”</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </Button>
              )}
            </div>
          )}
        </Card>

        {/* Supporting answer card: Segment & drift stability (consolidates KPI strip metrics) */}
        <Card role="region" className={`${CARD} lg:col-span-5 flex flex-col justify-between gap-3`} aria-label="Segment">
          <div>
            <div className={LABEL}>Segment &amp; stability</div>
            <a href={href(['segments', assignment.segment.id])} className="inline-flex mt-2 text-base font-semibold hover:underline [&>span]:text-base [&>span]:max-w-none">
              <SegmentChip id={assignment.segment.id} segments={segments} />
            </a>

            <dl className="mt-4 space-y-2.5 text-xs sm:text-sm">
              <div className="grid grid-cols-[6.75rem_minmax(0,1fr)] items-baseline gap-x-2">
                <dt className="text-muted-foreground whitespace-nowrap">State</dt>
                {assignment.marking === 'Pending' && assignment.candidateSegment ? (
                  <dd className="flex flex-col items-start gap-1.5 sm:flex-row sm:flex-wrap sm:items-center sm:gap-2 min-w-0">
                    <Badge variant="warning">Switch pending</Badge>
                    <span className="inline-flex items-center gap-1.5 min-w-0 max-w-full [&>span]:min-w-0">
                      <ArrowRight className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                      <SegmentChip id={assignment.candidateSegment.id} segments={segments} />
                    </span>
                    {assignment.candidateSince && <span className="text-xs text-muted-foreground">since {assignment.candidateSince}</span>}
                  </dd>
                ) : (
                  <dd className="text-foreground min-w-0">Stable</dd>
                )}
              </div>

              <div className="grid grid-cols-[6.75rem_minmax(0,1fr)] items-baseline gap-x-2">
                <dt className="text-muted-foreground whitespace-nowrap">Forecast</dt>
                {trail === null ? (
                  <dd className="text-muted-foreground min-w-0">Loading…</dd>
                ) : !latest ? (
                  <dd className="text-muted-foreground min-w-0">No forecast in last {TRAIL_DAYS} days.</dd>
                ) : latest.daysToSwitch !== null && latest.predictedSegment !== null ? (
                  <dd className="flex flex-wrap items-center gap-2 min-w-0">
                    {!(assignment.marking === 'Pending' && assignment.candidateSegment?.id === latest.predictedSegment) && (
                      <>
                        <ArrowRight className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                        <SegmentChip id={latest.predictedSegment} segments={segments} />
                      </>
                    )}
                    <Badge variant="warning">
                      Switching in ~{latest.daysToSwitch} {latest.daysToSwitch === 1 ? 'day' : 'days'}
                    </Badge>
                  </dd>
                ) : (
                  <dd className="text-foreground min-w-0">Stays at current pace.</dd>
                )}
              </div>

              {latest && (
                <>
                  <div className="grid grid-cols-[6.75rem_minmax(0,1fr)] items-baseline gap-x-2">
                    <dt className="text-muted-foreground whitespace-nowrap">Switch margin</dt>
                    <dd className="font-mono text-xs sm:text-sm flex flex-wrap items-baseline gap-x-2 gap-y-0.5 min-w-0">
                      <span className={latest.switchMargin !== null && latest.switchMargin < 0 ? 'text-destructive font-semibold' : 'text-foreground font-semibold'}>
                        {latest.switchMargin !== null ? latest.switchMargin.toFixed(3) : '—'}
                      </span>
                      {latest.switchMarginVelocity !== null && (
                        <span className={latest.switchMarginVelocity < 0 ? 'text-amber-700 dark:text-amber-300/90 text-xs' : 'text-muted-foreground text-xs'}>
                          ({signed(latest.switchMarginVelocity)}/day)
                        </span>
                      )}
                    </dd>
                  </div>

                  <div className="grid grid-cols-[6.75rem_minmax(0,1fr)] items-baseline gap-x-2 min-w-0">
                    <dt className="text-muted-foreground whitespace-nowrap">Runner-up</dt>
                    <dd className="text-foreground/90 text-xs truncate min-w-0" title={segmentName(latest.runnerUpSegment, segments)}>
                      {segmentName(latest.runnerUpSegment, segments)}
                    </dd>
                  </div>
                </>
              )}
            </dl>
          </div>

          <div className="space-y-2.5 pt-2 border-t border-border/70">
            <Collapsible open={profileOpen} onOpenChange={setProfileOpen}>
              <CollapsibleTrigger asChild>
                <button
                  type="button"
                  className="group w-full flex items-center justify-between gap-2 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors py-0.5"
                >
                  <span>Offer vs. segment fingerprint</span>
                  <ChevronDown className="size-3.5 transition-transform duration-150 group-data-[state=open]:rotate-180 motion-reduce:transition-none" />
                </button>
              </CollapsibleTrigger>
              <CollapsibleContent className="pt-3">
                {offerComparison ? (
                  <div className="space-y-2">
                    <SegmentFingerprintRadar
                      current={{
                        label: 'This offer',
                        featureNames: offerComparison.featureNames,
                        scaled: offerComparison.offerScaled,
                        source: offerComparison.offerSource,
                      }}
                      baseline={{
                        label: 'Segment centroid',
                        featureNames: offerComparison.featureNames,
                        scaled: offerComparison.centroid.scaled,
                        source: offerComparison.centroid.source,
                      }}
                      accentColor={segmentColor(assignment.segment.id, segments)}
                      compactLabels
                      ariaLabel="Offer profile compared to assigned segment centroid"
                    />
                    {offerComparison.biggest && (
                      <p className="text-[11px] text-center text-muted-foreground">
                        {Math.abs(offerComparison.biggest.delta) >= 5 && offerComparison.biggest.topDriver ? (
                          <>
                            Biggest gap vs {segmentName(assignment.segment.id, segments)}:{' '}
                            <span className="text-foreground font-medium">{offerComparison.biggest.label}</span>
                            {' · '}
                            <span>{offerComparison.biggest.topDriver.label}</span>{' '}
                            <span
                              className={`font-mono font-medium ${
                                offerComparison.biggest.delta > 0
                                  ? 'text-amber-700 dark:text-amber-300'
                                  : 'text-sky-700 dark:text-sky-300'
                              }`}
                            >
                              {offerComparison.biggest.delta > 0 ? '↑ ' : '↓ '}
                              {offerComparison.biggest.topDriver.deltaText}
                            </span>
                          </>
                        ) : (
                          `Matches ${segmentName(assignment.segment.id, segments)} closely across all 5 dimensions.`
                        )}
                      </p>
                    )}
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground py-2">Offer feature vector unavailable for this snapshot.</p>
                )}
              </CollapsibleContent>
            </Collapsible>

            <p className="text-[11px] text-muted-foreground">
              As of {assignment.day}
              {assignment.distance !== null && <> · distance to centre {assignment.distance.toFixed(3)}</>}
            </p>
          </div>
        </Card>
      </div>

      <Card role="region" className="bg-card/60 border border-border ring-0 px-4 py-3 flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs" aria-label="14-day sales">
        <span className="text-muted-foreground font-medium">14-day sales before grouping</span>
        {hasSales ? (
          <dl className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-x-5 gap-y-1.5">
            <Figure label="Units" value={membership!.unitsSold.toLocaleString('en-US')} />
            <Figure label="Revenue" value={money(membership!.revenue)} />
            <Figure label="Profit" value={money(membership!.profit)} bad={membership!.profit < 0} />
            <Figure label="Price changes" value={`${membership!.priceChanges} (${membership!.paidPriceChanges} paid)`} />
          </dl>
        ) : (
          <span className="text-muted-foreground">No sales recorded in this 14-day snapshot.</span>
        )}
      </Card>

      {trail !== null && (
        <section aria-label="Outlook and history">
          <h2 className="text-sm font-semibold text-foreground mb-3">Trajectory &amp; history, last {TRAIL_DAYS} days</h2>
          <OfferOutlook
            trail={trail}
            changes={changes}
            segments={segments}
            currentSegmentId={assignment.segment.id}
            asOfDay={assignment.day}
            vectors={vectorData.offerId === offerId ? vectorData.vectors : undefined}
            scalerStats={vectorData.offerId === offerId ? extractScalerScales(vectorData.cluster) : undefined}
          />
        </section>
      )}
    </div>
  )
}

const Figure: React.FC<{ label: string; value: string; bad?: boolean }> = ({ label, value, bad }) => (
  <div className="flex items-baseline gap-1.5">
    <dt className="text-muted-foreground">{label}</dt>
    <dd className={`font-semibold font-mono ${bad ? 'text-destructive' : 'text-foreground'}`}>{value}</dd>
  </div>
)
