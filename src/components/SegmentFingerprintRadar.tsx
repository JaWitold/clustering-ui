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
  /** Optional baseline plotted as a 2px dashed outline; omit for median (when useMedianBaseline) or single-profile mode. */
  baseline?: FingerprintVectorInput | null
  /** Short reference label shown in `"No material drift vs <baselineShortName>"` (defaults to `baseline.label`). */
  baselineShortName?: string
  /** When `baseline` is omitted, plot the typical 60%-radius market median ring as dashed reference. */
  useMedianBaseline?: boolean
  /** Message shown in the legend slot when no baseline exists (e.g. a new segment). */
  emptyBaselineNote?: string
  /** Accent hex color or CSS color for the current polygon (defaults to `--primary`). */
  accentColor?: string
  /** Render the DIMENSION BREAKDOWN panel side-by-side (`lg:grid-cols-[1.15fr_1fr]`) / stacked on mobile. */
  showSummary?: boolean
  /** Render a compact 5-Dimension Drivers list below the legend on `lg:` screens (used in Segment Detail). */
  compactDriversList?: boolean
  /** Externally highlighted category group (e.g. synced with table row hover). */
  activeGroup?: string | null
  /** Called with the hovered/focused spoke's FEATURE_GROUPS category name (or null on blur/leave). */
  onHoveredGroupChange?: (group: string | null) => void
  /** Force compact short spoke labels (`Price Pos.`, `Cuts/Hikes`), e.g. in narrow cards & drawers. */
  compactLabels?: boolean
  /** ARIA label for the SVG radar element. */
  ariaLabel?: string
}

const SHORT_DRIVER_NAMES: Record<string, string> = {
  priceLevel: 'Best',
  gapToBest: 'Gap',
  firstPositionShare: '#1 share',
  competitors: 'Sellers',
  density5Pct: 'Within 5%',
  spreadTop3: 'Spread',
  changeRateTop3: 'Top-3',
  changeRateMedian: 'Median rate',
  activeChangers: 'Repricers',
  leaderChurn: 'Churn',
  reactionTime: 'Undercut',
  reactionTimeMissing: 'Unanswered',
  undercutRate: 'Undercuts',
  cutHikeBalance: 'Balance',
  cutSize: 'Cut',
  hikeSize: 'Hike',
  bestTrend: 'Trend',
  bestAccel: 'Accel',
  bestVolatility: 'Swings',
}

const subscribeNarrow = (cb: () => void) => {
  const mql = window.matchMedia('(max-width: 639px)')
  mql.addEventListener('change', cb)
  return () => mql.removeEventListener('change', cb)
}

const VIEW_W = 360
const VIEW_H = 316
const CX = 180
const CY = 134
const RADIUS = 96
const RINGS = [20, 40, 60, 80, 100] as const

