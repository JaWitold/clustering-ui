import React, { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { ArrowLeftRight, ArrowRight, ChevronRight, RefreshCw } from 'lucide-react'
import type { Centroid, Cluster } from '../types/clustering'
import { FEATURE_GROUPS } from '../types/clustering'
import { api } from '../api/client'
import { href } from '../router'
import { segmentColor } from '../utils/drift'
import { PlotlyChart } from './PlotlyChart'
import { Badge, Button, ErrorBox, INPUT, SegmentedControl, SummaryStrip } from './ui'

interface ClusterComparisonProps {
  /** Cluster cards (list endpoint) used to pick the counterpart. */
  clusters: Cluster[]
  /** Cluster selected at the top of the page (with centroids). */
  selected: Cluster
  /** Callback to open the 19-feature inspector modal for a centroid of the selected cluster. */
  onInspectCentroid: (centroid: Centroid) => void
  /** Pre-computed Euclidean anchor drift per centroid index of `selected`. */
  centroidDrifts: number[]
}

function findParent(promoted: Cluster, clusters: Cluster[]): Cluster | null {
  const retired = clusters
    .filter((c) => c.id !== promoted.id && c.marking === 'Retired' && c.retiredAt && c.promotedAt)
    .sort((a, b) => new Date(b.retiredAt!).getTime() - new Date(a.retiredAt!).getTime())
  return retired[0] ?? null
}

function findCounterpart(selected: Cluster, clusters: Cluster[]): { cluster: Cluster; reason: string } | null {
  if (selected.marking === 'Promoted') {
    const parent = findParent(selected, clusters)
    return parent ? { cluster: parent, reason: 'previous live grouping' } : null
  }
  const promoted = clusters.find((c) => c.marking === 'Promoted' && c.id !== selected.id)
  if (promoted) return { cluster: promoted, reason: 'current live grouping' }
  return null
}

function getClusterRank(c: Cluster): number {
  if (c.marking === 'Retired') return 1
  if (c.marking === 'Promoted') return 2
  if (c.marking === 'Candidate') return 3
  return 2
}

function resolveComparisonOrder(selected: Cluster, counterpart: Cluster, isSwapped: boolean): { fromCluster: Cluster; toCluster: Cluster } {
  const rankA = getClusterRank(selected)
  const rankB = getClusterRank(counterpart)

  let from: Cluster
  let to: Cluster

  if (rankA !== rankB) {
    from = rankA < rankB ? selected : counterpart
    to = rankA < rankB ? counterpart : selected
  } else {
    const timeA = selected.createdAt ? new Date(selected.createdAt).getTime() : 0
    const timeB = counterpart.createdAt ? new Date(counterpart.createdAt).getTime() : 0
    if (timeA !== timeB) {
      from = timeA < timeB ? selected : counterpart
      to = timeA < timeB ? counterpart : selected
    } else {
      from = selected.id <= counterpart.id ? selected : counterpart
      to = selected.id <= counterpart.id ? counterpart : selected
    }
  }

  return isSwapped ? { fromCluster: to, toCluster: from } : { fromCluster: from, toCluster: to }
}

const euclid = (a: number[], b: number[]) => {
  let s = 0
  const n = Math.max(a.length, b.length)
  for (let i = 0; i < n; i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0)
    s += d * d
  }
  return Math.sqrt(s)
}

const segmentLabel = (c: Centroid) => c.segment?.name || `Segment #${c.segment?.id}`
const markingLabel = (m: Cluster['marking']) => (m === 'Promoted' ? 'Live' : m === 'Candidate' ? 'Draft' : 'Retired')
const shortName = (text: string, max = 16) => (text.length > max ? `${text.slice(0, max - 1)}…` : text)

const subscribeCompact = (cb: () => void) => {
  const mql = window.matchMedia('(max-width: 639px)')
  mql.addEventListener('change', cb)
  return () => mql.removeEventListener('change', cb)
}
const getCompactSnapshot = () => window.matchMedia('(max-width: 639px)').matches

