import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { Archive, MoreHorizontal, RefreshCw, SlidersHorizontal, Sparkles, X } from 'lucide-react'
import type { Centroid, Cluster } from '../types/clustering'
import { FEATURE_GROUPS } from '../types/clustering'
import { api } from '../api/client'
import { href, navigate, useRoute } from '../router'
import { errorMessage, segmentColor } from '../utils/drift'
import { TRAITS } from '../utils/featureFormat'
import { computePCA, getComponentDetails } from '../utils/pca'
import { ClusterComparison } from './ClusterComparison'
import { PlotlyChart } from './PlotlyChart'
import { Badge, Button, ErrorBox, INPUT, PageHeader, SegmentedControl, UnderlineTabs } from './ui'

type ReviewTab = 'compare' | 'map'

const shortLabel = (text: string, max = 20) => (text.length > max ? `${text.slice(0, max - 1)}…` : text)
const subscribeCompact = (cb: () => void) => {
  const mql = window.matchMedia('(max-width: 639px)')
  mql.addEventListener('change', cb)
  return () => mql.removeEventListener('change', cb)
}
const getCompactSnapshot = () => window.matchMedia('(max-width: 639px)').matches

/** Review one grouping: unified comparison & segment inspection, 2D centroid map, and Promote to live / Retire lifecycle actions. */
export const GroupingReview: React.FC<{ groupingId: number }> = ({ groupingId }) => {
  const isCompact = useSyncExternalStore(subscribeCompact, getCompactSnapshot, () => false)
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

  const [vizMode, setVizMode] = useState<'pca' | 'scatter'>('pca')
  const [xAxisFeature, setXAxisFeature] = useState('priceLevel')
  const [yAxisFeature, setYAxisFeature] = useState('gapToBest')
  const [useSourceUnits, setUseSourceUnits] = useState(false)
  const [showDriftVectors, setShowDriftVectors] = useState(true)
  const [scaleBubbleSize, setScaleBubbleSize] = useState(true)
  const [inspectedCentroid, setInspectedCentroid] = useState<Centroid | null>(null)
  const [inspectorSort, setInspectorSort] = useState<'impact' | 'group'>('impact')

  useEffect(() => {
    const onDown = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) setMenuOpen(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMenuOpen(false)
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

  const pcaResult = useMemo(() => {
    if (activeTab !== 'map' || vizMode !== 'pca' || centroids.length < 2) return null
    return computePCA(centroids.map((c) => c.scaled))
  }, [activeTab, vizMode, centroids])

  const pc1Details = useMemo(
    () => (pcaResult ? getComponentDetails(pcaResult.pc1Coefficients, pcaResult.explainedVarianceRatio[0] || 0, 1, featureNames, FEATURE_GROUPS) : null),
    [pcaResult, featureNames],
  )
  const pc2Details = useMemo(
    () => (pcaResult ? getComponentDetails(pcaResult.pc2Coefficients, pcaResult.explainedVarianceRatio[1] || 0, 2, featureNames, FEATURE_GROUPS) : null),
    [pcaResult, featureNames],
  )

  const { plotData, plotLayout } = useMemo(() => {
    if (activeTab !== 'map' || centroids.length === 0) return { plotData: [], plotLayout: {} }

    const minSize = Math.min(...centroids.map((ce) => ce.size || 1))
    const maxSize = Math.max(...centroids.map((ce) => ce.size || 1))
    const markerSizeOf = (c: Centroid) => {
      if (!scaleBubbleSize) return 22
      const norm = maxSize > minSize ? (c.size - minSize) / (maxSize - minSize) : 0.5
      return 16 + norm * 32
    }

    const traces: Record<string, unknown>[] = []
    const annotations: Record<string, unknown>[] = []

    const textPosFor = (x: number, y: number, meanX: number, meanY: number, idx: number) => {
      if (y > meanY + 0.1) return x >= meanX ? 'top right' : 'top left'
      if (y < meanY - 0.1) return x >= meanX ? 'bottom right' : 'bottom left'
      return idx % 2 === 0 ? 'top center' : 'bottom center'
    }

    if (vizMode === 'scatter') {
      const xIdx = featureIndices[xAxisFeature] ?? 0
      const yIdx = featureIndices[yAxisFeature] ?? 1
      const ptsX = centroids.map((c) => (useSourceUnits ? c.source[xIdx] : c.scaled[xIdx]) ?? 0)
      const ptsY = centroids.map((c) => (useSourceUnits ? c.source[yIdx] : c.scaled[yIdx]) ?? 0)
      const meanX = ptsX.reduce((s, v) => s + v, 0) / Math.max(ptsX.length, 1)
      const meanY = ptsY.reduce((s, v) => s + v, 0) / Math.max(ptsY.length, 1)

      centroids.forEach((c, idx) => {
        const color = segmentColor(c.segment.id, segmentList)
        const vals = useSourceUnits ? c.source : c.scaled
        const anchors = useSourceUnits ? c.source : c.anchor
        const xVal = vals[xIdx] ?? 0
        const yVal = vals[yIdx] ?? 0
        const anchorX = anchors[xIdx] ?? 0
        const anchorY = anchors[yIdx] ?? 0
        const label = c.segment?.name || `Segment #${c.segment?.id}`
        const driftDist = centroidDrifts[idx]?.toFixed(4) ?? '0.0000'

        traces.push({
          x: [xVal],
          y: [yVal],
          mode: 'markers+text',
          name: label,
          text: [shortLabel(label, isCompact ? 16 : 24)],
          textposition: textPosFor(xVal, yVal, meanX, meanY, idx),
          textfont: { color, size: isCompact ? 10 : 11, family: 'system-ui' },
          marker: { size: [markerSizeOf(c)], color, opacity: 0.85, line: { color: '#ffffff', width: 2 } },
          hovertemplate: `<b>${label}</b><br>Offers: <b>${c.size}</b>${hasAnchorDrift ? `<br>Drift: <b>${driftDist}</b>` : ''}<br>${xAxisFeature}: <b>%{x:.4f}</b><br>${yAxisFeature}: <b>%{y:.4f}</b><extra></extra>`,
        })

        if (hasAnchorDrift && showDriftVectors && !useSourceUnits && Math.hypot(xVal - anchorX, yVal - anchorY) > 0.005) {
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
      })

      const xMin = Math.min(...ptsX)
      const xMax = Math.max(...ptsX)
      const yMin = Math.min(...ptsY)
      const yMax = Math.max(...ptsY)
      const xPad = Math.max((xMax - xMin) * 0.3, 0.5)
      const yPad = Math.max((yMax - yMin) * 0.25, 0.4)

      return {
        plotData: traces,
        plotLayout: {
          showlegend: false,
          margin: { l: 48, r: 16, t: 16, b: 42 },
          xaxis: { title: { text: `${xAxisFeature} (${useSourceUnits ? 'Source units' : 'Scaled [-3, 3]'})`, font: { color: '#94a3b8', size: 11 } }, range: [xMin - xPad, xMax + xPad] },
          yaxis: { title: { text: `${yAxisFeature} (${useSourceUnits ? 'Source units' : 'Scaled [-3, 3]'})`, font: { color: '#94a3b8', size: 11 } }, range: [yMin - yPad, yMax + yPad] },
          annotations,
        },
      }
    }

    if (!pcaResult) {
      return {
        plotData: [],
        plotLayout: { showlegend: false, margin: { l: 44, r: 16, t: 16, b: 36 } },
      }
    }

    const projected = centroids.map((c) => pcaResult.project(c.scaled))
    const xs = projected.map(([x]) => x)
    const ys = projected.map(([, y]) => y)
    const meanPc1 = xs.reduce((s, v) => s + v, 0) / Math.max(xs.length, 1)
    const meanPc2 = ys.reduce((s, v) => s + v, 0) / Math.max(ys.length, 1)

    centroids.forEach((c, idx) => {
      const color = segmentColor(c.segment.id, segmentList)
      const [pc1Scaled, pc2Scaled] = projected[idx]
      const [pc1Anchor, pc2Anchor] = pcaResult.project(c.anchor)
      const label = c.segment?.name || `Segment #${c.segment?.id}`
      const driftDist = centroidDrifts[idx]?.toFixed(4) ?? '0.0000'

      traces.push({
        x: [pc1Scaled],
        y: [pc2Scaled],
        mode: 'markers+text',
        name: label,
        text: [shortLabel(label, isCompact ? 16 : 24)],
        textposition: textPosFor(pc1Scaled, pc2Scaled, meanPc1, meanPc2, idx),
        textfont: { color, size: isCompact ? 10 : 11, family: 'system-ui' },
        marker: { size: [markerSizeOf(c)], color, opacity: 0.85, line: { color: '#ffffff', width: 2 } },
        hovertemplate: `<b>${label}</b><br>Offers: <b>${c.size}</b>${hasAnchorDrift ? `<br>Drift: <b>${driftDist}</b>` : ''}<br>PC1: <b>%{x:.3f}</b><br>PC2: <b>%{y:.3f}</b><extra></extra>`,
      })

      if (hasAnchorDrift && showDriftVectors && Math.hypot(pc1Scaled - pc1Anchor, pc2Scaled - pc2Anchor) > 0.005) {
        traces.push({
          x: [pc1Anchor],
          y: [pc2Anchor],
          mode: 'markers',
          showlegend: false,
          marker: { symbol: 'x', size: 10, color, opacity: 0.6 },
          hoverinfo: 'none',
        })
        annotations.push({
          ax: pc1Anchor,
          ay: pc2Anchor,
          axref: 'x',
          ayref: 'y',
          x: pc1Scaled,
          y: pc2Scaled,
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
    })

    const xMin = Math.min(...xs)
    const xMax = Math.max(...xs)
    const yMin = Math.min(...ys)
    const yMax = Math.max(...ys)
    const xPad = Math.max((xMax - xMin) * 0.35, 1.2)
    const yPad = Math.max((yMax - yMin) * 0.28, 0.75)

    const pc1Var = ((pcaResult.explainedVarianceRatio[0] || 0) * 100).toFixed(1)
    const pc2Var = ((pcaResult.explainedVarianceRatio[1] || 0) * 100).toFixed(1)

    return {
      plotData: traces,
      plotLayout: {
        showlegend: false,
        margin: { l: 48, r: 16, t: 16, b: 42 },
        xaxis: { title: { text: `PC1 (${pc1Var}% var)`, font: { color: '#94a3b8', size: 11 } }, range: [xMin - xPad, xMax + xPad] },
        yaxis: { title: { text: `PC2 (${pc2Var}% var)`, font: { color: '#94a3b8', size: 11 } }, range: [yMin - yPad, yMax + yPad] },
        annotations,
      },
    }
  }, [activeTab, centroids, segmentList, vizMode, xAxisFeature, yAxisFeature, useSourceUnits, showDriftVectors, scaleBubbleSize, featureIndices, centroidDrifts, hasAnchorDrift, pcaResult, isCompact])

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
                      className="flex items-center gap-2 px-3 py-2 rounded-lg text-xs text-destructive hover:bg-rose-950/40 text-left"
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

      {activeTab === 'map' && (
        <section className="bg-card/60 border border-border rounded-xl p-5 flex flex-col gap-4" aria-label="Centroid map">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <SegmentedControl
              value={vizMode}
              ariaLabel="Projection mode"
              options={[
                { value: 'pca', label: 'PCA projection' },
                { value: 'scatter', label: 'Feature pair' },
              ]}
              onChange={setVizMode}
            />

            {vizMode === 'scatter' && (
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <label className="flex items-center gap-1.5">
                  <span className="text-muted-foreground">X</span>
                  <select value={xAxisFeature} onChange={(e) => setXAxisFeature(e.target.value)} className={INPUT}>
                    {featureNames.map((fn) => (
                      <option key={fn} value={fn}>
                        {FEATURE_GROUPS[fn]?.label || fn}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="flex items-center gap-1.5">
                  <span className="text-muted-foreground">Y</span>
                  <select value={yAxisFeature} onChange={(e) => setYAxisFeature(e.target.value)} className={INPUT}>
                    {featureNames.map((fn) => (
                      <option key={fn} value={fn}>
                        {FEATURE_GROUPS[fn]?.label || fn}
                      </option>
                    ))}
                  </select>
                </label>
                <Button variant="outline" onClick={() => setUseSourceUnits((u) => !u)}>
                  {useSourceUnits ? 'Source units' : 'Scaled [-3, 3]'}
                </Button>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-4 text-xs text-muted-foreground">
              {hasAnchorDrift && (
                <label className="flex items-center gap-2 cursor-pointer">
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

          <div className="rounded-xl border border-border overflow-hidden bg-background/60 p-2 sm:p-3 space-y-2">
            <div className="px-1 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-medium text-foreground">
                {vizMode === 'pca'
                  ? 'PCA projection · 2D centroid map'
                  : `${FEATURE_GROUPS[xAxisFeature]?.label || xAxisFeature} vs ${FEATURE_GROUPS[yAxisFeature]?.label || yAxisFeature}`}
              </span>
              {scaleBubbleSize && centroids.length > 0 && (
                <span className="text-[11px] text-muted-foreground font-mono">
                  Bubble size: {Math.min(...centroids.map((c) => c.size))}–{Math.max(...centroids.map((c) => c.size))} offers
                </span>
              )}
            </div>
            <PlotlyChart data={plotData} layout={plotLayout} className="w-full h-[340px] sm:h-[460px]" />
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
          </div>
        </section>
      )}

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
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-muted-foreground">
                  19 aggregated features. Scaled values use robust IQR scaling <code>(value − median) / IQR</code>, clipped to ±3.
                </p>
                <SegmentedControl
                  value={inspectorSort}
                  ariaLabel="Sort features"
                  options={[
                    { value: 'impact', label: 'By impact' },
                    { value: 'group', label: 'Original order' },
                  ]}
                  onChange={setInspectorSort}
                />
              </div>

              <div className="overflow-x-auto rounded-xl border border-border">
                <table className="min-w-full divide-y divide-border/70 text-left text-xs font-mono">
                  <thead className="bg-background/60 text-muted-foreground font-semibold">
                    <tr>
                      <th className="px-2.5 sm:px-3.5 py-2 sm:py-2.5">Feature</th>
                      <th className="hidden sm:table-cell px-3.5 py-2.5">Group</th>
                      <th className="px-2.5 sm:px-3.5 py-2 sm:py-2.5 text-right whitespace-nowrap">Scaled</th>
                      {hasAnchorDrift && <th className="hidden md:table-cell px-3.5 py-2.5 text-right whitespace-nowrap">Anchor</th>}
                      {hasAnchorDrift && <th className="hidden md:table-cell px-3.5 py-2.5 text-right whitespace-nowrap">Weekly shift</th>}
                      <th className="px-2.5 sm:px-3.5 py-2 sm:py-2.5 text-right whitespace-nowrap">Source units</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/60 bg-card/40">
                    {sortedFeatureIndexes.map(({ fn, idx }) => {
                      const scaledVal = inspectedCentroid.scaled[idx] ?? 0
                      const anchorVal = inspectedCentroid.anchor[idx] ?? 0
                      const sourceVal = inspectedCentroid.source[idx] ?? 0
                      const shift = scaledVal - anchorVal
                      const meta = FEATURE_GROUPS[fn]
                      const trait = TRAITS[fn]
                      const formattedSource = trait ? trait.format(sourceVal) : sourceVal.toFixed(4)
                      const isOutlier = Math.abs(scaledVal) >= 1.0
                      return (
                        <tr key={fn} className={`hover:bg-muted/35 ${isOutlier ? 'bg-muted/20' : ''}`}>
                          <td className="px-2.5 sm:px-3.5 py-2 font-sans font-medium text-foreground">
                            <div>{meta?.label || fn}</div>
                            {meta?.group && <div className="sm:hidden text-[10px] font-normal text-muted-foreground">{meta.group}</div>}
                          </td>
                          <td className="hidden sm:table-cell px-3.5 py-2 font-sans text-muted-foreground">{meta?.group || '—'}</td>
                          <td className={`px-2.5 sm:px-3.5 py-2 text-right tabular-nums whitespace-nowrap ${isOutlier ? 'text-warning font-semibold' : 'text-foreground'}`}>
                            {scaledVal > 0 ? `+${scaledVal.toFixed(4)}` : scaledVal.toFixed(4)}
                          </td>
                          {hasAnchorDrift && <td className="hidden md:table-cell px-3.5 py-2 text-right tabular-nums text-muted-foreground whitespace-nowrap">{anchorVal.toFixed(4)}</td>}
                          {hasAnchorDrift && (
                            <td className="hidden md:table-cell px-3.5 py-2 text-right tabular-nums whitespace-nowrap">
                              <span className={Math.abs(shift) > 0.05 ? 'text-warning font-semibold' : 'text-muted-foreground'}>
                                {shift > 0 ? `+${shift.toFixed(4)}` : shift.toFixed(4)}
                              </span>
                            </td>
                          )}
                          <td
                            className="px-2.5 sm:px-3.5 py-2 text-right tabular-nums text-foreground whitespace-nowrap"
                            title={`Raw vector value: ${sourceVal.toFixed(4)}`}
                          >
                            {formattedSource}
                          </td>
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