function polarPoint(axisIdx: number, radiusPct: number, rScale = RADIUS): { x: number; y: number } {
  const angle = -Math.PI / 2 + (axisIdx * 2 * Math.PI) / FINGERPRINT_AXES.length
  const r = (Math.max(0, Math.min(100, radiusPct)) / 100) * rScale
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
  return { x, y: y + (Math.sin(angle) < -0.5 ? -4 : Math.sin(angle) > 0.5 ? 7 : 4), textAnchor }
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

function directionPlainLabel(dir: FingerprintDirection): string {
  if (dir === 'up') return '↑ Higher'
  if (dir === 'down') return '↓ Lower'
  return 'Typical'
}

/**
 * Reusable 5-axis Segment Fingerprint pentagon radar (`Price Position`, `Competition`, `Dynamics`, `Cuts vs Hikes`, `Volatility`)
 * using real business units in breakdowns/tooltips and resting typical median at 60% radius.
 */
export const SegmentFingerprintRadar: React.FC<SegmentFingerprintRadarProps> = ({
  current,
  baseline = null,
  baselineShortName,
  useMedianBaseline = false,
  emptyBaselineNote,
  accentColor = 'var(--primary)',
  showSummary = false,
  compactDriversList = false,
  activeGroup = null,
  onHoveredGroupChange,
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

  const hasMaterialDrift = useMemo(
    () => comparisonAxes.some((ax) => ax.direction !== 'flat'),
    [comparisonAxes],
  )

  const currentScores = comparisonAxes.map((a) => a.score)
  const baselineScores = comparisonAxes.map((a) => a.baselineScore)

  const dotFill = (dir: FingerprintDirection) => {
    if (dir === 'up') return isDark ? '#f59e0b' : '#d97706'
    if (dir === 'down') return isDark ? '#38bdf8' : '#0284c7'
    return isDark ? '#94a3b8' : '#64748b'
  }

  const selectAxis = (idx: number | null) => {
    setHoveredIdx(idx)
    onHoveredGroupChange?.(idx !== null ? comparisonAxes[idx].group : null)
  }

  const externalIdx = useMemo(() => {
    if (!activeGroup) return null
    const idx = comparisonAxes.findIndex((ax) => ax.group === activeGroup)
    return idx >= 0 ? idx : null
  }, [activeGroup, comparisonAxes])

  const effectiveHoveredIdx = hoveredIdx !== null ? hoveredIdx : externalIdx
  const activeAxis = hoveredIdx !== null ? comparisonAxes[hoveredIdx] : null

  const radarBlock = (
    <div className="flex flex-col items-center">
      <div
        className={`relative w-full ${
          showSummary ? 'max-w-[440px] h-[320px] sm:h-[360px]' : 'max-w-[360px] h-[255px] sm:h-[285px]'
        } flex items-center justify-center select-none`}
      >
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
              stroke={ring === 60 ? 'rgba(148, 163, 184, 0.38)' : 'rgba(148, 163, 184, 0.25)'}
              strokeWidth={ring === 60 ? 1.25 : 1}
              strokeDasharray={ring === 60 ? '3 3' : undefined}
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
                stroke="rgba(148, 163, 184, 0.25)"
                strokeWidth={1}
              />
            )
          })}

          {/* Baseline dashed polygon */}
          {hasReferenceOverlay && (
            <polygon
              points={polygonPoints(baselineScores)}
              fill="none"
              stroke="rgba(148, 163, 184, 0.55)"
              strokeWidth={2}
              strokeDasharray="5 4"
            />
          )}

          {/* Current active polygon */}
          <polygon
            points={polygonPoints(currentScores)}
            fill={`url(#${gradientId})`}
            stroke={accentColor}
            strokeWidth={2.25}
            strokeLinejoin="round"
          />

          {/* Spoke labels */}
          {comparisonAxes.map((axis, idx) => {
            const pos = labelAnchor(idx)
            const isActive = effectiveHoveredIdx === idx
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

          {/* Interactive vertices colored by directional shift */}
          {comparisonAxes.map((axis, idx) => {
            const pt = polarPoint(idx, axis.score)
            const isHovered = effectiveHoveredIdx === idx
            const color = hasReferenceOverlay ? dotFill(axis.direction) : accentColor
            const stateText = hasReferenceOverlay ? directionPlainLabel(axis.direction) : ''
            const driverDetail = axis.topDriver
              ? `, ${axis.topDriver.label}: ${
                  axis.topDriver.fromText && axis.topDriver.toText
                    ? `${axis.topDriver.fromText} to ${axis.topDriver.toText} (${axis.topDriver.deltaText})`
                    : axis.topDriver.deltaText
                }`
              : ''
            return (
              <g
                key={`dot-${axis.key}`}
                transform={`translate(${pt.x}, ${pt.y})`}
                tabIndex={0}
                role="button"
                aria-label={`${axis.label}${stateText ? ` · ${stateText}` : ''}${driverDetail}`}
                className="cursor-pointer focus:outline-none"
                onMouseEnter={() => selectAxis(idx)}
                onMouseLeave={() => selectAxis(null)}
                onFocus={() => selectAxis(idx)}
                onBlur={() => selectAxis(null)}
                onClick={() => selectAxis(hoveredIdx === idx ? null : idx)}
              >
                <circle r={15} fill="transparent" />
                {isHovered && <circle r={8.5} fill={color} opacity={0.22} />}
                <circle r={isHovered ? 5.75 : 4.5} fill={color} stroke="var(--card)" strokeWidth={1.75} />
              </g>
            )
          })}
        </svg>

        {/* Interactive hover / focus / tap tooltip strictly in business metrics & plain states */}
        {activeAxis && (
          <div
            role="status"
            className="pointer-events-none absolute bottom-1 left-1/2 -translate-x-1/2 z-10 w-[min(22.5rem,calc(100%-0.5rem))] rounded-lg border border-border bg-popover/95 backdrop-blur-sm px-2.5 py-2 shadow-md text-[11px]"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-foreground">{activeAxis.label}</span>
              {hasReferenceOverlay && (
                <span className={`font-medium shrink-0 ${directionColorClass(activeAxis.direction)}`}>
                  {directionPlainLabel(activeAxis.direction)}
                </span>
              )}
            </div>
            {activeAxis.topDriver && (
              <div className="mt-0.5 flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 text-muted-foreground">
                <span className="truncate">{activeAxis.topDriver.label}</span>
                <span className="font-mono tabular-nums shrink-0 text-foreground font-medium">
                  {activeAxis.topDriver.fromText && activeAxis.topDriver.toText ? (
                    <>
                      <span>{activeAxis.topDriver.fromText}</span>
                      <span className="text-muted-foreground"> → </span>
                      <span>{activeAxis.topDriver.toText}</span>{' '}
                      <span className={directionColorClass(activeAxis.direction)}>({activeAxis.topDriver.deltaText})</span>
                    </>
                  ) : (
                    activeAxis.topDriver.deltaText
                  )}
                </span>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Legend */}
      <div className="mt-1 flex flex-wrap items-center justify-center gap-x-5 gap-y-1 text-[11px] text-muted-foreground">
        {emptyBaselineNote && !hasExplicitBaseline && !useMedianBaseline ? (
          <span>{emptyBaselineNote}</span>
        ) : (
          <>
            <span className="inline-flex items-center gap-1.5 text-foreground font-medium">
              <span className="inline-block w-4 h-0.5 rounded-full" style={{ backgroundColor: accentColor }} aria-hidden="true" />
              <span>{current.label}</span>
            </span>
            {hasReferenceOverlay && (
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-block w-4 border-t-2 border-dashed border-slate-400/60" aria-hidden="true" />
                <span>{baseline?.label ?? 'Market median'}</span>
              </span>
            )}
          </>
        )}
      </div>

      {compactDriversList && (
        <div
          className="hidden lg:flex flex-col w-full mt-3 pt-2.5 border-t border-border/70 divide-y divide-border/50"
          aria-label="5-dimension drivers"
        >
          {summaryRows.map((row) => {
            const idx = FINGERPRINT_AXES.findIndex((a) => a.key === row.key)
            const isActive = effectiveHoveredIdx === idx
            const shortName = row.topDriver ? SHORT_DRIVER_NAMES[row.topDriver.fn] ?? row.topDriver.label : ''
            return (
              <button
                key={row.key}
                type="button"
                onMouseEnter={() => selectAxis(idx)}
                onMouseLeave={() => selectAxis(null)}
                onFocus={() => selectAxis(idx)}
                onBlur={() => selectAxis(null)}
                onClick={() => selectAxis(hoveredIdx === idx ? null : idx)}
                className={`w-full flex items-center justify-between gap-2 px-1.5 py-1.5 rounded text-left text-xs transition-colors ${
                  isActive ? 'bg-muted/65' : 'hover:bg-muted/35'
                }`}
              >
                <span className="text-foreground font-medium shrink-0">{row.shortLabel}</span>
                {row.direction === 'flat' || !row.topDriver ? (
                  <span className="text-muted-foreground font-mono text-[11px]">· Typical</span>
                ) : (
                  <span className={`font-mono tabular-nums text-[11px] truncate font-medium ${directionColorClass(row.direction)}`}>
                    {directionArrow(row.direction)} {shortName}: {row.topDriver.deltaText}
                  </span>
                )}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )

  if (!showSummary) return radarBlock

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[1.15fr_1fr] gap-6 items-center">
      {radarBlock}

      <div className="flex flex-col min-w-0">
        <div className="pb-2 border-b border-border/70 flex flex-wrap items-baseline justify-between gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            Dimension Breakdown
          </span>
          {hasReferenceOverlay && !hasMaterialDrift && (
            <span className="text-[11px] text-muted-foreground">
              No material drift vs {baselineShortName ?? baseline?.label ?? 'baseline'}
            </span>
          )}
        </div>
        <div className="divide-y divide-border/60">
          {summaryRows.map((row) => {
            const idx = FINGERPRINT_AXES.findIndex((a) => a.key === row.key)
            const isHovered = effectiveHoveredIdx === idx
            return (
              <button
                key={row.key}
                type="button"
                onMouseEnter={() => selectAxis(idx)}
                onMouseLeave={() => selectAxis(null)}
                onFocus={() => selectAxis(idx)}
                onBlur={() => selectAxis(null)}
                onClick={() => selectAxis(hoveredIdx === idx ? null : idx)}
                className={`w-full flex flex-col gap-0.5 px-2 py-2.5 text-left transition-colors ${
                  isHovered ? 'bg-muted/60 rounded-md' : 'hover:bg-muted/35'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-foreground">{row.label}</span>
                  {hasReferenceOverlay && row.direction !== 'flat' && (
                    <span className={`text-[11px] font-medium ${directionColorClass(row.direction)}`}>
                      {directionPlainLabel(row.direction)}
                    </span>
                  )}
                </div>
                {row.topDriver && (
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="text-muted-foreground truncate">{row.topDriver.label}</span>
                    <span
                      className={`font-mono tabular-nums shrink-0 font-medium ${
                        hasReferenceOverlay ? directionColorClass(row.direction) : 'text-foreground'
                      }`}
                    >
                      {hasReferenceOverlay && `${directionArrow(row.direction)} `}
                      {row.topDriver.deltaText}
                    </span>
                  </div>
                )}
              </button>
            )
          })}
        </div>
      </div>
    </div>
  )
}
