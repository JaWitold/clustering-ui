import React, { useEffect, useMemo, useState } from 'react'
import { AlertTriangle, ArrowLeft, ArrowRight, ChevronDown, CircleHelp, FlaskConical, Loader2, RefreshCw } from 'lucide-react'
import type { AssignmentChange, AuctionDynamics, AuctionSegment, Cluster, ClusterAssignment, ClusterMembership, FeatureVectorRow } from '../types/clustering'
import { FEATURE_GROUPS } from '../types/clustering'
import { ApiError, api } from '../api/client'
import { programsApi, type GraphOffer, type OfferSegment, type ProgramEvaluation, type StrategyProgram } from '../api/strategyPrograms'
import type { Program } from '../strategyLanguage/ast'
import type { SystemFunction } from '../strategyLanguage/catalog'
import { runOf } from '../strategyLanguage/programs'
import { programAst } from '../utils/pricing'
import { href, navigate, useRoute } from '../router'
import { addDays, errorMessage, segmentColor, segmentName, signed, yesterday } from '../utils/drift'
import { money } from '../utils/featureFormat'
import { compareCategoryFingerprints, extractOfferVectorArrays } from '../utils/fingerprint'
import { summarizeOfferCycles } from '../utils/segmentMovement'
import { extractScalerScales } from '../utils/vectorProjection'
import { OfferOutlook, TRAIL_DAYS } from './OfferOutlook'
import { ProgramOutline, Verdict } from './ProgramOutline'
import { SegmentFingerprintRadar } from './SegmentFingerprintRadar'
import { Badge, Button, CopyUuid, ErrorBox, SegmentChip, SelectField } from './ui'
import { Card } from './ui/card'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from './ui/collapsible'
import { Tooltip, TooltipContent, TooltipTrigger } from './ui/tooltip'

type Decision = { evaluation: ProgramEvaluation; at: string } | { none: string }

const CARD = 'bg-card/85 p-5'
const LABEL = 'text-[11px] uppercase tracking-wider text-muted-foreground'

