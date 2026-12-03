import type { ScalerStat } from '../types/clustering.ts'
import { FEATURE_GROUPS } from '../types/clustering.ts'
import { decodeFeatureDelta, featureDisplayName } from './clusterComparison.ts'
import { TRAITS } from './featureFormat.ts'

export type FingerprintAxisKey = 'price_position' | 'competition' | 'dynamics' | 'cuts_hikes' | 'volatility'

export interface FingerprintAxisConfig {
  key: FingerprintAxisKey
  group: string
  label: string
  shortLabel: string
}

/** 5 clockwise spokes starting at 12 o'clock matching the UI wireframes. */
export const FINGERPRINT_AXES: FingerprintAxisConfig[] = [
  { key: 'price_position', group: 'Price Position', label: 'Price Position', shortLabel: 'Price Pos.' },
  { key: 'competition', group: 'Competition', label: 'Competition', shortLabel: 'Competition' },
  { key: 'dynamics', group: 'Dynamics', label: 'Dynamics', shortLabel: 'Dynamics' },
  { key: 'cuts_hikes', group: 'Cuts vs Hikes', label: 'Cuts vs Hikes', shortLabel: 'Cuts/Hikes' },
  { key: 'volatility', group: 'Trends', label: 'Volatility', shortLabel: 'Volatility' },
]

/** Market median rests at 60% of the outer pentagon radius so typical profiles stay legible. */
export const RESTING_MEDIAN_RADIUS = 60

/** Minimum radius shift (in 0–100 geometry space) treated as material structural change (Amber ↑ / Sky ↓). */
export const MATERIAL_FINGERPRINT_DELTA = 6

const RADIUS_IQR_CLAMP = 2.5
const SCALED_LIMIT = 3.0

export interface AxisTopDriver {
  fn: string
  label: string
  /** Formatted business-unit value (e.g. `€0.10`, `2.9`). */
  valueText: string
  scaledValue: number
}

export interface FingerprintAxisScore {
  key: FingerprintAxisKey
  group: string
  label: string
  shortLabel: string
  /** Radial position on 15–100 geometry scale (`60` = typical market offer). */
  score: number
  /** Mean IQR-scaled feature value in this category. */
  meanScaled: number
  /** Strongest feature in this category by |scaled|. */
  topDriver: AxisTopDriver | null
}

export interface FingerprintProfile {
  axes: FingerprintAxisScore[]
  topDriver: AxisTopDriver | null
}

export type FingerprintDirection = 'up' | 'down' | 'flat'

export interface FingerprintComparisonAxis {
  key: FingerprintAxisKey
  group: string
  label: string
  shortLabel: string
  score: number
  baselineScore: number
  delta: number
  direction: FingerprintDirection
  /** Feature with largest |currentScaled - baselineScaled| in this axis, formatted in business units. */
  topDriver: {
    fn: string
    label: string
    fromText?: string
    toText?: string
    deltaText: string
    scaledDelta: number
  } | null
}

/** Peak-weighted mean across features in a group so one 10× spike isn't diluted by flat metrics. */
export function peakWeightedCategoryScore(values: number[]): number {
  if (values.length === 0) return 0
  let weightedSum = 0
  let totalWeight = 0
  for (const raw of values) {
    const v = Number.isFinite(raw) ? raw : 0
    const weight = 0.15 + v * v
    weightedSum += v * weight
    totalWeight += weight
  }
  return totalWeight > 0 ? weightedSum / totalWeight : 0
}

/** Maps IQR-scaled feature values (`[-2.5, +2.5]`) to `[15, 100]` pentagon radius (`0 -> 60`). */
export function scaledToRadarRadius(scaled: number): number {
  if (!Number.isFinite(scaled)) return RESTING_MEDIAN_RADIUS
  if (scaled >= 0) {
    const clamped = Math.min(scaled, RADIUS_IQR_CLAMP)
    return RESTING_MEDIAN_RADIUS + (clamped / RADIUS_IQR_CLAMP) * (100 - RESTING_MEDIAN_RADIUS)
  }
  const clamped = Math.max(scaled, -RADIUS_IQR_CLAMP)
  return RESTING_MEDIAN_RADIUS + (clamped / RADIUS_IQR_CLAMP) * (RESTING_MEDIAN_RADIUS - 15)
}

