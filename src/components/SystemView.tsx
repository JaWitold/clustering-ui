import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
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
import { runErrorSummary } from '../utils/runError'
import {
  ALL_PIPELINE_STAGES,
  PIPELINE_DOWNSTREAM_STAGES,
  PIPELINE_PREP_STAGES,
  computePipelineStatuses,
  getPipelineStageWarning,
  type PipelineStageDef,
  type PipelineStageId,
  type StageStatusBadge,
} from '../utils/pipelineStages'

/** Keep ISO target dates together on one line so `YYYY-MM-DD` never wraps across hyphens. */
function renderMessageWithIntactDay(message: string, day: string) {
  if (!day || !message.includes(day)) return message
  const parts = message.split(day)
  return parts.map((part, idx) => (
    <span key={idx}>
      {part}
      {idx < parts.length - 1 && <span className="whitespace-nowrap font-mono">{day}</span>}
    </span>
  ))
}
import { Badge, Button, ErrorBox, IsoDateInput, PageHeader, SelectField, UnderlineTabs } from './ui'
import { Checkbox } from './ui/checkbox'
import { Card } from './ui/card'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from './ui/collapsible'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle } from './ui/dialog'
import { Input } from './ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './ui/table'
import {
  CodeBlock,
  CodeBlockActions,
  CodeBlockContent,
  CodeBlockCopyButton,
  CodeBlockHeader,
  CodeBlockTitle,
  HighlightedCodeContent,
} from './ui/code-block'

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

