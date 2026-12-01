import React, { useEffect, useState } from 'react'
import { ArrowRight, RefreshCw } from 'lucide-react'
import type { AssignmentChange, AuctionDynamics, AuctionSegment, ClusterAssignment, ClusterMembership } from '../types/clustering'
import { ApiError, api } from '../api/client'
import { programsApi, type Trace } from '../api/strategyPrograms'
import { href } from '../router'
import { addDays, errorMessage, yesterday } from '../utils/drift'
import { money } from '../utils/featureFormat'
import { OfferOutlook, TRAIL_DAYS } from './OfferOutlook'
import { Verdict } from './ProgramOutline'
import { ErrorBox, SegmentChip } from './ui'

type Decision = { trace: Trace } | { none: string }

const CARD = 'bg-slate-900 border border-slate-800 rounded-xl p-5'
const LABEL = 'text-[11px] uppercase tracking-wider text-slate-500'

/** One offer: which segment it is in, whether it is about to move, and what price decision it gets and why. */
export const OfferPage: React.FC<{ offerId: string }> = ({ offerId }) => {
  const [assignment, setAssignment] = useState<ClusterAssignment | null | undefined>()
  const [membership, setMembership] = useState<ClusterMembership | null>(null)
  const [segments, setSegments] = useState<AuctionSegment[]>([])
  const [trail, setTrail] = useState<AuctionDynamics[] | null>(null)
  const [changes, setChanges] = useState<AssignmentChange[]>([])
  const [decision, setDecision] = useState<Decision | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let stale = false
    const guard = <T,>(apply: (value: T) => void) => (value: T) => {
      if (!stale) apply(value)
    }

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
        }),
      )
      .catch(guard((err) => setError(errorMessage(err))))

    // The outlook and the decision are extras: when one is missing the rest of the page still answers.
    const day = yesterday()
    api.offerAuctionDynamics(offerId, { from: addDays(day, -(TRAIL_DAYS - 1)), to: day }).then(guard(setTrail)).catch(guard(() => setTrail([])))
    api.listAssignmentChanges({ offerId, 'per-page': 100 }).then(guard((res) => setChanges(res.changes))).catch(console.error)
    programsApi
      .evaluate({ offerId })
      .then(guard((trace) => setDecision({ trace })))
      .catch(
        guard((err) =>
          setDecision({
            none:
              err instanceof ApiError && err.status === 409
                ? 'default'
                : err instanceof ApiError && err.status === 404
                  ? 'This backend cannot preview price decisions yet.'
                  : err instanceof Error
                    ? err.message
                    : 'The decision could not be loaded.',
          }),
        ),
      )

    return () => {
      stale = true
    }
  }, [offerId])

  if (error) return <ErrorBox message={error} />
  if (assignment === undefined) {
    return (
      <div className="flex items-center justify-center gap-2 py-24 text-sm text-slate-400">
        <RefreshCw className="w-4 h-4 animate-spin" />
        <span>Loading the offer…</span>
      </div>
    )
  }
  if (assignment === null) {
    return (
      <div className="py-24 text-center">
        <h1 className="text-lg font-semibold text-slate-100">No offer “{offerId}” in the live grouping</h1>
        <p className="text-sm text-slate-400 mt-2">Check the id, or search by product name in the box above (press /).</p>
      </div>
    )
  }

  const latest = trail && trail.length > 0 ? trail[trail.length - 1] : null
  const program = decision && 'trace' in decision ? decision.trace.programs[0] : null

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-xl font-bold text-slate-100">{assignment.productName ?? 'Unnamed product'}</h1>
        <p className="text-xs font-mono text-slate-500 mt-1 break-all">
          offer {assignment.offerId} · product {assignment.productId}
        </p>
      </header>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <section className={CARD} aria-label="Segment">
          <div className={LABEL}>Segment</div>
          <a href={href(['segments', assignment.segment.id])} className="inline-flex mt-2 text-base font-semibold hover:underline [&>span]:text-base [&>span]:max-w-none">
            <SegmentChip id={assignment.segment.id} segments={segments} />
          </a>

          <dl className="mt-4 space-y-2 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <dt className="text-slate-500 w-20 shrink-0">State</dt>
              {assignment.marking === 'Pending' && assignment.candidateSegment ? (
                <dd className="flex flex-wrap items-center gap-2">
                  <span className="px-2 py-0.5 rounded border text-xs font-medium bg-amber-950/60 text-amber-200 border-amber-800">Switch pending</span>
                  <ArrowRight className="w-3.5 h-3.5 text-slate-500" />
                  <SegmentChip id={assignment.candidateSegment.id} segments={segments} />
                  {assignment.candidateSince && <span className="text-xs text-slate-500">nearest since {assignment.candidateSince}</span>}
                </dd>
              ) : (
                <dd className="text-slate-300">Stable</dd>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <dt className="text-slate-500 w-20 shrink-0">Forecast</dt>
              {trail === null ? (
                <dd className="text-slate-500">Loading…</dd>
              ) : !latest ? (
                <dd className="text-slate-500">No forecast recorded for the last {TRAIL_DAYS} days.</dd>
              ) : latest.daysToSwitch !== null && latest.predictedSegment !== null ? (
                <dd className="flex flex-wrap items-center gap-2">
                  <ArrowRight className="w-3.5 h-3.5 text-slate-500" />
                  <SegmentChip id={latest.predictedSegment} segments={segments} />
                  <span className="px-2 py-0.5 rounded border text-xs font-medium bg-amber-950/60 text-amber-200 border-amber-800">
                    in ~{latest.daysToSwitch} {latest.daysToSwitch === 1 ? 'day' : 'days'}
                  </span>
                </dd>
              ) : (
                <dd className="text-slate-300">Stays in this segment at its current pace.</dd>
              )}
            </div>
          </dl>
          <p className="text-[11px] text-slate-500 mt-4">
            As of {assignment.day}
            {assignment.distance !== null && <> · distance to segment centre {assignment.distance.toFixed(3)}</>}
          </p>
        </section>

        <section className={CARD} aria-label="Price decision">
          <div className={`${LABEL} mb-2`}>Price decision now</div>
          {decision === null ? (
            <p className="text-sm text-slate-500">Loading…</p>
          ) : 'trace' in decision ? (
            <>
              <div className="[&>div]:border-0 [&>div]:p-0 [&>div]:bg-transparent">
                <Verdict trace={decision.trace} compact />
              </div>
              <p className="text-xs text-slate-400 mt-3">
                our price <span className="text-slate-200">{money(decision.trace.offer.priceInCents)}</span> · cheapest rival{' '}
                <span className="text-slate-200">
                  {decision.trace.offer.cheapestCompetitorInCents === null ? 'none' : money(decision.trace.offer.cheapestCompetitorInCents)}
                </span>
              </p>
              {program && (
                <a href={href(['pricing', program.id], { offer: offerId })} className="inline-flex items-center gap-1 mt-4 text-sm text-purple-300 hover:text-purple-200 hover:underline">
                  See the rules of “{program.name}” <ArrowRight className="w-3.5 h-3.5" />
                </a>
              )}
            </>
          ) : decision.none === 'default' ? (
            <>
              <p className="text-base font-semibold text-slate-100">Global default applies</p>
              <p className="text-sm text-slate-400 mt-1">No program is assigned to this segment.</p>
              <a href={href(['segments', assignment.segment.id])} className="inline-flex items-center gap-1 mt-4 text-sm text-purple-300 hover:text-purple-200 hover:underline">
                Open the segment to assign one <ArrowRight className="w-3.5 h-3.5" />
              </a>
            </>
          ) : (
            <p className="text-sm text-slate-400">{decision.none}</p>
          )}
        </section>
      </div>

      {trail !== null && (
        <section aria-label="Outlook and history">
          <h2 className="text-sm font-semibold text-slate-300 mb-3">Outlook and history, last {TRAIL_DAYS} days</h2>
          <OfferOutlook trail={trail} changes={changes} segments={segments} currentSegmentId={assignment.segment.id} asOfDay={assignment.day} />
        </section>
      )}

      <section className="bg-slate-900/60 border border-slate-800/80 rounded-xl px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3" aria-label="Sales">
        <div className={LABEL}>Sales in the 14 days before grouping</div>
        {membership ? (
          <dl className="flex flex-wrap items-center gap-x-6 gap-y-1.5 text-xs">
            <Figure label="Units" value={membership.unitsSold.toLocaleString('en-US')} />
            <Figure label="Revenue" value={money(membership.revenue)} />
            <Figure label="Profit" value={money(membership.profit)} bad={membership.profit < 0} />
            <Figure label="Price changes" value={`${membership.priceChanges} (${membership.paidPriceChanges} paid)`} />
          </dl>
        ) : (
          <p className="text-xs text-slate-500">No sales figures recorded for this offer.</p>
        )}
      </section>
    </div>
  )
}

const Figure: React.FC<{ label: string; value: string; bad?: boolean }> = ({ label, value, bad }) => (
  <div className="flex items-baseline gap-1.5">
    <dt className="text-slate-500">{label}</dt>
    <dd className={`text-sm font-semibold font-mono ${bad ? 'text-rose-300' : 'text-slate-200'}`}>{value}</dd>
  </div>
)
