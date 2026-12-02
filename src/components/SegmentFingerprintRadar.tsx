import React, { useMemo, useState, useSyncExternalStore } from 'react'
import { useTheme } from './theme-provider'
import {
  FINGERPRINT_AXES,
  MATERIAL_FINGERPRINT_DELTA,
  buildMarketMedianFingerprint,
  compareCategoryFingerprints,
  computeCategoryFingerprint,
  type FingerprintComparisonAxis,
  type FingerprintDirection,
} from '../utils/fingerprint'

export interface FingerprintVectorInput {
  label: string
  featureNames: string[]
  scaled: number[]
  source?: number[]
}

export interface SegmentFingerprintRadarProps {
  /** Primary profile plotted with solid stroke & 20% opacity fill. */
  current: FingerprintVectorInput
  /** Optional baseline plotted as a 1.5px dashed outline; omit for median (when showMedianBaseline) or single-profile mode. */
  baseline?: FingerprintVectorInput | null
  /** When `baseline` is omitted, plot the flat 50-percentile market median ring as dashed reference. */
  useMedianBaseline?: boolean
  /** Message shown in the legend slot when no baseline exists (e.g. a new segment). */
  emptyBaselineNote?: string
  /** Accent hex color or CSS color for the current polygon (defaults to `--primary`). */
  accentColor?: string
  /** Render the 5-Dimension Summary side-by-side (desktop) / stacked grid (mobile) alongside the radar. */
  showSummary?: boolean
  /** Force compact short spoke labels (`Price Pos.`, `Cuts/Hikes`), e.g. in narrow cards & drawers. */
  compactLabels?: boolean
  /** Optional click/tap handler hint for ARIA label. */
  ariaLabel?: string
}

const subscribeNarrow = (cb: () => void) => {
  const mql = window.matchMedia('(max-width: 639px)')
  mql.addEventListener('change', cb)
  return () => mql.removeEventListener('change', cb)
}

const VIEW_W = 340
const VIEW_H = 268
const CX = 170
const CY = 106
const RADIUS = 70
const RINGS = [25, 50, 75, 100] as const

function polarPoint(axisIdx: number, score: number, rScale = RADIUS): { x: number; y: number } {
  const angle = -Math.PI / 2 + (axisIdx * 2 * Math.PI) / FINGERPRINT_AXES.length
  const r = (Math.max(0, Math.min(100, score)) / 100) * rScale
  return {
    x: CX + r * Math.cos(angle),
    y: CY + r * Math.sin(angle),
  }
}

function polygonPoints(scores: number[], rScale = RADIUS): string {
  return scores
    .map((score, i) => {
      const pt = polarPoint(i, score, rScale)
      return `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`
    })
    .join(' ')
}

function labelAnchor(axisIdx: number): { x: number; y: number; textAnchor: 'start' | 'middle' | 'end' } {
  const angle = -Math.PI / 2 + (axisIdx * 2 * Math.PI) / FINGERPRINT_AXES.length
  const r = RADIUS + 18
  const x = CX + r * Math.cos(angle)
  const y = CY + r * Math.sin(angle)
  const cos = Math.cos(angle)
  const textAnchor = Math.abs(cos) < 0.2 ? 'middle' : cos > 0 ? 'start' : 'end'
  return { x, y: y + (Math.sin(angle) < -0.5 ? -4 : Math.sin(angle) > 0.5 ? 8 : 3), textAnchor }
}

function directionColorClass(dir: FingerprintDirection): string {
  if (dir === 'up') return 'text-amber-700 dark:text-amber-300'
  if (dir === 'down') return 'text-sky-700 dark:text-sky-300'
  return 'text-muted-foreground'
}

function directionArrow(dir: FingerprintDirection): string {
  if (dir === 'up') return '↑'
  if (dir === 'down') return '↓'
  return '·'
}

function formatSignedPts(delta: number): string {
  if (delta > 0) return `+${delta}`
  return `${delta}`
}