const runStatusVariant = (marking: RunMarking): 'neutral' | 'success' | 'warning' | 'destructive' =>
  marking === 'Failed' ? 'destructive' : marking === 'Running' ? 'warning' : marking === 'Completed' ? 'success' : 'neutral'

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
              className="p-2 rounded-lg border border-border bg-card hover:bg-muted text-muted-foreground hover:text-foreground disabled:opacity-50 disabled:pointer-events-none"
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
                <Card key={type} className="bg-card/85 p-4 flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-foreground">{label}</span>
                    <span className="text-[11px] text-muted-foreground">{schedule}</span>
                  </div>
                  {run ? (
                    <>
                      <div className="flex items-center justify-between gap-2">
                        <button type="button" onClick={() => inspectRun(run)} className="font-mono text-sm font-semibold text-foreground rounded px-1 -mx-1 hover:bg-muted/60 transition-colors">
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
                      <div className="pt-2 border-t border-border/50 text-[11px] text-muted-foreground flex items-center justify-between gap-2">
                        <span>
                          Last run #{run.id}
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
                          className="text-left text-[11px] text-rose-700/90 hover:text-rose-900 dark:text-rose-300/90 dark:hover:text-rose-200 hover:underline line-clamp-1"
                          title={run.error ?? 'Inspect failure details'}
                        >
                          {run.error ? runErrorSummary(run.error) : 'Click to inspect failure details'}
                        </button>
                      )}
                      {retry?.status === 'blocked' && <p className="text-[11px] text-warning">{retry.reason}</p>}
                      {retry?.status === 'queued' && <p className="text-[11px] text-foreground">Retry queued.</p>}
                      {retry?.status === 'error' && <p className="text-[11px] text-destructive">{retry.reason}</p>}
                    </>
                  ) : (
                    <div className="text-xs text-muted-foreground py-1">No run recorded yet.</div>
                  )}
                </Card>
              )
            })}
          </section>

          {/* Post-training candidate review */}
          <Card role="region" className="bg-card/85 p-5 flex flex-col gap-4" aria-label="Groupings">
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
                  className="group inline-flex items-center gap-2 rounded-lg border border-border bg-background/70 px-3 py-1.5 text-xs hover:bg-muted/60 transition-colors"
                >
                  <span className="size-2 rounded-full bg-primary shrink-0" />
                  <span className="font-semibold text-foreground">Live #{liveCluster.id}</span>
                  <span className="text-muted-foreground font-mono">
                    k={liveCluster.segmentCount} · {liveCluster.inertia !== null ? liveCluster.inertia.toFixed(0) : '—'}
                  </span>
                  <ChevronRight className="size-3.5 text-muted-foreground group-hover:text-foreground group-hover:translate-x-0.5 transition-all duration-150 motion-reduce:transform-none" />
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

                <div className="md:col-span-7 border-t md:border-t-0 md:border-l border-border/60 pt-3 md:pt-0 md:pl-5 min-w-0 overflow-hidden">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="py-2.5 pl-2.5 sm:pl-4 pr-1.5 sm:pr-3">Grouping</TableHead>
                        <TableHead className="py-2.5 px-1.5 sm:px-3 text-right">k</TableHead>
                        <TableHead className="py-2.5 px-1.5 sm:px-3 text-right">Inertia</TableHead>
                        {liveCluster?.inertia != null && <TableHead className="py-2.5 px-1.5 sm:px-3 text-right">vs Live</TableHead>}
                        <TableHead className="py-2.5 pl-1 pr-2.5 sm:pl-3 sm:pr-4 text-right">
                          <span className="hidden sm:inline">Review</span>
                        </TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {latestBatch.clusters.map((c) => {
                        const vsLivePct =
                          c.inertia !== null && liveCluster?.inertia ? ((c.inertia - liveCluster.inertia) / liveCluster.inertia) * 100 : null
                        const isElbow = c.id === elbowId
                        const isLive = c.marking === 'Promoted'
                        const isHighlighted = hoveredId === c.id
                        const destination = href(['system', 'groupings', c.id])
                        return (
                          <TableRow
                            key={c.id}
                            onMouseEnter={() => setHoveredId(c.id)}
                            onMouseLeave={() => setHoveredId(null)}
                            onClick={() => navigate(destination)}
                            className={`group cursor-pointer ${isHighlighted ? 'bg-muted/50' : ''}`}
                          >
                            <TableCell className="py-2.5 pl-2.5 sm:pl-4 pr-1.5 sm:pr-3 whitespace-nowrap">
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
                            </TableCell>
                            <TableCell className="py-2.5 px-1.5 sm:px-3 text-right font-mono font-semibold text-foreground tabular-nums">{c.segmentCount}</TableCell>
                            <TableCell className="py-2.5 px-1.5 sm:px-3 text-right font-mono text-foreground tabular-nums">
                              {c.inertia !== null ? c.inertia.toFixed(1) : '—'}
                            </TableCell>
                            {liveCluster?.inertia != null && (
                              <TableCell className="py-2.5 px-1.5 sm:px-3 text-right font-mono tabular-nums text-muted-foreground">
                                {isLive ? 'baseline' : vsLivePct !== null ? `${vsLivePct > 0 ? '+' : ''}${vsLivePct.toFixed(1)}%` : '—'}
                              </TableCell>
                            )}
                            <TableCell className="py-2.5 pl-1 pr-2.5 sm:pl-3 sm:pr-4 text-right whitespace-nowrap">
                              <a
                                href={destination}
                                onClick={(e) => e.stopPropagation()}
                                aria-label={`Review grouping #${c.id}`}
                                className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground"
                              >
                                <span className="hidden sm:inline">Review</span>
                                <ChevronRight className="size-3.5 group-hover:text-foreground group-hover:translate-x-0.5 transition-all duration-150 motion-reduce:transform-none" />
                              </a>
                            </TableCell>
                          </TableRow>
                        )
                      })}
                    </TableBody>
                  </Table>
                </div>
              </div>
            )}

            {(olderBatches.length > 0 || retiredClusters.length > 0) && (
              <Collapsible className="pt-2 border-t border-border/70">
                <CollapsibleTrigger asChild>
                  <button
                    type="button"
                    className="group inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground cursor-pointer select-none focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring/50 rounded"
                  >
                    <ChevronRight className="size-3.5 transition-transform duration-150 group-data-open:rotate-90 motion-reduce:transition-none" />
                    <span>
                      Previous batches ({olderBatches.length})
                      {retiredClusters.length > 0 ? ` · Retired (${retiredClusters.length})` : ''}
                    </span>
                  </button>
                </CollapsibleTrigger>
                <CollapsibleContent className="mt-3 flex flex-col gap-2">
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
                </CollapsibleContent>
              </Collapsible>
            )}
          </Card>

          {/* Compact Recent runs strip */}
          <Card role="region" aria-label="Recent runs" className="bg-card/85 p-4 flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Latest activity</h2>
              <a href={href(['system', 'logs'])} className="group inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">
                <span>View all logs{totalCount !== undefined ? ` (${totalCount})` : ''}</span>
                <ChevronRight className="size-3.5 group-hover:translate-x-0.5 transition-transform duration-150 motion-reduce:transform-none" />
              </a>
            </div>

            {recentRuns.length === 0 ? (
              <p className="text-xs text-muted-foreground py-1">No pipeline runs recorded yet.</p>
            ) : (
              <div className="divide-y divide-border/60 border-t border-border/60 -mx-4 px-4">
                {recentRuns.map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => inspectRun(r)}
                    className="w-full py-2.5 flex items-center justify-between gap-3 text-left text-xs hover:bg-muted/35 -mx-2 px-2 rounded-md transition-colors"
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
                        <span className="text-[11px] text-rose-700/90 dark:text-rose-300/90 truncate max-w-xs" title={r.error}>
                          {runErrorSummary(r.error)}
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
          </Card>
        </>
      ) : (
        /* Run logs view (#/system/logs) */
        <section className="flex flex-col gap-4" aria-label="Pipeline runs">
          <div className="bg-card/70 border border-border rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-2.5">
              <SelectField
                value={typeFilter}
                onChange={(next) => updateLogFilter({ type: next || undefined })}
                ariaLabel="Run type"
                options={[
                  { value: '', label: 'All types' },
                  { value: 'Training', label: 'Model training' },
                  { value: 'DailyAssignment', label: 'Daily assignment' },
                  { value: 'WeeklyUpdate', label: 'Weekly centroid update' },
                ]}
              />

              <SelectField
                value={markingFilter}
                onChange={(next) => updateLogFilter({ status: next || undefined })}
                ariaLabel="Run status"
                options={[
                  { value: '', label: 'All statuses' },
                  { value: 'Completed', label: 'Completed' },
                  { value: 'Running', label: 'Running' },
                  { value: 'Pending', label: 'Pending' },
                  { value: 'Failed', label: 'Failed' },
                ]}
              />

              <Input
                type="number"
                min={1}
                placeholder="Grouping #"
                aria-label="Grouping ID"
                value={clusterFilter}
                onChange={(e) => updateLogFilter({ cluster: e.target.value || undefined })}
                className="w-28 text-xs font-mono"
              />

              {(typeFilter || markingFilter || clusterFilter) && (
                <Button variant="ghost" onClick={() => navigate(href(['system', 'logs']), true)}>
                  Clear filters
                </Button>
              )}
            </div>

            <label className="flex items-center gap-2 text-muted-foreground cursor-pointer select-none">
              <Checkbox
                checked={autoRefresh}
                onCheckedChange={(checked) => setAutoRefresh(checked === true)}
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
                    <div className="text-[11px] text-rose-700/90 dark:text-rose-300/90 line-clamp-1" title={r.error}>{runErrorSummary(r.error)}</div>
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

            <div className="hidden md:block">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="px-4 py-3 whitespace-nowrap">Run</TableHead>
                    <TableHead className="px-4 py-3 whitespace-nowrap">Type</TableHead>
                    <TableHead className="px-4 py-3 whitespace-nowrap">Status</TableHead>
                    <TableHead className="px-4 py-3 whitespace-nowrap">Target day</TableHead>
                    <TableHead className="px-4 py-3 whitespace-nowrap">Grouping</TableHead>
                    <TableHead className="px-4 py-3 text-right whitespace-nowrap">Duration</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody className="bg-card/40">
                  {runs.map((r) => (
                    <TableRow key={r.id} onClick={() => inspectRun(r)} className="cursor-pointer">
                      <TableCell className="px-4 py-3 font-mono font-medium text-foreground whitespace-nowrap">#{r.id}</TableCell>
                      <TableCell className="px-4 py-3 whitespace-nowrap text-foreground">{formatJobType(r.type)}</TableCell>
                      <TableCell className="px-4 py-3 max-w-[18rem]">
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
                            <span className="text-[11px] text-rose-700/90 dark:text-rose-300/90 truncate" title={r.error}>
                              {runErrorSummary(r.error)}
                            </span>
                          )}
                        </div>
                      </TableCell>
                      <TableCell className="px-4 py-3 font-mono text-foreground whitespace-nowrap">{r.day}</TableCell>
                      <TableCell className="px-4 py-3 font-mono text-muted-foreground whitespace-nowrap">{r.cluster?.id ? `#${r.cluster.id}` : '—'}</TableCell>
                      <TableCell className="px-4 py-3 text-right font-mono text-muted-foreground whitespace-nowrap">
                        {formatDuration(r.startedAt, r.finishedAt)}
                      </TableCell>
                    </TableRow>
                  ))}
                  {runs.length === 0 && !runsLoading && (
                    <TableRow className="hover:bg-transparent">
                      <TableCell colSpan={6} className="px-4 py-10 text-center text-muted-foreground">
                        No runs match the current filters.
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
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
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-border bg-card hover:bg-muted disabled:opacity-40 disabled:pointer-events-none text-foreground"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  <span>Previous</span>
                </button>
                <button
                  type="button"
                  onClick={() => updateLogFilter({ page: logsPage + 1 })}
                  disabled={(runsTotalPages !== undefined && logsPage + 1 >= runsTotalPages) || runsLoading}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-border bg-card hover:bg-muted disabled:opacity-40 disabled:pointer-events-none text-foreground"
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
        <Dialog open onOpenChange={(open) => { if (!open) setSelectedRun(null) }}>
          <DialogContent
            showCloseButton={false}
            className="flex flex-col gap-0 p-0 bg-card border border-border ring-0 sm:max-w-2xl max-h-[85vh] shadow-2xl overflow-hidden"
          >
            <DialogHeader className="flex-row items-center justify-between gap-2 px-6 py-4 border-b border-border bg-background/60 shrink-0">
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <FileText className="size-4 text-muted-foreground shrink-0" />
                <DialogTitle className="text-base font-bold text-foreground">
                  Run #{selectedRun.id} · {formatJobType(selectedRun.type)}
                </DialogTitle>
                <DialogDescription className="sr-only">Execution summary and retry status for run #{selectedRun.id}.</DialogDescription>
                <Badge variant="neutral" className="font-mono">
                  {selectedRun.day}
                </Badge>
              </div>
              <DialogClose asChild>
                <button
                  type="button"
                  aria-label="Close"
                  className="p-1 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted shrink-0"
                >
                  <X className="size-5" />
                </button>
              </DialogClose>
            </DialogHeader>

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
                <div className="flex flex-col gap-2 rounded-xl border border-destructive/30 bg-rose-500/5 p-3 dark:bg-rose-950/25">
                  <p className="flex items-start gap-2 text-sm text-rose-800 dark:text-rose-100">
                    <XCircle className="mt-0.5 size-4 shrink-0" />
                    <span>{runErrorSummary(selectedRun.error)}</span>
                  </p>
                  <Collapsible>
                    <CollapsibleTrigger asChild>
                      <button
                        type="button"
                        className="group flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground cursor-pointer select-none focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring/50 rounded"
                      >
                        <ChevronRight className="size-3.5 transition-transform duration-150 group-data-open:rotate-90 motion-reduce:transition-none" />
                        <span>Technical details</span>
                      </button>
                    </CollapsibleTrigger>
                    <CollapsibleContent className="mt-2">
                      <CodeBlock variant="destructive" size="sm" className="bg-rose-500/5 dark:bg-rose-950/25">
                        <CodeBlockActions>
                          <CodeBlockCopyButton value={selectedRun.error} />
                        </CodeBlockActions>
                        <CodeBlockContent wrap className="max-h-40 overflow-y-auto pr-10 text-xs text-rose-900 dark:text-rose-100">
                          {selectedRun.error}
                        </CodeBlockContent>
                      </CodeBlock>
                    </CollapsibleContent>
                  </Collapsible>
                </div>
              )}

              <Collapsible className="rounded-xl border border-border bg-background/40 p-3">
                <CollapsibleTrigger asChild>
                  <button
                    type="button"
                    className="group flex w-full items-center gap-1.5 text-left font-semibold text-foreground cursor-pointer select-none focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring/50 rounded"
                  >
                    <ChevronRight className="size-3.5 text-muted-foreground transition-transform duration-150 group-data-open:rotate-90 motion-reduce:transition-none" />
                    <span>Summary JSON</span>
                  </button>
                </CollapsibleTrigger>
                <CollapsibleContent className="mt-3">
                  {detailLoading ? (
                    <div className="py-4 text-center text-muted-foreground">Loading details…</div>
                  ) : selectedRun.summary ? (
                    <CodeBlock size="sm" className="bg-background">
                      <CodeBlockHeader className="min-h-9 border-b border-border bg-muted/40 px-3 py-1.5 pt-1.5">
                        <CodeBlockTitle className="text-xs font-medium text-muted-foreground">JSON</CodeBlockTitle>
                        <CodeBlockActions className="m-0 ms-auto">
                          <CodeBlockCopyButton value={JSON.stringify(selectedRun.summary, null, 2)} showLabel />
                        </CodeBlockActions>
                      </CodeBlockHeader>
                      <HighlightedCodeContent
                        value={JSON.stringify(selectedRun.summary, null, 2)}
                        language="json"
                        lineNumbers
                        className="max-h-64 overflow-y-auto text-xs"
                      />
                    </CodeBlock>
                  ) : (
                    <div className="text-muted-foreground">No summary data recorded for this run.</div>
                  )}
                </CollapsibleContent>
              </Collapsible>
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
          </DialogContent>
        </Dialog>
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
            <span className="text-primary">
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
              <line x1={padL} x2={w - padR} y1={yy} y2={yy} className="stroke-border" strokeWidth={1} />
              <text x={padL - 6} y={yy + 3} textAnchor="end" className="fill-muted-foreground text-[10px] font-mono">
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
                className={`${isElbow || isLive ? 'fill-purple-500 dark:fill-purple-400' : 'fill-foreground'} stroke-card`}
                strokeWidth={1.5}
              />
              <text x={x} y={h - 10} textAnchor="middle" className={`text-[10px] font-mono ${isElbow ? 'fill-primary font-bold' : 'fill-muted-foreground'}`}>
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

