/**
 * Exact bounded 2D Euclidean Voronoi cell computation via half-plane clipping.
 * Each cell starts as the axis-aligned viewport rectangle and is clipped against
 * the perpendicular bisector of every other site.
 */

export interface VoronoiSite<Id = string | number> {
  id: Id
  x: number
  y: number
}

export interface VoronoiBounds {
  xMin: number
  xMax: number
  yMin: number
  yMax: number
}

export interface VoronoiCell<Id = string | number> {
  id: Id
  polygon: [number, number][]
}

/** Clips a convex polygon against the half-plane `(p - site) · normal <= 0` where `normal = other - site` (shifted to midpoint). */
function clipHalfPlane(
  polygon: [number, number][],
  sx: number,
  sy: number,
  ox: number,
  oy: number,
): [number, number][] {
  if (polygon.length < 3) return []

  const nx = ox - sx
  const ny = oy - sy
  if (nx * nx + ny * ny < 1e-12) return polygon

  const midX = (sx + ox) * 0.5
  const midY = (sy + oy) * 0.5
  // Keep points p where (p - mid) · n <= 0  <=>  d(p) <= 0
  const signedDist = (p: [number, number]) => (p[0] - midX) * nx + (p[1] - midY) * ny

  const out: [number, number][] = []
  for (let i = 0; i < polygon.length; i++) {
    const cur = polygon[i]
    const prev = polygon[(i + polygon.length - 1) % polygon.length]
    const dCur = signedDist(cur)
    const dPrev = signedDist(prev)
    const curIn = dCur <= 1e-9
    const prevIn = dPrev <= 1e-9

    if (curIn !== prevIn) {
      const denom = dPrev - dCur
      if (Math.abs(denom) > 1e-12) {
        const t = dPrev / denom
        out.push([prev[0] + t * (cur[0] - prev[0]), prev[1] + t * (cur[1] - prev[1])])
      }
    }
    if (curIn) out.push(cur)
  }

  return out
}

/**
 * Computes clipped Voronoi polygons inside `bounds`. Requires at least 2 distinct sites
 * and a positive-area bounding box.
 */
export function computeVoronoiCells<Id = string | number>(
  sites: VoronoiSite<Id>[],
  bounds: VoronoiBounds,
): VoronoiCell<Id>[] {
  if (sites.length < 2) return []
  if (bounds.xMax <= bounds.xMin || bounds.yMax <= bounds.yMin) return []

  const rect: [number, number][] = [
    [bounds.xMin, bounds.yMin],
    [bounds.xMax, bounds.yMin],
    [bounds.xMax, bounds.yMax],
    [bounds.xMin, bounds.yMax],
  ]

  return sites.map((site, i) => {
    let poly: [number, number][] = rect.map(([x, y]) => [x, y])
    for (let j = 0; j < sites.length; j++) {
      if (i === j) continue
      poly = clipHalfPlane(poly, site.x, site.y, sites[j].x, sites[j].y)
      if (poly.length < 3) break
    }
    return { id: site.id, polygon: poly.length >= 3 ? poly : [] }
  })
}