/**
 * Reusable 5-axis Segment Fingerprint pentagon radar (`Price Position`, `Competition`, `Dynamics`, `Cuts vs Hikes`, `Volatility`)
 * on a 0–100 catalog percentile scale (`50` = market median).
 */
export const SegmentFingerprintRadar: React.FC<SegmentFingerprintRadarProps> = ({
  current,
  baseline = null,
  useMedianBaseline = false,
  emptyBaselineNote,
  accentColor = 'var(--primary)',
  showSummary = false,
  compactLabels = false,
  ariaLabel = 'Segment 5-axis market fingerprint',
}) => {
  const { resolvedTheme } = useTheme()
  const isDark = resolvedTheme === 'dark'
  const isNarrowViewport = useSyncExternalStore(subscribeNarrow, () => window.matchMedia('(max-width: 639px)').matches, () => false)
  const useShort = compactLabels || isNarrowViewport

  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null)
  const gradientId = React.useId().replace(/:/g, '')

  const hasExplicitBaseline = baseline !== null && baseline !== undefined
  const hasReferenceOverlay = hasExplicitBaseline || useMedianBaseline

  const currentProfile = useMemo(
    () =>
      computeCategoryFingerprint({
        featureNames: current.featureNames,
        scaled: current.scaled,
        source: current.source,
      }),
    [current.featureNames, current.scaled, current.source],
  )

  const comparisonAxes: FingerprintComparisonAxis[] = useMemo(() => {
    if (hasExplicitBaseline && baseline) {
      return compareCategoryFingerprints({
        featureNames: current.featureNames,
        currentScaled: current.scaled,
        currentSource: current.source,
        baselineScaled: baseline.scaled,
        baselineSource: baseline.source,
      })
    }
    const medianProfile = buildMarketMedianFingerprint()
    return currentProfile.axes.map((ax, i) => {
      const baseScore = medianProfile.axes[i].score
      const delta = ax.score - baseScore
      const direction: FingerprintDirection =
        delta >= MATERIAL_FINGERPRINT_DELTA ? 'up' : delta <= -MATERIAL_FINGERPRINT_DELTA ? 'down' : 'flat'
      return {
        key: ax.key,
        group: ax.group,
        label: ax.label,
        shortLabel: ax.shortLabel,
        score: ax.score,
        baselineScore: baseScore,
        delta,
        direction,
        topDriver: ax.topDriver
          ? {
              fn: ax.topDriver.fn,
              label: ax.topDriver.label,
              deltaText: ax.topDriver.valueText,
              scaledDelta: ax.topDriver.scaledValue,
            }
          : null,
      }
    })
  }, [hasExplicitBaseline, baseline, current.featureNames, current.scaled, current.source, currentProfile])

  const summaryRows = useMemo(
    () => [...comparisonAxes].sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta)),
    [comparisonAxes],
  )

  const topSummaryDriver = useMemo(() => {
    const firstChanged = summaryRows.find((r) => r.topDriver)
    return firstChanged?.topDriver ?? null
  }, [summaryRows])

  const currentScores = comparisonAxes.map((a) => a.score)
  const baselineScores = comparisonAxes.map((a) => a.baselineScore)

  const dotFill = (dir: FingerprintDirection) => {
    if (dir === 'up') return isDark ? '#f59e0b' : '#d97706'
    if (dir === 'down') return isDark ? '#38bdf8' : '#0284c7'
    return isDark ? '#94a3b8' : '#64748b'
  }

  const activeAxis = hoveredIdx !== null ? comparisonAxes[hoveredIdx] : null

  const radarBlock = (
    <div className="flex flex-col items-center">
      <div className="relative w-full max-w-[360px] h-[240px] sm:h-[270px] flex items-center justify-center select-none">
        <svg
          viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
          className="w-full h-full overflow-visible"
          role="img"
          aria-label={ariaLabel}
        >
          <defs>
            <radialGradient id={gradientId} cx="50%" cy="50%" r="60%">
              <stop offset="0%" stopColor={accentColor} stopOpacity={0.28} />
              <stop offset="100%" stopColor={accentColor} stopOpacity={0.1} />
            </radialGradient>
          </defs>

          {/* Concentric pentagon grid rings */}
          {RINGS.map((ring) => (
            <polygon
              key={ring}
              points={polygonPoints([ring, ring, ring, ring, ring])}
              fill="none"
              stroke="var(--border)"
              strokeWidth={ring === 50 ? 1.2 : 1}
              strokeDasharray={ring === 50 ? '3 3' : undefined}
              opacity={ring === 50 ? 0.95 : 0.65}
            />
          ))}

          {/* Radial spokes */}
          {FINGERPRINT_AXES.map((axis, idx) => {
            const outer = polarPoint(idx, 100)
            return (
              <line
                key={axis.key}
                x1={CX}
                y1={CY}
                x2={outer.x}
                y2={outer.y}
                stroke="var(--border)"
                strokeWidth={1}
                opacity={0.65}
              />
            )
          })}

          {/* Typical market 50 tick annotation */}
          <text
            x={CX + 3}
            y={CY - RADIUS * 0.5 + 10}
            fontSize="9"
            fill="var(--muted-foreground)"
            className="font-mono"
            opacity={0.85}
          >
            50
          </text>

          {/* Baseline dashed polygon */}
          {hasReferenceOverlay && (
            <polygon
              points={polygonPoints(baselineScores)}
              fill="none"
              stroke="var(--muted-foreground)"
              strokeWidth={1.5}
              strokeDasharray="4 3"
              opacity={0.85}
            />
          )}

          {/* Current active polygon */}
          <polygon
            points={polygonPoints(currentScores)}
            fill={`url(#${gradientId})`}
            stroke={accentColor}
            strokeWidth={2}
            strokeLinejoin="round"
          />

          {/* Spoke labels */}
          {comparisonAxes.map((axis, idx) => {
            const pos = labelAnchor(idx)
            const isActive = hoveredIdx === idx
            return (
              <text
                key={`label-${axis.key}`}
                x={pos.x}
                y={pos.y}
                textAnchor={pos.textAnchor}
                fontSize={useShort ? '11' : '11.5'}
                fontWeight={isActive ? 600 : 500}
                fill={isActive ? 'var(--foreground)' : 'var(--muted-foreground)'}
                className="transition-colors"
              >
                {useShort ? axis.shortLabel : axis.label}
              </text>
            )
          })}

          {/* Interactive vertices colored by directional delta */}
          {comparisonAxes.map((axis, idx) => {
            const pt = polarPoint(idx, axis.score)
            const isHovered = hoveredIdx === idx
            const color = hasReferenceOverlay ? dotFill(axis.direction) : accentColor
            return (
              <g
                key={`dot-${axis.key}`}
                transform={`translate(${pt.x}, ${pt.y})`}
                tabIndex={0}
                role="button"
                aria-label={`${axis.label}: ${axis.score} out of 100${hasReferenceOverlay ? ` (baseline ${axis.baselineScore}, delta ${formatSignedPts(axis.delta)})` : ''}`}
                className="cursor-pointer focus:outline-none"
                onMouseEnter={() => setHoveredIdx(idx)}
                onMouseLeave={() => setHoveredIdx((prev) => (prev === idx ? null : prev))}
                onFocus={() => setHoveredIdx(idx)}
                onBlur={() => setHoveredIdx((prev) => (prev === idx ? null : prev))}
                onClick={() => setHoveredIdx((prev) => (prev === idx ? null : idx))}
              >
                <circle r={15} fill="transparent" />
                {isHovered && <circle r={8} fill={color} opacity={0.22} />}
                <circle r={isHovered ? 5.5 : 4.25} fill={color} stroke="var(--card)" strokeWidth={1.75} />
              </g>
            )
          })}
        </svg>

        {/* Interactive hover / focus / tap tooltip */}
        {activeAxis && (
          <div
            role="status"
            className="pointer-events-none absolute bottom-1.5 left-1/2 -translate-x-1/2 z-10 w-[min(17.5rem,calc(100%-0.5rem))] rounded-lg border border-border bg-popover/95 backdrop-blur-sm px-2.5 py-2 shadow-md text-[11px]"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-foreground">{activeAxis.label}</span>
              <span className="font-mono tabular-nums text-foreground">
                {hasReferenceOverlay ? (
                  <>
                    <strong>{activeAxis.score}</strong>
                    <span className="text-muted-foreground"> vs {activeAxis.baselineScore} / 100</span>
                  </>
                ) : (
                  <>
                    <strong>{activeAxis.score}</strong>
                    <span className="text-muted-foreground"> / 100</span>
                  </>
                )}
              </span>
            </div>
            {activeAxis.topDriver && (
              <div className="mt-0.5 flex items-center justify-between gap-2 text-muted-foreground">
                <span className="truncate">{activeAxis.topDriver.label}</span>
                <span className={`font-mono tabular-nums shrink-0 font-medium ${hasReferenceOverlay ? directionColorClass(activeAxis.direction) : 'text-foreground'}`}>
                  {hasReferenceOverlay && `${directionArrow(activeAxis.direction)} `}
                  {activeAxis.topDriver.deltaText}
                </span>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Legend */}
      <div className="mt-1 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
        {emptyBaselineNote && !hasExplicitBaseline && !useMedianBaseline ? (
          <span>{emptyBaselineNote}</span>
        ) : (
          <>
            <span className="inline-flex items-center gap-1.5 text-foreground font-medium">
              <span className="inline-block w-3.5 h-0.5 rounded-full" style={{ backgroundColor: accentColor }} aria-hidden="true" />
              <span>{current.label}</span>
            </span>
            {hasReferenceOverlay && (
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-block w-3.5 border-t-[1.5px] border-dashed border-muted-foreground" aria-hidden="true" />
                <span>{baseline?.label ?? 'Market median'}</span>
              </span>
            )}
          </>
        )}
      </div>
    </div>
  )

  if (!showSummary) return radarBlock

  return (
    <div className="grid grid-cols-1 md:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)] gap-4 items-center">
      {radarBlock}

      <div className="flex flex-col gap-2 min-w-0">
        <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground pb-1 border-b border-border/70">
          5-Dimension Summary
        </div>
        <div className="grid grid-cols-2 md:grid-cols-1 gap-x-3 gap-y-1">
          {summaryRows.map((row) => {
            const idx = FINGERPRINT_AXES.findIndex((a) => a.key === row.key)
            const isHovered = hoveredIdx === idx
            return (
              <button
                key={row.key}
                type="button"
                onMouseEnter={() => setHoveredIdx(idx)}
                onMouseLeave={() => setHoveredIdx((prev) => (prev === idx ? null : prev))}
                onFocus={() => setHoveredIdx(idx)}
                onBlur={() => setHoveredIdx((prev) => (prev === idx ? null : prev))}
                onClick={() => setHoveredIdx((prev) => (prev === idx ? null : idx))}
                className={`flex items-center justify-between gap-2 rounded-md px-2 py-1 text-left text-xs transition-colors ${
                  isHovered ? 'bg-muted/70' : 'hover:bg-muted/40'
                }`}
              >
                <span className="text-foreground truncate">{useShort ? row.shortLabel : row.label}</span>
                {hasReferenceOverlay ? (
                  <span className={`font-mono tabular-nums shrink-0 font-medium ${directionColorClass(row.direction)}`}>
                    {directionArrow(row.direction)} {formatSignedPts(row.delta)}
                    <span className="hidden md:inline"> pts</span>
                  </span>
                ) : (
                  <span className="font-mono tabular-nums shrink-0 text-foreground font-medium">{row.score} / 100</span>
                )}
              </button>
            )
          })}
        </div>
        {topSummaryDriver && (
          <div className="mt-1 pt-2 border-t border-border/70 flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
            <span className="truncate">Top driver: {topSummaryDriver.label}</span>
            <span className="font-mono tabular-nums text-foreground font-medium shrink-0">{topSummaryDriver.deltaText}</span>
          </div>
        )}
      </div>
    </div>
  )
}