/** One offer: price decision focal point, integrated segment & stability summary, restrained 30-day outlook, and historical sales baseline. */
export const OfferPage: React.FC<{ offerId: string }> = ({ offerId }) => {
  const { query } = useRoute()
  const clusterId = query.cluster && /^\d+$/.test(query.cluster) ? Number(query.cluster) : undefined
  const [clusters, setClusters] = useState<Cluster[]>([])
  const [assignment, setAssignment] = useState<ClusterAssignment | null | undefined>()
  const [offerSegment, setOfferSegment] = useState<OfferSegment | null | string | undefined>()
  const deciding = typeof offerSegment === 'object' && offerSegment !== null ? offerSegment : null
  const programId = deciding?.strategyProgram?.id ?? null
  const graphOffer = deciding?.platformOffer?.id ?? null
  const [offerInfo, setOfferInfo] = useState<GraphOffer | null>(null)
  const [rules, setRules] = useState<{
    program: StrategyProgram
    ast: Program | null
    functions: SystemFunction[]
  } | null>(null)
  const [rulesOpen, setRulesOpen] = useState(false)
  const [evaluating, setEvaluating] = useState(false)
  const [membership, setMembership] = useState<ClusterMembership | null>(null)
  const [vectorData, setVectorData] = useState<{
    offerId: string
    cluster: Cluster | null
    vectors: FeatureVectorRow[]
  }>({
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
    const guard =
      <T,>(apply: (value: T) => void) =>
      (value: T) => {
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
            .listMemberships({
              cluster: row.cluster.id,
              search: offerId,
              'per-page': 10,
            })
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
                .offerVectors(versionName, offerId, {
                  from: addDays(day, -(TRAIL_DAYS - 1)),
                  to: day,
                })
                .then((loadedVectors) => {
                  if (!stale)
                    setVectorData({
                      offerId,
                      cluster: loadedCluster,
                      vectors: loadedVectors,
                    })
                })
            })
            .catch(console.error)
        }),
      )
      .catch(guard((err) => setError(errorMessage(err))))

    // The outlook and the decision are extras: when one is missing the rest of the page still answers.
    api
      .offerAuctionDynamics(offerId, {
        from: addDays(day, -(TRAIL_DAYS - 1)),
        to: day,
      })
      .then(guard(setTrail))
      .catch(guard(() => setTrail([])))
    api
      .listAssignmentChanges({ offerId, 'per-page': 100 })
      .then(guard((res) => setChanges(res.changes)))
      .catch(console.error)
    return () => {
      stale = true
    }
  }, [offerId])

  useEffect(() => {
    let stale = false
    api
      .listClusters({ 'per-page': 100 })
      .then((list) => !stale && setClusters(list.filter((cluster) => cluster.marking !== 'Retired')))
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
    if (graphOffer === null) return
    const controller = new AbortController()
    programsApi.offer(graphOffer, controller.signal).then(setOfferInfo, () => undefined)
    return () => controller.abort()
  }, [graphOffer])

  useEffect(() => {
    Promise.resolve().then(() => setDecision(null))
  }, [graphOffer, programId, clusterId])

  const run = () => {
    if (programId === null || graphOffer === null) return
    const id = graphOffer
    setEvaluating(true)
    programsApi
      .evaluate(programId, id)
      .then((evaluation) => {
        setDecision({
          evaluation,
          at: new Date().toLocaleTimeString('en-GB', {
            hour: '2-digit',
            minute: '2-digit',
          }),
        })
        setRulesOpen(true)
      })
      .catch((err) =>
        setDecision({
          none:
            err instanceof ApiError && err.status === 409
              ? 'The price engine does not price this offer: nothing on sale, or the price rules exclude it.'
              : err instanceof ApiError && err.status === 422
                ? `Graph offer ${id} not found.`
                : err instanceof ApiError && err.status === 403
                  ? 'You are not allowed to run pricing programs.'
                  : `${errorMessage(err)} Try again.`,
        }),
      )
      .finally(() => setEvaluating(false))
  }

  const setCluster = (cluster: number | undefined) => navigate(href(['offers', offerId], { cluster }), true)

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

  const shownTrail = trail === null ? null : trail.filter((row) => row.day <= assignment.day)
  const latest = shownTrail && shownTrail.length > 0 ? shownTrail[shownTrail.length - 1] : null
  const cycles = summarizeOfferCycles(changes, assignment.segment.id, addDays(assignment.day, -(TRAIL_DAYS - 1)), assignment.day).cycles
  const program = deciding?.strategyProgram ?? null
  const hasSales = !!membership && (membership.unitsSold !== 0 || membership.revenue !== 0 || membership.profit !== 0 || membership.priceChanges !== 0)
  const runBlocked =
    offerSegment === undefined
      ? 'Loading the segment…'
      : typeof offerSegment === 'string'
        ? 'Segment unknown.'
        : offerSegment === null
          ? 'Not in this cluster.'
          : programId === null
            ? 'No program decides this segment.'
            : graphOffer === null
              ? 'Our seller has no Eneba offer for this product, so there is no price to evaluate.'
              : null
  const corridorBounds = corridor
    ? (() => {
        const minCents = Math.min(corridor.floor, corridor.us, corridor.rival ?? corridor.us) * 0.96
        const maxCents = Math.max(corridor.ceiling, corridor.us, corridor.rival ?? corridor.us) * 1.04
        const spanCents = Math.max(1, maxCents - minCents)
        const pct = (c: number) => Math.max(5, Math.min(95, ((c - minCents) / spanCents) * 100))
        return { pct }
      })()
    : null
  const segmentId = deciding?.segment.id ?? assignment.segment.id

  return (
    <div className="space-y-6">
      <header>
        <nav aria-label="Breadcrumb" className="mb-2 flex items-center gap-1.5 text-xs text-muted-foreground">
          <a href={href(['segments'])} className="hover:text-foreground">
            Segments
          </a>
          <span aria-hidden>/</span>
          <a href={href(['segments', assignment.segment.id])} className="hover:underline">
            <SegmentChip id={assignment.segment.id} segments={segments} />
          </a>
        </nav>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className={`text-xl font-bold ${assignment.productName ? 'text-foreground' : 'text-muted-foreground'}`}>
              {assignment.productName ?? 'Untitled product'}
            </h1>
            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
              <CopyUuid id={assignment.offerId} prefix="Offer " />
              {graphOffer !== null && (
                <>
                  <span aria-hidden>·</span>
                  <span className="text-foreground">
                    {offerInfo?.id === graphOffer
                      ? [offerInfo.enebaSellers?.name, offerInfo.price === null ? null : `€${offerInfo.price.toFixed(2)}`].filter(Boolean).join(' · ')
                      : 'Eneba offer'}
                  </span>
                  <span className="font-mono">#{graphOffer}</span>
                </>
              )}
              <span aria-hidden>·</span>
              <span>Data: {assignment.day}</span>
            </div>
          </div>
          {/* Hidden, not disabled, when blocked for good: the Pricing card below already says why. Disabled only while loading, so it does not pop in. */}
          {(runBlocked === null || offerSegment === undefined) && (
            <Button
              onClick={run}
              disabled={evaluating || runBlocked !== null}
              title={runBlocked ?? 'Evaluate the program on our offer with current data. No price is published.'}
            >
              {evaluating ? <Loader2 className="size-4 animate-spin" /> : <FlaskConical className="size-4" />}
              <span>{evaluating ? 'Evaluating…' : 'Dry run'}</span>
            </Button>
          )}
        </div>
      </header>

      <section aria-label="Pre-grouping sales">
        <h2 className={`${LABEL} mb-2`}>
          Pre-grouping sales · {addDays(assignment.day, -13)} – {assignment.day}
        </h2>
        {membership === null ? (
          <p className="rounded-xl border border-border bg-card/60 px-4 py-3 text-sm text-muted-foreground">No sales snapshot for this cluster.</p>
        ) : hasSales ? (
          <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Figure label="Units" value={membership.unitsSold.toLocaleString('en-US')} />
            <Figure label="Revenue" value={money(membership.revenue)} />
            <Figure label="Profit" value={money(membership.profit)} bad={membership.profit < 0} />
            <Figure label="Price changes" value={String(membership.priceChanges)} note={`${membership.paidPriceChanges} paid`} />
          </dl>
        ) : (
          <p className="rounded-xl border border-border bg-card/60 px-4 py-3 text-sm text-muted-foreground">No sales in the 14 days before grouping.</p>
        )}
      </section>

      <Card role="region" className={`${CARD} flex flex-col gap-4`} aria-label="Pricing and stability">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className={LABEL}>Pricing &amp; stability</div>
          {clusters.length > 1 && (
            <SelectField
              value={clusterId === undefined ? '' : String(clusterId)}
              ariaLabel="Cluster"
              onChange={(value) => setCluster(value === '' ? undefined : Number(value))}
              options={clusters.map((cluster) => ({
                value: cluster.marking === 'Promoted' ? '' : String(cluster.id),
                label: `Cluster #${cluster.id} · ${cluster.marking.toLowerCase()}`,
              }))}
            />
          )}
        </div>

        {deciding && graphOffer === null && (
          <p className="flex items-start gap-2 rounded-lg border border-warning/30 bg-warning/10 px-3 py-2 text-xs text-foreground">
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warning" />
            <span>Not priced: our seller has no Eneba offer for this product, so there is no price to evaluate.</span>
          </p>
        )}

        <div className="grid gap-x-8 gap-y-2.5 text-xs sm:text-sm md:grid-cols-2">
          <dl className="space-y-2.5">
            <Row label="Segment">
              <a href={href(['segments', segmentId])} className="inline-flex hover:underline">
                <SegmentChip id={segmentId} segments={segments} />
              </a>
            </Row>
            <Row label="Program">
              {offerSegment === undefined ? (
                <span className="text-muted-foreground">Loading…</span>
              ) : typeof offerSegment === 'string' ? (
                <span className="text-muted-foreground">Segment unknown: {offerSegment}</span>
              ) : offerSegment === null ? (
                <span className="text-muted-foreground">Not in cluster #{clusterId}.</span>
              ) : program ? (
                <span className="inline-flex flex-wrap items-center gap-2">
                  <a href={href(['pricing', program.id])} className="font-medium text-foreground hover:underline">
                    {program.name}
                  </a>
                  <Badge>{offerSegment.programSource === 'Pinned' ? 'Pinned' : 'Default'}</Badge>
                </span>
              ) : (
                <span className="text-muted-foreground">No program decides this segment.</span>
              )}
            </Row>
          </dl>
          <dl className="space-y-2.5">
            <Row label="State">
              {assignment.marking === 'Pending' && assignment.candidateSegment ? (
                <span className="flex flex-wrap items-center gap-2 min-w-0">
                  <Badge variant="warning">Switch pending</Badge>
                  <ArrowRight className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                  <SegmentChip id={assignment.candidateSegment.id} segments={segments} />
                  {assignment.candidateSince && <span className="text-xs text-muted-foreground">since {assignment.candidateSince}</span>}
                </span>
              ) : latest && latest.daysToSwitch !== null && latest.predictedSegment !== null ? (
                <span className="flex flex-wrap items-center gap-2 min-w-0">
                  <span className="text-foreground">Stable today</span>
                  <ArrowRight className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                  <SegmentChip id={latest.predictedSegment} segments={segments} />
                  <Badge variant="warning">
                    Switching in ~{latest.daysToSwitch} {latest.daysToSwitch === 1 ? 'day' : 'days'}
                  </Badge>
                </span>
              ) : (
                <span className="text-foreground">
                  Stable today
                  {cycles > 0 && (
                    <span className="text-muted-foreground">
                      {' '}
                      · {cycles} {cycles === 1 ? 'cycle' : 'cycles'} in {TRAIL_DAYS} days
                    </span>
                  )}
                </span>
              )}
            </Row>
            {latest && (
              <>
                <Row label="Switch margin">
                  <span className="inline-flex items-baseline gap-2">
                    <span
                      className={`font-mono font-semibold ${latest.switchMargin !== null && latest.switchMargin < 0 ? 'text-destructive' : 'text-foreground'}`}
                    >
                      {latest.switchMargin === null ? '—' : latest.switchMargin.toFixed(2)}
                    </span>
                    {latest.switchMargin !== null && (
                      <span className="text-xs text-muted-foreground">{latest.switchMargin < 0 ? 'past switch point' : 'safe'}</span>
                    )}
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <button type="button" aria-label="What is the switch margin?" className="self-center text-muted-foreground hover:text-foreground">
                          <CircleHelp className="size-3.5" />
                        </button>
                      </TooltipTrigger>
                      <TooltipContent side="top" className="max-w-64 text-[11px]">
                        How much nearer the offer is to its own segment than to the runner-up. Higher is safer; below 0 the offer can switch.
                        {latest.switchMarginVelocity !== null && <> Change: {signed(latest.switchMarginVelocity)} per day.</>}
                      </TooltipContent>
                    </Tooltip>
                  </span>
                </Row>
                <Row label="Runner-up">
                  {latest.runnerUpSegment === null ? (
                    <span className="text-muted-foreground">—</span>
                  ) : (
                    <SegmentChip id={latest.runnerUpSegment} segments={segments} />
                  )}
                </Row>
              </>
            )}
          </dl>
        </div>

        <div className="flex flex-col gap-2.5 border-t border-border/70 pt-3">
          {rules && rules.program.id === programId && rules.ast && (
            <Collapsible open={rulesOpen} onOpenChange={setRulesOpen}>
              <CollapsibleTrigger asChild>
                <button type="button" className="group flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground">
                  <ChevronDown className="size-3.5 transition-transform duration-150 group-data-[state=open]:rotate-180 motion-reduce:transition-none" />
                  <span>
                    {decision && 'evaluation' in decision ? 'Why this price · ' : ''}
                    Rules of {rules.program.name}
                  </span>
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
          <Collapsible open={profileOpen} onOpenChange={setProfileOpen}>
            <CollapsibleTrigger asChild>
              <button type="button" className="group flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground">
                <ChevronDown className="size-3.5 transition-transform duration-150 group-data-[state=open]:rotate-180 motion-reduce:transition-none" />
                <span>
                  Segment fingerprint
                  {assignment.distance !== null && <> · distance {assignment.distance.toFixed(2)}</>}
                </span>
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
                              offerComparison.biggest.delta > 0 ? 'text-amber-700 dark:text-amber-300' : 'text-sky-700 dark:text-sky-300'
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
        </div>

        <div aria-live="polite" className={evaluating ? 'opacity-60 transition-opacity' : 'transition-opacity'}>
          {decision === null ? null : 'evaluation' in decision ? (
            <div className="flex flex-col gap-3 border-t border-border/70 pt-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className={LABEL}>Dry-run result</span>
                <Badge>Simulated · no price published</Badge>
              </div>
              <Verdict evaluation={decision.evaluation} compact embedded />
              {corridor && corridorBounds ? (
                <div className="mt-4 pt-3 border-t border-border/60">
                  <div className="relative h-20 px-4">
                    {corridor.rival !== null && (
                      <div
                        className="absolute top-0 -translate-x-1/2 pointer-events-none"
                        style={{
                          left: `${corridorBounds.pct(corridor.rival)}%`,
                        }}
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
                      style={{
                        left: `${corridorBounds.pct(corridor.floor)}%`,
                      }}
                    >
                      <div className="w-px h-4 bg-muted-foreground/60" />
                    </div>
                    <span
                      className="absolute top-[calc(50%+10px)] text-[10px] font-mono text-muted-foreground whitespace-nowrap"
                      style={{
                        left: `${Math.max(3, corridorBounds.pct(corridor.floor) - 2)}%`,
                      }}
                    >
                      {corridorBounds.pct(corridor.ceiling) - corridorBounds.pct(corridor.floor) < 20
                        ? `Allowed ${money(corridor.floor)}–${money(corridor.ceiling)}`
                        : `Floor ${money(corridor.floor)}`}
                    </span>

                    <div
                      className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2"
                      style={{
                        left: `${corridorBounds.pct(corridor.ceiling)}%`,
                      }}
                    >
                      <div className="w-px h-4 bg-muted-foreground/60" />
                    </div>
                    {corridorBounds.pct(corridor.ceiling) - corridorBounds.pct(corridor.floor) >= 20 && (
                      <span
                        className="absolute top-[calc(50%+10px)] -translate-x-full text-[10px] font-mono text-muted-foreground whitespace-nowrap"
                        style={{
                          left: `${Math.min(97, corridorBounds.pct(corridor.ceiling) + 2)}%`,
                        }}
                      >
                        Ceiling {money(corridor.ceiling)}
                      </span>
                    )}

                    {corridor.rival !== null && (
                      <div
                        className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-2.5 h-2.5 rounded-full bg-amber-400 border-2 border-card"
                        style={{
                          left: `${corridorBounds.pct(corridor.rival)}%`,
                        }}
                      />
                    )}

                    <div
                      className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3 h-3 rounded-full bg-sky-500 border-2 border-card"
                      style={{ left: `${corridorBounds.pct(corridor.us)}%` }}
                    />
                    <div className="absolute bottom-0 -translate-x-1/2 pointer-events-none" style={{ left: `${corridorBounds.pct(corridor.us)}%` }}>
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
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] text-muted-foreground">
                  Live Graph data at {decision.at}
                  {program && <> · rules of {program.name}</>}
                </span>
                {program && (
                  <Button
                    href={href(['pricing', program.id], {
                      offer: graphOffer ?? undefined,
                    })}
                    variant="ghost"
                  >
                    <span>Open “{program.name}”</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </Button>
                )}
              </div>
            </div>
          ) : (
            <p role="alert" className="flex items-start gap-2 border-t border-border/70 pt-3 text-sm text-destructive">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" />
              <span>{decision.none}</span>
            </p>
          )}
        </div>
      </Card>

      {shownTrail !== null && (
        <section aria-label="Outlook and history">
          <OfferOutlook
            trail={shownTrail}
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

const Row: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <div className="grid grid-cols-[6.75rem_minmax(0,1fr)] items-baseline gap-x-2">
    <dt className="text-muted-foreground whitespace-nowrap">{label}</dt>
    <dd className="min-w-0">{children}</dd>
  </div>
)

const Figure: React.FC<{ label: string; value: string; note?: string; bad?: boolean }> = ({ label, value, note, bad }) => (
  <div className="flex flex-col gap-1 rounded-xl border border-border bg-card/85 px-4 py-3">
    <dt className="text-xs text-muted-foreground">{label}</dt>
    <dd className="flex items-baseline gap-2">
      <span className={`text-2xl font-semibold tabular-nums ${bad ? 'text-destructive' : 'text-foreground'}`}>{value}</span>
      {note && <span className="text-xs text-muted-foreground">{note}</span>}
    </dd>
  </div>
)