function formatSourceFeatureValue(fn: string, sourceVal?: number, scaledVal = 0): string {
  if (sourceVal !== undefined && Number.isFinite(sourceVal) && TRAITS[fn]) {
    return TRAITS[fn].format(sourceVal)
  }
  return scaledVal >= 0.5 ? '↑ Higher' : scaledVal <= -0.5 ? '↓ Lower' : 'Typical'
}

function cleanZeroDeltaText(fn: string, deltaText: string): string {
  if (fn === 'competitors' && (deltaText === '0.0 sellers' || deltaText === '-0.0 sellers' || deltaText === '+0.0 sellers')) {
    return '0 sellers'
  }
  return deltaText
}

/** Aggregates 19-feature vector arrays into the 5-axis market fingerprint on a `[15, 100]` resting-60 radius scale. */
export function computeCategoryFingerprint(input: {
  featureNames: string[]
  scaled: number[]
  source?: number[]
}): FingerprintProfile {
  const { featureNames, scaled, source } = input
  const indexByGroup = new Map<string, number[]>()

  featureNames.forEach((fn, idx) => {
    const group = FEATURE_GROUPS[fn]?.group
    if (!group) return
    const arr = indexByGroup.get(group)
    if (arr) arr.push(idx)
    else indexByGroup.set(group, [idx])
  })

  let strongestOverall: AxisTopDriver | null = null
  let strongestOverallAbs = -1

  const axes: FingerprintAxisScore[] = FINGERPRINT_AXES.map((cfg) => {
    const indices = indexByGroup.get(cfg.group) ?? []
    if (indices.length === 0) {
      return {
        ...cfg,
        score: RESTING_MEDIAN_RADIUS,
        meanScaled: 0,
        topDriver: null,
      }
    }

    const groupValues: number[] = []
    let bestIdx = indices[0]
    let bestAbs = -1

    for (const idx of indices) {
      const z = Number.isFinite(scaled[idx]) ? scaled[idx] : 0
      groupValues.push(z)
      if (Math.abs(z) > bestAbs) {
        bestAbs = Math.abs(z)
        bestIdx = idx
      }
    }

    const peakWeightedScaled = peakWeightedCategoryScore(groupValues)
    const bestFn = featureNames[bestIdx]
    const bestScaled = Number.isFinite(scaled[bestIdx]) ? scaled[bestIdx] : 0
    const bestDriver: AxisTopDriver = {
      fn: bestFn,
      label: featureDisplayName(bestFn),
      valueText: formatSourceFeatureValue(bestFn, source?.[bestIdx], bestScaled),
      scaledValue: bestScaled,
    }

    if (bestAbs > strongestOverallAbs) {
      strongestOverallAbs = bestAbs
      strongestOverall = bestDriver
    }

    return {
      ...cfg,
      score: Math.round(scaledToRadarRadius(peakWeightedScaled)),
      meanScaled: peakWeightedScaled,
      topDriver: bestDriver,
    }
  })

  return { axes, topDriver: strongestOverall }
}

/** Builds a typical market median baseline resting cleanly at 60% radius across all 5 spokes. */
export function buildMarketMedianFingerprint(): FingerprintProfile {
  return {
    axes: FINGERPRINT_AXES.map((cfg) => ({
      ...cfg,
      score: RESTING_MEDIAN_RADIUS,
      meanScaled: 0,
      topDriver: null,
    })),
    topDriver: null,
  }
}

