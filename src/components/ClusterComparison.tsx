import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { ArrowLeftRight, ArrowRight, ChevronRight, HelpCircle, RefreshCw } from 'lucide-react'
import type { Centroid, Cluster } from '../types/clustering'
import { FEATURE_GROUPS } from '../types/clustering'
import { api } from '../api/client'
import { href } from '../router'
import {
  classifyCentroidChange,
  computeSegmentMoves,
  decodeFeatureDelta,
  featureDisplayName,
  type ComparisonSpace,
} from '../utils/clusterComparison'
import { segmentColor } from '../utils/drift'
import { PlotlyChart } from './PlotlyChart'
import { useTheme } from './theme-provider'
import { Badge, Button, ErrorBox, SegmentedControl, SelectField, SummaryStrip } from './ui'
import { Checkbox } from './ui/checkbox'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './ui/table'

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
  const { resolvedTheme } = useTheme()
  const isDark = resolvedTheme === 'dark'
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
  const [space, setSpace] = useState<ComparisonSpace>('source')
  const [chartView, setChartView] = useState<'shifts' | 'heatmap'>('shifts')
  const [hideUnchanged, setHideUnchanged] = useState(true)
  const [selectedShiftSegId, setSelectedShiftSegId] = useState<number | null>(null)
  const [inertiaHover, setInertiaHover] = useState(false)
  const [inertiaPinned, setInertiaPinned] = useState(false)
  const inertiaHelpOpen = inertiaHover || inertiaPinned
  const inertiaHelpRef = useRef<HTMLDivElement>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const onDown = (event: MouseEvent) => {
      if (inertiaHelpRef.current && !inertiaHelpRef.current.contains(event.target as Node)) {
        setInertiaHover(false)
        setInertiaPinned(false)
      }
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setInertiaHover(false)
        setInertiaPinned(false)
      }
    }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [])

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

    const scaledZ = shared.map(({ a, b }) => featureNames.map((_, i) => (b.scaled[i] ?? 0) - (a.scaled[i] ?? 0)))
    const hoverCells = shared.map(({ a, b, how }) =>
      featureNames.map((fn, i) => {
        const fromScaled = a.scaled[i] ?? 0
        const toScaled = b.scaled[i] ?? 0
        const fromSource = a.source[i] ?? 0
        const toSource = b.source[i] ?? 0
        const decoded = decodeFeatureDelta(fn, fromSource, toSource, fromScaled, toScaled)
        const sDelta = toScaled - fromScaled
        const matchNote = how === 'nearest' ? ` (vs ${segmentLabel(a)})` : ''
        if (space === 'scaled') {
          return [
            fromScaled.toFixed(3),
            toScaled.toFixed(3),
            `${sDelta >= 0 ? '+' : ''}${sDelta.toFixed(3)} σ`,
            `${segmentLabel(b)}${matchNote}`,
          ]
        }
        return [decoded.fromText, decoded.toText, decoded.deltaText, `${segmentLabel(b)}${matchNote}`]
      }),
    )
    const maxAbs = scaledZ.reduce((m, row) => Math.max(m, ...row.map(Math.abs)), 0) || 1
    const shifted = shared.filter((p) => computeSegmentMoves(featureNames, p.a, p.b, 0.15).length > 0)

    return { featureNames, shared, dropped, added, scaledZ, hoverCells, maxAbs, shifted }
  }, [fromCluster, toCluster, space])

  const activeShiftedPair = useMemo(() => {
    if (!diff?.shifted.length) return null
    return diff.shifted.find((p) => p.segmentId === selectedShiftSegId) ?? diff.shifted[0]
  }, [diff, selectedShiftSegId])

  const activeMoves = useMemo(() => {
    if (!diff || !activeShiftedPair) return []
    return computeSegmentMoves(diff.featureNames, activeShiftedPair.a, activeShiftedPair.b, 0.15).slice(0, 10)
  }, [diff, activeShiftedPair])

  const keyShiftsChart = useMemo(() => {
    if (!fromCluster || !toCluster || !activeShiftedPair || activeMoves.length === 0) {
      return { data: [], layout: {} }
    }
    const ordered = [...activeMoves].reverse()
    const xVals = ordered.map((m) => m.scaledDelta)
    const yLabels = ordered.map((m) => m.label)
    const barTexts = ordered.map((m) => {
      if (space === 'scaled') return `${m.scaledDelta > 0 ? '+' : ''}${m.scaledDelta.toFixed(2)} σ`
      const q = !isCompact && m.decoded.qualifier ? `  (${m.decoded.qualifier})` : ''
      return `${m.decoded.deltaText}${q}`
    })
    const maxX = Math.max(...xVals.map(Math.abs), 0.5)
    const bound = maxX * (isCompact ? 1.55 : 1.6)

    const hoverTexts = ordered.map((m) => {
      const fromVal = space === 'scaled' ? m.fromScaled.toFixed(2) : m.decoded.fromText
      const toVal = space === 'scaled' ? m.toScaled.toFixed(2) : m.decoded.toText
      const deltaVal = space === 'scaled' ? `${m.scaledDelta > 0 ? '+' : ''}${m.scaledDelta.toFixed(2)} σ` : m.decoded.deltaText
      return `<b>${m.label}</b><br>#${fromCluster.id}: ${fromVal} → #${toCluster.id}: ${toVal}<br>Change: <b>${deltaVal}</b> (${m.scaledDelta > 0 ? '+' : ''}${m.scaledDelta.toFixed(2)} IQR)`
    })

    return {
      data: [
        {
          type: 'bar',
          orientation: 'h',
          x: xVals,
          y: yLabels,
          width: activeMoves.length <= 2 ? 0.38 : 0.58,
          marker: {
            color: xVals.map((v) => (v >= 0 ? (isDark ? '#f59e0b' : '#d97706') : isDark ? '#38bdf8' : '#0284c7')),
            opacity: 0.9,
          },
          text: barTexts,
          textposition: 'outside',
          textfont: { color: isDark ? '#e2e8f0' : '#0f172a', size: isCompact ? 10 : 11 },
          cliponaxis: false,
          hovertext: hoverTexts,
          hovertemplate: '%{hovertext}<extra></extra>',
        },
      ],
      layout: {
        showlegend: false,
        margin: { l: isCompact ? 96 : 165, r: isCompact ? 56 : 120, t: 12, b: 34 },
        xaxis: {
          range: [-bound, bound],
          zeroline: true,
          zerolinecolor: isDark ? '#64748b' : '#94a3b8',
          zerolinewidth: 1.5,
          showgrid: true,
          gridcolor: isDark ? '#1e293b' : '#e2e8f0',
          title: {
            text:
              space === 'source'
                ? isCompact
                  ? 'Relative shift'
                  : `Relative shift vs #${fromCluster.id}`
                : isCompact
                  ? 'Shift (IQR)'
                  : `Relative shift vs #${fromCluster.id} (IQR)`,
            font: { color: isDark ? '#94a3b8' : '#475569', size: 10 },
          },
        },
        yaxis: {
          automargin: true,
          tickfont: { size: isCompact ? 10 : 11, color: isDark ? '#e2e8f0' : '#0f172a' },
        },
      },
    }
  }, [fromCluster, toCluster, activeShiftedPair, activeMoves, space, isCompact, isDark])

  const heatmapChart = useMemo(() => {
    if (!diff || !fromCluster || !toCluster || diff.shared.length === 0) return { data: [], layout: {}, shownRows: 0, shownCols: 0 }

    const rowIndices = diff.shared
      .map((_, r) => r)
      .filter((r) => !hideUnchanged || diff.scaledZ[r].some((v) => Math.abs(v) >= 0.05))
    const colIndices = diff.featureNames
      .map((_, c) => c)
      .filter((c) => !hideUnchanged || rowIndices.some((r) => Math.abs(diff.scaledZ[r][c]) >= 0.05))

    if (rowIndices.length === 0 || colIndices.length === 0) {
      return { data: [], layout: {}, shownRows: 0, shownCols: 0 }
    }

    const featureLabels = colIndices.map((c) => featureDisplayName(diff.featureNames[c]))
    const segNamesConcise = rowIndices.map((r) => shortName(segmentLabel(diff.shared[r].b), isCompact ? 14 : 24))

    const heatmapColorscale: [number, string][] = isDark
      ? [
          [0, '#0284c7'],
          [0.35, '#0c4a6e'],
          [0.47, '#1e293b'],
          [0.5, '#0f172a'],
          [0.53, '#292524'],
          [0.65, '#92400e'],
          [1, '#f59e0b'],
        ]
      : [
          [0, '#0284c7'],
          [0.35, '#7dd3fc'],
          [0.47, '#e2e8f0'],
          [0.5, '#f8fafc'],
          [0.53, '#fef3c7'],
          [0.65, '#fbbf24'],
          [1, '#d97706'],
        ]
    const cbFontColor = isDark ? '#94a3b8' : '#475569'

    if (isCompact) {
      const xKeys = rowIndices.map((r) => `#${diff.shared[r].segmentId}`)
      const zT = colIndices.map((c) => rowIndices.map((r) => diff.scaledZ[r][c]))
      const customT = colIndices.map((c) => rowIndices.map((r) => diff.hoverCells[r][c]))
      return {
        shownRows: rowIndices.length,
        shownCols: colIndices.length,
        data: [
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
              title: { text: 'Δ (IQR)', font: { color: cbFontColor, size: 10 } },
              tickfont: { color: cbFontColor, size: 9 },
            },
            xgap: 2,
            ygap: 2,
            hovertemplate:
              `<b>%{customdata[3]}</b> · %{y}<br>` +
              `#${fromCluster.id}: %{customdata[0]} → #${toCluster.id}: %{customdata[1]}<br>` +
              `Δ: <b>%{customdata[2]}</b><extra></extra>`,
          },
        ],
        layout: {
          xaxis: {
            type: 'category',
            tickmode: 'array',
            tickvals: xKeys,
            ticktext: segNamesConcise,
            tickangle: -28,
            tickfont: { size: 9 },
            automargin: true,
          },
          yaxis: { automargin: true, tickfont: { size: 10 } },
          margin: { l: 16, r: 10, t: 10, b: 104 },
        },
      }
    }

    const zFiltered = rowIndices.map((r) => colIndices.map((c) => diff.scaledZ[r][c]))
    const customFiltered = rowIndices.map((r) => colIndices.map((c) => diff.hoverCells[r][c]))
    return {
      shownRows: rowIndices.length,
      shownCols: colIndices.length,
      data: [
        {
          type: 'heatmap',
          x: featureLabels,
          y: segNamesConcise,
          z: zFiltered,
          customdata: customFiltered,
          zmin: -diff.maxAbs,
          zmax: diff.maxAbs,
          zmid: 0,
          colorscale: heatmapColorscale,
          colorbar: {
            title: { text: 'Δ (IQR)', font: { color: cbFontColor, size: 11 } },
            tickfont: { color: cbFontColor, size: 10 },
            thickness: 12,
            len: 0.8,
          },
          xgap: 2,
          ygap: 2,
          hovertemplate:
            `<b>%{customdata[3]}</b> · %{x}<br>` +
            `#${fromCluster.id}: %{customdata[0]} → #${toCluster.id}: %{customdata[1]}<br>` +
            `Δ: <b>%{customdata[2]}</b><extra></extra>`,
        },
      ],
      layout: {
        xaxis: { tickangle: -35, tickfont: { size: 10 }, automargin: true },
        yaxis: { autorange: 'reversed', automargin: true, tickfont: { size: 11 } },
        margin: { l: 180, r: 20, t: 16, b: 96 },
      },
    }
  }, [diff, fromCluster, toCluster, hideUnchanged, isCompact, isDark])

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
              <SelectField
                value={baseId !== null ? String(baseId) : ''}
                onChange={(val) => {
                  setIsSwapped(false)
                  setOverride(val ? { forId: selected.id, baseId: parseInt(val, 10) } : null)
                }}
                ariaLabel="Compare against grouping"
                className="font-mono min-w-0 max-w-full"
                options={[
                  { value: '', label: 'No comparison (list segments only)' },
                  ...clusters
                    .filter((c) => c.id !== selected.id)
                    .map((c) => ({
                      value: String(c.id),
                      label: `#${c.id} · ${markingLabel(c.marking)} · k=${c.segmentCount}${auto?.cluster.id === c.id ? ' (default)' : ''}`,
                    })),
                ]}
              />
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

          <SegmentedControl<ComparisonSpace>
            value={space}
            ariaLabel="Feature units"
            options={[
              { value: 'source', label: 'Source units' },
              { value: 'scaled', label: 'ML scaled' },
            ]}
            onChange={setSpace}
          />
        </div>
      )}

      {error && <ErrorBox message={error} />}

      {fromCluster && toCluster && diff ? (() => {
        const inheritedCount = diff.shared.filter((p) => p.how === 'inherited').length
        const remappedCount = diff.shared.filter((p) => p.how === 'nearest').length
        const matchSummaryParts = [
          `${inheritedCount} inherited`,
          ...(remappedCount > 0 ? [`${remappedCount} remapped`] : []),
          `${diff.added.length} new`,
          ...(diff.dropped.length > 0 ? [`${diff.dropped.length} dropped`] : []),
        ]

        const renderChangeBadge = (shift: number, drift: number) => {
          const info = classifyCentroidChange(shift, drift)
          const tip = `Centroid shift: ${shift.toFixed(3)}${hasAnchorDrift ? ` · Weekly drift: ${drift.toFixed(3)}` : ''}`
          const pill =
            info.tone === 'warning' ? (
              <span title={tip}>
                <Badge variant="warning">{info.tier}</Badge>
              </span>
            ) : info.tone === 'info' ? (
              <span
                title={tip}
                className="inline-flex items-center rounded-md border border-sky-500/35 bg-sky-500/10 px-2 py-0.5 text-[11px] font-medium text-sky-800 dark:text-sky-200"
              >
                {info.tier}
              </span>
            ) : (
              <span title={tip}>
                <Badge variant="neutral">{info.tier}</Badge>
              </span>
            )

          return (
            <div className="inline-flex flex-col items-start lg:items-end gap-0.5">
              {pill}
              {space === 'scaled' && (
                <span className="font-mono text-[10px] text-muted-foreground tabular-nums">
                  shift {shift.toFixed(3)}
                  {hasAnchorDrift && drift > 0.0001 ? ` · drift ${drift.toFixed(3)}` : ''}
                </span>
              )}
            </div>
          )
        }

        const renderDrivers = (a: Centroid, b: Centroid, shift: number, drift: number) => {
          const moves = computeSegmentMoves(diff.featureNames, a, b, 0.15)
          if (shift <= 0.05 || moves.length === 0) {
            return (
              <span className="text-muted-foreground">
                {drift >= 0.05 ? 'Minor weekly drift' : 'No material change'}
              </span>
            )
          }
          return (
            <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[11px]">
              {moves.slice(0, 2).map((m) => {
                const isUp = m.scaledDelta > 0
                const val =
                  space === 'source'
                    ? m.decoded.deltaText
                    : `${m.scaledDelta > 0 ? '+' : ''}${m.scaledDelta.toFixed(2)} σ`
                return (
                  <span key={m.fn} className="inline-flex items-center gap-1 whitespace-nowrap text-muted-foreground">
                    <span>{m.label}</span>
                    <span className={isUp ? 'text-amber-700 dark:text-amber-300 font-medium' : 'text-sky-700 dark:text-sky-300 font-medium'}>
                      {isUp ? '↑' : '↓'} {val}
                    </span>
                  </span>
                )
              })}
            </div>
          )
        }

        return (
        <>
          <SummaryStrip
            items={[
              { label: 'Segments', value: `${fromCluster.segmentCount} → ${toCluster.segmentCount}` },
              {
                label: 'Tightness (Inertia)',
                value: (
                  <span className="inline-flex items-center gap-1.5 relative" ref={inertiaHelpRef}>
                    <span>
                      {fromCluster.inertia !== null && toCluster.inertia !== null
                        ? `${fromCluster.inertia.toFixed(0)} → ${toCluster.inertia.toFixed(0)}${
                            inertiaDeltaPct !== null ? ` (${inertiaDeltaPct > 0 ? '+' : ''}${inertiaDeltaPct.toFixed(1)}%)` : ''
                          }`
                        : '—'}
                    </span>
                    <button
                      type="button"
                      onClick={() => setInertiaPinned((p) => !p)}
                      onMouseEnter={() => setInertiaHover(true)}
                      onMouseLeave={() => setInertiaHover(false)}
                      aria-label="About tightness and inertia"
                      aria-expanded={inertiaHelpOpen}
                      className="inline-flex items-center justify-center rounded-full text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary"
                    >
                      <HelpCircle className="size-3.5" />
                    </button>
                    {inertiaHelpOpen && (
                      <div
                        role="tooltip"
                        className="absolute left-0 sm:left-1/2 sm:-translate-x-1/2 top-full mt-1.5 z-30 w-64 rounded-lg border border-border bg-card px-3 py-2 text-[11px] font-sans font-normal leading-relaxed text-foreground shadow-xl"
                      >
                        Sum of squared distances from offers to centroids — lower means tighter, more cohesive clusters.
                      </div>
                    )}
                  </span>
                ),
              },
              {
                label: 'Match',
                value: matchSummaryParts.join(' · '),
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
              {diff.shared.map(({ segmentId, a, b, shift, sizeDelta, how }) => {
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
                        {renderChangeBadge(shift, ownDrift)}
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-2 rounded-lg bg-background/50 border border-border/50 px-2.5 py-1.5 text-[11px]">
                      <div>
                        <div className="text-muted-foreground">Match</div>
                        <div className="text-foreground font-medium truncate">
                          {how === 'inherited' ? 'Inherited' : `Remapped (vs ${shortName(segmentLabel(a), 16)})`}
                        </div>
                      </div>
                      <div>
                        <div className="text-muted-foreground">Offers</div>
                        <div className="font-mono tabular-nums text-foreground font-medium">
                          {b.size.toLocaleString('en-US')}{' '}
                          <span className={sizeDelta > 0 ? 'text-emerald-700 dark:text-emerald-300' : sizeDelta < 0 ? 'text-rose-700 dark:text-rose-300' : 'text-muted-foreground'}>
                            ({sizeDelta > 0 ? `+${sizeDelta}` : sizeDelta})
                          </span>
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                      <div className="min-w-0 flex-1">{renderDrivers(a, b, shift, ownDrift)}</div>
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
                      <Badge variant="neutral">New</Badge>
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                      <span>
                        <strong className="font-mono tabular-nums text-foreground">{b.size.toLocaleString('en-US')}</strong> offers · No baseline in #{fromCluster.id}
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
                    <Badge variant="warning">Dropped</Badge>
                  </div>
                  <div className="text-[11px] font-mono tabular-nums text-muted-foreground">
                    {a.size.toLocaleString('en-US')} → 0 offers · No equivalent in #{toCluster.id}
                  </div>
                </div>
              ))}
            </div>

            <div className="hidden lg:block">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="px-4 py-3">Segment</TableHead>
                    <TableHead className="px-4 py-3 whitespace-nowrap">Match</TableHead>
                    <TableHead className="px-4 py-3 text-right whitespace-nowrap">Offers</TableHead>
                    <TableHead className="px-4 py-3 text-right whitespace-nowrap">Change</TableHead>
                    <TableHead className="px-4 py-3">Key drivers</TableHead>
                    <TableHead className="px-4 py-3 text-right whitespace-nowrap">19 features</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {diff.shared.map(({ segmentId, a, b, shift, sizeDelta, how }) => {
                    const ownCentroid = selectedSideCentroid(a, b)
                    const ownDrift = driftByCentroidId.get(ownCentroid.id) ?? 0
                    return (
                      <TableRow
                        key={segmentId}
                        onClick={() => onInspectCentroid(ownCentroid)}
                        className="cursor-pointer align-middle"
                      >
                        <TableCell className="px-4 py-3 max-w-[20rem]">
                          <div className="flex items-start gap-2">
                            <span className="size-2 rounded-full shrink-0 mt-1.5" style={{ backgroundColor: segmentColor(ownCentroid.segment.id, selectedSegments) }} />
                            <span className="font-semibold text-foreground break-words leading-snug">{segmentLabel(b)}</span>
                            <span className="text-[11px] font-mono text-muted-foreground shrink-0 mt-0.5" title={`Segment ID #${segmentId}`}>
                              #{segmentId}
                            </span>
                          </div>
                        </TableCell>
                        <TableCell className="px-4 py-3 whitespace-nowrap">
                          {how === 'inherited' ? (
                            <Badge variant="neutral">Inherited</Badge>
                          ) : (
                            <div className="flex flex-col items-start gap-0.5">
                              <Badge variant="neutral">Remapped</Badge>
                              <span className="text-[11px] text-muted-foreground truncate max-w-[13rem]" title={`Matched to ${segmentLabel(a)}`}>
                                vs {segmentLabel(a)}
                              </span>
                            </div>
                          )}
                        </TableCell>
                        <TableCell className="px-4 py-3 text-right font-mono tabular-nums text-foreground whitespace-nowrap">
                          {b.size.toLocaleString('en-US')}
                          <span className={`ml-1.5 ${sizeDelta > 0 ? 'text-emerald-700 dark:text-emerald-300' : sizeDelta < 0 ? 'text-rose-700 dark:text-rose-300' : 'text-muted-foreground'}`}>
                            ({sizeDelta > 0 ? `+${sizeDelta}` : sizeDelta})
                          </span>
                        </TableCell>
                        <TableCell className="px-4 py-3 text-right whitespace-nowrap">
                          {renderChangeBadge(shift, ownDrift)}
                        </TableCell>
                        <TableCell className="px-4 py-3">
                          {renderDrivers(a, b, shift, ownDrift)}
                        </TableCell>
                        <TableCell className="px-4 py-3 text-right whitespace-nowrap">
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
                        </TableCell>
                      </TableRow>
                    )
                  })}

                  {diff.added.map((b) => {
                    const canInspect = toCluster.id === selected.id
                    return (
                      <TableRow
                        key={`added-${b.segment?.id}`}
                        onClick={() => canInspect && onInspectCentroid(b)}
                        className={`align-middle ${canInspect ? 'cursor-pointer' : 'hover:bg-transparent'}`}
                      >
                        <TableCell className="px-4 py-3 max-w-[20rem]">
                          <div className="flex items-center gap-2">
                            <span className="size-2 rounded-full shrink-0" style={{ backgroundColor: segmentColor(b.segment.id, selectedSegments) }} />
                            <span className="font-semibold text-foreground truncate">{segmentLabel(b)}</span>
                            <span className="text-[11px] font-mono text-muted-foreground shrink-0">#{b.segment?.id}</span>
                          </div>
                        </TableCell>
                        <TableCell className="px-4 py-3 whitespace-nowrap">
                          <Badge variant="neutral">New in #{toCluster.id}</Badge>
                        </TableCell>
                        <TableCell className="px-4 py-3 text-right font-mono tabular-nums text-foreground whitespace-nowrap">{b.size.toLocaleString('en-US')}</TableCell>
                        <TableCell className="px-4 py-3 text-right whitespace-nowrap">
                          <Badge variant="neutral">New</Badge>
                        </TableCell>
                        <TableCell className="px-4 py-3 text-muted-foreground">No baseline in #{fromCluster.id}</TableCell>
                        <TableCell className="px-4 py-3 text-right whitespace-nowrap">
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
                        </TableCell>
                      </TableRow>
                    )
                  })}

                  {diff.dropped.map((a) => (
                    <TableRow key={`dropped-${a.segment?.id}`} className="align-middle opacity-80 hover:bg-transparent">
                      <TableCell className="px-4 py-3 max-w-[20rem]">
                        <div className="flex items-center gap-2">
                          <span className="size-2 rounded-full shrink-0 bg-muted-foreground" />
                          <span className="font-semibold text-foreground truncate">{segmentLabel(a)}</span>
                          <span className="text-[11px] font-mono text-muted-foreground shrink-0">#{a.segment?.id}</span>
                        </div>
                      </TableCell>
                      <TableCell className="px-4 py-3 whitespace-nowrap">
                        <Badge variant="warning">Dropped in #{toCluster.id}</Badge>
                      </TableCell>
                      <TableCell className="px-4 py-3 text-right font-mono tabular-nums text-muted-foreground whitespace-nowrap">{a.size.toLocaleString('en-US')} → 0</TableCell>
                      <TableCell className="px-4 py-3 text-right whitespace-nowrap">
                        <Badge variant="warning">Dropped</Badge>
                      </TableCell>
                      <TableCell className="px-4 py-3 text-muted-foreground">No equivalent in #{toCluster.id}</TableCell>
                      <TableCell className="px-4 py-3 text-right text-muted-foreground">—</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </div>

          {diff.shared.length > 0 && (
            <section className="rounded-xl border border-border bg-card/60 overflow-hidden" aria-label="Feature shifts comparison">
              <div className="px-4 py-3 border-b border-border/60 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-col gap-0.5">
                  <h3 className="text-xs font-semibold text-foreground">
                    What changed in #{toCluster.id} vs #{fromCluster.id}
                  </h3>
                  <p className="text-[11px] text-muted-foreground">
                    {chartView === 'shifts'
                      ? space === 'source'
                        ? 'Features with notable movement, ranked by impact'
                        : 'Features with notable movement (|Δ| ≥ 0.15 IQR), ranked by impact'
                      : 'Amber = higher in new grouping · Sky = lower'}
                  </p>
                </div>
                <SegmentedControl<'shifts' | 'heatmap'>
                  value={chartView}
                  ariaLabel="Comparison chart mode"
                  options={[
                    { value: 'shifts', label: 'Key shifts' },
                    { value: 'heatmap', label: 'Full heatmap' },
                  ]}
                  onChange={setChartView}
                />
              </div>

              {chartView === 'shifts' ? (
                diff.shifted.length > 0 && activeShiftedPair ? (
                  <div className="p-3 sm:p-4 bg-background/40 space-y-3">
                    <div className="flex flex-wrap items-center gap-1.5 text-xs">
                      <span className="text-muted-foreground mr-1">Viewing:</span>
                      {diff.shifted.map((pair) => {
                        const isActive = pair.segmentId === activeShiftedPair.segmentId
                        const color = segmentColor(pair.b.segment.id, selectedSegments)
                        const oldHint = pair.how === 'nearest' ? ` (vs ${shortName(segmentLabel(pair.a), 22)})` : ''
                        return (
                          <button
                            key={pair.segmentId}
                            type="button"
                            onClick={() => setSelectedShiftSegId(pair.segmentId)}
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-[11px] transition-colors ${
                              isActive
                                ? 'border-primary/60 bg-primary/15 text-foreground font-medium'
                                : 'border-border/80 bg-card/70 text-muted-foreground hover:text-foreground hover:bg-muted/50'
                            }`}
                          >
                            <span className="size-2 rounded-full shrink-0" style={{ backgroundColor: color }} aria-hidden="true" />
                            <span className="truncate max-w-[16rem] sm:max-w-[24rem]">{segmentLabel(pair.b)}</span>
                            {oldHint && <span className="text-muted-foreground hidden sm:inline">{oldHint}</span>}
                          </button>
                        )
                      })}
                    </div>

                    {activeMoves.length > 0 ? (
                      <div style={{ height: Math.max(108, activeMoves.length * 34 + 62) }} className="w-full">
                        <PlotlyChart
                          data={keyShiftsChart.data}
                          layout={keyShiftsChart.layout}
                          className="w-full h-full"
                        />
                      </div>
                    ) : (
                      <div className="py-10 text-center text-xs text-muted-foreground">
                        {space === 'source'
                          ? 'No individual feature shifted materially for this segment.'
                          : 'No individual feature shifted by ≥ 0.15 IQR for this segment.'}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="p-8 text-center flex flex-col items-center gap-3 text-xs text-muted-foreground">
                    <p>
                      {space === 'source'
                        ? `No material feature shifts between #${fromCluster.id} and #${toCluster.id}.`
                        : `No material feature shifts (|Δ| ≥ 0.15 IQR) between #${fromCluster.id} and #${toCluster.id}.`}
                    </p>
                    <Button variant="outline" onClick={() => setChartView('heatmap')}>
                      Open full heatmap
                    </Button>
                  </div>
                )
              ) : (
                <div className="p-3 bg-background/40 space-y-2">
                  <div className="px-1 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                    <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                      <Checkbox
                        checked={hideUnchanged}
                        onCheckedChange={(checked) => setHideUnchanged(checked === true)}
                      />
                      <span>Hide unchanged rows &amp; features</span>
                    </label>
                    <span className="text-[11px]">
                      Showing {heatmapChart.shownRows} of {diff.shared.length} segments · {heatmapChart.shownCols} of {diff.featureNames.length} features
                    </span>
                  </div>
                  {heatmapChart.shownRows > 0 && heatmapChart.shownCols > 0 ? (
                    <PlotlyChart
                      data={heatmapChart.data}
                      layout={heatmapChart.layout}
                      className={isCompact ? 'w-full h-[460px]' : 'w-full h-[320px]'}
                    />
                  ) : (
                    <div className="py-10 text-center flex flex-col items-center gap-2.5 text-xs text-muted-foreground">
                      <p>All segments and features changed by less than 0.05 IQR.</p>
                      <Button variant="outline" onClick={() => setHideUnchanged(false)}>
                        Show all features
                      </Button>
                    </div>
                  )}
                </div>
              )}
            </section>
          )}
        </>
        )
      })() : (
        /* Standalone segment list when no counterpart exists or comparison is cleared */
        <div className="rounded-xl border border-border bg-card/60 overflow-hidden">
          <div className="md:hidden divide-y divide-border/60">
            {selectedCentroids.map((c, idx) => {
              const drift = centroidDrifts[idx] ?? 0
              return (
                <div
                  key={c.id}
                  onClick={() => onInspectCentroid(c)}
                  className="group p-3.5 hover:bg-muted/50 transition-colors cursor-pointer flex flex-col gap-2 text-xs"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="size-2 rounded-full shrink-0" style={{ backgroundColor: segmentColor(c.segment.id, selectedSegments) }} />
                      {selected.marking === 'Promoted' ? (
                        <a
                          href={href(['segments', c.segment.id])}
                          onClick={(e) => e.stopPropagation()}
                          className="font-semibold text-foreground truncate"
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
                      <ChevronRight className="size-3.5 text-muted-foreground group-hover:text-foreground group-hover:translate-x-0.5 transition-all" />
                    </span>
                  </div>
                </div>
              )
            })}
          </div>
          <div className="hidden md:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="px-4 py-3">Segment</TableHead>
                  <TableHead className="px-4 py-3 text-right">Offers</TableHead>
                  <TableHead className="px-4 py-3">Origin</TableHead>
                  {hasAnchorDrift && <TableHead className="px-4 py-3 text-right">Anchor drift</TableHead>}
                  <TableHead className="px-4 py-3 text-right">19 features</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {selectedCentroids.map((c, idx) => {
                  const drift = centroidDrifts[idx] ?? 0
                  return (
                    <TableRow key={c.id} onClick={() => onInspectCentroid(c)} className="cursor-pointer align-middle">
                      <TableCell className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          <span className="size-2 rounded-full shrink-0" style={{ backgroundColor: segmentColor(c.segment.id, selectedSegments) }} />
                          {selected.marking === 'Promoted' ? (
                            <a
                              href={href(['segments', c.segment.id])}
                              onClick={(e) => e.stopPropagation()}
                              className="font-semibold text-foreground"
                            >
                              {segmentLabel(c)}
                            </a>
                          ) : (
                            <span className="font-semibold text-foreground">{segmentLabel(c)}</span>
                          )}
                          <span className="text-[11px] font-mono text-muted-foreground">#{c.segment?.id}</span>
                        </div>
                      </TableCell>
                      <TableCell className="px-4 py-3 text-right font-mono tabular-nums text-foreground">{c.size.toLocaleString('en-US')}</TableCell>
                      <TableCell className="px-4 py-3">
                        <Badge variant="neutral">{c.inherited === true ? 'Inherited' : c.inherited === false ? 'New' : '—'}</Badge>
                      </TableCell>
                      {hasAnchorDrift && (
                        <TableCell className={`px-4 py-3 text-right font-mono tabular-nums ${drift > 0.5 ? 'text-warning font-semibold' : 'text-muted-foreground'}`}>
                          {drift.toFixed(4)}
                        </TableCell>
                      )}
                      <TableCell className="px-4 py-3 text-right">
                        <Button
                          variant="ghost"
                          onClick={() => onInspectCentroid(c)}
                          className="px-2 py-1"
                        >
                          <span>Inspect</span>
                          <ChevronRight className="size-3.5" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          </div>
        </div>
      )}
    </div>
  )
}
