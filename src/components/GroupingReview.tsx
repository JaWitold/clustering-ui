import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { AlertCircle, Archive, Check, HelpCircle, MoreHorizontal, RefreshCw, SlidersHorizontal, Sparkles, X } from 'lucide-react'
import type { Centroid, Cluster, FeatureVectorRow } from '../types/clustering'
import { FEATURE_GROUPS } from '../types/clustering'
import { api, ApiError } from '../api/client'
import { href, navigate, useRoute } from '../router'
import { errorMessage, featureLabel, segmentColor } from '../utils/drift'
import { shortUuid, TRAITS, typicalDeltaBadge, type TypicalDeltaInfo } from '../utils/featureFormat'
import { computePCA, getComponentDetails } from '../utils/pca'
import { computeTSNE } from '../utils/tsne'
import { detectCentroidCollisions, extractScalerScales, hexToRgba, nearestCentroidForVector, sampleItemsUniformly, scaleFeatureVector } from '../utils/vectorProjection'
import { computeVoronoiCells } from '../utils/voronoi'
import { ClusterComparison } from './ClusterComparison'
import { PlotlyChart } from './PlotlyChart'
import { useTheme } from './theme-provider'
import { Badge, Button, ErrorBox, INPUT, PageHeader, SegmentedControl, UnderlineTabs } from './ui'

type ReviewTab = 'compare' | 'map'
type VizMode = 'pca' | 'tsne' | 'scatter'
type ClusterFocus = 'local' | 'balanced' | 'global'
const FOCUS_PERPLEXITY: Record<ClusterFocus, 15 | 30 | 50> = {
  local: 15,
  balanced: 30,
  global: 50,
}
const MAX_OFFER_SAMPLE = 300
const MIN_TSNE_OFFERS = 15

interface SampledOfferVector {
  offerId: string
  productName: string
  scaled: number[]
  sourceVals: number[]
  centroidIdx: number
  segmentId: number
  distance: number
}

const shortLabel = (text: string, max = 20) => (text.length > max ? `${text.slice(0, max - 1)}…` : text)
const vsTypicalClass = (info: TypicalDeltaInfo): string => {
  if (info.direction === 'up') {
    return info.emphasis === 'strong' ? 'text-amber-700 dark:text-amber-300 font-semibold' : 'text-amber-700/85 dark:text-amber-300/85 font-medium'
  }
  if (info.direction === 'down') {
    return info.emphasis === 'strong' ? 'text-sky-700 dark:text-sky-300 font-semibold' : 'text-sky-700/85 dark:text-sky-300/85 font-medium'
  }
  return 'text-muted-foreground font-normal'
}
const signedIqrClass = (val: number, strongThreshold: number): string => {
  if (!Number.isFinite(val) || Math.abs(val) < strongThreshold) return 'text-muted-foreground'
  return val > 0 ? 'text-amber-700 dark:text-amber-300 font-semibold' : 'text-sky-700 dark:text-sky-300 font-semibold'
}
const subscribeCompact = (cb: () => void) => {
  const mql = window.matchMedia('(max-width: 639px)')
  mql.addEventListener('change', cb)
  return () => mql.removeEventListener('change', cb)
}
const getCompactSnapshot = () => window.matchMedia('(max-width: 639px)').matches

