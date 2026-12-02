import type { Centroid, Cluster, ScalerStat } from '../types/clustering'

const SCALED_LIMIT = 3.0

/** Extracts per-feature scaling parameters from either nested or flat `cluster.scalerStats`. */
export function extractScalerScales(cluster?: Cluster | null): Record<string, ScalerStat> | undefined {
  if (!cluster?.scalerStats) return undefined
  if ('scales' in cluster.scalerStats) {
    return cluster.scalerStats.scales as Record<string, ScalerStat>
  }
  return cluster.scalerStats
}

/** Applies robust IQR scaling `(value - center) / scale` clipped to `[-3, 3]`, matching backend clustering vectors. */
export function scaleFeatureVector(
  features: Record<string, number>,
  featureNames: string[],
  scales?: Record<string, ScalerStat>,
): number[] {
  return featureNames.map((name) => {
    const raw = features[name] ?? 0
    const stat = scales?.[name]
    const scaled = stat && stat.scale > 0 ? (raw - stat.center) / stat.scale : raw
    if (!Number.isFinite(scaled)) return 0
    return Math.max(-SCALED_LIMIT, Math.min(SCALED_LIMIT, scaled))
  })
}

/** Finds the closest centroid to `vector` by Euclidean distance in scaled feature space. */
export function nearestCentroidForVector(
  vector: number[],
  centroids: Centroid[],
): { index: number; centroid: Centroid; distance: number } | null {
  if (!centroids.length) return null
  let bestIdx = 0
  let bestDist2 = Infinity

  for (let i = 0; i < centroids.length; i++) {
    const target = centroids[i].scaled
    let dist2 = 0
    for (let j = 0; j < target.length; j++) {
      const diff = (vector[j] ?? 0) - (target[j] ?? 0)
      dist2 += diff * diff
    }
    if (dist2 < bestDist2) {
      bestDist2 = dist2
      bestIdx = i
    }
  }

  return {
    index: bestIdx,
    centroid: centroids[bestIdx],
    distance: Math.sqrt(bestDist2),
  }
}

/** Deterministically subsamples at most `limit` items with uniform stride so cluster proportions stay intact. */
export function sampleItemsUniformly<T>(items: T[], limit: number): T[] {
  if (limit <= 0 || items.length <= limit) return items
  const step = items.length / limit
  const sampled: T[] = []
  for (let i = 0; i < limit; i++) {
    sampled.push(items[Math.floor(i * step)])
  }
  return sampled
}

/** Converts a `#rrggbb` hex color to `rgba(...)` for semi-transparent map fills and borders. */
export function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '')
  if (clean.length !== 6) return hex
  const r = parseInt(clean.slice(0, 2), 16)
  const g = parseInt(clean.slice(2, 4), 16)
  const b = parseInt(clean.slice(4, 6), 16)
  if ([r, g, b].some(Number.isNaN)) return hex
  return `rgba(${r}, ${g}, ${b}, ${alpha})`
}

/** Returns true if any two projected centroids sit close enough on the canvas that inline labels would overlap. */
export function detectCentroidCollisions(
  coords: [number, number][],
  xSpan: number,
  ySpan: number,
  minDxRatio = 0.16,
  minDyRatio = 0.11,
): boolean {
  if (coords.length < 2 || xSpan <= 0 || ySpan <= 0) return false
  for (let i = 0; i < coords.length; i++) {
    for (let j = i + 1; j < coords.length; j++) {
      const dxRatio = Math.abs(coords[i][0] - coords[j][0]) / xSpan
      const dyRatio = Math.abs(coords[i][1] - coords[j][1]) / ySpan
      if (dxRatio < minDxRatio && dyRatio < minDyRatio) return true
    }
  }
  return false
}
