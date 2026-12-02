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

/** Minimum percentile-point difference treated as a material directional shift (Amber ↑ / Sky ↓). */
export const MATERIAL_FINGERPRINT_DELTA = 8

const SCALED_LIMIT = 3.0
const LOGISTIC_SLOPE = 1.5

export interface AxisTopDriver {
  fn: string
  label: string
  /** Real business-unit value (or signed shift in comparison mode). */
  valueText: string
  scaledValue: number
}

export interface FingerprintAxisScore {
  key: FingerprintAxisKey
  group: string
  label: string
  shortLabel: string
  /** Integer percentile score on 0–100 scale (50 = typical market offer). */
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
  /** Feature with largest |currentScaled - baselineScaled| in this axis. */
  topDriver: {
    fn: string
    label: string
    deltaText: string
    scaledDelta: number
  } | null
}

/** Converts an IQR-scaled feature value (`[-3, 3]`) into a smooth `0..100` catalog percentile (`0 -> 50`). */
export function scaledToPercentile(scaled: number): number {
  if (!Number.isFinite(scaled)) return 50
  const clamped = Math.max(-SCALED_LIMIT, Math.min(SCALED_LIMIT, scaled))
  return 100 / (1 + Math.exp(-LOGISTIC_SLOPE * clamped))
}

function formatSourceFeatureValue(fn: string, sourceVal?: number, scaledVal = 0): string {
  if (sourceVal !== undefined && Number.isFinite(sourceVal) && TRAITS[fn]) {
    return TRAITS[fn].format(sourceVal)
  }
  const rounded = Number(scaledVal.toFixed(2))
  return `${rounded > 0 ? '+' : ''}${rounded.toFixed(2)} IQR`
}

/** Aggregates 19-feature vector arrays into the 5-axis market fingerprint on a 0–100 percentile scale. */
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
        score: 50,
        meanScaled: 0,
        topDriver: null,
      }
    }

    let sumPct = 0
    let sumScaled = 0
    let bestIdx = indices[0]
    let bestAbs = -1

    for (const idx of indices) {
      const z = Number.isFinite(scaled[idx]) ? scaled[idx] : 0
      sumPct += scaledToPercentile(z)
      sumScaled += z
      if (Math.abs(z) > bestAbs) {
        bestAbs = Math.abs(z)
        bestIdx = idx
      }
    }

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
      score: Math.round(sumPct / indices.length),
      meanScaled: sumScaled / indices.length,
      topDriver: bestDriver,
    }
  })

  return { axes, topDriver: strongestOverall }
}

/** Builds a flat 50-percentile typical market baseline profile for Segment Detail comparisons. */
export function buildMarketMedianFingerprint(): FingerprintProfile {
  return {
    axes: FINGERPRINT_AXES.map((cfg) => ({
      ...cfg,
      score: 50,
      meanScaled: 0,
      topDriver: null,
    })),
    topDriver: null,
  }
}

/** Compares two 19-feature vectors across the 5 fingerprint spokes and extracts each axis's top driving metric. */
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
      let deltaText = `${scaledDelta > 0 ? '+' : ''}${scaledDelta.toFixed(2)} IQR`
      if (currentSource && baselineSource && Number.isFinite(currentSource[bestIdx]) && Number.isFinite(baselineSource[bestIdx])) {
        deltaText = decodeFeatureDelta(fn, baselineSource[bestIdx], currentSource[bestIdx], bZ, cZ).deltaText
      }

      topDriver = {
        fn,
        label: featureDisplayName(fn),
        deltaText,
        scaledDelta,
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