/** Review one grouping: unified comparison & segment inspection, 2D centroid map, and Promote to live / Retire lifecycle actions. */
export const GroupingReview: React.FC<{ groupingId: number }> = ({ groupingId }) => {
  const isCompact = useSyncExternalStore(subscribeCompact, getCompactSnapshot, () => false)
  const { resolvedTheme } = useTheme()
  const { query } = useRoute()
  const activeTab: ReviewTab = query.tab === 'map' ? 'map' : 'compare'

  const [clusters, setClusters] = useState<Cluster[]>([])
  const [selected, setSelected] = useState<Cluster | null | undefined>()
  const [loading, setLoading] = useState(true)
  const [actionBusy, setActionBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)

  const vizMode: VizMode = query.mode === 'tsne' || query.mode === 'scatter' ? query.mode : 'pca'
  const showVoronoi = query.voronoi === '1' ? true : query.voronoi === '0' ? false : vizMode === 'tsne'
  const showOfferDots = vizMode === 'tsne' ? true : query.offers === '1'
  const clusterFocus: ClusterFocus = query.perplexity === '15' ? 'local' : query.perplexity === '50' ? 'global' : 'balanced'
  const tsnePerplexity = FOCUS_PERPLEXITY[clusterFocus]

  const [focusHelpHover, setFocusHelpHover] = useState(false)
  const [focusHelpPinned, setFocusHelpPinned] = useState(false)
  const focusHelpOpen = focusHelpHover || focusHelpPinned
  const focusHelpRef = useRef<HTMLDivElement>(null)
  const [xAxisFeature, setXAxisFeature] = useState('priceLevel')
  const [yAxisFeature, setYAxisFeature] = useState('gapToBest')
  const [useSourceUnits, setUseSourceUnits] = useState(false)
  const [showDriftVectors, setShowDriftVectors] = useState(true)
  const [scaleBubbleSize, setScaleBubbleSize] = useState(true)
  const [inspectedCentroid, setInspectedCentroid] = useState<Centroid | null>(null)
  const [inspectorSort, setInspectorSort] = useState<'impact' | 'group'>('impact')
  const [inspectorShowMlScaled, setInspectorShowMlScaled] = useState(false)

  const [vectorReloadNonce, setVectorReloadNonce] = useState(0)
  const [vectorsState, setVectorsState] = useState<{
    loadedKey: string | null
    loading: boolean
    error: string | null
    day: string | null
    totalCount: number
    rows: FeatureVectorRow[]
  }>({
    loadedKey: null,
    loading: false,
    error: null,
    day: null,
    totalCount: 0,
    rows: [],
  })

  const patchMapQuery = useCallback(
    (patch: Record<string, string | undefined>) => {
      const next: Record<string, string | undefined> = { ...query, tab: 'map', ...patch }
      if (next.mode === 'pca') delete next.mode
      navigate(href(['system', 'groupings', groupingId], next), true)
    },
    [groupingId, query],
  )

  useEffect(() => {
    const onDown = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) setMenuOpen(false)
      if (focusHelpRef.current && !focusHelpRef.current.contains(event.target as Node)) {
        setFocusHelpHover(false)
        setFocusHelpPinned(false)
      }
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMenuOpen(false)
        setFocusHelpHover(false)
        setFocusHelpPinned(false)
        setInspectedCentroid(null)
      }
    }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [])

  const load = useCallback(async () => {
    const [list, detail] = await Promise.all([api.listClusters({ 'per-page': 100 }), api.getCluster(groupingId)])
    setClusters(list)
    setSelected(detail)
  }, [groupingId])

  useEffect(() => {
    let stale = false
    Promise.resolve()
      .then(() => {
        if (!stale) {
          setLoading(true)
          setError(null)
        }
        return load()
      })
      .catch((err) => {
        if (stale) return
        setError(errorMessage(err))
        setSelected(null)
      })
      .finally(() => !stale && setLoading(false))
    return () => {
      stale = true
    }
  }, [load])

  const liveCluster = clusters.find((c) => c.marking === 'Promoted' && c.id !== groupingId)

  const makeLive = async () => {
    if (!selected) return
    const consequence = liveCluster
      ? `Promote grouping #${selected.id} to live? This will retire current live grouping #${liveCluster.id} and switch offer assignments to #${selected.id}.`
      : `Promote grouping #${selected.id} to live? Offer assignments will use this grouping.`
    if (!window.confirm(consequence)) return
    setActionBusy(true)
    setError(null)
    setNotice(null)
    try {
      if (liveCluster) await api.transitionCluster(liveCluster.id, 'Retire')
      await api.transitionCluster(selected.id, 'Promote')
      await load()
      setNotice(`Grouping #${selected.id} is now live.`)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setActionBusy(false)
    }
  }

  const retire = async () => {
    if (!selected) return
    setMenuOpen(false)
    const consequence =
      selected.marking === 'Promoted'
        ? `Retire live grouping #${selected.id}? No grouping will be live until you promote another one.`
        : `Retire draft grouping #${selected.id}?`
    if (!window.confirm(consequence)) return
    setActionBusy(true)
    setError(null)
    setNotice(null)
    try {
      await api.transitionCluster(selected.id, 'Retire')
      await load()
      setNotice(`Grouping #${selected.id} retired.`)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setActionBusy(false)
    }
  }

  const featureNames = useMemo(
    () => (selected?.featureNames?.length ? selected.featureNames : Object.keys(FEATURE_GROUPS)),
    [selected],
  )
  const featureIndices = useMemo(() => Object.fromEntries(featureNames.map((n, i) => [n, i])), [featureNames])
  const centroids = useMemo(() => selected?.centroids ?? [], [selected])
  const segmentList = useMemo(() => centroids.map((c) => c.segment), [centroids])

  const centroidDrifts = useMemo(
    () =>
      centroids.map((c) => {
        let sumSq = 0
        for (let i = 0; i < c.scaled.length; i++) {
          const diff = (c.scaled[i] ?? 0) - (c.anchor[i] ?? 0)
          sumSq += diff * diff
        }
        return Math.sqrt(sumSq)
      }),
    [centroids],
  )
  const hasAnchorDrift = centroidDrifts.some((d) => d > 0.0001)

  const vectorRequestKey = selected ? `${selected.id}:${selected.vectorVersion}:${vectorReloadNonce}` : null
  const needOfferVectors = activeTab === 'map' && !!selected && (vizMode === 'tsne' || showOfferDots)

  useEffect(() => {
    if (!needOfferVectors || !selected || !vectorRequestKey) return
    if (vectorsState.loadedKey === vectorRequestKey) return

    let stale = false
    Promise.resolve()
      .then(async () => {
        if (!stale) {
          setVectorsState((prev) => ({
            ...prev,
            loading: true,
            error: null,
          }))
        }

        let vectorDay = selected.createdAt.slice(0, 10)
        if (selected.trainingRun?.id) {
          try {
            const run = await api.getRun(selected.trainingRun.id)
            if (run?.day) vectorDay = run.day
          } catch {
            // Fall back to grouping creation day if training run lookup fails
          }
        }

        const fetchPage = async (versionName: string, page: number) =>
          api.listVectors(versionName, { day: vectorDay, 'per-page': 100, page })

        let versionUsed = selected.vectorVersion
        let firstPage: { vectors: FeatureVectorRow[]; totalCount?: number; totalPages?: number }
        try {
          firstPage = await fetchPage(versionUsed, 0)
        } catch (err) {
          if (err instanceof ApiError && err.status === 404) {
            const versions = await api.listVectorVersions()
            const fallback =
              versions.find((v) => v.name === 'v1') ??
              versions.find((v) => v.marking === 'Promoted') ??
              versions[0]
            if (!fallback) throw err
            versionUsed = fallback.name
            firstPage = await fetchPage(versionUsed, 0)
          } else {
            throw err
          }
        }

        let allRows = [...firstPage.vectors]
        const totalPages = firstPage.totalPages ?? 1
        if (totalPages > 1) {
          const extraPages =
            totalPages <= 3
              ? Array.from({ length: totalPages - 1 }, (_, i) => i + 1)
              : [Math.floor((totalPages - 1) / 2), totalPages - 1]
          const extraResults = await Promise.all(extraPages.map((p) => fetchPage(versionUsed, p)))
          for (const pageRes of extraResults) allRows = allRows.concat(pageRes.vectors)
        }

        if (stale) return
        const sampled = sampleItemsUniformly(allRows, MAX_OFFER_SAMPLE)
        setVectorsState({
          loadedKey: vectorRequestKey,
          loading: false,
          error: null,
          day: vectorDay,
          totalCount: firstPage.totalCount ?? allRows.length,
          rows: sampled,
        })
      })
      .catch((err) => {
        if (stale) return
        setVectorsState((prev) => ({
          ...prev,
          loading: false,
          error: errorMessage(err),
        }))
      })

    return () => {
      stale = true
    }
  }, [needOfferVectors, selected, vectorRequestKey, vectorsState.loadedKey])

  const scalerScales = useMemo(() => extractScalerScales(selected), [selected])

  const sampledOffers = useMemo<SampledOfferVector[]>(() => {
    if (!vectorsState.rows.length || !centroids.length) return []
    return vectorsState.rows.map((row) => {
      const scaled = scaleFeatureVector(row.features, featureNames, scalerScales)
      const sourceVals = featureNames.map((fn) => row.features[fn] ?? 0)
      const nearest = nearestCentroidForVector(scaled, centroids)
      return {
        offerId: row.offerId,
        productName: row.productName || shortUuid(row.offerId),
        scaled,
        sourceVals,
        centroidIdx: nearest?.index ?? 0,
        segmentId: nearest?.centroid.segment.id ?? 0,
        distance: nearest?.distance ?? row.distance ?? 0,
      }
    })
  }, [vectorsState.rows, centroids, featureNames, scalerScales])

  const pcaResult = useMemo(() => {
    if (activeTab !== 'map' || vizMode !== 'pca' || centroids.length < 2) return null
    return computePCA(centroids.map((c) => c.scaled))
  }, [activeTab, vizMode, centroids])

  const tsneResult = useMemo(() => {
    if (activeTab !== 'map' || vizMode !== 'tsne' || centroids.length === 0 || sampledOffers.length < MIN_TSNE_OFFERS) {
      return null
    }
    const vectors = [...centroids.map((c) => c.scaled), ...sampledOffers.map((o) => o.scaled)]
    return computeTSNE(vectors, { perplexity: tsnePerplexity, iterations: 300, seed: 42 })
  }, [activeTab, vizMode, centroids, sampledOffers, tsnePerplexity])

  const pc1Details = useMemo(
    () => (pcaResult ? getComponentDetails(pcaResult.pc1Coefficients, pcaResult.explainedVarianceRatio[0] || 0, 1, featureNames, FEATURE_GROUPS) : null),
    [pcaResult, featureNames],
  )
  const pc2Details = useMemo(
    () => (pcaResult ? getComponentDetails(pcaResult.pc2Coefficients, pcaResult.explainedVarianceRatio[1] || 0, 2, featureNames, FEATURE_GROUPS) : null),
    [pcaResult, featureNames],
  )

  const { plotData, plotLayout, showLegendBelow } = useMemo(() => {
    if (activeTab !== 'map' || centroids.length === 0) return { plotData: [], plotLayout: {}, showLegendBelow: false }

    let centroidCoords: [number, number][] = []
    let anchorCoords: [number, number][] | null = null
    let offerCoords: [number, number][] = []
    let xTitle = ''
    let yTitle = ''
    let xHoverLabel = 'X'
    let yHoverLabel = 'Y'
    let minPadX = 0.6
    let minPadY = 0.5

    if (vizMode === 'scatter') {
      const xIdx = featureIndices[xAxisFeature] ?? 0
      const yIdx = featureIndices[yAxisFeature] ?? 1
      centroidCoords = centroids.map((c) => [
        (useSourceUnits ? c.source[xIdx] : c.scaled[xIdx]) ?? 0,
        (useSourceUnits ? c.source[yIdx] : c.scaled[yIdx]) ?? 0,
      ])
      anchorCoords = useSourceUnits
        ? null
        : centroids.map((c) => [c.anchor[xIdx] ?? 0, c.anchor[yIdx] ?? 0])
      if (showOfferDots && sampledOffers.length > 0) {
        offerCoords = sampledOffers.map((o) => [
          (useSourceUnits ? o.sourceVals[xIdx] : o.scaled[xIdx]) ?? 0,
          (useSourceUnits ? o.sourceVals[yIdx] : o.scaled[yIdx]) ?? 0,
        ])
      }
      const xDisplay = FEATURE_GROUPS[xAxisFeature]?.label || featureLabel(xAxisFeature)
      const yDisplay = FEATURE_GROUPS[yAxisFeature]?.label || featureLabel(yAxisFeature)
      const unitLabel = useSourceUnits ? 'Source units' : 'Scaled [-3, 3]'
      xTitle = `${xDisplay} (${unitLabel})`
      yTitle = `${yDisplay} (${unitLabel})`
      xHoverLabel = xDisplay
      yHoverLabel = yDisplay
      minPadX = 0.5
      minPadY = 0.4
    } else if (vizMode === 'tsne') {
      if (!tsneResult) {
        return {
          plotData: [],
          plotLayout: { showlegend: false, margin: { l: 44, r: 16, t: 16, b: 36 } },
          showLegendBelow: false,
        }
      }
      centroidCoords = tsneResult.coordinates.slice(0, centroids.length)
      offerCoords = tsneResult.coordinates.slice(centroids.length)
      xTitle = 't-SNE 1'
      yTitle = 't-SNE 2'
      xHoverLabel = 't-SNE 1'
      yHoverLabel = 't-SNE 2'
      minPadX = 2.0
      minPadY = 2.0
    } else {
      if (!pcaResult) {
        return {
          plotData: [],
          plotLayout: { showlegend: false, margin: { l: 44, r: 16, t: 16, b: 36 } },
          showLegendBelow: false,
        }
      }
      centroidCoords = centroids.map((c) => pcaResult.project(c.scaled))
      anchorCoords = centroids.map((c) => pcaResult.project(c.anchor))
      if (showOfferDots && sampledOffers.length > 0) {
        offerCoords = sampledOffers.map((o) => pcaResult.project(o.scaled))
      }
      const pc1Var = ((pcaResult.explainedVarianceRatio[0] || 0) * 100).toFixed(1)
      const pc2Var = ((pcaResult.explainedVarianceRatio[1] || 0) * 100).toFixed(1)
      xTitle = `PC1 (${pc1Var}% var)`
      yTitle = `PC2 (${pc2Var}% var)`
      xHoverLabel = 'PC1'
      yHoverLabel = 'PC2'
      minPadX = 1.2
      minPadY = 0.75
    }

    const allX: number[] = centroidCoords.map(([x]) => x)
    const allY: number[] = centroidCoords.map(([, y]) => y)
    for (const [x, y] of offerCoords) {
      allX.push(x)
      allY.push(y)
    }
    if (anchorCoords && showDriftVectors && hasAnchorDrift) {
      for (const [x, y] of anchorCoords) {
        allX.push(x)
        allY.push(y)
      }
    }

    const xMin = Math.min(...allX)
    const xMax = Math.max(...allX)
    const yMin = Math.min(...allY)
    const yMax = Math.max(...allY)
    const xSpan = xMax - xMin
    const ySpan = yMax - yMin
    const xPad = Math.max(xSpan * (offerCoords.length > 0 ? (isCompact ? 0.24 : 0.18) : 0.32), minPadX)
    const yPad = Math.max(ySpan * (offerCoords.length > 0 ? 0.22 : 0.26), minPadY)
    const plotBounds = {
      xMin: xMin - xPad,
      xMax: xMax + xPad,
      yMin: yMin - yPad,
      yMax: yMax + yPad,
    }

    const minSize = Math.min(...centroids.map((ce) => ce.size || 1))
    const maxSize = Math.max(...centroids.map((ce) => ce.size || 1))
    const markerSizeOf = (c: Centroid) => {
      const compactOffers = offerCoords.length > 0
      if (!scaleBubbleSize) return compactOffers ? 18 : 22
      const norm = maxSize > minSize ? (c.size - minSize) / (maxSize - minSize) : 0.5
      return compactOffers ? 14 + norm * 16 : 16 + norm * 32
    }

    const traces: Record<string, unknown>[] = []
    const annotations: Record<string, unknown>[] = []

    // Layer 1 (bottom): Voronoi polygons clipped to padded canvas bounds
    if (showVoronoi && centroids.length >= 2) {
      const cells = computeVoronoiCells(
        centroids.map((c, idx) => ({ id: c.id, x: centroidCoords[idx][0], y: centroidCoords[idx][1] })),
        plotBounds,
      )
      cells.forEach((cell, idx) => {
        if (cell.polygon.length < 3) return
        const c = centroids[idx]
        const color = segmentColor(c.segment.id, segmentList)
        const closed = [...cell.polygon, cell.polygon[0]]
        traces.push({
          x: closed.map(([x]) => x),
          y: closed.map(([, y]) => y),
          mode: 'lines',
          fill: 'toself',
          fillcolor: hexToRgba(color, 0.11),
          line: { color: hexToRgba(color, 0.5), width: 1.25, dash: 'dot' },
          hoverinfo: 'skip',
          showlegend: false,
        })
      })
    }

    // Layer 2 (middle): Offer points grouped per nearest centroid
    if (offerCoords.length > 0) {
      const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      centroids.forEach((c, cIdx) => {
        const groupIndices: number[] = []
        for (let i = 0; i < sampledOffers.length; i++) {
          if (sampledOffers[i].centroidIdx === cIdx) groupIndices.push(i)
        }
        if (groupIndices.length === 0) return

        const color = segmentColor(c.segment.id, segmentList)
        const segLabel = esc(c.segment?.name || `Segment #${c.segment?.id}`)
        traces.push({
          x: groupIndices.map((i) => offerCoords[i][0]),
          y: groupIndices.map((i) => offerCoords[i][1]),
          mode: 'markers',
          name: `${segLabel} offers`,
          showlegend: false,
          marker: {
            size: isCompact ? 5 : 6,
            color,
            opacity: 0.62,
            line: { color: '#020617', width: 0.6 },
          },
          customdata: groupIndices.map((i) => ({ type: 'offer', offerId: sampledOffers[i].offerId })),
          text: groupIndices.map((i) => {
            const o = sampledOffers[i]
            return `<b>${esc(o.productName)}</b><br>ID: ${shortUuid(o.offerId)}<br>Nearest segment: <b>${segLabel}</b><br>19D dist: <b>${o.distance.toFixed(3)}</b><br><span style="color:#94a3b8">Click to open offer</span>`
          }),
          hovertemplate: '%{text}<extra></extra>',
        })
      })
    }

    // Layer 3 (top): Centroid bubbles sorted largest-to-smallest (small sits on top) & optional anchor drift vectors
    const meanX = centroidCoords.reduce((s, [x]) => s + x, 0) / Math.max(centroidCoords.length, 1)
    const meanY = centroidCoords.reduce((s, [, y]) => s + y, 0) / Math.max(centroidCoords.length, 1)
    const plotXSpan = plotBounds.xMax - plotBounds.xMin
    const plotYSpan = plotBounds.yMax - plotBounds.yMin
    const showInlineLabels = !isCompact && !detectCentroidCollisions(centroidCoords, plotXSpan, plotYSpan)

    const textPosFor = (x: number, y: number, idx: number) => {
      // Keep labels inside the canvas on outer edges instead of extending outward past borders
      if (xSpan > 0 && x < xMin + xSpan * 0.2) return y >= meanY ? 'top right' : 'bottom right'
      if (xSpan > 0 && x > xMax - xSpan * 0.2) return y >= meanY ? 'top left' : 'bottom left'
      if (y > meanY + 0.1) return x >= meanX ? 'top right' : 'top left'
      if (y < meanY - 0.1) return x >= meanX ? 'bottom right' : 'bottom left'
      return idx % 2 === 0 ? 'top center' : 'bottom center'
    }

    const sortedIndices = centroids.map((_, i) => i).sort((a, b) => (centroids[b].size || 0) - (centroids[a].size || 0))
    for (const idx of sortedIndices) {
      const c = centroids[idx]
      const color = segmentColor(c.segment.id, segmentList)
      const [xVal, yVal] = centroidCoords[idx]
      const label = c.segment?.name || `Segment #${c.segment?.id}`
      const driftDist = centroidDrifts[idx]?.toFixed(4) ?? '0.0000'
      const decimals = vizMode === 'scatter' ? 4 : 3

      traces.push({
        x: [xVal],
        y: [yVal],
        mode: showInlineLabels ? 'markers+text' : 'markers',
        name: label,
        ...(showInlineLabels
          ? {
              text: [shortLabel(label, 22)],
              textposition: textPosFor(xVal, yVal, idx),
              textfont: { color, size: 11, family: 'system-ui' },
            }
          : {}),
        marker: { size: [markerSizeOf(c)], color, opacity: 0.85, line: { color: '#ffffff', width: 2 } },
        customdata: [{ type: 'centroid', centroidId: c.id }],
        hovertemplate: `<b>${label}</b><br>Offers: <b>${c.size}</b>${hasAnchorDrift ? `<br>Drift: <b>${driftDist}</b>` : ''}<br>${xHoverLabel}: <b>%{x:.${decimals}f}</b><br>${yHoverLabel}: <b>%{y:.${decimals}f}</b><br><span style="color:#94a3b8">Click to inspect 19 features</span><extra></extra>`,
      })

      if (anchorCoords && hasAnchorDrift && showDriftVectors) {
        const [anchorX, anchorY] = anchorCoords[idx]
        if (Math.hypot(xVal - anchorX, yVal - anchorY) > 0.005) {
          traces.push({
            x: [anchorX],
            y: [anchorY],
            mode: 'markers',
            showlegend: false,
            marker: { symbol: 'x', size: 10, color, opacity: 0.6 },
            hoverinfo: 'none',
          })
          annotations.push({
            ax: anchorX,
            ay: anchorY,
            axref: 'x',
            ayref: 'y',
            x: xVal,
            y: yVal,
            xref: 'x',
            yref: 'y',
            showarrow: true,
            arrowhead: 2,
            arrowsize: 1.2,
            arrowwidth: 2,
            arrowcolor: color,
            opacity: 0.7,
          })
        }
      }
    }

    const axisFontColor = resolvedTheme === 'dark' ? '#94a3b8' : '#475569'
    return {
      plotData: traces,
      plotLayout: {
        showlegend: false,
        margin: { l: 48, r: 16, t: 16, b: 42 },
        xaxis: { title: { text: xTitle, font: { color: axisFontColor, size: 11 } }, range: [plotBounds.xMin, plotBounds.xMax] },
        yaxis: { title: { text: yTitle, font: { color: axisFontColor, size: 11 } }, range: [plotBounds.yMin, plotBounds.yMax] },
        annotations,
      },
      showLegendBelow: !showInlineLabels && centroids.length > 0,
    }
  }, [
    activeTab,
    resolvedTheme,
    centroids,
    segmentList,
    vizMode,
    xAxisFeature,
    yAxisFeature,
    useSourceUnits,
    showDriftVectors,
    scaleBubbleSize,
    showVoronoi,
    showOfferDots,
    sampledOffers,
    featureIndices,
    centroidDrifts,
    hasAnchorDrift,
    pcaResult,
    tsneResult,
    isCompact,
  ])

  if (loading) {
    return (
      <div className="flex items-center justify-center gap-2 py-24 text-sm text-muted-foreground">
        <RefreshCw className="size-4 animate-spin" />
        <span>Loading grouping #{groupingId}…</span>
      </div>
    )
  }

  if (!selected) {
    return (
      <div className="py-24 text-center flex flex-col items-center gap-3">
        <h1 className="text-lg font-semibold text-foreground">Grouping #{groupingId} not found</h1>
        {error && (
          <div className="max-w-md">
            <ErrorBox message={error} />
          </div>
        )}
        <Button href={href(['system'])} variant="outline">
          Back to System
        </Button>
      </div>
    )
  }

  const badgeLabel = selected.marking === 'Promoted' ? 'Live' : selected.marking === 'Candidate' ? 'Draft' : 'Retired'
  const badgeVariant = selected.marking === 'Promoted' ? 'accent' : selected.marking === 'Candidate' ? 'warning' : 'neutral'

  const switchTab = (next: ReviewTab) => {
    navigate(href(['system', 'groupings', groupingId], next === 'map' ? { tab: 'map' } : {}), true)
  }

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        backHref={href(['system'])}
        backLabel="System"
        title={
          <>
            <h1 className="text-xl font-bold text-foreground">Grouping #{selected.id}</h1>
            <Badge variant={badgeVariant}>{badgeLabel}</Badge>
          </>
        }
        subtitle={
          <>
            {selected.segmentCount} segments · inertia <strong className="font-mono text-foreground">{selected.inertia !== null ? selected.inertia.toFixed(2) : '—'}</strong> · vectors{' '}
            <code className="font-mono text-foreground">{selected.vectorVersion}</code> · features{' '}
            <code className="font-mono text-foreground">{selected.featureSetVersion}</code>
            {selected.trainingRun?.id ? ` · Run #${selected.trainingRun.id}` : ''}
          </>
        }
        actions={
          <>
            {selected.marking === 'Candidate' && (
              <Button onClick={makeLive} disabled={actionBusy} variant="default">
                <Sparkles className="size-3.5" />
                <span>Promote to live</span>
              </Button>
            )}
            {(selected.marking === 'Candidate' || selected.marking === 'Promoted') && (
              <div className="relative" ref={menuRef}>
                <Button
                  variant="outline"
                  onClick={() => setMenuOpen((o) => !o)}
                  disabled={actionBusy}
                  aria-label="More actions"
                >
                  <MoreHorizontal className="size-4" />
                  <span>More</span>
                </Button>
                {menuOpen && (
                  <div role="menu" className="absolute right-0 mt-1 w-44 rounded-xl border border-border bg-card shadow-2xl p-1 z-30 flex flex-col">
                    <button
                      type="button"
                      role="menuitem"
                      onClick={retire}
                      className="flex items-center gap-2 px-3 py-2 rounded-lg text-xs text-destructive hover:bg-rose-500/10 dark:hover:bg-rose-950/40 text-left"
                    >
                      <Archive className="size-3.5" />
                      <span>Retire grouping</span>
                    </button>
                  </div>
                )}
              </div>
            )}
          </>
        }
      />

      {error && <ErrorBox message={error} />}
      {notice && <div className="p-3 rounded-xl bg-card border border-border text-foreground text-xs">{notice}</div>}

      <UnderlineTabs
        value={activeTab}
        ariaLabel="Grouping inspection"
        tabs={[
          { id: 'compare', label: 'Comparison & segments', count: centroids.length },
          { id: 'map', label: 'Centroid map' },
        ]}
        onChange={switchTab}
      />

      {activeTab === 'compare' && (
        <ClusterComparison
          clusters={clusters}
          selected={selected}
          onInspectCentroid={setInspectedCentroid}
          centroidDrifts={centroidDrifts}
        />
      )}

      {activeTab === 'map' && (() => {
        const canVoronoi = centroids.length >= 2
        const tsneLoading = vizMode === 'tsne' && vectorsState.loading && sampledOffers.length === 0
        const tsneInsufficient =
          vizMode === 'tsne' && !vectorsState.loading && !vectorsState.error && sampledOffers.length < MIN_TSNE_OFFERS
        const tsneBlockedByError = vizMode === 'tsne' && !!vectorsState.error && sampledOffers.length < MIN_TSNE_OFFERS
        const mapTitle =
          vizMode === 'tsne'
            ? `t-SNE · ${sampledOffers.length} offers & ${centroids.length} centroids`
            : vizMode === 'pca'
              ? `PCA projection · ${showOfferDots && sampledOffers.length > 0 ? `${sampledOffers.length} offers & ` : ''}${centroids.length} centroids`
              : `${FEATURE_GROUPS[xAxisFeature]?.label || xAxisFeature} vs ${FEATURE_GROUPS[yAxisFeature]?.label || yAxisFeature}`

        const handlePointClick = (point: any) => {
          const meta = point?.customdata
          if (!meta) return
          if (meta.type === 'centroid') {
            const match = centroids.find((c) => c.id === meta.centroidId)
            if (match) setInspectedCentroid(match)
          } else if (meta.type === 'offer' && meta.offerId) {
            navigate(href(['offers', meta.offerId]))
          }
        }

        return (
          <section className="bg-card/60 border border-border rounded-xl p-5 flex flex-col gap-4" aria-label="Centroid map">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3">
                <SegmentedControl<VizMode>
                  value={vizMode}
                  ariaLabel="Projection mode"
                  options={[
                    { value: 'pca', label: 'PCA' },
                    { value: 'tsne', label: 't-SNE' },
                    { value: 'scatter', label: 'Feature pair' },
                  ]}
                  onChange={(next) => patchMapQuery({ mode: next })}
                />

                {vizMode === 'tsne' && (
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <div className="relative inline-flex items-center gap-1" ref={focusHelpRef}>
                      <span className="text-muted-foreground">Cluster focus</span>
                      <button
                        type="button"
                        onClick={() => setFocusHelpPinned((p) => !p)}
                        onMouseEnter={() => setFocusHelpHover(true)}
                        onMouseLeave={() => setFocusHelpHover(false)}
                        aria-label="About cluster focus"
                        aria-expanded={focusHelpOpen}
                        className="inline-flex items-center justify-center rounded-full text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary"
                      >
                        <HelpCircle className="size-3.5" />
                      </button>
                      {focusHelpOpen && (
                        <div
                          role="tooltip"
                          className="absolute left-0 sm:left-1/2 sm:-translate-x-1/2 top-full mt-1.5 z-30 w-64 rounded-lg border border-border bg-card px-3 py-2 text-[11px] leading-relaxed text-foreground shadow-xl"
                        >
                          Controls how many nearby offers shape each cluster (t-SNE perplexity: 15 / 30 / 50).
                        </div>
                      )}
                    </div>
                    <SegmentedControl<ClusterFocus>
                      value={clusterFocus}
                      ariaLabel="Cluster focus"
                      options={[
                        { value: 'local', label: 'Local' },
                        { value: 'balanced', label: 'Balanced' },
                        { value: 'global', label: 'Global' },
                      ]}
                      onChange={(next) => patchMapQuery({ perplexity: String(FOCUS_PERPLEXITY[next]) })}
                    />
                  </div>
                )}

                {vizMode === 'scatter' && (
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <label className="flex items-center gap-1.5">
                      <span className="text-muted-foreground">X</span>
                      <select value={xAxisFeature} onChange={(e) => setXAxisFeature(e.target.value)} className={INPUT}>
                        {featureNames.map((fn) => (
                          <option key={fn} value={fn}>
                            {FEATURE_GROUPS[fn]?.label || featureLabel(fn)}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="flex items-center gap-1.5">
                      <span className="text-muted-foreground">Y</span>
                      <select value={yAxisFeature} onChange={(e) => setYAxisFeature(e.target.value)} className={INPUT}>
                        {featureNames.map((fn) => (
                          <option key={fn} value={fn}>
                            {FEATURE_GROUPS[fn]?.label || featureLabel(fn)}
                          </option>
                        ))}
                      </select>
                    </label>
                    <SegmentedControl<'scaled' | 'source'>
                      value={useSourceUnits ? 'source' : 'scaled'}
                      ariaLabel="Feature units"
                      options={[
                        { value: 'scaled', label: 'Scaled [-3, 3]' },
                        { value: 'source', label: 'Source units' },
                      ]}
                      onChange={(next) => setUseSourceUnits(next === 'source')}
                    />
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted-foreground">
                <label
                  className={`flex items-center gap-2 ${canVoronoi ? 'cursor-pointer' : 'opacity-50 cursor-not-allowed'}`}
                  title={canVoronoi ? 'Partition the 2D canvas around projected centroids' : 'Voronoi requires at least 2 centroids'}
                >
                  <input
                    type="checkbox"
                    checked={canVoronoi && showVoronoi}
                    disabled={!canVoronoi}
                    onChange={(e) => patchMapQuery({ voronoi: e.target.checked ? '1' : '0' })}
                    className="rounded bg-background border-border text-primary"
                  />
                  <span>Voronoi regions</span>
                </label>
                {vizMode !== 'tsne' && (
                  <label className="flex items-center gap-2 cursor-pointer" title="Overlay sampled offer vectors">
                    <input
                      type="checkbox"
                      checked={showOfferDots}
                      onChange={(e) => patchMapQuery({ offers: e.target.checked ? '1' : '0' })}
                      className="rounded bg-background border-border text-primary"
                    />
                    <span>Offer dots</span>
                  </label>
                )}
                {hasAnchorDrift && vizMode !== 'tsne' && (
                  <label className="flex items-center gap-2 cursor-pointer" title="Show weekly anchor shift">
                    <input
                      type="checkbox"
                      checked={showDriftVectors}
                      onChange={(e) => setShowDriftVectors(e.target.checked)}
                      className="rounded bg-background border-border text-primary"
                    />
                    <span>Drift arrows</span>
                  </label>
                )}
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={scaleBubbleSize}
                    onChange={(e) => setScaleBubbleSize(e.target.checked)}
                    className="rounded bg-background border-border text-primary"
                  />
                  <span>Size by offers</span>
                </label>
              </div>
            </div>

            {vectorsState.error && !tsneBlockedByError && needOfferVectors && (
              <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg border border-rose-500/35 bg-rose-500/10 dark:bg-rose-950/40 text-xs text-rose-700 dark:text-rose-200">
                <span className="flex items-center gap-2">
                  <AlertCircle className="size-4 shrink-0" />
                  <span>Could not load offer vectors: {vectorsState.error}</span>
                </span>
                <Button variant="outline" onClick={() => setVectorReloadNonce((n) => n + 1)}>
                  Retry
                </Button>
              </div>
            )}

            <div className="rounded-xl border border-border overflow-hidden bg-background/60 p-2 sm:p-3 space-y-2">
              <div className="px-1 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-medium text-foreground flex items-center gap-2">
                  <span>{mapTitle}{showVoronoi && canVoronoi ? ' · Voronoi' : ''}</span>
                  {vectorsState.loading && needOfferVectors && (
                    <span className="inline-flex items-center gap-1 text-[11px] font-normal text-muted-foreground">
                      <RefreshCw className="size-3 animate-spin" />
                      <span>Loading offer vectors…</span>
                    </span>
                  )}
                </span>
                {scaleBubbleSize && centroids.length > 0 && (
                  <span className="text-[11px] text-muted-foreground font-mono">
                    Bubble size: {Math.min(...centroids.map((c) => c.size))}–{Math.max(...centroids.map((c) => c.size))} offers
                  </span>
                )}
              </div>

              {tsneLoading ? (
                <div className="w-full h-[340px] sm:h-[460px] flex flex-col items-center justify-center gap-2 text-xs text-muted-foreground">
                  <RefreshCw className="size-5 animate-spin" />
                  <span>Loading offer vectors and computing t-SNE…</span>
                </div>
              ) : tsneBlockedByError ? (
                <div className="w-full h-[340px] sm:h-[460px] flex flex-col items-center justify-center gap-3 px-4 text-center">
                  <div className="max-w-md">
                    <ErrorBox message={vectorsState.error!} />
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <Button variant="outline" onClick={() => setVectorReloadNonce((n) => n + 1)}>
                      Retry
                    </Button>
                    <Button variant="ghost" onClick={() => patchMapQuery({ mode: 'pca' })}>
                      Switch to PCA
                    </Button>
                  </div>
                </div>
              ) : tsneInsufficient ? (
                <div className="w-full h-[340px] sm:h-[460px] flex flex-col items-center justify-center gap-3 px-4 text-center text-xs text-muted-foreground">
                  <AlertCircle className="size-5 text-warning" />
                  <p className="max-w-md text-foreground">
                    Not enough offer vectors for t-SNE (found {sampledOffers.length}, need at least {MIN_TSNE_OFFERS}).
                  </p>
                  <Button variant="outline" onClick={() => patchMapQuery({ mode: 'pca' })}>
                    Switch to PCA
                  </Button>
                </div>
              ) : (
                <PlotlyChart
                  data={plotData}
                  layout={plotLayout}
                  onPointClick={handlePointClick}
                  className="w-full h-[340px] sm:h-[460px]"
                />
              )}

              {showLegendBelow && !tsneLoading && !tsneInsufficient && !tsneBlockedByError && (
                <div className="px-1 pt-1 flex flex-wrap items-center gap-1.5" aria-label="Segment legend">
                  {centroids.map((c) => {
                    const color = segmentColor(c.segment.id, segmentList)
                    const segLabel = c.segment?.name || `Segment #${c.segment?.id}`
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => setInspectedCentroid(c)}
                        aria-label={`Inspect ${segLabel} (${c.size} offers)`}
                        className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md border border-border/80 bg-card/70 hover:bg-muted/70 text-[11px] text-foreground transition-colors text-left"
                      >
                        <span className="size-2 rounded-full shrink-0" style={{ backgroundColor: color }} aria-hidden="true" />
                        <span className="truncate max-w-[200px] sm:max-w-[260px]">{segLabel}</span>
                        <span className="font-mono text-[10px] text-muted-foreground tabular-nums">({c.size})</span>
                      </button>
                    )
                  })}
                </div>
              )}

              {vizMode === 'pca' && pc1Details && pc2Details && (
                <div className="mx-1 mt-1 px-3 py-2 rounded-lg bg-card/70 border border-border text-[11px] text-muted-foreground flex flex-col md:flex-row gap-2 md:gap-6 justify-between">
                  <div>
                    <span className="font-semibold text-foreground">
                      PC1 ({pc1Details.variancePercent}% var): {pc1Details.shortName}
                    </span>{' '}
                    <span>({pc1Details.topDrivers.map((d) => `${d.label} ${d.coefficient >= 0 ? '+' : ''}${d.coefficient.toFixed(2)}`).join(', ')})</span>
                  </div>
                  <div>
                    <span className="font-semibold text-foreground">
                      PC2 ({pc2Details.variancePercent}% var): {pc2Details.shortName}
                    </span>{' '}
                    <span>({pc2Details.topDrivers.map((d) => `${d.label} ${d.coefficient >= 0 ? '+' : ''}${d.coefficient.toFixed(2)}`).join(', ')})</span>
                  </div>
                </div>
              )}

              {vizMode === 'tsne' && tsneResult && (
                <div className="mx-1 mt-1 px-3 py-2 rounded-lg bg-card/70 border border-border text-[11px] text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 justify-between">
                  <span>
                    Vectors: <strong className="font-mono text-foreground">{vectorsState.day ?? '—'}</strong> ·{' '}
                    {vectorsState.totalCount > sampledOffers.length
                      ? `Sampled ${sampledOffers.length} of ${vectorsState.totalCount} offers`
                      : `${sampledOffers.length} of ${vectorsState.totalCount || sampledOffers.length} offers`}
                  </span>
                  <span className="font-mono">
                    Perplexity {tsneResult.effectivePerplexity} · KL {tsneResult.klDivergence.toFixed(2)} · Seed 42
                  </span>
                </div>
              )}

              {showVoronoi && canVoronoi && !tsneLoading && !tsneInsufficient && !tsneBlockedByError && (
                <p className="px-1 text-[11px] text-muted-foreground">
                  2D Voronoi cells partition the projected plane around centroids; true assignment distances are measured across all {featureNames.length} scaled features.
                </p>
              )}
            </div>
          </section>
        )
      })()}

      {/* 19-Feature Inspector Modal */}
      {inspectedCentroid && (() => {
        const sortedFeatureIndexes = featureNames
          .map((fn, idx) => ({ fn, idx, absScaled: Math.abs(inspectedCentroid.scaled[idx] ?? 0) }))
          .sort((a, b) => (inspectorSort === 'impact' ? b.absScaled - a.absScaled : a.idx - b.idx))
        return (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm" onClick={() => setInspectedCentroid(null)}>
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Centroid #${inspectedCentroid.id} feature breakdown`}
            onClick={(e) => e.stopPropagation()}
            className="bg-card border border-border rounded-xl w-full max-w-4xl max-h-[90vh] shadow-2xl flex flex-col overflow-hidden"
          >
            <div className="flex items-start justify-between gap-3 px-4 sm:px-6 py-3.5 sm:py-4 border-b border-border bg-background/60">
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <SlidersHorizontal className="size-4 text-muted-foreground shrink-0" />
                <h3 className="text-sm sm:text-base font-bold text-foreground break-words leading-snug">
                  {inspectedCentroid.segment?.name || `Segment #${inspectedCentroid.segment?.id}`}
                </h3>
                <Badge variant="neutral" className="shrink-0">Centroid #{inspectedCentroid.id}</Badge>
              </div>
              <button
                type="button"
                onClick={() => setInspectedCentroid(null)}
                aria-label="Close"
                className="p-1 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted shrink-0"
              >
                <X className="size-5" />
              </button>
            </div>

            <div className="p-4 sm:p-6 overflow-y-auto flex flex-col gap-3 sm:gap-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-4">
                <p className="text-xs text-muted-foreground min-w-0">
                  Average market traits for this segment compared with a typical offer.
                </p>
                <div className="flex items-center gap-3 shrink-0 self-start sm:self-auto">
                  <label className="inline-flex items-center gap-2 text-xs text-muted-foreground hover:text-foreground cursor-pointer select-none whitespace-nowrap">
                    <input
                      type="checkbox"
                      checked={inspectorShowMlScaled}
                      onChange={(e) => setInspectorShowMlScaled(e.target.checked)}
                      className="peer sr-only"
                    />
                    <span
                      aria-hidden="true"
                      className="size-3.5 rounded border border-input bg-background flex items-center justify-center transition-colors peer-checked:border-primary peer-checked:bg-primary peer-focus-visible:ring-2 peer-focus-visible:ring-ring/50 text-primary-foreground"
                    >
                      {inspectorShowMlScaled && <Check className="size-2.5 stroke-[3]" />}
                    </span>
                    <span>ML scaled</span>
                  </label>
                  <SegmentedControl
                    value={inspectorSort}
                    ariaLabel="Sort features"
                    options={[
                      { value: 'impact', label: 'By impact' },
                      { value: 'group', label: 'By group' },
                    ]}
                    onChange={setInspectorSort}
                  />
                </div>
              </div>

              <div className="overflow-x-auto rounded-xl border border-border">
                <table className="w-full divide-y divide-border/70 text-left text-xs">
                  <thead className="bg-background/60 text-muted-foreground font-semibold">
                    <tr>
                      <th className="sm:w-[205px] md:w-[215px] px-2.5 sm:px-3.5 py-2 sm:py-2.5">Feature</th>
                      <th className="hidden sm:table-cell sm:w-[120px] md:w-[130px] px-3.5 py-2.5">Group</th>
                      <th className="md:w-[115px] px-2.5 sm:px-3.5 py-2 sm:py-2.5 text-right whitespace-nowrap">Segment avg</th>
                      <th className="md:w-[135px] px-2.5 sm:px-3.5 py-2 sm:py-2.5 text-right whitespace-nowrap">vs Typical</th>
                      {!inspectorShowMlScaled && <th aria-hidden="true" className="hidden md:table-cell p-0" />}
                      {inspectorShowMlScaled && (
                        <th
                          className="hidden sm:table-cell md:w-[88px] px-3.5 py-2.5 text-right whitespace-nowrap"
                          title="IQR scaled: (value − median) / IQR, clipped to ±3"
                        >
                          <span className="inline-flex items-center justify-end gap-1 cursor-help">
                            <span>Scaled</span>
                            <HelpCircle className="size-3 text-muted-foreground shrink-0" aria-hidden="true" />
                          </span>
                        </th>
                      )}
                      {inspectorShowMlScaled && hasAnchorDrift && (
                        <th className="hidden md:table-cell md:w-[76px] px-3.5 py-2.5 text-right whitespace-nowrap">Anchor</th>
                      )}
                      {inspectorShowMlScaled && hasAnchorDrift && (
                        <th className="hidden md:table-cell md:w-[96px] px-3.5 py-2.5 text-right whitespace-nowrap">Weekly shift</th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/60 bg-card/40">
                    {sortedFeatureIndexes.map(({ fn, idx }) => {
                      const scaledVal = inspectedCentroid.scaled[idx]
                      const anchorVal = inspectedCentroid.anchor[idx]
                      const sourceVal = inspectedCentroid.source[idx]
                      const shift = Number.isFinite(scaledVal) && Number.isFinite(anchorVal) ? scaledVal - anchorVal : Number.NaN
                      const meta = FEATURE_GROUPS[fn]
                      const trait = TRAITS[fn]
                      const formattedSource = Number.isFinite(sourceVal)
                        ? trait
                          ? trait.format(sourceVal)
                          : sourceVal.toFixed(4)
                        : '—'
                      const deltaInfo = typicalDeltaBadge(scaledVal)
                      const isNotable = deltaInfo.direction === 'up' || deltaInfo.direction === 'down'
                      const scaledText = Number.isFinite(scaledVal)
                        ? `${scaledVal > 0 ? '+' : ''}${scaledVal.toFixed(4)}`
                        : '—'
                      const typicalTooltip = [
                        trait?.hint || meta?.description,
                        Number.isFinite(scaledVal) ? `ML scaled: ${scaledVal > 0 ? '+' : ''}${scaledVal.toFixed(2)} IQR` : null,
                      ]
                        .filter(Boolean)
                        .join(' · ')
                      return (
                        <tr key={fn} className={`hover:bg-muted/35 ${isNotable ? 'bg-muted/15' : ''}`}>
                          <td className="px-2.5 sm:px-3.5 py-2 font-medium text-foreground" title={trait?.hint || meta?.description}>
                            <div>{meta?.label || fn}</div>
                            {meta?.group && <div className="sm:hidden text-[10px] font-normal text-muted-foreground">{meta.group}</div>}
                          </td>
                          <td className="hidden sm:table-cell px-3.5 py-2 text-muted-foreground">{meta?.group || '—'}</td>
                          <td
                            className="px-2.5 sm:px-3.5 py-2 text-right font-mono tabular-nums text-foreground whitespace-nowrap"
                            title={Number.isFinite(sourceVal) ? `Raw vector value: ${sourceVal.toFixed(4)}` : undefined}
                          >
                            {formattedSource}
                          </td>
                          <td
                            className={`px-2.5 sm:px-3.5 py-2 text-right whitespace-nowrap ${vsTypicalClass(deltaInfo)}`}
                            title={typicalTooltip || undefined}
                          >
                            <div>{deltaInfo.label}</div>
                            {inspectorShowMlScaled && (
                              <div className={`sm:hidden font-mono tabular-nums text-[10px] mt-0.5 ${signedIqrClass(scaledVal, 0.5)}`}>
                                {Number.isFinite(scaledVal) ? `${scaledVal > 0 ? '+' : ''}${scaledVal.toFixed(2)} IQR` : '—'}
                              </div>
                            )}
                          </td>
                          {!inspectorShowMlScaled && <td aria-hidden="true" className="hidden md:table-cell p-0" />}
                          {inspectorShowMlScaled && (
                            <td className={`hidden sm:table-cell px-3.5 py-2 text-right font-mono tabular-nums whitespace-nowrap ${signedIqrClass(scaledVal, 0.5)}`}>
                              {scaledText}
                            </td>
                          )}
                          {inspectorShowMlScaled && hasAnchorDrift && (
                            <td className="hidden md:table-cell px-3.5 py-2 text-right font-mono tabular-nums text-muted-foreground whitespace-nowrap">
                              {Number.isFinite(anchorVal) ? anchorVal.toFixed(4) : '—'}
                            </td>
                          )}
                          {inspectorShowMlScaled && hasAnchorDrift && (
                            <td className={`hidden md:table-cell px-3.5 py-2 text-right font-mono tabular-nums whitespace-nowrap ${signedIqrClass(shift, 0.05)}`}>
                              {Number.isFinite(shift) ? `${shift > 0 ? '+' : ''}${shift.toFixed(4)}` : '—'}
                            </td>
                          )}
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="flex justify-end px-4 sm:px-6 py-3 border-t border-border bg-background/60">
              <Button variant="outline" onClick={() => setInspectedCentroid(null)}>
                Close
              </Button>
            </div>
          </div>
        </div>
        )
      })()}
    </div>
  )
}
