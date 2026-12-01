import React, { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Activity,
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  FileText,
  Filter,
  GitCompareArrows,
  Layers,
  Play,
  RefreshCw,
  RotateCcw,
  Sparkles,
  X,
  XCircle,
} from 'lucide-react'
import type { Cluster, ClusteringRun, RunMarking, RunType } from '../types/clustering'
import { api } from '../api/client'
import { href, navigate } from '../router'
import { addDays, errorMessage, yesterday } from '../utils/drift'
import { ErrorBox, INPUT } from './ui'

type StageId = 'measure' | 'vectorize' | 'train' | 'assign' | 'update'

type RetryState =
  | { status: 'idle' }
  | { status: 'checking' }
  | { status: 'ready'; clusterId: number }
  | { status: 'blocked'; reason: string }
  | { status: 'sending' }
  | { status: 'queued' }
  | { status: 'error'; reason: string }

const RETRYABLE: RunType[] = ['DailyAssignment', 'WeeklyUpdate']
const STRIP_TYPES: { type: RunType; label: string; schedule: string }[] = [
  { type: 'DailyAssignment', label: 'Daily assignment', schedule: 'daily 01:00' },
  { type: 'WeeklyUpdate', label: 'Weekly centroid update', schedule: 'Mon 03:00' },
  { type: 'Training', label: 'Model training', schedule: 'on demand' },
]

const STAGES: { id: StageId; label: string; hint: string }[] = [
  { id: 'assign', label: 'Assign segments (daily)', hint: 'Assigns vectorised offers of a finished day to the live grouping.' },
  { id: 'update', label: 'Update centroids (weekly)', hint: 'Moves live grouping centroids toward their offers for the window ending on a day.' },
  { id: 'measure', label: 'Measure market days', hint: 'Replays parser history hour by hour to compute daily market metrics.' },
  { id: 'vectorize', label: 'Vectorize features', hint: 'Aggregates 14 market days into 19-feature vectors for a day.' },
  { id: 'train', label: 'Train groupings', hint: 'Fits scaler and trains candidate k-means groupings across k range.' },
]

const isRetryable = (run: ClusteringRun): boolean => run.marking === 'Failed' && RETRYABLE.includes(run.type)

async function precheckRetry(run: ClusteringRun): Promise<RetryState> {
  if (!isRetryable(run)) return { status: 'idle' }
  try {
    const promoted = (await api.listClusters({ marking: 'Promoted' }))[0]
    if (!promoted) return { status: 'blocked', reason: 'No grouping is live; retrying would do nothing.' }
    if (run.cluster?.id !== promoted.id) {
      return {
        status: 'blocked',
        reason: `This run belongs to grouping #${run.cluster?.id ?? '—'}, which is no longer live (live is #${promoted.id}).`,
      }
    }
    const latest = (await api.listRuns({ type: run.type, marking: 'Completed', cluster: promoted.id, sort: '-day', 'per-page': 10 })).runs[0]
    if (run.type === 'DailyAssignment' && latest && latest.day > run.day) {
      return { status: 'blocked', reason: `A later assignment completed for ${latest.day}; older days are skipped.` }
    }
    if (run.type === 'WeeklyUpdate' && latest && latest.day > addDays(run.day, -7)) {
      return { status: 'blocked', reason: `The update ending ${latest.day} overlaps this window; it would be skipped.` }
    }
    return { status: 'ready', clusterId: promoted.id }
  } catch (err) {
    return { status: 'error', reason: errorMessage(err) }
  }
}

const formatDuration = (start: string | null, finish: string | null) => {
  if (!start || !finish) return '—'
  const diffSec = Math.round((new Date(finish).getTime() - new Date(start).getTime()) / 1000)
  if (diffSec < 60) return `${diffSec}s`
  return `${Math.floor(diffSec / 60)}m ${diffSec % 60}s`
}

const runStatusBadge = (marking: RunMarking) =>
  marking === 'Completed'
    ? 'bg-slate-800 text-slate-200 border-slate-700'
    : marking === 'Running'
      ? 'bg-amber-950/60 text-amber-200 border-amber-800 animate-pulse'
      : marking === 'Failed'
        ? 'bg-rose-950/60 text-rose-200 border-rose-800'
        : 'bg-slate-800/70 text-slate-400 border-slate-700'

