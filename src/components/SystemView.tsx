import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  FileText,
  Play,
  RefreshCw,
  RotateCcw,
  X,
  XCircle,
} from 'lucide-react'
import type { Cluster, ClusteringRun, RunMarking, RunType } from '../types/clustering'
import { api } from '../api/client'
import { href, navigate, useRoute } from '../router'
import { addDays, errorMessage, formatJobType, formatTime24, yesterday } from '../utils/drift'
import { Badge, Button, ErrorBox, INPUT, IsoDateInput, PageHeader, UnderlineTabs } from './ui'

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
  { type: 'DailyAssignment', label: formatJobType('DailyAssignment'), schedule: 'daily 01:00' },
  { type: 'WeeklyUpdate', label: formatJobType('WeeklyUpdate'), schedule: 'Mon 03:00' },
  { type: 'Training', label: formatJobType('Training'), schedule: 'on demand' },
]

const STAGES: { id: StageId; label: string; hint: string }[] = [
  { id: 'assign', label: 'Daily assignment', hint: 'Assigns vectorised offers of a finished day to the live grouping.' },
  { id: 'update', label: 'Weekly centroid update', hint: 'Moves live grouping centroids toward their offers for the window ending on a day.' },
  { id: 'measure', label: 'Measure market days', hint: 'Replays parser history hour by hour to compute daily market metrics.' },
  { id: 'vectorize', label: 'Vectorize features', hint: 'Aggregates 14 market days into 19-feature vectors for a day.' },
  { id: 'train', label: 'Model training', hint: 'Fits scaler and trains candidate k-means groupings across k range.' },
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

const runStatusVariant = (marking: RunMarking): 'neutral' | 'warning' | 'destructive' =>
  marking === 'Failed' ? 'destructive' : marking === 'Running' ? 'warning' : 'neutral'

function findElbowClusterId(candidates: Cluster[]): number | null {
  const valid = candidates.filter((c) => c.inertia !== null && c.inertia !== undefined)
  if (valid.length < 3) return null
  const first = valid[0]
  const last = valid[valid.length - 1]
  const kSpan = last.segmentCount - first.segmentCount
  const iFirst = first.inertia!
  const iLast = last.inertia!
  const iSpan = iFirst - iLast
  if (kSpan <= 0 || iSpan <= 0) return null

  let bestId: number | null = null
  let bestScore = -Infinity
  for (let i = 1; i < valid.length - 1; i++) {
    const c = valid[i]
    const x = (c.segmentCount - first.segmentCount) / kSpan
    const y = (c.inertia! - iLast) / iSpan
    const bend = 1 - x - y
    if (bend > bestScore) {
      bestScore = bend
      bestId = c.id
    }
  }
  return bestScore > 0.05 ? bestId : null
}

/** System hub: pipeline health, k-sweep candidate review, run trigger dialog, and filterable run logs. */
export const SystemView: React.FC<{ tab?: 'overview' | 'logs' }> = ({ tab = 'overview' }) => {
  const { query } = useRoute()
  const typeFilter = (query.type as RunType | '') || ''
  const markingFilter = (query.status as RunMarking | '') || ''
  const clusterFilter = query.cluster || ''
  const logsPage = query.page && /^\d+$/.test(query.page) ? Number(query.page) : 0

  const [latestByType, setLatestByType] = useState<Partial<Record<RunType, ClusteringRun>>>({})
  const [stripRetry, setStripRetry] = useState<Partial<Record<RunType, RetryState>>>({})
  const [recentRuns, setRecentRuns] = useState<ClusteringRun[]>([])
  const [clusters, setClusters] = useState<Cluster[]>([])
  const [overviewLoading, setOverviewLoading] = useState(false)
  const [hoveredId, setHoveredId] = useState<number | null>(null)
  const [runModalOpen, setRunModalOpen] = useState(false)

  const [runs, setRuns] = useState<ClusteringRun[]>([])
  const [totalCount, setTotalCount] = useState<number | undefined>()
  const [runsTotalPages, setRunsTotalPages] = useState<number | undefined>()
  const [autoRefresh, setAutoRefresh] = useState(true)
  const [runsLoading, setRunsLoading] = useState(false)
  const [runsError, setRunsError] = useState<string | null>(null)
  const [reloadRuns, setReloadRuns] = useState(0)

  const [selectedRun, setSelectedRun] = useState<ClusteringRun | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [modalRetry, setModalRetry] = useState<RetryState>({ status: 'idle' })
  const [copiedError, setCopiedError] = useState(false)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSelectedRun(null)
        setRunModalOpen(false)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const loadOverview = useCallback(async () => {
    setOverviewLoading(true)
    try {
      const [dailyRes, weeklyRes, trainRes, recentRes, clusterList] = await Promise.all([
        api.listRuns({ type: 'DailyAssignment', sort: '-id', 'per-page': 10 }),
        api.listRuns({ type: 'WeeklyUpdate', sort: '-id', 'per-page': 10 }),
        api.listRuns({ type: 'Training', sort: '-id', 'per-page': 10 }),
        api.listRuns({ sort: '-id', 'per-page': 10 }),
        api.listClusters({ 'per-page': 100 }),
      ])
      const latest: Partial<Record<RunType, ClusteringRun>> = {
        DailyAssignment: dailyRes.runs[0],
        WeeklyUpdate: weeklyRes.runs[0],
        Training: trainRes.runs[0],
      }
      setLatestByType(latest)
      setRecentRuns(recentRes.runs.slice(0, 3))
      if (recentRes.totalCount !== undefined) setTotalCount(recentRes.totalCount)
      setClusters(clusterList)

      for (const entry of STRIP_TYPES) {
        const run = latest[entry.type]
        if (run && isRetryable(run)) {
          precheckRetry(run).then((state) => setStripRetry((prev) => ({ ...prev, [entry.type]: state })))
        }
      }
    } finally {
      setOverviewLoading(false)
    }
  }, [])

  useEffect(() => {
    if (tab !== 'overview') return
    Promise.resolve()
      .then(() => loadOverview())
      .catch(console.error)
  }, [tab, loadOverview, reloadRuns])

  useEffect(() => {
    if (tab !== 'logs') return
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
          page: logsPage,
          'per-page': 20,
        })
      })
      .then((res) => {
        if (stale) return
        setRuns(res.runs)
        setTotalCount(res.totalCount)
        setRunsTotalPages(res.totalCount !== undefined ? Math.max(1, Math.ceil(res.totalCount / 20)) : res.runs.length < 20 ? logsPage + 1 : undefined)
      })
      .catch((err) => !stale && setRunsError(errorMessage(err)))
      .finally(() => !stale && setRunsLoading(false))
    return () => {
      stale = true
    }
  }, [tab, typeFilter, markingFilter, clusterFilter, logsPage, reloadRuns])

  useEffect(() => {
    if (tab !== 'logs' || !autoRefresh) return
    const timer = setInterval(() => setReloadRuns((n) => n + 1), 5000)
    return () => clearInterval(timer)
  }, [tab, autoRefresh])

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
  const retiredClusters = clusters.filter((c) => c.marking === 'Retired')

  const { latestBatch, olderBatches } = useMemo(() => {
    const active = clusters.filter((c) => c.marking !== 'Retired')
    const map = new Map<number | string, { runId: number | null; createdAt?: string; hasPromoted: boolean; clusters: Cluster[] }>()
    for (const c of active) {
      const runId = c.trainingRun?.id ?? null
      const key = runId ?? 'none'
      if (!map.has(key)) map.set(key, { runId, createdAt: c.createdAt, hasPromoted: false, clusters: [] })
      const grp = map.get(key)!
      grp.clusters.push(c)
      if (c.marking === 'Promoted') grp.hasPromoted = true
    }
    const sorted = [...map.values()].sort((a, b) => (b.runId ?? -1) - (a.runId ?? -1))
    for (const b of sorted) b.clusters.sort((a, b2) => a.segmentCount - b2.segmentCount || a.id - b2.id)
    return { latestBatch: sorted[0] ?? null, olderBatches: sorted.slice(1) }
  }, [clusters])

  const elbowId = useMemo(() => (latestBatch ? findElbowClusterId(latestBatch.clusters) : null), [latestBatch])

  const updateLogFilter = (patch: Record<string, string | number | undefined>) => {
    const next = {
      type: typeFilter || undefined,
      status: markingFilter || undefined,
      cluster: clusterFilter || undefined,
      page: undefined as number | undefined,
      ...patch,
    }
    navigate(href(['system', 'logs'], { ...next, page: next.page && next.page > 0 ? next.page : undefined }), true)
  }

  const isBusy = tab === 'overview' ? overviewLoading : runsLoading

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="System"
        subtitle="Pipeline health, trained grouping review, and pipeline job runs."
        actions={
          <>
            <Button variant="outline" onClick={() => setRunModalOpen(true)}>
              <Play className="size-3.5" />
              <span>Run job</span>
            </Button>
            <button
              type="button"
              onClick={() => setReloadRuns((n) => n + 1)}
              disabled={isBusy}
              title="Refresh"
              aria-label="Refresh system data"
              className="p-2 rounded-lg border border-border bg-card hover:bg-muted text-muted-foreground hover:text-foreground disabled:opacity-50"
            >
              <RefreshCw className={`size-4 ${isBusy ? 'animate-spin' : ''}`} />
            </button>
          </>
        }
      />

      <UnderlineTabs<'overview' | 'logs'>
        value={tab}
        ariaLabel="System sections"
        tabs={[
          { id: 'overview', label: 'Overview', href: href(['system']) },
          { id: 'logs', label: 'Run logs', count: totalCount, href: href(['system', 'logs']) },
        ]}
      />

      {tab === 'overview' ? (
        <>
          {/* Pipeline health strip */}
          <section aria-label="Latest pipeline status" className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
            {STRIP_TYPES.map(({ type, label, schedule }) => {
              const run = latestByType[type]
              const retry = stripRetry[type]
              return (
                <div key={type} className="rounded-xl border border-border bg-card/70 p-4 flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-foreground">{label}</span>
                    <span className="text-[11px] text-muted-foreground">{schedule}</span>
                  </div>
                  {run ? (
                    <>
                      <div className="flex items-center justify-between gap-2">
                        <button type="button" onClick={() => inspectRun(run)} className="font-mono text-sm font-semibold text-foreground hover:underline">
                          {run.day}
                        </button>
                        <Badge variant={runStatusVariant(run.marking)} className={run.marking === 'Running' ? 'animate-pulse' : ''}>
                          {run.marking === 'Completed' ? (
                            <CheckCircle2 className="size-3" />
                          ) : run.marking === 'Failed' ? (
                            <XCircle className="size-3" />
                          ) : (
                            <Clock className="size-3" />
                          )}
                          <span>{run.marking}</span>
                        </Badge>
                      </div>
                      <div className="text-[11px] text-muted-foreground flex items-center justify-between gap-2">
                        <span>
                          Run #{run.id}
                          {run.cluster?.id ? ` · grouping #${run.cluster.id}` : ''}
                        </span>
                        {isRetryable(run) && (
                          <Button
                            variant="outline"
                            onClick={() => executeRetry(run, (state) => setStripRetry((prev) => ({ ...prev, [type]: state })))}
                            disabled={retry?.status !== 'ready'}
                            title={retry?.status === 'blocked' ? retry.reason : 'Retry failed run'}
                            className="px-2.5 py-1"
                          >
                            <RotateCcw className={`size-3 ${retry?.status === 'sending' ? 'animate-spin' : ''}`} />
                            <span>{retry?.status === 'queued' ? 'Queued' : 'Retry'}</span>
                          </Button>
                        )}
                      </div>
                      {run.marking === 'Failed' && (
                        <button
                          type="button"
                          onClick={() => inspectRun(run)}
                          className="text-left text-[11px] text-rose-300/90 hover:text-rose-200 hover:underline line-clamp-1"
                          title={run.error ?? 'Inspect failure details'}
                        >
                          {run.error ? run.error : 'Click to inspect failure details'}
                        </button>
                      )}
                      {retry?.status === 'blocked' && <p className="text-[11px] text-warning">{retry.reason}</p>}
                      {retry?.status === 'queued' && <p className="text-[11px] text-foreground">Retry queued.</p>}
                      {retry?.status === 'error' && <p className="text-[11px] text-destructive">{retry.reason}</p>}
                    </>
                  ) : (
                    <div className="text-xs text-muted-foreground py-1">No run recorded yet.</div>
                  )}
                </div>
              )
            })}
          </section>

          {/* Post-training candidate review */}
          <section className="rounded-xl border border-border bg-card/70 p-5 flex flex-col gap-4" aria-label="Groupings">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-foreground">Trained groupings</h2>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Review k-sweep inertia against the live grouping, then open a candidate to compare segments and promote.
                </p>
              </div>

              {liveCluster ? (
                <a
                  href={href(['system', 'groupings', liveCluster.id])}
                  className="inline-flex items-center gap-2 rounded-lg border border-border bg-background/70 px-3 py-1.5 text-xs hover:bg-muted/60 transition-colors"
                >
                  <span className="size-2 rounded-full bg-primary shrink-0" />
                  <span className="font-semibold text-foreground">Live #{liveCluster.id}</span>
                  <span className="text-muted-foreground font-mono">
                    k={liveCluster.segmentCount} · {liveCluster.inertia !== null ? liveCluster.inertia.toFixed(0) : '—'}
                  </span>
                  <ChevronRight className="size-3.5 text-muted-foreground" />
                </a>
              ) : (
                <Badge variant="warning">No live grouping active — open a candidate to promote</Badge>
              )}
            </div>

            {!latestBatch ? (
              <div className="p-6 rounded-xl border border-dashed border-border text-xs text-muted-foreground flex items-center justify-between gap-3">
                <span>No trained candidate batches available yet. Run Train groupings to sweep k values.</span>
                <Button variant="outline" onClick={() => setRunModalOpen(true)}>
                  Run training
                </Button>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-12 gap-5 items-start">
                <div className="md:col-span-5 min-w-0">
                  <ElbowPlot
                    candidates={latestBatch.clusters}
                    elbowId={elbowId}
                    liveInertia={liveCluster?.inertia ?? null}
                    liveId={liveCluster?.id ?? null}
                    hoveredId={hoveredId}
                    onHover={setHoveredId}
                  />
                </div>

                <div className="md:col-span-7 overflow-x-auto rounded-xl border border-border bg-background/40 min-w-0">
                  <table className="min-w-full divide-y divide-border/70 text-left text-xs">
                    <thead className="bg-background/60 text-muted-foreground font-medium border-b border-border">
                      <tr>
                        <th className="py-2.5 pl-2.5 sm:pl-4 pr-1.5 sm:pr-3">Grouping</th>
                        <th className="py-2.5 px-1.5 sm:px-3 text-right">k</th>
                        <th className="py-2.5 px-1.5 sm:px-3 text-right">Inertia</th>
                        {liveCluster?.inertia != null && <th className="py-2.5 px-1.5 sm:px-3 text-right">vs Live</th>}
                        <th className="py-2.5 pl-1 pr-2.5 sm:pl-3 sm:pr-4 text-right">
                          <span className="hidden sm:inline">Review</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/60">
                      {latestBatch.clusters.map((c) => {
                        const vsLivePct =
                          c.inertia !== null && liveCluster?.inertia ? ((c.inertia - liveCluster.inertia) / liveCluster.inertia) * 100 : null
                        const isElbow = c.id === elbowId
                        const isLive = c.marking === 'Promoted'
                        const isHighlighted = hoveredId === c.id
                        const destination = href(['system', 'groupings', c.id])
                        return (
                          <tr
                            key={c.id}
                            onMouseEnter={() => setHoveredId(c.id)}
                            onMouseLeave={() => setHoveredId(null)}
                            onClick={() => navigate(destination)}
                            className={`transition-colors cursor-pointer ${isHighlighted ? 'bg-muted/50' : 'hover:bg-muted/35'}`}
                          >
                            <td className="py-2.5 pl-2.5 sm:pl-4 pr-1.5 sm:pr-3 whitespace-nowrap">
                              <div className="flex items-center gap-1.5 sm:gap-2">
                                <span className="font-mono font-semibold text-foreground">#{c.id}</span>
                                {isLive && <Badge variant="accent">Live</Badge>}
                                {!isLive && isElbow && (
                                  <Badge variant="accent">
                                    <span className="sm:hidden">Rec.</span>
                                    <span className="hidden sm:inline">Recommended</span>
                                  </Badge>
                                )}
                                {!isLive && !isElbow && liveCluster && c.segmentCount === liveCluster.segmentCount && (
                                  <span className="text-[11px] text-muted-foreground hidden sm:inline">= live k</span>
                                )}
                              </div>
                            </td>
                            <td className="py-2.5 px-1.5 sm:px-3 text-right font-mono font-semibold text-foreground tabular-nums">{c.segmentCount}</td>
                            <td className="py-2.5 px-1.5 sm:px-3 text-right font-mono text-foreground tabular-nums">
                              {c.inertia !== null ? c.inertia.toFixed(1) : '—'}
                            </td>
                            {liveCluster?.inertia != null && (
                              <td className="py-2.5 px-1.5 sm:px-3 text-right font-mono tabular-nums text-muted-foreground">
                                {isLive ? 'baseline' : vsLivePct !== null ? `${vsLivePct > 0 ? '+' : ''}${vsLivePct.toFixed(1)}%` : '—'}
                              </td>
                            )}
                            <td className="py-2.5 pl-1 pr-2.5 sm:pl-3 sm:pr-4 text-right whitespace-nowrap">
                              <a
                                href={destination}
                                onClick={(e) => e.stopPropagation()}
                                aria-label={`Review grouping #${c.id}`}
                                className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground"
                              >
                                <span className="hidden sm:inline">Review</span>
                                <ChevronRight className="size-3.5" />
                              </a>
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {(olderBatches.length > 0 || retiredClusters.length > 0) && (
              <details className="pt-2 border-t border-border/70">
                <summary className="cursor-pointer text-xs text-muted-foreground hover:text-foreground select-none">
                  Previous batches ({olderBatches.length})
                  {retiredClusters.length > 0 ? ` · Retired (${retiredClusters.length})` : ''}
                </summary>
                <div className="mt-3 flex flex-col gap-2">
                  {olderBatches.map((batch) => (
                    <div
                      key={batch.runId ?? 'standalone'}
                      className="rounded-lg border border-border bg-background/40 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
                    >
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-semibold text-foreground">{batch.runId ? `Run #${batch.runId}` : 'Untracked'}</span>
                        {batch.createdAt && <span className="font-mono text-muted-foreground">{batch.createdAt.slice(0, 10)}</span>}
                        {batch.hasPromoted && <Badge variant="accent">Live</Badge>}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {batch.clusters.map((c) => (
                          <a
                            key={c.id}
                            href={href(['system', 'groupings', c.id])}
                            className="px-2 py-0.5 rounded border border-border bg-card text-muted-foreground hover:text-foreground font-mono text-[11px]"
                          >
                            #{c.id} · k={c.segmentCount}
                          </a>
                        ))}
                      </div>
                    </div>
                  ))}
                  {retiredClusters.length > 0 && (
                    <div className="rounded-lg border border-border bg-background/40 px-3 py-2 flex flex-wrap items-center gap-2 text-xs">
                      <span className="text-muted-foreground font-medium">Retired:</span>
                      {retiredClusters.map((c) => (
                        <a
                          key={c.id}
                          href={href(['system', 'groupings', c.id])}
                          className="px-2 py-0.5 rounded border border-border bg-card text-muted-foreground hover:text-foreground font-mono text-[11px]"
                        >
                          #{c.id} · k={c.segmentCount}
                        </a>
                      ))}
                    </div>
                  )}
                </div>
              </details>
            )}
          </section>

          {/* Compact Recent runs strip */}
          <section aria-label="Recent runs" className="rounded-xl border border-border bg-card/70 p-4 flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Latest activity</h2>
              <a href={href(['system', 'logs'])} className="inline-flex items-center gap-1 text-xs font-medium text-purple-300 hover:underline">
                <span>View all logs{totalCount !== undefined ? ` (${totalCount})` : ''}</span>
                <ChevronRight className="size-3.5" />
              </a>
            </div>

            {recentRuns.length === 0 ? (
              <p className="text-xs text-muted-foreground py-1">No pipeline runs recorded yet.</p>
            ) : (
              <div className="divide-y divide-border/60 rounded-lg border border-border bg-background/40">
                {recentRuns.map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => inspectRun(r)}
                    className="w-full px-3.5 py-2.5 flex items-center justify-between gap-3 text-left text-xs hover:bg-muted/35 transition-colors"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center gap-0.5 sm:gap-2.5 min-w-0">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-mono font-semibold text-muted-foreground shrink-0">#{r.id}</span>
                        <span className="font-medium text-foreground truncate">{formatJobType(r.type)}</span>
                      </div>
                      <div className="flex items-center gap-2 text-[11px] sm:text-xs font-mono text-muted-foreground">
                        <span>{r.day}</span>
                        {r.cluster?.id && <span>grouping #{r.cluster.id}</span>}
                      </div>
                      {r.marking === 'Failed' && r.error && (
                        <span className="text-[11px] text-rose-300/90 truncate max-w-xs" title={r.error}>
                          {r.error}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2.5 shrink-0">
                      <span className="font-mono text-muted-foreground">{formatDuration(r.startedAt, r.finishedAt)}</span>
                      <Badge variant={runStatusVariant(r.marking)}>{r.marking}</Badge>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </section>
        </>
      ) : (
        /* Run logs view (#/system/logs) */
        <section className="flex flex-col gap-4" aria-label="Pipeline runs">
          <div className="bg-card/70 border border-border rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-2.5">
              <select
                value={typeFilter}
                onChange={(e) => updateLogFilter({ type: e.target.value || undefined })}
                aria-label="Run type"
                className={INPUT}
              >
                <option value="">All types</option>
                <option value="Training">Model training</option>
                <option value="DailyAssignment">Daily assignment</option>
                <option value="WeeklyUpdate">Weekly centroid update</option>
              </select>

              <select
                value={markingFilter}
                onChange={(e) => updateLogFilter({ status: e.target.value || undefined })}
                aria-label="Run status"
                className={INPUT}
              >
                <option value="">All statuses</option>
                <option value="Completed">Completed</option>
                <option value="Running">Running</option>
                <option value="Pending">Pending</option>
                <option value="Failed">Failed</option>
              </select>

              <input
                type="number"
                min={1}
                placeholder="Grouping #"
                aria-label="Grouping ID"
                value={clusterFilter}
                onChange={(e) => updateLogFilter({ cluster: e.target.value || undefined })}
                className={`${INPUT} w-28 font-mono`}
              />

              {(typeFilter || markingFilter || clusterFilter) && (
                <Button variant="ghost" onClick={() => navigate(href(['system', 'logs']), true)}>
                  Clear filters
                </Button>
              )}
            </div>

            <label className="flex items-center gap-2 text-muted-foreground cursor-pointer">
              <input
                type="checkbox"
                checked={autoRefresh}
                onChange={(e) => setAutoRefresh(e.target.checked)}
                className="rounded bg-background border-border text-primary"
              />
              <span>Auto-refresh (5s)</span>
            </label>
          </div>

          {runsError && <ErrorBox message={runsError} />}

          <div className={`bg-card/60 border border-border rounded-xl overflow-hidden transition-opacity ${runsLoading ? 'opacity-60' : ''}`}>
            <div className="md:hidden divide-y divide-border/60 bg-card/40">
              {runs.map((r) => (
                <div
                  key={r.id}
                  onClick={() => inspectRun(r)}
                  className="p-3.5 hover:bg-muted/35 cursor-pointer transition-colors flex flex-col gap-2 text-xs"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <span className="font-mono font-medium text-foreground">#{r.id}</span>
                      <span className="text-muted-foreground mx-1.5">·</span>
                      <span className="text-foreground font-medium break-words">{formatJobType(r.type)}</span>
                    </div>
                    <div className="shrink-0">
                      <Badge variant={runStatusVariant(r.marking)}>
                        {r.marking === 'Completed' ? (
                          <CheckCircle2 className="size-3" />
                        ) : r.marking === 'Failed' ? (
                          <XCircle className="size-3" />
                        ) : (
                          <Clock className="size-3" />
                        )}
                        <span>{r.marking}</span>
                      </Badge>
                    </div>
                  </div>
                  {r.marking === 'Failed' && r.error && (
                    <div className="text-[11px] text-rose-300/90 line-clamp-1">{r.error}</div>
                  )}
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
                    <span>
                      Day <span className="font-mono text-foreground">{r.day}</span>
                      {r.cluster?.id ? ` · Grouping #${r.cluster.id}` : ''}
                    </span>
                    <span className="font-mono tabular-nums">{formatDuration(r.startedAt, r.finishedAt)}</span>
                  </div>
                </div>
              ))}
              {runs.length === 0 && !runsLoading && (
                <div className="px-4 py-10 text-center text-xs text-muted-foreground">No runs match the current filters.</div>
              )}
            </div>

            <div className="hidden md:block overflow-x-auto">
              <table className="min-w-full divide-y divide-border/70 text-left text-xs">
                <thead className="bg-background/60 text-muted-foreground font-medium border-b border-border">
                  <tr>
                    <th className="px-4 py-3 whitespace-nowrap">Run</th>
                    <th className="px-4 py-3 whitespace-nowrap">Type</th>
                    <th className="px-4 py-3 whitespace-nowrap">Status</th>
                    <th className="px-4 py-3 whitespace-nowrap">Target day</th>
                    <th className="px-4 py-3 whitespace-nowrap">Grouping</th>
                    <th className="px-4 py-3 text-right whitespace-nowrap">Duration</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60 bg-card/40">
                  {runs.map((r) => (
                    <tr key={r.id} onClick={() => inspectRun(r)} className="hover:bg-muted/35 cursor-pointer transition-colors">
                      <td className="px-4 py-3 font-mono font-medium text-foreground whitespace-nowrap">#{r.id}</td>
                      <td className="px-4 py-3 whitespace-nowrap text-foreground">{formatJobType(r.type)}</td>
                      <td className="px-4 py-3 max-w-[18rem]">
                        <div className="flex items-center gap-2">
                          <Badge variant={runStatusVariant(r.marking)} className="shrink-0">
                            {r.marking === 'Completed' ? (
                              <CheckCircle2 className="size-3" />
                            ) : r.marking === 'Failed' ? (
                              <XCircle className="size-3" />
                            ) : (
                              <Clock className="size-3" />
                            )}
                            <span>{r.marking}</span>
                          </Badge>
                          {r.marking === 'Failed' && r.error && (
                            <span className="text-[11px] text-rose-300/90 truncate" title={r.error}>
                              {r.error}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3 font-mono text-foreground whitespace-nowrap">{r.day}</td>
                      <td className="px-4 py-3 font-mono text-muted-foreground whitespace-nowrap">{r.cluster?.id ? `#${r.cluster.id}` : '—'}</td>
                      <td className="px-4 py-3 text-right font-mono text-muted-foreground whitespace-nowrap">
                        {formatDuration(r.startedAt, r.finishedAt)}
                      </td>
                    </tr>
                  ))}
                  {runs.length === 0 && !runsLoading && (
                    <tr>
                      <td colSpan={6} className="px-4 py-10 text-center text-muted-foreground">
                        No runs match the current filters.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 border-t border-border bg-background/50 text-xs">
              <div className="text-muted-foreground">
                {totalCount !== undefined ? (
                  totalCount === 0 ? (
                    'Showing 0 runs'
                  ) : (
                    <>
                      Showing{' '}
                      <span className="font-semibold text-foreground font-mono">
                        {logsPage * 20 + 1}–{Math.min((logsPage + 1) * 20, totalCount)}
                      </span>{' '}
                      of <span className="font-semibold text-foreground font-mono">{totalCount}</span>
                    </>
                  )
                ) : (
                  <>
                    Page <span className="font-semibold text-foreground">{logsPage + 1}</span>
                  </>
                )}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => updateLogFilter({ page: Math.max(0, logsPage - 1) })}
                  disabled={logsPage <= 0 || runsLoading}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-border bg-card hover:bg-muted disabled:opacity-40 text-foreground"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  <span>Previous</span>
                </button>
                <button
                  type="button"
                  onClick={() => updateLogFilter({ page: logsPage + 1 })}
                  disabled={(runsTotalPages !== undefined && logsPage + 1 >= runsTotalPages) || runsLoading}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-border bg-card hover:bg-muted disabled:opacity-40 text-foreground"
                >
                  <span>Next</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Run job Modal */}
      {runModalOpen && (
        <StageRunnerModal
          onClose={() => setRunModalOpen(false)}
          onTriggered={() => setReloadRuns((n) => n + 1)}
        />
      )}

      {/* Run Detail Modal */}
      {selectedRun && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm" onClick={() => setSelectedRun(null)}>
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Run #${selectedRun.id} details`}
            onClick={(e) => e.stopPropagation()}
            className="bg-card border border-border rounded-xl w-full max-w-2xl max-h-[85vh] shadow-2xl flex flex-col overflow-hidden"
          >
            <div className="flex items-center justify-between px-6 py-4 border-b border-border bg-background/60">
              <div className="flex flex-wrap items-center gap-2">
                <FileText className="size-4 text-muted-foreground shrink-0" />
                <h3 className="text-base font-bold text-foreground">
                  Run #{selectedRun.id} · {formatJobType(selectedRun.type)}
                </h3>
                <Badge variant="neutral" className="font-mono">
                  {selectedRun.day}
                </Badge>
              </div>
              <button
                type="button"
                onClick={() => setSelectedRun(null)}
                aria-label="Close"
                className="p-1 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted"
              >
                <X className="size-5" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto flex flex-col gap-4 text-xs">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 p-3 rounded-xl bg-background/50 border border-border">
                <div>
                  <span className="text-muted-foreground block mb-1">Status</span>
                  <Badge variant={runStatusVariant(selectedRun.marking)}>
                    {selectedRun.marking === 'Completed' ? (
                      <CheckCircle2 className="size-3" />
                    ) : selectedRun.marking === 'Failed' ? (
                      <XCircle className="size-3" />
                    ) : (
                      <Clock className="size-3" />
                    )}
                    <span>{selectedRun.marking}</span>
                  </Badge>
                </div>
                <div>
                  <span className="text-muted-foreground block mb-1">Grouping</span>
                  <span className="font-semibold text-foreground font-mono">{selectedRun.cluster?.id ? `#${selectedRun.cluster.id}` : '—'}</span>
                </div>
                <div>
                  <span className="text-muted-foreground block mb-1">Started</span>
                  <span className="font-semibold text-foreground font-mono">{formatTime24(selectedRun.startedAt)}</span>
                </div>
                <div>
                  <span className="text-muted-foreground block mb-1">Duration</span>
                  <span className="font-semibold text-foreground font-mono">{formatDuration(selectedRun.startedAt, selectedRun.finishedAt)}</span>
                </div>
              </div>

              {selectedRun.error && (
                <div className="p-4 rounded-xl bg-rose-950/35 border border-rose-500/35 text-rose-200 flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-xs">Execution error</span>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText(selectedRun.error!).catch(() => {})
                        setCopiedError(true)
                        window.setTimeout(() => setCopiedError(false), 1400)
                      }}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-rose-400/30 bg-rose-950/50 hover:bg-rose-900/50 text-[11px] text-rose-100"
                    >
                      {copiedError ? <Check className="size-3 text-emerald-300" /> : <Copy className="size-3" />}
                      <span>{copiedError ? 'Copied' : 'Copy error'}</span>
                    </button>
                  </div>
                  <pre className="font-mono text-xs whitespace-pre-wrap break-words">{selectedRun.error}</pre>
                </div>
              )}

              <details className="rounded-xl border border-border bg-background/40 p-3">
                <summary className="cursor-pointer font-semibold text-foreground select-none">Summary JSON</summary>
                <div className="mt-3">
                  {detailLoading ? (
                    <div className="py-4 text-center text-muted-foreground">Loading details…</div>
                  ) : selectedRun.summary ? (
                    <pre className="p-3 rounded-lg bg-background border border-border text-foreground font-mono text-xs overflow-x-auto max-h-72">
                      {JSON.stringify(selectedRun.summary, null, 2)}
                    </pre>
                  ) : (
                    <div className="text-muted-foreground">No summary data recorded for this run.</div>
                  )}
                </div>
              </details>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-end gap-3 px-6 py-3 border-t border-border bg-background/60">
              {isRetryable(selectedRun) && (
                <div className="sm:flex-1 text-xs">
                  {modalRetry.status === 'checking' && <span className="text-muted-foreground">Checking whether this day can be retried…</span>}
                  {modalRetry.status === 'ready' && (
                    <span className="text-muted-foreground">
                      Re-queues {selectedRun.type === 'DailyAssignment' ? 'assignment' : 'centroid update'} for {selectedRun.day} on grouping #{modalRetry.clusterId}.
                    </span>
                  )}
                  {modalRetry.status === 'blocked' && <span className="text-warning">{modalRetry.reason}</span>}
                  {modalRetry.status === 'queued' && <span className="text-foreground">Queued. The new run appears once a worker starts it.</span>}
                  {modalRetry.status === 'error' && <span className="text-destructive">{modalRetry.reason}</span>}
                </div>
              )}
              <div className="flex items-center justify-end gap-2 shrink-0">
                {isRetryable(selectedRun) && (
                  <Button onClick={() => executeRetry(selectedRun, setModalRetry)} disabled={modalRetry.status !== 'ready'}>
                    <RotateCcw className={`size-3.5 ${modalRetry.status === 'sending' ? 'animate-spin' : ''}`} />
                    <span>{modalRetry.status === 'queued' ? 'Queued' : 'Retry'}</span>
                  </Button>
                )}
                <Button variant="outline" onClick={() => setSelectedRun(null)}>
                  Close
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

/** Inline responsive SVG elbow plot showing inertia vs k with live baseline and elbow callout. */
const ElbowPlot: React.FC<{
  candidates: Cluster[]
  elbowId: number | null
  liveInertia: number | null
  liveId: number | null
  hoveredId: number | null
  onHover: (id: number | null) => void
}> = ({ candidates, elbowId, liveInertia, liveId, hoveredId, onHover }) => {
  const wrapRef = useRef<HTMLDivElement>(null)
  const [measuredWidth, setMeasuredWidth] = useState(340)

  useEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const update = () => {
      const next = Math.round(el.clientWidth)
      if (next > 0) setMeasuredWidth(next)
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const valid = candidates.filter((c) => c.inertia !== null && c.inertia !== undefined)
  if (valid.length === 0) {
    return (
      <div ref={wrapRef} className="rounded-xl border border-border bg-background/40 p-6 text-center text-xs text-muted-foreground">
        No inertia metrics recorded for this batch.
      </div>
    )
  }

  const w = Math.max(260, measuredWidth)
  const h = 185
  const padL = 42
  const padR = 16
  const padT = 12
  const padB = 26
  const plotW = w - padL - padR
  const plotH = h - padT - padB

  const ks = valid.map((c) => c.segmentCount)
  const kMin = Math.min(...ks)
  const kMax = Math.max(...ks)
  const values = [...valid.map((c) => c.inertia!), ...(liveInertia !== null ? [liveInertia] : [])]
  const rawMin = Math.min(...values)
  const rawMax = Math.max(...values)
  const padY = Math.max((rawMax - rawMin) * 0.12, 100)
  const yMin = Math.max(0, rawMin - padY)
  const yMax = rawMax + padY

  const xOf = (k: number) => (kMax === kMin ? padL + plotW / 2 : padL + ((k - kMin) / (kMax - kMin)) * plotW)
  const yOf = (val: number) => padT + (1 - (val - yMin) / (yMax - yMin)) * plotH

  const pts = valid.map((c) => ({ c, x: xOf(c.segmentCount), y: yOf(c.inertia!) }))
  const pathD = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ')
  const liveY = liveInertia !== null ? yOf(liveInertia) : null

  return (
    <div className="rounded-xl border border-border bg-background/40 p-3 flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground px-1">
        <span className="font-medium text-foreground">Inertia by k</span>
        <div className="flex items-center gap-2 font-mono">
          {liveY !== null && (
            <span className="text-purple-300">
              --- Live #{liveId} ({liveInertia!.toFixed(0)})
            </span>
          )}
          <span className="font-sans">Lower = tighter</span>
        </div>
      </div>
      <div ref={wrapRef} className="w-full">
        <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-[185px] overflow-visible" role="img" aria-label="K-means elbow curve">
        {[0, 0.5, 1].map((t) => {
          const val = yMin + t * (yMax - yMin)
          const yy = yOf(val)
          return (
            <g key={t}>
              <line x1={padL} x2={w - padR} y1={yy} y2={yy} stroke="#1e293b" strokeWidth={1} />
              <text x={padL - 6} y={yy + 3} textAnchor="end" className="fill-slate-400 text-[10px] font-mono">
                {val >= 1000 ? `${(val / 1000).toFixed(1)}k` : val.toFixed(0)}
              </text>
            </g>
          )
        })}

        {liveY !== null && <line x1={padL} x2={w - padR} y1={liveY} y2={liveY} stroke="#a855f7" strokeWidth={1.25} strokeDasharray="4 3" opacity={0.75} />}

        <path d={pathD} fill="none" stroke="#94a3b8" strokeWidth={2} strokeLinejoin="round" />

        {pts.map(({ c, x, y }) => {
          const isElbow = c.id === elbowId
          const isHover = c.id === hoveredId
          const isLive = c.marking === 'Promoted'
          return (
            <g
              key={c.id}
              onMouseEnter={() => onHover(c.id)}
              onMouseLeave={() => onHover(null)}
              onClick={() => navigate(href(['system', 'groupings', c.id]))}
              className="cursor-pointer"
            >
              {(isElbow || isHover) && <circle cx={x} cy={y} r={8} fill="#a855f7" opacity={0.22} />}
              <circle
                cx={x}
                cy={y}
                r={isElbow || isLive || isHover ? 4.5 : 3.5}
                fill={isElbow || isLive ? '#c084fc' : '#e2e8f0'}
                stroke="#0f172a"
                strokeWidth={1.5}
              />
              <text x={x} y={h - 10} textAnchor="middle" className={`text-[10px] font-mono ${isElbow ? 'fill-purple-300 font-bold' : 'fill-slate-400'}`}>
                k={c.segmentCount}
              </text>
            </g>
          )
        })}
        </svg>
      </div>
    </div>
  )
}

const StageRunnerModal: React.FC<{ onClose: () => void; onTriggered: () => void }> = ({ onClose, onTriggered }) => {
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
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Run pipeline stage"
        onClick={(e) => e.stopPropagation()}
        className="bg-card border border-border rounded-xl w-full max-w-lg shadow-2xl overflow-hidden"
      >
        <div className="flex items-center justify-between px-6 py-4 border-b border-border bg-background/60">
          <h3 className="text-base font-bold text-foreground">Run pipeline job</h3>
          <button type="button" onClick={onClose} aria-label="Close" className="p-1 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted">
            <X className="size-5" />
          </button>
        </div>

        <form onSubmit={submit} className="p-6 flex flex-col gap-4 text-xs">
          <label className="flex flex-col gap-1.5">
            <span className="font-medium text-foreground">Stage</span>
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
            <span className="text-muted-foreground">{current.hint}</span>
          </label>

          {stage === 'measure' ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="flex flex-col gap-1.5">
                <span className="font-medium text-foreground">From</span>
                <IsoDateInput value={from} onChange={(next) => next && setFrom(next)} ariaLabel="From day" className="w-full" />
              </label>
              <label className="flex flex-col gap-1.5">
                <span className="font-medium text-foreground">To</span>
                <IsoDateInput value={to} onChange={(next) => next && setTo(next)} ariaLabel="To day" className="w-full" />
              </label>
            </div>
          ) : (
            <label className="flex flex-col gap-1.5">
              <span className="font-medium text-foreground">Target day</span>
              <IsoDateInput value={day} onChange={(next) => next && setDay(next)} ariaLabel="Target day" className="w-full" />
            </label>
          )}

          {stage === 'train' && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <label className="flex flex-col gap-1.5">
                <span className="text-muted-foreground">Min k</span>
                <input type="number" min={2} max={12} value={minSegments} onChange={(e) => setMinSegments(Number(e.target.value))} className={`${INPUT} font-mono py-2`} />
              </label>
              <label className="flex flex-col gap-1.5">
                <span className="text-muted-foreground">Max k</span>
                <input type="number" min={minSegments} max={16} value={maxSegments} onChange={(e) => setMaxSegments(Number(e.target.value))} className={`${INPUT} font-mono py-2`} />
              </label>
              <label className="flex flex-col gap-1.5">
                <span className="text-muted-foreground">Iterations</span>
                <input type="number" min={10} max={200} value={iterations} onChange={(e) => setIterations(Number(e.target.value))} className={`${INPUT} font-mono py-2`} />
              </label>
              <label className="flex flex-col gap-1.5">
                <span className="text-muted-foreground">Restarts</span>
                <input type="number" min={1} max={20} value={restarts} onChange={(e) => setRestarts(Number(e.target.value))} className={`${INPUT} font-mono py-2`} />
              </label>
            </div>
          )}

          {result && (
            <div
              className={`p-3 rounded-lg border flex items-start gap-2 ${
                result.ok ? 'bg-background border-border text-foreground' : 'bg-rose-950/35 border-rose-500/35 text-rose-200'
              }`}
            >
              {result.ok ? <CheckCircle2 className="size-4 text-success shrink-0 mt-0.5" /> : <AlertCircle className="size-4 text-destructive shrink-0 mt-0.5" />}
              <span>{result.text}</span>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2 border-t border-border">
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? <RefreshCw className="size-3.5 animate-spin" /> : <Play className="size-3.5" />}
              <span>Queue job</span>
            </Button>
          </div>
        </form>
      </div>
    </div>
  )
}