/** Unified counterpart selector, calm comparison summary, merged segment table, and feature-delta heatmap. */
export const ClusterComparison: React.FC<ClusterComparisonProps> = ({ clusters, selected, onInspectCentroid, centroidDrifts }) => {
  const isCompact = useSyncExternalStore(subscribeCompact, getCompactSnapshot, () => false)
  const auto = useMemo(() => findCounterpart(selected, clusters), [selected, clusters])
  const [override, setOverride] = useState<{ forId: number; baseId: number } | null>(null)
  const baseId = override && override.forId === selected.id ? override.baseId : (auto?.cluster.id ?? null)
  const isAuto = baseId !== null && baseId === auto?.cluster.id

  const [baseResult, setBaseResult] = useState<{ id: number; cluster: Cluster } | null>(null)
  const counterpart = baseResult && baseResult.id === baseId ? baseResult.cluster : null
  const [swapState, setSwapState] = useState<{ forId: number; swapped: boolean }>({ forId: selected.id, swapped: false })
  const isSwapped = swapState.forId === selected.id ? swapState.swapped : false
  const setIsSwapped = (updater: boolean | ((prev: boolean) => boolean)) => {
    setSwapState((prev) => {
      const current = prev.forId === selected.id ? prev.swapped : false
      return { forId: selected.id, swapped: typeof updater === 'function' ? updater(current) : updater }
    })
  }
  const [space, setSpace] = useState<'scaled' | 'source'>('scaled')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const { fromCluster, toCluster } = useMemo(() => {
    if (!counterpart) return { fromCluster: selected, toCluster: null }
    return resolveComparisonOrder(selected, counterpart, isSwapped)
  }, [selected, counterpart, isSwapped])

  useEffect(() => {
    if (baseId === null) return
    let cancelled = false
    Promise.resolve()
      .then(() => {
        if (!cancelled) setLoading(true)
        return api.getCluster(baseId)
      })
      .then((cluster) => {
        if (cancelled) return
        setBaseResult({ id: baseId, cluster })
        setError(null)
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to load grouping for comparison.')
      })
      .finally(() => !cancelled && setLoading(false))
    return () => {
      cancelled = true
    }
  }, [baseId])

  const selectedCentroids = useMemo(() => selected.centroids ?? [], [selected.centroids])
  const selectedSegments = useMemo(() => selectedCentroids.map((c) => c.segment), [selectedCentroids])
  const hasAnchorDrift = centroidDrifts.some((d) => d > 0.0001)
  const driftByCentroidId = useMemo(
    () => new Map(selectedCentroids.map((c, idx) => [c.id, centroidDrifts[idx] ?? 0])),
    [selectedCentroids, centroidDrifts],
  )

  const diff = useMemo(() => {
    if (!fromCluster || !toCluster) return null
    const featureNames = toCluster.featureNames?.length ? toCluster.featureNames : fromCluster.featureNames || Object.keys(FEATURE_GROUPS)
    const fromBySeg = new Map<number, Centroid>()
    ;(fromCluster.centroids || []).forEach((c) => c.segment?.id !== undefined && fromBySeg.set(c.segment.id, c))
    const toBySeg = new Map<number, Centroid>()
    ;(toCluster.centroids || []).forEach((c) => c.segment?.id !== undefined && toBySeg.set(c.segment.id, c))

    type Pair = { segmentId: number; a: Centroid; b: Centroid; shift: number; sizeDelta: number; how: 'inherited' | 'nearest' }
    const shared: Pair[] = []
    const unmatchedFrom: Centroid[] = []
    const unmatchedTo: Centroid[] = []

    fromBySeg.forEach((a, segId) => {
      const b = toBySeg.get(segId)
      if (b) shared.push({ segmentId: segId, a, b, shift: euclid(a.scaled, b.scaled), sizeDelta: b.size - a.size, how: 'inherited' })
      else unmatchedFrom.push(a)
    })
    toBySeg.forEach((b, segId) => {
      if (!fromBySeg.has(segId)) unmatchedTo.push(b)
    })

    const candidates: { a: Centroid; b: Centroid; d: number }[] = []
    unmatchedFrom.forEach((a) => unmatchedTo.forEach((b) => candidates.push({ a, b, d: euclid(a.scaled, b.scaled) })))
    candidates.sort((x, y) => x.d - y.d)
    const usedA = new Set<number>()
    const usedB = new Set<number>()
    candidates.forEach(({ a, b, d }) => {
      if (usedA.has(a.id) || usedB.has(b.id)) return
      usedA.add(a.id)
      usedB.add(b.id)
      shared.push({ segmentId: b.segment.id, a, b, shift: d, sizeDelta: b.size - a.size, how: 'nearest' })
    })
    const dropped = unmatchedFrom.filter((a) => !usedA.has(a.id))
    const added = unmatchedTo.filter((b) => !usedB.has(b.id))
    shared.sort((x, y) => (x.how === y.how ? y.shift - x.shift : x.how === 'inherited' ? -1 : 1))

    const pick = (c: Centroid) => (space === 'scaled' ? c.scaled : c.source)
    const z = shared.map(({ a, b }) => featureNames.map((_, i) => (pick(b)[i] ?? 0) - (pick(a)[i] ?? 0)))
    const custom = shared.map(({ a, b }) => featureNames.map((_, i) => [pick(a)[i] ?? 0, pick(b)[i] ?? 0]))
    const maxAbs = z.reduce((m, row) => Math.max(m, ...row.map(Math.abs)), 0) || 1

    return { featureNames, shared, dropped, added, z, custom, maxAbs }
  }, [fromCluster, toCluster, space])

  const { plotData, plotLayout } = useMemo(() => {
    if (!diff || !fromCluster || !toCluster || diff.shared.length === 0) return { plotData: [], plotLayout: {} }
    const featureLabels = diff.featureNames.map((fn) => FEATURE_GROUPS[fn]?.label || fn)
    const segLabelsFull = diff.shared.map(({ a, b, how }) => (how === 'inherited' ? segmentLabel(b) : `${segmentLabel(b)} ≈ ${segmentLabel(a)}`))
    const unit = space === 'scaled' ? 'scaled' : 'source units'

    const heatmapColorscale: [number, string][] = [
      [0, '#0284c7'],
      [0.35, '#0c4a6e'],
      [0.47, '#1e293b'],
      [0.5, '#0f172a'],
      [0.53, '#292524'],
      [0.65, '#92400e'],
      [1, '#f59e0b'],
    ]

    if (isCompact) {
      const xKeys = diff.shared.map(({ segmentId }) => `#${segmentId}`)
      const xLabels = segLabelsFull.map((s, i) => `#${diff.shared[i].segmentId} ${shortName(s, 11)}`)
      const zT = diff.featureNames.map((_, fi) => diff.shared.map((__, si) => diff.z[si][fi]))
      const customT = diff.featureNames.map((_, fi) =>
        diff.shared.map((__, si) => [diff.custom[si][fi][0], diff.custom[si][fi][1], segLabelsFull[si]]),
      )
      return {
        plotData: [
          {
            type: 'heatmap',
            x: xKeys,
            y: featureLabels,
            z: zT,
            customdata: customT,
            zmin: -diff.maxAbs,
            zmax: diff.maxAbs,
            zmid: 0,
            colorscale: heatmapColorscale,
            colorbar: {
              orientation: 'h',
              y: -0.24,
              x: 0.5,
              xanchor: 'center',
              len: 0.9,
              thickness: 10,
              title: { text: `Δ (${unit})`, font: { color: '#94a3b8', size: 10 } },
              tickfont: { color: '#94a3b8', size: 9 },
            },
            xgap: 2,
            ygap: 2,
            hovertemplate:
              `<b>%{customdata[2]}</b> · %{y}<br>` +
              `#${fromCluster.id}: %{customdata[0]:.4f}<br>` +
              `#${toCluster.id}: %{customdata[1]:.4f}<br>` +
              `Δ: <b>%{z:+.4f}</b><extra></extra>`,
          },
        ],
        plotLayout: {
          xaxis: {
            type: 'category',
            tickmode: 'array',
            tickvals: xKeys,
            ticktext: xLabels,
            tickangle: -28,
            tickfont: { size: 9 },
            automargin: true,
          },
          yaxis: { automargin: true, tickfont: { size: 10 } },
          margin: { l: 16, r: 10, t: 10, b: 104 },
        },
      }
    }

    return {
      plotData: [
        {
          type: 'heatmap',
          x: featureLabels,
          y: segLabelsFull,
          z: diff.z,
          customdata: diff.custom,
          zmin: -diff.maxAbs,
          zmax: diff.maxAbs,
          zmid: 0,
          colorscale: heatmapColorscale,
          colorbar: {
            title: { text: `Δ (${unit})`, font: { color: '#94a3b8', size: 11 } },
            tickfont: { color: '#94a3b8', size: 10 },
            thickness: 12,
            len: 0.8,
          },
          xgap: 2,
          ygap: 2,
          hovertemplate:
            `<b>%{y}</b> · %{x}<br>` +
            `#${fromCluster.id}: %{customdata[0]:.4f}<br>` +
            `#${toCluster.id}: %{customdata[1]:.4f}<br>` +
            `Δ: <b>%{z:+.4f}</b><extra></extra>`,
        },
      ],
      plotLayout: {
        xaxis: { tickangle: -40, tickfont: { size: 10 }, automargin: true },
        yaxis: { autorange: 'reversed', automargin: true, tickfont: { size: 11 } },
        margin: { l: 60, r: 20, t: 16, b: 100 },
      },
    }
  }, [diff, fromCluster, toCluster, space, isCompact])

  const selectedSideCentroid = (a: Centroid, b: Centroid): Centroid => (toCluster?.id === selected.id ? b : a)
  const inertiaDeltaPct =
    fromCluster && toCluster && fromCluster.inertia && toCluster.inertia !== null
      ? ((toCluster.inertia - fromCluster.inertia) / fromCluster.inertia) * 100
      : null

  return (
    <div className="space-y-4">
      {clusters.length > 1 && (
        <div className="bg-card/70 border border-border rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-2.5">
            {fromCluster && toCluster && (
              <div className="inline-flex items-center gap-1.5">
                <span className="font-mono font-semibold text-foreground">
                  #{fromCluster.id} ({markingLabel(fromCluster.marking)})
                </span>
                <ArrowRight className="w-3.5 h-3.5 text-muted-foreground" />
                <span className="font-mono font-semibold text-foreground">
                  #{toCluster.id} ({markingLabel(toCluster.marking)})
                </span>
                <button
                  type="button"
                  onClick={() => setIsSwapped((s) => !s)}
                  title="Swap comparison direction"
                  aria-label="Swap comparison direction"
                  className="ml-1 inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border border-border bg-background hover:bg-muted text-[11px] text-muted-foreground hover:text-foreground transition-colors"
                >
                  <ArrowLeftRight className="w-3 h-3" />
                  <span>Swap</span>
                </button>
              </div>
            )}

            <label className="flex flex-wrap sm:inline-flex items-center gap-2 min-w-0 max-w-full sm:border-l sm:border-border sm:pl-3 text-muted-foreground">
              <span className="shrink-0">Compare with</span>
              <select
                value={baseId ?? ''}
                onChange={(e) => {
                  setIsSwapped(false)
                  setOverride(e.target.value ? { forId: selected.id, baseId: parseInt(e.target.value, 10) } : null)
                }}
                aria-label="Compare against grouping"
                className={`${INPUT} font-mono min-w-0 max-w-full`}
              >
                <option value="">No comparison (list segments only)</option>
                {clusters
                  .filter((c) => c.id !== selected.id)
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      #{c.id} · {markingLabel(c.marking)} · k={c.segmentCount}
                      {auto?.cluster.id === c.id ? ' (default)' : ''}
                    </option>
                  ))}
              </select>
            </label>

            {!isAuto && auto && (
              <button
                type="button"
                onClick={() => {
                  setIsSwapped(false)
                  setOverride(null)
                }}
                className="text-xs text-muted-foreground hover:text-foreground underline"
              >
                Reset to #{auto.cluster.id}
              </button>
            )}
            {loading && <RefreshCw className="w-3.5 h-3.5 animate-spin text-muted-foreground" />}
          </div>

          <SegmentedControl
            value={space}
            ariaLabel="Feature units"
            options={[
              { value: 'scaled', label: 'Scaled [-3, 3]' },
              { value: 'source', label: 'Source units' },
            ]}
            onChange={setSpace}
          />
        </div>
      )}

      {error && <ErrorBox message={error} />}

      {fromCluster && toCluster && diff ? (
        <>
          <SummaryStrip
            items={[
              { label: 'Segments', value: `${fromCluster.segmentCount} → ${toCluster.segmentCount}` },
              {
                label: 'Inertia',
                value:
                  fromCluster.inertia !== null && toCluster.inertia !== null
                    ? `${fromCluster.inertia.toFixed(0)} → ${toCluster.inertia.toFixed(0)}${
                        inertiaDeltaPct !== null ? ` (${inertiaDeltaPct > 0 ? '+' : ''}${inertiaDeltaPct.toFixed(1)}%)` : ''
                      }`
                    : '—',
              },
              {
                label: 'Match',
                value: `${diff.shared.filter((p) => p.how === 'inherited').length} inherited · ${diff.added.length} new · ${diff.dropped.length} dropped`,
                tone: diff.dropped.length > 0 ? 'warning' : 'neutral',
              },
              ...(fromCluster.vectorVersion !== toCluster.vectorVersion
                ? [{ label: 'Vectors', value: `${fromCluster.vectorVersion} → ${toCluster.vectorVersion}`, tone: 'warning' as const }]
                : []),
            ]}
          />

          {/* Single unified comparison & segment inspection view */}
          <div className="rounded-xl border border-border bg-card/60 overflow-hidden">
            <div className="lg:hidden divide-y divide-border/60">
              {diff.shared.map(({ segmentId, a, b, shift, sizeDelta, how }, row) => {
                const top = diff.featureNames
                  .map((fn, i) => ({ fn, d: diff.z[row][i] }))
                  .sort((x, y) => Math.abs(y.d) - Math.abs(x.d))
                  .slice(0, 2)
                const ownCentroid = selectedSideCentroid(a, b)
                const ownDrift = driftByCentroidId.get(ownCentroid.id) ?? 0
                return (
                  <div
                    key={segmentId}
                    onClick={() => onInspectCentroid(ownCentroid)}
                    className="p-3.5 hover:bg-muted/35 transition-colors cursor-pointer flex flex-col gap-2 text-xs"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-start gap-2 min-w-0">
                        <span className="size-2 rounded-full shrink-0 mt-1.5" style={{ backgroundColor: segmentColor(ownCentroid.segment.id, selectedSegments) }} />
                        <span className="font-semibold text-foreground break-words leading-snug">{segmentLabel(b)}</span>
                        <span className="text-[11px] font-mono text-muted-foreground shrink-0 mt-0.5" title={`Segment ID #${segmentId}`}>
                          #{segmentId}
                        </span>
                      </div>
                      <div className="shrink-0">
                        {how === 'inherited' ? <Badge variant="neutral">Inherited</Badge> : <Badge variant="neutral">Nearest ≈ {segmentLabel(a)}</Badge>}
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-2 rounded-lg bg-background/50 border border-border/50 px-2.5 py-1.5 text-[11px]">
                      <div>
                        <div className="text-muted-foreground">Offers</div>
                        <div className="font-mono tabular-nums text-foreground font-medium">
                          {b.size.toLocaleString('en-US')}{' '}
                          <span className={sizeDelta > 0 ? 'text-emerald-300' : sizeDelta < 0 ? 'text-rose-300' : 'text-muted-foreground'}>
                            ({sizeDelta > 0 ? `+${sizeDelta}` : sizeDelta})
                          </span>
                        </div>
                      </div>
                      <div>
                        <div className="text-muted-foreground">{hasAnchorDrift ? 'Shift / Drift' : 'Centroid shift'}</div>
                        <div className="font-mono tabular-nums">
                          <span className={shift > 0.5 ? 'text-warning font-semibold' : 'text-foreground'}>{shift.toFixed(3)}</span>
                          {hasAnchorDrift && ownDrift > 0.0001 && (
                            <span className="text-muted-foreground ml-1.5">· drift {ownDrift.toFixed(3)}</span>
                          )}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                      <div className="font-mono flex flex-wrap gap-x-2.5 gap-y-0.5 min-w-0">
                        {top.map(({ fn, d }) => (
                          <span key={fn}>
                            {FEATURE_GROUPS[fn]?.label || fn}{' '}
                            <span className={d > 0 ? 'text-emerald-300' : d < 0 ? 'text-sky-300' : 'text-foreground'}>
                              {d > 0 ? '+' : ''}
                              {d.toFixed(2)}
                            </span>
                          </span>
                        ))}
                      </div>
                      <span className="inline-flex items-center gap-0.5 text-foreground font-medium shrink-0">
                        Inspect
                        <ChevronRight className="size-3.5" />
                      </span>
                    </div>
                  </div>
                )
              })}

              {diff.added.map((b) => {
                const canInspect = toCluster.id === selected.id
                return (
                  <div
                    key={`added-${b.segment?.id}`}
                    onClick={() => canInspect && onInspectCentroid(b)}
                    className={`p-3.5 hover:bg-muted/35 transition-colors flex flex-col gap-2 text-xs ${canInspect ? 'cursor-pointer' : ''}`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="size-2 rounded-full shrink-0" style={{ backgroundColor: segmentColor(b.segment.id, selectedSegments) }} />
                        <span className="font-semibold text-foreground truncate">{segmentLabel(b)}</span>
                        <span className="text-[11px] font-mono text-muted-foreground shrink-0">#{b.segment?.id}</span>
                      </div>
                      <Badge variant="neutral">New in #{toCluster.id}</Badge>
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                      <span>
                        <strong className="font-mono tabular-nums text-foreground">{b.size.toLocaleString('en-US')}</strong> offers
                      </span>
                      {canInspect && (
                        <span className="inline-flex items-center gap-0.5 text-foreground font-medium">
                          Inspect
                          <ChevronRight className="size-3.5" />
                        </span>
                      )}
                    </div>
                  </div>
                )
              })}

              {diff.dropped.map((a) => (
                <div key={`dropped-${a.segment?.id}`} className="p-3.5 opacity-80 flex flex-col gap-1.5 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="size-2 rounded-full shrink-0 bg-muted-foreground" />
                      <span className="font-semibold text-foreground truncate">{segmentLabel(a)}</span>
                      <span className="text-[11px] font-mono text-muted-foreground shrink-0">#{a.segment?.id}</span>
                    </div>
                    <Badge variant="warning">Dropped in #{toCluster.id}</Badge>
                  </div>
                  <div className="text-[11px] font-mono tabular-nums text-muted-foreground">
                    {a.size.toLocaleString('en-US')} → 0 offers
                  </div>
                </div>
              ))}
            </div>

            <div className="hidden lg:block overflow-x-auto">
              <table className="min-w-full divide-y divide-border/70 text-left text-xs">
                <thead className="bg-background/60 text-muted-foreground font-medium border-b border-border">
                  <tr>
                    <th className="px-4 py-3">Segment</th>
                    <th className="px-4 py-3 whitespace-nowrap">Match</th>
                    <th className="px-4 py-3 text-right whitespace-nowrap">Offers</th>
                    <th className="px-4 py-3 text-right whitespace-nowrap">{hasAnchorDrift ? 'Shift / Drift' : 'Centroid shift'}</th>
                    <th className="px-4 py-3">Largest feature moves</th>
                    <th className="px-4 py-3 text-right whitespace-nowrap">19 features</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {diff.shared.map(({ segmentId, a, b, shift, sizeDelta, how }, row) => {
                    const top = diff.featureNames
                      .map((fn, i) => ({ fn, d: diff.z[row][i] }))
                      .sort((x, y) => Math.abs(y.d) - Math.abs(x.d))
                      .slice(0, 2)
                    const ownCentroid = selectedSideCentroid(a, b)
                    const ownDrift = driftByCentroidId.get(ownCentroid.id) ?? 0
                    return (
                      <tr
                        key={segmentId}
                        onClick={() => onInspectCentroid(ownCentroid)}
                        className="hover:bg-muted/35 transition-colors cursor-pointer align-middle"
                      >
                        <td className="px-4 py-3 max-w-[22rem]">
                          <div className="flex items-start gap-2">
                            <span className="size-2 rounded-full shrink-0 mt-1.5" style={{ backgroundColor: segmentColor(ownCentroid.segment.id, selectedSegments) }} />
                            <span className="font-semibold text-foreground break-words leading-snug">{segmentLabel(b)}</span>
                            <span className="text-[11px] font-mono text-muted-foreground shrink-0 mt-0.5" title={`Segment ID #${segmentId}`}>
                              #{segmentId}
                            </span>
                          </div>
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          {how === 'inherited' ? (
                            <Badge variant="neutral">Inherited</Badge>
                          ) : (
                            <Badge variant="neutral">Nearest ≈ {segmentLabel(a)}</Badge>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-foreground whitespace-nowrap">
                          {b.size.toLocaleString('en-US')}
                          <span className={`ml-1.5 ${sizeDelta > 0 ? 'text-emerald-300' : sizeDelta < 0 ? 'text-rose-300' : 'text-muted-foreground'}`}>
                            ({sizeDelta > 0 ? `+${sizeDelta}` : sizeDelta})
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums whitespace-nowrap">
                          <span className={shift > 0.5 ? 'text-warning font-semibold' : 'text-foreground'}>{shift.toFixed(3)}</span>
                          {hasAnchorDrift && ownDrift > 0.0001 && (
                            <div className="text-[11px] text-muted-foreground">drift {ownDrift.toFixed(3)}</div>
                          )}
                        </td>
                        <td className="px-4 py-3 font-mono text-[11px] text-muted-foreground">
                          {top.map(({ fn, d }) => (
                            <span key={fn} className="inline-block mr-3 whitespace-nowrap">
                              {FEATURE_GROUPS[fn]?.label || fn}{' '}
                              <span className={d > 0 ? 'text-emerald-300' : d < 0 ? 'text-sky-300' : 'text-foreground'}>
                                {d > 0 ? '+' : ''}
                                {d.toFixed(2)}
                              </span>
                            </span>
                          ))}
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation()
                              onInspectCentroid(ownCentroid)
                            }}
                            className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground font-medium"
                          >
                            <span>Inspect</span>
                            <ChevronRight className="size-3.5" />
                          </button>
                        </td>
                      </tr>
                    )
                  })}

                  {diff.added.map((b) => {
                    const canInspect = toCluster.id === selected.id
                    return (
                      <tr
                        key={`added-${b.segment?.id}`}
                        onClick={() => canInspect && onInspectCentroid(b)}
                        className={`hover:bg-muted/35 transition-colors align-middle ${canInspect ? 'cursor-pointer' : ''}`}
                      >
                        <td className="px-4 py-3 max-w-[18rem]">
                          <div className="flex items-center gap-2">
                            <span className="size-2 rounded-full shrink-0" style={{ backgroundColor: segmentColor(b.segment.id, selectedSegments) }} />
                            <span className="font-semibold text-foreground truncate">{segmentLabel(b)}</span>
                            <span className="text-[11px] font-mono text-muted-foreground shrink-0">#{b.segment?.id}</span>
                          </div>
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <Badge variant="neutral">New in #{toCluster.id}</Badge>
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-foreground whitespace-nowrap">{b.size.toLocaleString('en-US')}</td>
                        <td className="px-4 py-3 text-right text-muted-foreground">—</td>
                        <td className="px-4 py-3 text-muted-foreground">—</td>
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          {canInspect ? (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation()
                                onInspectCentroid(b)
                              }}
                              className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground font-medium"
                            >
                              <span>Inspect</span>
                              <ChevronRight className="size-3.5" />
                            </button>
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </td>
                      </tr>
                    )
                  })}

                  {diff.dropped.map((a) => (
                    <tr key={`dropped-${a.segment?.id}`} className="align-middle opacity-80">
                      <td className="px-4 py-3 max-w-[18rem]">
                        <div className="flex items-center gap-2">
                          <span className="size-2 rounded-full shrink-0 bg-muted-foreground" />
                          <span className="font-semibold text-foreground truncate">{segmentLabel(a)}</span>
                          <span className="text-[11px] font-mono text-muted-foreground shrink-0">#{a.segment?.id}</span>
                        </div>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <Badge variant="warning">Dropped in #{toCluster.id}</Badge>
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-muted-foreground whitespace-nowrap">{a.size.toLocaleString('en-US')} → 0</td>
                      <td className="px-4 py-3 text-right text-muted-foreground">—</td>
                      <td className="px-4 py-3 text-muted-foreground">—</td>
                      <td className="px-4 py-3 text-right text-muted-foreground">—</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {diff.shared.length > 0 && (
            <details className="rounded-xl border border-border bg-card/60 overflow-hidden" open>
              <summary className="px-4 py-3 cursor-pointer text-xs font-semibold text-foreground select-none border-b border-border/60 flex items-center justify-between">
                <span>
                  Feature shift heatmap (#{toCluster.id} − #{fromCluster.id}, {space === 'scaled' ? 'scaled' : 'source units'})
                </span>
                <span className="text-[11px] font-normal text-muted-foreground">Amber = higher in #{toCluster.id} · Blue = lower</span>
              </summary>
              <div className="p-3 bg-background/40">
                <PlotlyChart data={plotData} layout={plotLayout} className={isCompact ? 'w-full h-[480px]' : 'w-full h-[320px]'} />
              </div>
            </details>
          )}
        </>
      ) : (
        /* Standalone segment list when no counterpart exists or comparison is cleared */
        <div className="rounded-xl border border-border bg-card/60 overflow-hidden">
          <div className="md:hidden divide-y divide-border/60">
            {selectedCentroids.map((c, idx) => {
              const drift = centroidDrifts[idx] ?? 0
              return (
                <div
                  key={c.id}
                  onClick={() => onInspectCentroid(c)}
                  className="p-3.5 hover:bg-muted/35 transition-colors cursor-pointer flex flex-col gap-2 text-xs"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="size-2 rounded-full shrink-0" style={{ backgroundColor: segmentColor(c.segment.id, selectedSegments) }} />
                      {selected.marking === 'Promoted' ? (
                        <a
                          href={href(['segments', c.segment.id])}
                          onClick={(e) => e.stopPropagation()}
                          className="font-semibold text-foreground hover:underline truncate"
                        >
                          {segmentLabel(c)}
                        </a>
                      ) : (
                        <span className="font-semibold text-foreground truncate">{segmentLabel(c)}</span>
                      )}
                      <span className="text-[11px] font-mono text-muted-foreground shrink-0">#{c.segment?.id}</span>
                    </div>
                    <Badge variant="neutral">{c.inherited === true ? 'Inherited' : c.inherited === false ? 'New' : '—'}</Badge>
                  </div>
                  <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                    <span>
                      <strong className="font-mono tabular-nums text-foreground">{c.size.toLocaleString('en-US')}</strong> offers
                      {hasAnchorDrift && (
                        <>
                          {' · '}drift{' '}
                          <span className={`font-mono tabular-nums ${drift > 0.5 ? 'text-warning font-semibold' : 'text-foreground'}`}>
                            {drift.toFixed(4)}
                          </span>
                        </>
                      )}
                    </span>
                    <span className="inline-flex items-center gap-0.5 text-foreground font-medium shrink-0">
                      Inspect
                      <ChevronRight className="size-3.5" />
                    </span>
                  </div>
                </div>
              )
            })}
          </div>
          <div className="hidden md:block overflow-x-auto">
            <table className="min-w-full divide-y divide-border/70 text-left text-xs">
              <thead className="bg-background/60 text-muted-foreground font-medium border-b border-border">
                <tr>
                  <th className="px-4 py-3">Segment</th>
                  <th className="px-4 py-3 text-right">Offers</th>
                  <th className="px-4 py-3">Origin</th>
                  {hasAnchorDrift && <th className="px-4 py-3 text-right">Anchor drift</th>}
                  <th className="px-4 py-3 text-right">19 features</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {selectedCentroids.map((c, idx) => {
                  const drift = centroidDrifts[idx] ?? 0
                  return (
                    <tr key={c.id} onClick={() => onInspectCentroid(c)} className="hover:bg-muted/35 transition-colors cursor-pointer align-middle">
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          <span className="size-2 rounded-full shrink-0" style={{ backgroundColor: segmentColor(c.segment.id, selectedSegments) }} />
                          {selected.marking === 'Promoted' ? (
                            <a
                              href={href(['segments', c.segment.id])}
                              onClick={(e) => e.stopPropagation()}
                              className="font-semibold text-foreground hover:underline"
                            >
                              {segmentLabel(c)}
                            </a>
                          ) : (
                            <span className="font-semibold text-foreground">{segmentLabel(c)}</span>
                          )}
                          <span className="text-[11px] font-mono text-muted-foreground">#{c.segment?.id}</span>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-foreground">{c.size.toLocaleString('en-US')}</td>
                      <td className="px-4 py-3">
                        <Badge variant="neutral">{c.inherited === true ? 'Inherited' : c.inherited === false ? 'New' : '—'}</Badge>
                      </td>
                      {hasAnchorDrift && (
                        <td className={`px-4 py-3 text-right font-mono tabular-nums ${drift > 0.5 ? 'text-warning font-semibold' : 'text-muted-foreground'}`}>
                          {drift.toFixed(4)}
                        </td>
                      )}
                      <td className="px-4 py-3 text-right">
                        <Button
                          variant="ghost"
                          onClick={() => onInspectCentroid(c)}
                          className="px-2 py-1"
                        >
                          <span>Inspect</span>
                          <ChevronRight className="size-3.5" />
                        </Button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  )
}