/** Compares two 19-feature vectors across the 5 fingerprint spokes and extracts business-unit drivers. */
export function compareCategoryFingerprints(params: {
  featureNames: string[]
  currentScaled: number[]
  currentSource?: number[]
  baselineScaled: number[]
  baselineSource?: number[]
  materialThreshold?: number
}): FingerprintComparisonAxis[] {
  const {
    featureNames,
    currentScaled,
    currentSource,
    baselineScaled,
    baselineSource,
    materialThreshold = MATERIAL_FINGERPRINT_DELTA,
  } = params

  const currentProfile = computeCategoryFingerprint({
    featureNames,
    scaled: currentScaled,
    source: currentSource,
  })
  const baselineProfile = computeCategoryFingerprint({
    featureNames,
    scaled: baselineScaled,
    source: baselineSource,
  })

  const indexByGroup = new Map<string, number[]>()
  featureNames.forEach((fn, idx) => {
    const group = FEATURE_GROUPS[fn]?.group
    if (!group) return
    const arr = indexByGroup.get(group)
    if (arr) arr.push(idx)
    else indexByGroup.set(group, [idx])
  })

  return FINGERPRINT_AXES.map((cfg, axisIdx) => {
    const cur = currentProfile.axes[axisIdx]
    const base = baselineProfile.axes[axisIdx]
    const delta = cur.score - base.score
    const direction: FingerprintDirection =
      delta >= materialThreshold ? 'up' : delta <= -materialThreshold ? 'down' : 'flat'

    const indices = indexByGroup.get(cfg.group) ?? []
    let topDriver: FingerprintComparisonAxis['topDriver'] = null

    if (indices.length > 0) {
      let bestIdx = indices[0]
      let bestAbs = -1
      for (const idx of indices) {
        const diff = Math.abs((currentScaled[idx] ?? 0) - (baselineScaled[idx] ?? 0))
        if (diff > bestAbs) {
          bestAbs = diff
          bestIdx = idx
        }
      }

      const fn = featureNames[bestIdx]
      const cZ = currentScaled[bestIdx] ?? 0
      const bZ = baselineScaled[bestIdx] ?? 0
      const scaledDelta = cZ - bZ

      if (currentSource && baselineSource && Number.isFinite(currentSource[bestIdx]) && Number.isFinite(baselineSource[bestIdx])) {
        const decoded = decodeFeatureDelta(fn, baselineSource[bestIdx], currentSource[bestIdx], bZ, cZ)
        topDriver = {
          fn,
          label: featureDisplayName(fn),
          fromText: decoded.fromText,
          toText: decoded.toText,
          deltaText: cleanZeroDeltaText(fn, decoded.deltaText),
          scaledDelta,
        }
      } else {
        topDriver = {
          fn,
          label: featureDisplayName(fn),
          deltaText: direction === 'up' ? '↑ Higher' : direction === 'down' ? '↓ Lower' : 'No change',
          scaledDelta,
        }
      }
    }

    return {
      ...cfg,
      score: cur.score,
      baselineScore: base.score,
      delta,
      direction,
      topDriver,
    }
  })
}

/** Aligns an offer's source-space `features` record with `featureNames` and computes robust IQR-scaled values. */
export function extractOfferVectorArrays(
  featureNames: string[],
  features: Record<string, number>,
  scales?: Record<string, ScalerStat>,
): { source: number[]; scaled: number[] } {
  const source: number[] = []
  const scaled: number[] = []
  for (const name of featureNames) {
    const raw = features[name] ?? 0
    source.push(raw)
    const stat = scales?.[name]
    const z = stat && stat.scale > 0 ? (raw - stat.center) / stat.scale : raw
    scaled.push(Number.isFinite(z) ? Math.max(-SCALED_LIMIT, Math.min(SCALED_LIMIT, z)) : 0)
  }
  return { source, scaled }
}

export interface RankedSegmentTrait {
  name: string
  index: number
  scaled: number
  absScaled: number
  direction: FingerprintDirection
  group: string | null
}

/** Ranks segment traits strictly by `|scaled|` descending and filters material shifts (`>= 0.15` IQR). */
export function rankSegmentTraits(
  featureNames: string[],
  scaled: number[],
  threshold = 0.15,
): { allRanked: RankedSegmentTrait[]; keyShifts: RankedSegmentTrait[] } {
  const allRanked: RankedSegmentTrait[] = featureNames
    .map((name, index) => {
      const z = Number.isFinite(scaled[index]) ? scaled[index] : 0
      const absScaled = Math.abs(z)
      const direction: FingerprintDirection = z >= threshold ? 'up' : z <= -threshold ? 'down' : 'flat'
      return {
        name,
        index,
        scaled: z,
        absScaled,
        direction,
        group: FEATURE_GROUPS[name]?.group ?? null,
      }
    })
    .filter((item) => Boolean(TRAITS[item.name]))
    .sort((a, b) => b.absScaled - a.absScaled)

  return {
    allRanked,
    keyShifts: allRanked.filter((t) => t.direction !== 'flat'),
  }
}