const StageStatusPill: React.FC<{ badge: StageStatusBadge; title?: string }> = ({ badge, title }) => {
  const icon =
    badge.kind === 'done' ? (
      <Check className="size-3 shrink-0" />
    ) : badge.kind === 'failed' ? (
      <X className="size-3 shrink-0" />
    ) : badge.kind === 'loading' || badge.kind === 'running' ? (
      <RefreshCw className="size-3 shrink-0 animate-spin" />
    ) : null

  if (badge.tone === 'success') {
    return (
      <span
        title={title}
        className="inline-flex items-center gap-1 rounded-md border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300 shrink-0"
      >
        {icon}
        <span>{badge.label}</span>
      </span>
    )
  }
  if (badge.tone === 'info') {
    return (
      <span
        title={title}
        className="inline-flex items-center gap-1 rounded-md border border-sky-500/35 bg-sky-500/10 px-2 py-0.5 text-[11px] font-medium text-sky-800 dark:text-sky-200 shrink-0"
      >
        {icon}
        <span>{badge.label}</span>
      </span>
    )
  }
  const variant = badge.tone === 'danger' ? 'destructive' : badge.tone === 'warning' ? 'warning' : 'neutral'
  return (
    <span title={title} className="shrink-0">
      <Badge variant={variant}>
        {icon}
        <span>{badge.label}</span>
      </Badge>
    </span>
  )
}

