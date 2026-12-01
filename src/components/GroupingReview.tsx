import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { Archive, ArrowLeft, ChevronRight, RefreshCw, SlidersHorizontal, Sparkles, TrendingUp, X } from 'lucide-react'
import type { Centroid, Cluster } from '../types/clustering'
import { FEATURE_GROUPS } from '../types/clustering'
import { api } from '../api/client'
import { href } from '../router'
import { errorMessage, segmentColor } from '../utils/drift'
import { computePCA, getComponentDetails } from '../utils/pca'
import { ClusterComparison } from './ClusterComparison'
import { PlotlyChart } from './PlotlyChart'
import { ErrorBox, INPUT } from './ui'

/** Review one grouping: compare against live/parent, inspect PCA/feature centroid map, inspect 19 features, or Make live / Retire. */
export const GroupingReview: React.FC<{ groupingId: number }> = ({ groupingId }) => {
  const [clusters, setClusters] = useState<Cluster[]>([])
  const [selected, setSelected] = useState<Cluster | null | undefined>()
  const [loading, setLoading] = useState(true)
  const [actionBusy, setActionBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const [vizMode, setVizMode] = useState<'pca' | 'scatter'>('pca')
  const [xAxisFeature, setXAxisFeature] = useState('priceLevel')
  const [yAxisFeature, setYAxisFeature] = useState('gapToBest')
  const [useSourceUnits, setUseSourceUnits] = useState(false)
  const [showDriftVectors, setShowDriftVectors] = useState(true)
  const [scaleBubbleSize, setScaleBubbleSize] = useState(true)
  const [inspectedCentroid, setInspectedCentroid] = useState<Centroid | null>(null)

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
      ? `Make grouping #${selected.id} live? This will retire the current live grouping #${liveCluster.id} and switch offer assignments to #${selected.id}.`
      : `Make grouping #${selected.id} live? Offer assignments will use this grouping.`
    if (!window.confirm(consequence)) return
    setActionBusy(true)
    setError(null)
    setNotice(null)
    try {
      if (liveCluster) {
        await api.transitionCluster(liveCluster.id, 'Retire')
      }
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
    const consequence =
      selected.marking === 'Promoted'
        ? `Retire live grouping #${selected.id}? No grouping will be live until you make another one live.`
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

  const pcaResult = useMemo(() => {
    if (vizMode !== 'pca' || centroids.length < 2) return null
    return computePCA(centroids.map((c) => c.scaled))
  }, [vizMode, centroids])

  const pc1Details = useMemo(
    () => (pcaResult ? getComponentDetails(pcaResult.pc1Coefficients, pcaResult.explainedVarianceRatio[0] || 0, 1, featureNames, FEATURE_GROUPS) : null),
    [pcaResult, featureNames],
  )
  const pc2Details = useMemo(
    () => (pcaResult ? getComponentDetails(pcaResult.pc2Coefficients, pcaResult.explainedVarianceRatio[1] || 0, 2, featureNames, FEATURE_GROUPS) : null),
    [pcaResult, featureNames],
  )

  const { plotData, plotLayout } = useMemo(() => {
    if (centroids.length === 0) return { plotData: [], plotLayout: {} }

    const minSize = Math.min(...centroids.map((ce) => ce.size || 1))
    const maxSize = Math.max(...centroids.map((ce) => ce.size || 1))
    const markerSizeOf = (c: Centroid) => {
      if (!scaleBubbleSize) return 22
      const norm = maxSize > minSize ? (c.size - minSize) / (maxSize - minSize) : 0.5
      return 16 + norm * 34
    }

    const traces: Record<string, unknown>[] = []
    const annotations: Record<string, unknown>[] = []

    if (vizMode === 'scatter') {
      const xIdx = featureIndices[xAxisFeature] ?? 0
      const yIdx = featureIndices[yAxisFeature] ?? 1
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
          text: [label],
          textposition: 'top center',
          textfont: { color, size: 12, family: 'system-ui' },
          marker: { size: [markerSizeOf(c)], color, opacity: 0.85, line: { color: '#ffffff', width: 2 } },
          hovertemplate: `<b>${label}</b><br>Offers: <b>${c.size}</b><br>Drift: <b>${driftDist}</b><br>${xAxisFeature}: <b>%{x:.4f}</b><br>${yAxisFeature}: <b>%{y:.4f}</b><extra></extra>`,
        })

        if (showDriftVectors && !useSourceUnits) {
          traces.push({
            x: [anchorX],
            y: [anchorY],
            mode: 'markers',
            showlegend: false,
            marker: { symbol: 'x', size: 10, color, opacity: 0.6 },
            hoverinfo: 'none',
          })
          if (Math.hypot(xVal - anchorX, yVal - anchorY) > 0.005) {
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
      })

      return {
        plotData: traces,
        plotLayout: {
          title: { text: `Centroid map: ${xAxisFeature} vs ${yAxisFeature}`, font: { color: '#f8fafc', size: 15 } },
          xaxis: { title: { text: `${xAxisFeature} (${useSourceUnits ? 'Source units' : 'Scaled [-3, 3]'})`, font: { color: '#94a3b8' } } },
          yaxis: { title: { text: `${yAxisFeature} (${useSourceUnits ? 'Source units' : 'Scaled [-3, 3]'})`, font: { color: '#94a3b8' } } },
          annotations,
        },
      }
    }

    if (!pcaResult) {
      return {
        plotData: [],
        plotLayout: { title: { text: 'Need at least 2 centroids for PCA projection', font: { color: '#f8fafc' } } },
      }
    }

    centroids.forEach((c, idx) => {
      const color = segmentColor(c.segment.id, segmentList)
      const [pc1Scaled, pc2Scaled] = pcaResult.project(c.scaled)
      const [pc1Anchor, pc2Anchor] = pcaResult.project(c.anchor)
      const label = c.segment?.name || `Segment #${c.segment?.id}`
      const driftDist = centroidDrifts[idx]?.toFixed(4) ?? '0.0000'

      traces.push({
        x: [pc1Scaled],
        y: [pc2Scaled],
        mode: 'markers+text',
        name: label,
        text: [label],
        textposition: 'top center',
        textfont: { color, size: 12, family: 'system-ui' },
        marker: { size: [markerSizeOf(c)], color, opacity: 0.85, line: { color: '#ffffff', width: 2 } },
        hovertemplate: `<b>${label}</b><br>Offers: <b>${c.size}</b><br>Drift: <b>${driftDist}</b><br>PC1: <b>%{x:.3f}</b><br>PC2: <b>%{y:.3f}</b><extra></extra>`,
      })

      if (showDriftVectors) {
        traces.push({
          x: [pc1Anchor],
          y: [pc2Anchor],
          mode: 'markers',
          showlegend: false,
          marker: { symbol: 'x', size: 10, color, opacity: 0.6 },
          hoverinfo: 'none',
        })
        if (Math.hypot(pc1Scaled - pc1Anchor, pc2Scaled - pc2Anchor) > 0.005) {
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
      }
    })

    const pc1Var = ((pcaResult.explainedVarianceRatio[0] || 0) * 100).toFixed(1)
    const pc2Var = ((pcaResult.explainedVarianceRatio[1] || 0) * 100).toFixed(1)

    return {
      plotData: traces,
      plotLayout: {
        title: {
          text:
            pc1Details && pc2Details
              ? `PCA centroid map · PC1 (${pc1Details.shortName}) vs PC2 (${pc2Details.shortName})`
              : `PCA centroid map (${pc1Var}% + ${pc2Var}% variance)`,
          font: { color: '#f8fafc', size: 15 },
        },
        xaxis: { title: { text: `PC1 (${pc1Var}% var)`, font: { color: '#94a3b8' } } },
        yaxis: { title: { text: `PC2 (${pc2Var}% var)`, font: { color: '#94a3b8' } } },
        annotations,
      },
    }
  }, [centroids, segmentList, vizMode, xAxisFeature, yAxisFeature, useSourceUnits, showDriftVectors, scaleBubbleSize, featureIndices, centroidDrifts, pcaResult, pc1Details, pc2Details])

  if (loading) {
    return (
      <div className="flex items-center justify-center gap-2 py-24 text-sm text-slate-400">
        <RefreshCw className="size-4 animate-spin" />
        <span>Loading grouping #{groupingId}…</span>
      </div>
    )
  }

  if (!selected) {
    return (
      <div className="py-24 text-center flex flex-col items-center gap-3">
        <h1 className="text-lg font-semibold text-slate-100">Grouping #{groupingId} not found</h1>
        {error && <div className="max-w-md"><ErrorBox message={error} /></div>}
        <a href={href(['system'])} className="text-sm text-purple-300 hover:underline inline-flex items-center gap-1">
          <ArrowLeft className="size-3.5" /> Back to System
        </a>
      </div>
    )
  }

  const badgeLabel = selected.marking === 'Promoted' ? 'Live' : selected.marking === 'Candidate' ? 'Draft' : 'Retired'
  const badgeClass =
    selected.marking === 'Promoted'
      ? 'bg-slate-800 text-slate-100 border-slate-700'
      : selected.marking === 'Candidate'
        ? 'bg-amber-950/60 text-amber-200 border-amber-800'
        : 'bg-slate-900 text-slate-400 border-slate-800'

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-3">
        <a href={href(['system'])} className="inline-flex items-center gap-1.5 text-xs text-slate-400 hover:text-slate-200 self-start">
          <ArrowLeft className="size-3.5" /> System
        </a>

        <header className="bg-slate-900 border border-slate-800 rounded-2xl p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex flex-col gap-1.5">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-xl font-bold text-slate-100">Grouping #{selected.id}</h1>
              <span className={`text-xs px-2.5 py-0.5 rounded-full font-medium border ${badgeClass}`}>{badgeLabel}</span>
              {selected.trainingRun?.id && (
                <span className="text-xs px-2 py-0.5 rounded bg-slate-800 font-mono text-slate-300">Training run #{selected.trainingRun.id}</span>
              )}
            </div>
            <p className="text-xs text-slate-400">
              {selected.segmentCount} segments · vectors <code className="font-mono text-slate-200">{selected.vectorVersion}</code> · feature set{' '}
              <code className="font-mono text-slate-200">{selected.featureSetVersion}</code> · inertia{' '}
              <strong className="font-mono text-slate-200">{selected.inertia !== null ? selected.inertia.toFixed(2) : '—'}</strong>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {selected.marking === 'Candidate' && (
              <button
                onClick={makeLive}
                disabled={actionBusy}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-purple-600 hover:bg-purple-500 text-white text-sm font-semibold disabled:opacity-50"
              >
                <Sparkles className="size-4" />
                <span>Promote to live</span>
              </button>
            )}
            {(selected.marking === 'Candidate' || selected.marking === 'Promoted') && (
              <button
                onClick={retire}
                disabled={actionBusy}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-800 hover:bg-rose-950/60 hover:text-rose-200 text-slate-300 text-sm font-semibold border border-slate-700 hover:border-rose-800 disabled:opacity-50"
              >
                <Archive className="size-4" />
                <span>Retire</span>
              </button>
            )}
          </div>
        </header>
      </div>

      {error && <ErrorBox message={error} />}
      {notice && <div className="p-3 rounded-xl bg-slate-900 border border-slate-700 text-slate-200 text-xs">{notice}</div>}

      {/* Comparison first */}
      {clusters.length > 1 && <ClusterComparison clusters={clusters} selected={selected} />}

      {/* Centroid map (PCA default or Feature pair, drift arrows) */}
      <section className="bg-slate-900 border border-slate-800 rounded-2xl p-6 flex flex-col gap-4" aria-label="Centroid map">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-1 bg-slate-950 p-1 rounded-xl border border-slate-800">
            <button
              onClick={() => setVizMode('pca')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold ${
                vizMode === 'pca' ? 'bg-purple-600 text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Sparkles className="size-3.5" />
              <span>PCA projection</span>
            </button>
            <button
              onClick={() => setVizMode('scatter')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold ${
                vizMode === 'scatter' ? 'bg-purple-600 text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <TrendingUp className="size-3.5" />
              <span>Feature pair</span>
            </button>
          </div>

          {vizMode === 'scatter' && (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <label className="flex items-center gap-1.5">
                <span className="text-slate-400">X:</span>
                <select value={xAxisFeature} onChange={(e) => setXAxisFeature(e.target.value)} className={INPUT}>
                  {featureNames.map((fn) => (
                    <option key={fn} value={fn}>
                      {FEATURE_GROUPS[fn]?.label || fn}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex items-center gap-1.5">
                <span className="text-slate-400">Y:</span>
                <select value={yAxisFeature} onChange={(e) => setYAxisFeature(e.target.value)} className={INPUT}>
                  {featureNames.map((fn) => (
                    <option key={fn} value={fn}>
                      {FEATURE_GROUPS[fn]?.label || fn}
                    </option>
                  ))}
                </select>
              </label>
              <button
                onClick={() => setUseSourceUnits((u) => !u)}
                className="px-2.5 py-1.5 rounded-lg border border-slate-700 bg-slate-950 text-slate-300 hover:text-white"
              >
                {useSourceUnits ? 'Source units' : 'Scaled [-3, 3]'}
              </button>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-4 text-xs text-slate-300">
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={showDriftVectors} onChange={(e) => setShowDriftVectors(e.target.checked)} className="rounded bg-slate-950 border-slate-700 text-purple-600" />
              <span>Drift arrows</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={scaleBubbleSize} onChange={(e) => setScaleBubbleSize(e.target.checked)} className="rounded bg-slate-950 border-slate-700 text-purple-600" />
              <span>Size by offers</span>
            </label>
          </div>
        </div>

        <div className="rounded-2xl border border-slate-800 overflow-hidden bg-slate-950 p-2">
          <PlotlyChart data={plotData} layout={plotLayout} />
          {vizMode === 'pca' && pc1Details && pc2Details && (
            <div className="mx-1 mt-1 px-3 py-2 rounded-lg bg-slate-900/60 border border-slate-800 text-[11px] text-slate-400 flex flex-col md:flex-row gap-2 md:gap-6 justify-between">
              <div>
                <span className="font-semibold text-slate-200">PC1 ({pc1Details.variancePercent}% var): {pc1Details.shortName}</span>{' '}
                <span className="text-slate-500">({pc1Details.topDrivers.map((d) => `${d.label} ${d.coefficient >= 0 ? '+' : ''}${d.coefficient.toFixed(2)}`).join(', ')})</span>
              </div>
              <div>
                <span className="font-semibold text-slate-200">PC2 ({pc2Details.variancePercent}% var): {pc2Details.shortName}</span>{' '}
                <span className="text-slate-500">({pc2Details.topDrivers.map((d) => `${d.label} ${d.coefficient >= 0 ? '+' : ''}${d.coefficient.toFixed(2)}`).join(', ')})</span>
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Centroids table */}
      <section className="bg-slate-900 border border-slate-800 rounded-2xl p-6 flex flex-col gap-3" aria-label="Centroids and segments">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-200">Segments in grouping #{selected.id} ({centroids.length})</h2>
          <span className="text-xs text-slate-500">Weekly anchor drift limit: max 1.0 (Euclidean)</span>
        </div>

        <div className="overflow-x-auto rounded-xl border border-slate-800">
          <table className="min-w-full divide-y divide-slate-800 text-left text-xs">
            <thead className="bg-slate-950/70 text-slate-400 font-semibold uppercase tracking-wider">
              <tr>
                <th className="px-4 py-3">Centroid</th>
                <th className="px-4 py-3">Segment</th>
                <th className="px-4 py-3">Offers</th>
                <th className="px-4 py-3">Inherited</th>
                <th className="px-4 py-3">Anchor drift</th>
                <th className="px-4 py-3 text-right">Features</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/80 bg-slate-900/40">
              {centroids.map((c, idx) => {
                const drift = centroidDrifts[idx] ?? 0
                const driftColor = drift > 0.5 ? 'text-rose-400' : drift > 0.1 ? 'text-amber-400' : 'text-slate-300'
                return (
                  <tr key={c.id} className="hover:bg-slate-800/40">
                    <td className="px-4 py-3 font-mono text-slate-400">#{c.id}</td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        <span className="size-2.5 rounded-full shrink-0" style={{ backgroundColor: segmentColor(c.segment.id, segmentList) }} />
                        {selected.marking === 'Promoted' ? (
                          <a href={href(['segments', c.segment.id])} className="font-semibold text-slate-100 hover:underline">
                            {c.segment?.name || `Segment #${c.segment?.id}`}
                          </a>
                        ) : (
                          <span className="font-semibold text-slate-200">{c.segment?.name || `Segment #${c.segment?.id}`}</span>
                        )}
                        <span className="text-slate-500 font-mono text-[11px]">#{c.segment?.id}</span>
                      </div>
                    </td>
                    <td className="px-4 py-3 font-mono text-slate-200">{c.size}</td>
                    <td className="px-4 py-3">
                      {c.inherited === true ? (
                        <span className="px-2 py-0.5 rounded text-[11px] bg-slate-800 text-slate-200 border border-slate-700">Inherited</span>
                      ) : c.inherited === false ? (
                        <span className="px-2 py-0.5 rounded text-[11px] bg-amber-950/60 text-amber-300 border border-amber-800">New</span>
                      ) : (
                        <span className="text-slate-500">—</span>
                      )}
                    </td>
                    <td className={`px-4 py-3 font-mono font-semibold ${driftColor}`}>{drift.toFixed(4)}</td>
                    <td className="px-4 py-3 text-right">
                      <button
                        onClick={() => setInspectedCentroid(c)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium"
                      >
                        <span>Inspect 19 features</span>
                        <ChevronRight className="size-3" />
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Feature Inspector Modal */}
      {inspectedCentroid && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm" onClick={() => setInspectedCentroid(null)}>
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Centroid #${inspectedCentroid.id} feature breakdown`}
            onClick={(e) => e.stopPropagation()}
            className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-4xl max-h-[90vh] shadow-2xl flex flex-col overflow-hidden"
          >
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-800 bg-slate-950/60">
              <div className="flex items-center gap-2">
                <SlidersHorizontal className="size-4 text-slate-400" />
                <h3 className="text-base font-bold text-slate-100">Centroid #{inspectedCentroid.id} features</h3>
                <span className="text-xs text-slate-300 px-2 py-0.5 bg-slate-800 rounded">
                  {inspectedCentroid.segment?.name || `Segment #${inspectedCentroid.segment?.id}`}
                </span>
              </div>
              <button onClick={() => setInspectedCentroid(null)} aria-label="Close" className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800">
                <X className="size-5" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto flex flex-col gap-4">
              <p className="text-xs text-slate-400">
                19 aggregated features over the feature window. Scaled values use robust IQR scaling <code>(value − median) / IQR</code>, clipped to ±3.
              </p>

              <div className="overflow-x-auto rounded-xl border border-slate-800">
                <table className="min-w-full divide-y divide-slate-800 text-left text-xs font-mono">
                  <thead className="bg-slate-950/80 text-slate-400 font-semibold uppercase">
                    <tr>
                      <th className="px-3.5 py-2.5">Feature</th>
                      <th className="px-3.5 py-2.5">Group</th>
                      <th className="px-3.5 py-2.5">Scaled (current)</th>
                      <th className="px-3.5 py-2.5">Anchor (baseline)</th>
                      <th className="px-3.5 py-2.5">Weekly shift</th>
                      <th className="px-3.5 py-2.5">Source units</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/80 bg-slate-900/40">
                    {featureNames.map((fn, idx) => {
                      const scaledVal = inspectedCentroid.scaled[idx] ?? 0
                      const anchorVal = inspectedCentroid.anchor[idx] ?? 0
                      const sourceVal = inspectedCentroid.source[idx] ?? 0
                      const shift = scaledVal - anchorVal
                      const meta = FEATURE_GROUPS[fn]
                      return (
                        <tr key={fn} className="hover:bg-slate-800/40">
                          <td className="px-3.5 py-2 font-semibold text-slate-200">{meta?.label || fn}</td>
                          <td className="px-3.5 py-2 text-slate-400">{meta?.group || '—'}</td>
                          <td className="px-3.5 py-2 text-slate-100">{scaledVal.toFixed(4)}</td>
                          <td className="px-3.5 py-2 text-slate-300">{anchorVal.toFixed(4)}</td>
                          <td className="px-3.5 py-2">
                            <span className={Math.abs(shift) > 0.05 ? (shift > 0 ? 'text-amber-300' : 'text-sky-300') : 'text-slate-400'}>
                              {shift > 0 ? `+${shift.toFixed(4)}` : shift.toFixed(4)}
                            </span>
                          </td>
                          <td className="px-3.5 py-2 text-slate-400">{sourceVal.toFixed(4)}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="flex justify-end px-6 py-3 border-t border-slate-800 bg-slate-950/60">
              <button onClick={() => setInspectedCentroid(null)} className="px-4 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold">
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