/** System: pipeline status strip, groupings to review, single-form stage runner, runs log, and capacity report link. */
export const SystemView: React.FC = () => {
  const [latestByType, setLatestByType] = useState<Partial<Record<RunType, ClusteringRun>>>({})
  const [stripRetry, setStripRetry] = useState<Partial<Record<RunType, RetryState>>>({})
  const [clusters, setClusters] = useState<Cluster[]>([])
  const [showRetired, setShowRetired] = useState(false)
  const [promoBusyId, setPromoBusyId] = useState<number | null>(null)
  const [promoError, setPromoError] = useState<string | null>(null)
  const [promoNotice, setPromoNotice] = useState<string | null>(null)

  // Runs table state
  const [runs, setRuns] = useState<ClusteringRun[]>([])
  const [totalCount, setTotalCount] = useState<number | undefined>()
  const [typeFilter, setTypeFilter] = useState<RunType | ''>('')
  const [markingFilter, setMarkingFilter] = useState<RunMarking | ''>('')
  const [clusterFilter, setClusterFilter] = useState('')
  const [autoRefresh, setAutoRefresh] = useState(true)
  const [runsLoading, setRunsLoading] = useState(false)
  const [runsError, setRunsError] = useState<string | null>(null)
  const [reloadRuns, setReloadRuns] = useState(0)

  // Selected run modal
  const [selectedRun, setSelectedRun] = useState<ClusteringRun | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [modalRetry, setModalRetry] = useState<RetryState>({ status: 'idle' })

  const loadStripAndGroupings = useCallback(async () => {
    const [dailyRes, weeklyRes, trainRes, clusterList] = await Promise.all([
      api.listRuns({ type: 'DailyAssignment', sort: '-id', 'per-page': 10 }),
      api.listRuns({ type: 'WeeklyUpdate', sort: '-id', 'per-page': 10 }),
      api.listRuns({ type: 'Training', sort: '-id', 'per-page': 10 }),
      api.listClusters({ 'per-page': 100 }),
    ])
    const latest: Partial<Record<RunType, ClusteringRun>> = {
      DailyAssignment: dailyRes.runs[0],
      WeeklyUpdate: weeklyRes.runs[0],
      Training: trainRes.runs[0],
    }
    setLatestByType(latest)
    setClusters(clusterList)

    for (const entry of STRIP_TYPES) {
      const run = latest[entry.type]
      if (run && isRetryable(run)) {
        precheckRetry(run).then((state) => setStripRetry((prev) => ({ ...prev, [entry.type]: state })))
      }
    }
  }, [])

  useEffect(() => {
    Promise.resolve()
      .then(() => loadStripAndGroupings())
      .catch(console.error)
  }, [loadStripAndGroupings, reloadRuns])

  useEffect(() => {
    let stale = false
    Promise.resolve()
      .then(() => {
        if (!stale) {
          setRunsLoading(true)
          setRunsError(null)
        }
        return api.listRuns({
          type: typeFilter || undefined,
          marking: markingFilter || undefined,
          cluster: clusterFilter ? parseInt(clusterFilter, 10) : undefined,
          sort: '-id',
          'per-page': 20,
        })
      })
      .then((res) => {
        if (stale) return
        setRuns(res.runs)
        setTotalCount(res.totalCount)
      })
      .catch((err) => !stale && setRunsError(errorMessage(err)))
      .finally(() => !stale && setRunsLoading(false))
    return () => {
      stale = true
    }
  }, [typeFilter, markingFilter, clusterFilter, reloadRuns])

  useEffect(() => {
    if (!autoRefresh) return
    const timer = setInterval(() => setReloadRuns((n) => n + 1), 5000)
    return () => clearInterval(timer)
  }, [autoRefresh])

  const executeRetry = async (run: ClusteringRun, onState: (s: RetryState) => void) => {
    onState({ status: 'sending' })
    try {
      if (run.type === 'DailyAssignment') await api.assignAuctionSegments({ day: run.day })
      else await api.updateClusterCentroids({ day: run.day })
      onState({ status: 'queued' })
      setReloadRuns((n) => n + 1)
    } catch (err) {
      onState({ status: 'error', reason: errorMessage(err) })
    }
  }

  const inspectRun = async (run: ClusteringRun) => {
    setSelectedRun(run)
    setModalRetry({ status: isRetryable(run) ? 'checking' : 'idle' })
    setDetailLoading(true)
    try {
      const full = await api.getRun(run.id)
      setSelectedRun(full)
      setModalRetry(await precheckRetry(full))
    } catch (err) {
      console.error(err)
    } finally {
      setDetailLoading(false)
    }
  }

  const liveCluster = clusters.find((c) => c.marking === 'Promoted') ?? null
  const activeClusters = clusters.filter((c) => c.marking !== 'Retired')
  const retiredClusters = clusters.filter((c) => c.marking === 'Retired')

  const { runBatches, minInertiaByRun } = useMemo(() => {
    const map = new Map<number | string, { runId: number | null; createdAt?: string; hasPromoted: boolean; clusters: Cluster[] }>()
    const minMap = new Map<number | null, number>()
    for (const c of activeClusters) {
      const runId = c.trainingRun?.id ?? null
      const key = runId ?? 'none'
      if (!map.has(key)) map.set(key, { runId, createdAt: c.createdAt, hasPromoted: false, clusters: [] })
      const grp = map.get(key)!
      grp.clusters.push(c)
      if (c.marking === 'Promoted') grp.hasPromoted = true
      if (c.inertia !== null && c.inertia !== undefined) {
        const cur = minMap.get(runId)
        if (cur === undefined || c.inertia < cur) minMap.set(runId, c.inertia)
      }
    }
    const batches = [...map.values()].sort((a, b) => (b.runId ?? -1) - (a.runId ?? -1))
    for (const batch of batches) batch.clusters.sort((a, b) => a.segmentCount - b.segmentCount || a.id - b.id)
    return { runBatches: batches, minInertiaByRun: minMap }
  }, [activeClusters])

  const promoteFromList = async (candidate: Cluster) => {
    const consequence = liveCluster
      ? `Promote grouping #${candidate.id} to live? This will retire the current live grouping #${liveCluster.id} and switch offer assignments to #${candidate.id}.`
      : `Promote grouping #${candidate.id} to live? Offer assignments will use this grouping.`
    if (!window.confirm(consequence)) return
    setPromoBusyId(candidate.id)
    setPromoError(null)
    setPromoNotice(null)
    try {
      if (liveCluster) await api.transitionCluster(liveCluster.id, 'Retire')
      await api.transitionCluster(candidate.id, 'Promote')
      setPromoNotice(`Grouping #${candidate.id} promoted to live.`)
      await loadStripAndGroupings()
    } catch (err) {
      setPromoError(errorMessage(err))
    } finally {
      setPromoBusyId(null)
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-100">System</h1>
          <p className="text-xs text-slate-400 mt-1">Pipeline health, grouping reviews, stage triggers, and run logs.</p>
        </div>
        <button
          onClick={() => setReloadRuns((n) => n + 1)}
          disabled={runsLoading}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 disabled:opacity-50"
        >
          <RefreshCw className={`size-3.5 ${runsLoading ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      </header>

      {/* Status strip: latest DailyAssignment, WeeklyUpdate, Training */}
      <section aria-label="Latest pipeline status" className="grid grid-cols-1 md:grid-cols-3 gap-3">
        {STRIP_TYPES.map(({ type, label, schedule }) => {
          const run = latestByType[type]
          const retry = stripRetry[type]
          return (
            <div key={type} className="rounded-xl border border-slate-800 bg-slate-900 p-4 flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-200">{label}</span>
                <span className="text-[11px] text-slate-500">{schedule}</span>
              </div>
              {run ? (
                <>
                  <div className="flex items-center justify-between gap-2">
                    <button onClick={() => inspectRun(run)} className="font-mono text-sm font-semibold text-slate-100 hover:underline">
                      {run.day}
                    </button>
                    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium border ${runStatusBadge(run.marking)}`}>
                      {run.marking === 'Completed' ? (
                        <CheckCircle2 className="size-3 text-slate-300" />
                      ) : run.marking === 'Failed' ? (
                        <XCircle className="size-3 text-rose-400" />
                      ) : (
                        <Clock className="size-3" />
                      )}
                      <span>{run.marking}</span>
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-500 flex items-center justify-between gap-2">
                    <span>
                      Run #{run.id}
                      {run.cluster?.id ? ` · grouping #${run.cluster.id}` : ''}
                    </span>
                    {isRetryable(run) && (
                      <button
                        onClick={() => executeRetry(run, (state) => setStripRetry((prev) => ({ ...prev, [type]: state })))}
                        disabled={retry?.status !== 'ready'}
                        title={retry?.status === 'blocked' ? retry.reason : 'Retry failed run'}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-purple-600 hover:bg-purple-500 disabled:bg-slate-800 disabled:text-slate-500 text-white text-[11px] font-semibold"
                      >
                        <RotateCcw className={`size-3 ${retry?.status === 'sending' ? 'animate-spin' : ''}`} />
                        <span>{retry?.status === 'queued' ? 'Queued' : 'Retry'}</span>
                      </button>
                    )}
                  </div>
                  {retry?.status === 'blocked' && <p className="text-[11px] text-amber-300">{retry.reason}</p>}
                  {retry?.status === 'queued' && <p className="text-[11px] text-slate-300">Retry queued.</p>}
                  {retry?.status === 'error' && <p className="text-[11px] text-rose-300">{retry.reason}</p>}
                </>
              ) : (
                <div className="text-xs text-slate-500 py-1">No run recorded yet.</div>
              )}
            </div>
          )
        })}
      </section>

      {/* Groupings by training batch (with Compare & Promote) */}
      <section className="rounded-2xl border border-slate-800 bg-slate-900 p-5 flex flex-col gap-4" aria-label="Groupings">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-slate-100 flex items-center gap-2">
              <Layers className="size-4 text-purple-400" />
              <span>Groupings &amp; promotions</span>
            </h2>
            <p className="text-xs text-slate-400">
              Trained in batches by k. Open any grouping to compare centroids against live, inspect 2D projections, or promote a draft to live.
            </p>
          </div>
          <span className="text-xs font-mono text-slate-400">
            {clusters.length} total · {runBatches.length} {runBatches.length === 1 ? 'batch' : 'batches'}
          </span>
        </div>

        {promoError && <ErrorBox message={promoError} />}
        {promoNotice && <div className="p-3 rounded-xl bg-slate-950/60 border border-slate-700 text-slate-200 text-xs">{promoNotice}</div>}

        {runBatches.length === 0 ? (
          <div className="p-4 rounded-xl border border-slate-800 bg-slate-950/50 text-xs text-slate-400">No live or draft groupings yet.</div>
        ) : (
          <div className="flex flex-col gap-4">
            {runBatches.map((batch) => {
              const minInertia = minInertiaByRun.get(batch.runId)
              return (
                <div
                  key={batch.runId ?? 'standalone'}
                  className={`rounded-xl border p-4 flex flex-col gap-3 ${
                    batch.hasPromoted ? 'border-purple-500/30 bg-purple-950/10' : 'border-slate-800 bg-slate-950/40'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="px-2 py-0.5 rounded font-mono font-semibold bg-slate-800 text-slate-200 border border-slate-700">
                        {batch.runId ? `Training Run #${batch.runId}` : 'Untracked batch'}
                      </span>
                      <span className="text-slate-400">
                        {batch.clusters.length} {batch.clusters.length === 1 ? 'grouping' : 'groupings'}
                      </span>
                      {batch.createdAt && <span className="font-mono text-slate-500">· {batch.createdAt.slice(0, 10)}</span>}
                    </div>
                    {batch.hasPromoted && (
                      <span className="text-[11px] px-2 py-0.5 rounded-full bg-purple-600/20 text-purple-200 border border-purple-500/30 font-medium">
                        Contains live grouping
                      </span>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-3">
                    {batch.clusters.map((c) => {
                      const isBest = c.inertia !== null && minInertia !== undefined && Math.abs(c.inertia - minInertia) < 1e-4
                      return (
                        <GroupingCard
                          key={c.id}
                          cluster={c}
                          isBestInertia={isBest}
                          promoteBusy={promoBusyId === c.id}
                          onPromote={c.marking === 'Candidate' ? () => promoteFromList(c) : undefined}
                        />
                      )
                    })}
                  </div>
                </div>
              )
            })}
          </div>
        )}

        {retiredClusters.length > 0 && (
          <div className="pt-2 border-t border-slate-800">
            <button
              onClick={() => setShowRetired((s) => !s)}
              className="inline-flex items-center gap-1.5 text-xs text-slate-400 hover:text-slate-200"
            >
              {showRetired ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
              <span>Retired groupings ({retiredClusters.length})</span>
            </button>
            {showRetired && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-3 mt-3">
                {retiredClusters.map((c) => (
                  <GroupingCard key={c.id} cluster={c} />
                ))}
              </div>
            )}
          </div>
        )}
      </section>

      {/* Single-form stage runner */}
      <section aria-label="Run a stage">
        <StageRunner onTriggered={() => setReloadRuns((n) => n + 1)} />
      </section>

      {/* Runs Table */}
      <section className="flex flex-col gap-4" aria-label="Pipeline runs">
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <Activity className="size-4 text-purple-400" />
            <h2 className="text-base font-semibold text-slate-100">Runs</h2>
            {totalCount !== undefined && (
              <span className="text-xs text-slate-400 px-2 py-0.5 rounded bg-slate-800 border border-slate-700 font-mono">{totalCount}</span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={autoRefresh}
                onChange={(e) => setAutoRefresh(e.target.checked)}
                className="rounded bg-slate-950 border-slate-700 text-purple-600 focus:ring-purple-500"
              />
              <span>Auto-refresh (5s)</span>
            </label>

            <div className="flex items-center gap-1.5">
              <Filter className="size-3.5 text-slate-500" />
              <select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value as RunType | '')} aria-label="Run type" className={INPUT}>
                <option value="">All types</option>
                <option value="Training">Training</option>
                <option value="DailyAssignment">DailyAssignment</option>
                <option value="WeeklyUpdate">WeeklyUpdate</option>
              </select>
            </div>

            <select value={markingFilter} onChange={(e) => setMarkingFilter(e.target.value as RunMarking | '')} aria-label="Run status" className={INPUT}>
              <option value="">All statuses</option>
              <option value="Completed">Completed</option>
              <option value="Running">Running</option>
              <option value="Pending">Pending</option>
              <option value="Failed">Failed</option>
            </select>

            <input
              type="number"
              min={1}
              placeholder="Grouping ID"
              aria-label="Grouping ID"
              value={clusterFilter}
              onChange={(e) => setClusterFilter(e.target.value)}
              className={`${INPUT} w-28 font-mono`}
            />
          </div>
        </div>

        {runsError && <ErrorBox message={runsError} />}

        <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden shadow-xl">
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-800 text-left text-xs">
              <thead className="bg-slate-950/80 text-slate-400 font-semibold uppercase tracking-wider">
                <tr>
                  <th className="px-4 py-3 whitespace-nowrap">Run</th>
                  <th className="px-4 py-3 whitespace-nowrap">Type</th>
                  <th className="px-4 py-3 whitespace-nowrap">Status</th>
                  <th className="px-4 py-3 whitespace-nowrap">Target day</th>
                  <th className="px-4 py-3 whitespace-nowrap">Grouping</th>
                  <th className="px-4 py-3 whitespace-nowrap">Started</th>
                  <th className="px-4 py-3 whitespace-nowrap">Duration</th>
                  <th className="px-4 py-3 text-right whitespace-nowrap">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80 bg-slate-900/40">
                {runs.map((r) => (
                  <tr key={r.id} onClick={() => inspectRun(r)} className="hover:bg-slate-800/40 cursor-pointer transition-colors">
                    <td className="px-4 py-3 font-mono font-medium text-slate-300 whitespace-nowrap">#{r.id}</td>
                    <td className="px-4 py-3 whitespace-nowrap text-slate-200">{r.type}</td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium border ${runStatusBadge(r.marking)}`}>
                        {r.marking === 'Completed' ? (
                          <CheckCircle2 className="size-3 text-slate-300" />
                        ) : r.marking === 'Failed' ? (
                          <XCircle className="size-3 text-rose-400" />
                        ) : (
                          <Clock className="size-3" />
                        )}
                        <span>{r.marking}</span>
                      </span>
                    </td>
                    <td className="px-4 py-3 font-mono text-slate-300 whitespace-nowrap">{r.day}</td>
                    <td className="px-4 py-3 font-mono text-slate-400 whitespace-nowrap">{r.cluster?.id ? `#${r.cluster.id}` : '—'}</td>
                    <td className="px-4 py-3 text-slate-400 whitespace-nowrap">{r.startedAt ? new Date(r.startedAt).toLocaleTimeString() : '—'}</td>
                    <td className="px-4 py-3 font-mono text-slate-300 whitespace-nowrap">{formatDuration(r.startedAt, r.finishedAt)}</td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <button
                        onClick={(e) => {
                          e.stopPropagation()
                          inspectRun(r)
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium"
                      >
                        <FileText className="size-3 text-slate-400" />
                        <span>Inspect</span>
                      </button>
                    </td>
                  </tr>
                ))}
                {runs.length === 0 && !runsLoading && (
                  <tr>
                    <td colSpan={8} className="px-4 py-8 text-center text-slate-500">
                      No runs match the current filters.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* Bottom link: Capacity report */}
      <footer className="border-t border-slate-800 pt-4 flex items-center justify-between text-xs text-slate-400">
        <span>Need sizing estimates for OpenSearch and worker queues?</span>
        <a href={href(['system', 'capacity'])} className="inline-flex items-center gap-1 text-purple-300 hover:text-purple-200 hover:underline font-medium">
          <span>Capacity report</span>
          <ArrowRight className="size-3.5" />
        </a>
      </footer>

      {/* Run Detail Modal */}
      {selectedRun && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm" onClick={() => setSelectedRun(null)}>
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Run #${selectedRun.id} details`}
            onClick={(e) => e.stopPropagation()}
            className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-2xl max-h-[85vh] shadow-2xl flex flex-col overflow-hidden"
          >
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-800 bg-slate-950/60">
              <div className="flex flex-wrap items-center gap-2">
                <FileText className="size-5 text-slate-400 shrink-0" />
                <h3 className="text-base font-bold text-slate-100">
                  Run #{selectedRun.id} · {selectedRun.type}
                </h3>
                <span className="text-xs px-2 py-0.5 rounded bg-slate-800 font-mono text-slate-300">{selectedRun.day}</span>
              </div>
              <button onClick={() => setSelectedRun(null)} aria-label="Close" className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800">
                <X className="size-5" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto flex flex-col gap-4 text-xs">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 p-3 rounded-xl bg-slate-950/60 border border-slate-800">
                <div>
                  <span className="text-slate-500 block">Status</span>
                  <span className="font-semibold text-slate-200">{selectedRun.marking}</span>
                </div>
                <div>
                  <span className="text-slate-500 block">Grouping</span>
                  <span className="font-semibold text-slate-200">{selectedRun.cluster?.id ? `#${selectedRun.cluster.id}` : 'None'}</span>
                </div>
                <div>
                  <span className="text-slate-500 block">Started</span>
                  <span className="font-semibold text-slate-200">{selectedRun.startedAt ? new Date(selectedRun.startedAt).toLocaleTimeString() : '—'}</span>
                </div>
                <div>
                  <span className="text-slate-500 block">Duration</span>
                  <span className="font-semibold text-slate-200 font-mono">{formatDuration(selectedRun.startedAt, selectedRun.finishedAt)}</span>
                </div>
              </div>

              {selectedRun.error && (
                <div className="p-4 rounded-xl bg-rose-950/60 border border-rose-800 text-rose-200 flex flex-col gap-1">
                  <span className="font-semibold text-sm">Execution error</span>
                  <pre className="font-mono text-xs whitespace-pre-wrap">{selectedRun.error}</pre>
                </div>
              )}

              <details className="rounded-xl border border-slate-800 bg-slate-950/50 p-3">
                <summary className="cursor-pointer font-semibold text-slate-300 select-none">Details (summary JSON)</summary>
                <div className="mt-3">
                  {detailLoading ? (
                    <div className="py-4 text-center text-slate-500">Loading details…</div>
                  ) : selectedRun.summary ? (
                    <pre className="p-3 rounded-lg bg-slate-950 border border-slate-800 text-slate-200 font-mono text-xs overflow-x-auto max-h-72">
                      {JSON.stringify(selectedRun.summary, null, 2)}
                    </pre>
                  ) : (
                    <div className="text-slate-500">No summary data recorded for this run.</div>
                  )}
                </div>
              </details>
            </div>

            <div className="flex items-center justify-end gap-3 px-6 py-3 border-t border-slate-800 bg-slate-950/60">
              {isRetryable(selectedRun) && (
                <div className="flex-1 text-xs">
                  {modalRetry.status === 'checking' && <span className="text-slate-500">Checking whether this day can be retried…</span>}
                  {modalRetry.status === 'ready' && (
                    <span className="text-slate-400">
                      Re-queues {selectedRun.type === 'DailyAssignment' ? 'assignment' : 'centroid update'} for {selectedRun.day} on grouping #{modalRetry.clusterId}.
                    </span>
                  )}
                  {modalRetry.status === 'blocked' && <span className="text-amber-300">{modalRetry.reason}</span>}
                  {modalRetry.status === 'queued' && <span className="text-slate-200">Queued. The new run appears once a worker starts it.</span>}
                  {modalRetry.status === 'error' && <span className="text-rose-300">{modalRetry.reason}</span>}
                </div>
              )}
              {isRetryable(selectedRun) && (
                <button
                  onClick={() => executeRetry(selectedRun, setModalRetry)}
                  disabled={modalRetry.status !== 'ready'}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-500 disabled:bg-slate-800 disabled:text-slate-500 disabled:cursor-not-allowed text-white text-xs font-semibold"
                >
                  <RotateCcw className={`size-3.5 ${modalRetry.status === 'sending' ? 'animate-spin' : ''}`} />
                  <span>{modalRetry.status === 'queued' ? 'Queued' : 'Retry'}</span>
                </button>
              )}
              <button onClick={() => setSelectedRun(null)} className="px-4 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold">
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

const GroupingCard: React.FC<{
  cluster: Cluster
  isBestInertia?: boolean
  promoteBusy?: boolean
  onPromote?: () => void
}> = ({ cluster, isBestInertia, promoteBusy, onPromote }) => {
  const badgeClass =
    cluster.marking === 'Promoted'
      ? 'bg-purple-600/20 text-purple-200 border-purple-500/40'
      : cluster.marking === 'Candidate'
        ? 'bg-amber-950/60 text-amber-200 border-amber-800'
        : 'bg-slate-900 text-slate-400 border-slate-800'
  const label = cluster.marking === 'Promoted' ? 'Live' : cluster.marking === 'Candidate' ? 'Draft' : 'Retired'
  const to = href(['system', 'groupings', cluster.id])

  return (
    <div
      onClick={() => navigate(to)}
      className={`rounded-xl border p-3.5 flex flex-col gap-2.5 cursor-pointer transition-colors ${
        cluster.marking === 'Promoted'
          ? 'border-purple-500/50 bg-purple-950/20'
          : isBestInertia
            ? 'border-emerald-600/50 bg-emerald-950/15 hover:border-emerald-400'
            : 'border-slate-800 bg-slate-950/60 hover:border-slate-700'
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <a href={to} onClick={(e) => e.stopPropagation()} className="font-mono text-sm font-bold text-slate-100 hover:underline">
          Grouping #{cluster.id}
        </a>
        <span className={`px-2 py-0.5 rounded-full border text-[11px] font-medium ${badgeClass}`}>{label}</span>
      </div>

      <div className="grid grid-cols-2 gap-2 text-xs">
        <div>
          <span className="text-slate-500 block text-[11px]">Segments</span>
          <span className="font-semibold text-slate-200">{cluster.segmentCount}</span>
        </div>
        <div>
          <span className="text-slate-500 block text-[11px]">Inertia</span>
          <span className={`font-mono font-semibold ${isBestInertia ? 'text-emerald-300' : 'text-slate-200'}`}>
            {cluster.inertia !== null ? cluster.inertia.toFixed(1) : '—'}
          </span>
        </div>
      </div>

      <div className="pt-2 border-t border-slate-800/80 flex items-center justify-between gap-2 text-xs">
        <a
          href={to}
          onClick={(e) => e.stopPropagation()}
          className="inline-flex items-center gap-1 text-purple-300 hover:text-purple-200 font-medium"
        >
          <GitCompareArrows className="size-3.5" />
          <span>Compare</span>
        </a>
        {onPromote && (
          <button
            onClick={(e) => {
              e.stopPropagation()
              onPromote()
            }}
            disabled={promoteBusy}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-purple-600 hover:bg-purple-500 text-white text-[11px] font-semibold disabled:opacity-50"
          >
            <Sparkles className="size-3" />
            <span>{promoteBusy ? 'Promoting…' : 'Promote'}</span>
          </button>
        )}
      </div>
    </div>
  )
}

const StageRunner: React.FC<{ onTriggered: () => void }> = ({ onTriggered }) => {
  const [stage, setStage] = useState<StageId>('assign')
  const [day, setDay] = useState(yesterday)
  const [from, setFrom] = useState(() => addDays(yesterday(), -6))
  const [to, setTo] = useState(yesterday)
  const [minSegments, setMinSegments] = useState(3)
  const [maxSegments, setMaxSegments] = useState(6)
  const [iterations, setIterations] = useState(50)
  const [restarts, setRestarts] = useState(5)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null)

  const current = STAGES.find((s) => s.id === stage)!

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setResult(null)
    try {
      if (stage === 'measure') {
        await api.measureMarketDays({ from, to })
        setResult({ ok: true, text: `Measure queued for ${from} to ${to}.` })
      } else if (stage === 'vectorize') {
        await api.vectorizeAuctionFeatures({ day })
        setResult({ ok: true, text: `Vectorize queued for ${day}.` })
      } else if (stage === 'train') {
        await api.trainClusters({ day, minSegments, maxSegments, iterations, restarts })
        setResult({ ok: true, text: `Training queued for ${day} (k=${minSegments}..${maxSegments}).` })
      } else if (stage === 'assign') {
        await api.assignAuctionSegments({ day })
        setResult({ ok: true, text: `Daily assignment queued for ${day}.` })
      } else {
        await api.updateClusterCentroids({ day })
        setResult({ ok: true, text: `Centroid update queued for window ending ${day}.` })
      }
      onTriggered()
    } catch (err) {
      setResult({ ok: false, text: errorMessage(err) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="rounded-2xl border border-slate-800 bg-slate-900 p-5 flex flex-col gap-4">
      <div>
        <h2 className="text-base font-semibold text-slate-100 flex items-center gap-2">
          <Play className="size-4 text-purple-400" />
          <span>Run a stage</span>
        </h2>
        <p className="text-xs text-slate-400 mt-1">{current.hint}</p>
      </div>

      <form onSubmit={submit} className="flex flex-col md:flex-row md:items-end gap-3 flex-wrap">
        <label className="flex flex-col gap-1 text-xs">
          <span className="text-slate-300 font-medium">Stage</span>
          <select
            value={stage}
            onChange={(e) => {
              setStage(e.target.value as StageId)
              setResult(null)
            }}
            className={`${INPUT} py-2`}
          >
            {STAGES.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        </label>

        {stage === 'measure' ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
            <label className="flex flex-col gap-1">
              <span className="text-slate-300">From</span>
              <input type="date" required value={from} onChange={(e) => setFrom(e.target.value)} className={`${INPUT} font-mono py-2`} />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-slate-300">To</span>
              <input type="date" required value={to} onChange={(e) => setTo(e.target.value)} className={`${INPUT} font-mono py-2`} />
            </label>
          </div>
        ) : (
          <label className="flex flex-col gap-1 text-xs">
            <span className="text-slate-300">Target day</span>
            <input type="date" required value={day} onChange={(e) => setDay(e.target.value)} className={`${INPUT} font-mono py-2`} />
          </label>
        )}

        {stage === 'train' && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
            <label className="flex flex-col gap-1">
              <span className="text-slate-400">Min segments</span>
              <input type="number" min={2} max={12} value={minSegments} onChange={(e) => setMinSegments(Number(e.target.value))} className={`${INPUT} font-mono py-2`} />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-slate-400">Max segments</span>
              <input type="number" min={minSegments} max={16} value={maxSegments} onChange={(e) => setMaxSegments(Number(e.target.value))} className={`${INPUT} font-mono py-2`} />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-slate-400">Iterations</span>
              <input type="number" min={10} max={200} value={iterations} onChange={(e) => setIterations(Number(e.target.value))} className={`${INPUT} font-mono py-2`} />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-slate-400">Restarts</span>
              <input type="number" min={1} max={20} value={restarts} onChange={(e) => setRestarts(Number(e.target.value))} className={`${INPUT} font-mono py-2`} />
            </label>
          </div>
        )}

        <button
          type="submit"
          disabled={busy}
          className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-purple-600 hover:bg-purple-500 text-white text-xs font-semibold disabled:opacity-50"
        >
          {busy ? <RefreshCw className="size-3.5 animate-spin" /> : <Play className="size-3.5" />}
          <span>Run stage</span>
        </button>

        {result && (
          <div
            className={`w-full p-3 rounded-lg border text-xs flex items-start gap-2 ${
              result.ok ? 'bg-slate-950/60 border-slate-700 text-slate-200' : 'bg-rose-950/40 border-rose-800 text-rose-300'
            }`}
          >
            {result.ok ? <CheckCircle2 className="size-4 text-slate-300 shrink-0 mt-0.5" /> : <AlertCircle className="size-4 text-rose-400 shrink-0 mt-0.5" />}
            <span>{result.text}</span>
          </div>
        )}
      </form>
    </div>
  )
}