const StageRunnerModal: React.FC<{ onClose: () => void; onTriggered: () => void }> = ({ onClose, onTriggered }) => {
  const [stage, setStage] = useState<PipelineStageId>('assign')
  const [day, setDay] = useState(yesterday)
  const [from, setFrom] = useState(yesterday)
  const [to, setTo] = useState(yesterday)
  const [minSegments, setMinSegments] = useState(3)
  const [maxSegments, setMaxSegments] = useState(6)
  const [iterations, setIterations] = useState(50)
  const [restarts, setRestarts] = useState(5)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null)
  const [checkNonce, setCheckNonce] = useState(0)

  const [readiness, setReadiness] = useState<{
    loading: boolean
    runs: ClusteringRun[]
    vectorsCount: number | null
    vectorsError: boolean
    hasPromotedCluster: boolean | null
  }>({
    loading: true,
    runs: [],
    vectorsCount: null,
    vectorsError: false,
    hasPromotedCluster: null,
  })

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [busy, onClose])

  useEffect(() => {
    let stale = false
    Promise.resolve()
      .then(async () => {
        if (!stale) setReadiness((prev) => ({ ...prev, loading: true, vectorsError: false }))
        const [runsRes, versionsRes, promotedRes] = await Promise.all([
          api.listRuns({ dayFrom: day, dayTo: day, 'per-page': 20 }).catch(() => ({ runs: [] as ClusteringRun[] })),
          api.listVectorVersions().catch(() => []),
          api.listClusters({ marking: 'Promoted' }).catch(() => null),
        ])

        const vectorVersion = versionsRes.find((v) => v.marking === 'Promoted') ?? versionsRes[0]
        let vectorsCount: number | null = null
        let vectorsError = false
        if (vectorVersion) {
          try {
            const vecRes = await api.listVectors(vectorVersion.name, { day, 'per-page': 10 })
            vectorsCount = vecRes.totalCount ?? vecRes.vectors.length
          } catch {
            vectorsError = true
          }
        } else {
          vectorsError = true
        }

        if (stale) return
        setReadiness({
          loading: false,
          runs: runsRes.runs,
          vectorsCount,
          vectorsError,
          hasPromotedCluster: promotedRes ? promotedRes.length > 0 : null,
        })
      })
      .catch(() => {
        if (stale) return
        setReadiness((prev) => ({ ...prev, loading: false, vectorsError: true }))
      })
    return () => {
      stale = true
    }
  }, [day, checkNonce])

  const statuses = useMemo(
    () =>
      computePipelineStatuses({
        runs: readiness.runs,
        vectorsCount: readiness.vectorsCount,
        loading: readiness.loading,
        vectorsError: readiness.vectorsError,
      }),
    [readiness],
  )

  const warning = useMemo(
    () =>
      readiness.loading
        ? null
        : getPipelineStageWarning({
            stage,
            day,
            statuses,
            hasPromotedCluster: readiness.hasPromotedCluster,
          }),
    [readiness.loading, readiness.hasPromotedCluster, stage, day, statuses],
  )

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setResult(null)
    try {
      if (stage === 'measure') {
        await api.measureMarketDays({ from, to })
        setResult({ ok: true, text: from === to ? `Measure market days queued for ${from}.` : `Measure market days queued for ${from} to ${to}.` })
      } else if (stage === 'vectorize') {
        await api.vectorizeAuctionFeatures({ day })
        setResult({ ok: true, text: `Vectorize features queued for ${day}.` })
      } else if (stage === 'train') {
        await api.trainClusters({ day, minSegments, maxSegments, iterations, restarts })
        setResult({ ok: true, text: `Model training queued for ${day} (k=${minSegments}..${maxSegments}).` })
      } else if (stage === 'assign') {
        await api.assignAuctionSegments({ day })
        setResult({ ok: true, text: `Daily assignment queued for ${day}.` })
      } else {
        await api.updateClusterCentroids({ day })
        setResult({ ok: true, text: `Weekly centroid update queued for window ending ${day}.` })
      }
      setCheckNonce((n) => n + 1)
      onTriggered()
    } catch (err) {
      setResult({ ok: false, text: errorMessage(err) })
    } finally {
      setBusy(false)
    }
  }

  const renderStageOption = (def: PipelineStageDef, extra?: React.ReactNode) => {
    const selected = stage === def.id
    const badge = statuses[def.id]
    const tooltip =
      def.id === 'measure' ? 'Runs asynchronously; completion is not listed in Run logs.' : undefined

    return (
      <div
        className={`rounded-lg border transition-colors ${
          selected ? 'border-primary/60 bg-primary/10' : 'border-border/80 bg-background/40 hover:bg-muted/40'
        }`}
      >
        <label className="flex items-start gap-2.5 p-2.5 cursor-pointer">
          <input
            type="radio"
            name="pipeline-stage"
            value={def.id}
            checked={selected}
            onChange={() => {
              setStage(def.id)
              setResult(null)
            }}
            className="mt-0.5 accent-primary shrink-0"
          />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium text-foreground">
                <span className="font-mono text-[11px] text-muted-foreground mr-1.5">{def.step}.</span>
                {def.label}
              </span>
              <StageStatusPill badge={badge} title={tooltip} />
            </div>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              {def.hint} <span className="text-muted-foreground/75">· {def.cadence}</span>
            </p>
          </div>
        </label>
        {selected && extra && <div className="px-3 pb-3 pt-1 pl-8 border-t border-border/50">{extra}</div>}
      </div>
    )
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent
        showCloseButton={false}
        className="flex flex-col gap-0 p-0 bg-card border border-border ring-0 sm:max-w-xl max-h-[85vh] shadow-2xl overflow-hidden"
      >
        <DialogHeader className="flex-row items-center justify-between gap-2 px-5 sm:px-6 py-4 border-b border-border bg-background/60 shrink-0">
          <DialogTitle className="text-base font-bold text-foreground">Run pipeline job</DialogTitle>
          <DialogDescription className="sr-only">Choose target day and pipeline stage to queue.</DialogDescription>
          <DialogClose asChild>
            <button type="button" aria-label="Close" className="p-1 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted">
              <X className="size-5" />
            </button>
          </DialogClose>
        </DialogHeader>

        <form onSubmit={submit} className="p-5 sm:p-6 overflow-y-auto flex flex-col gap-4 text-xs">
          <label className="flex flex-col gap-1.5">
            <span className="font-medium text-foreground">Target day</span>
            <IsoDateInput
              value={day}
              onChange={(next) => {
                if (!next) return
                setDay(next)
                setFrom(next)
                setTo(next)
                setResult(null)
              }}
              ariaLabel="Target day"
              className="w-full"
            />
          </label>

          <fieldset className="flex flex-col gap-2">
            <legend className="font-medium text-foreground mb-1">Pipeline stage (select one to queue)</legend>

            <div className="relative pl-3 border-l-2 border-border flex flex-col gap-2">
              {PIPELINE_PREP_STAGES.map((def) => (
                <div key={def.id} className="relative">
                  <span className="absolute -left-3 top-4 w-3 border-t-2 border-border" aria-hidden="true" />
                  {renderStageOption(
                    def,
                    def.id === 'measure' ? (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                        <label className="flex flex-col gap-1">
                          <span className="text-[11px] text-muted-foreground">From</span>
                          <IsoDateInput value={from} onChange={(next) => next && setFrom(next)} ariaLabel="From day" className="w-full" />
                        </label>
                        <label className="flex flex-col gap-1">
                          <span className="text-[11px] text-muted-foreground">To</span>
                          <IsoDateInput value={to} onChange={(next) => next && setTo(next)} ariaLabel="To day" className="w-full" />
                        </label>
                      </div>
                    ) : undefined,
                  )}
                </div>
              ))}

              <div className="pt-1 flex flex-col gap-2">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground pl-1">
                  Downstream consumers (pick one)
                </div>
                {PIPELINE_DOWNSTREAM_STAGES.map((def) => (
                  <div key={def.id} className="relative pl-3">
                    <span className="absolute -left-3 top-4 w-6 border-t-2 border-border" aria-hidden="true" />
                    {renderStageOption(
                      def,
                      def.id === 'train' ? (
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-1">
                          <label className="flex flex-col gap-1">
                            <span className="text-[11px] text-muted-foreground">Min k</span>
                            <Input type="number" min={2} max={12} value={minSegments} onChange={(e) => setMinSegments(Number(e.target.value))} className="text-xs font-mono" />
                          </label>
                          <label className="flex flex-col gap-1">
                            <span className="text-[11px] text-muted-foreground">Max k</span>
                            <Input type="number" min={minSegments} max={16} value={maxSegments} onChange={(e) => setMaxSegments(Number(e.target.value))} className="text-xs font-mono" />
                          </label>
                          <label className="flex flex-col gap-1">
                            <span className="text-[11px] text-muted-foreground">Iterations</span>
                            <Input type="number" min={10} max={200} value={iterations} onChange={(e) => setIterations(Number(e.target.value))} className="text-xs font-mono" />
                          </label>
                          <label className="flex flex-col gap-1">
                            <span className="text-[11px] text-muted-foreground">Restarts</span>
                            <Input type="number" min={1} max={20} value={restarts} onChange={(e) => setRestarts(Number(e.target.value))} className="text-xs font-mono" />
                          </label>
                        </div>
                      ) : undefined,
                    )}
                  </div>
                ))}
              </div>
            </div>
          </fieldset>

          {warning && (
            <div
              role="status"
              className={`p-3 rounded-lg border flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
                warning.tone === 'warning'
                  ? 'border-amber-500/35 bg-amber-500/10 dark:bg-amber-950/30 text-amber-800 dark:text-amber-200'
                  : 'border-border bg-background/70 text-muted-foreground'
              }`}
            >
              <span className="flex items-start gap-2">
                {warning.tone === 'warning' && <AlertTriangle className="size-4 text-warning shrink-0 mt-0.5" />}
                <span>{renderMessageWithIntactDay(warning.message, day)}</span>
              </span>
              {warning.switchTo && warning.switchLabel && (
                <button
                  type="button"
                  onClick={() => {
                    setStage(warning.switchTo!)
                    setResult(null)
                  }}
                  className="shrink-0 font-medium text-amber-800 hover:text-foreground dark:text-amber-300 dark:hover:text-amber-100 underline underline-offset-2 text-left sm:text-right"
                >
                  {warning.switchLabel}
                </button>
              )}
            </div>
          )}

          {result && (
            <div
              className={`p-3 rounded-lg border flex items-start gap-2 ${
                result.ok ? 'bg-background border-border text-foreground' : 'bg-rose-500/10 dark:bg-rose-950/35 border-rose-500/35 text-rose-700 dark:text-rose-200'
              }`}
            >
              {result.ok ? <CheckCircle2 className="size-4 text-success shrink-0 mt-0.5" /> : <AlertCircle className="size-4 text-destructive shrink-0 mt-0.5" />}
              <span>{renderMessageWithIntactDay(result.text, day)}</span>
            </div>
          )}

          <div className="flex flex-wrap justify-end gap-2 pt-2 border-t border-border">
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? <RefreshCw className="size-3.5 animate-spin" /> : <Play className="size-3.5" />}
              <span>{busy ? 'Queuing…' : `Queue ${ALL_PIPELINE_STAGES.find((s) => s.id === stage)?.label ?? 'job'}`}</span>
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
