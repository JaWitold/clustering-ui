import { test } from 'node:test'
import assert from 'node:assert/strict'
import { computeTSNE } from '../src/utils/tsne.ts'
import { computeVoronoiCells } from '../src/utils/voronoi.ts'
import {
  detectCentroidCollisions,
  extractScalerScales,
  hexToRgba,
  nearestCentroidForVector,
  sampleItemsUniformly,
  scaleFeatureVector,
} from '../src/utils/vectorProjection.ts'
import type { Centroid, Cluster } from '../src/types/clustering.ts'

function polygonArea(poly: [number, number][]): number {
  let area = 0
  for (let i = 0; i < poly.length; i++) {
    const [x1, y1] = poly[i]
    const [x2, y2] = poly[(i + 1) % poly.length]
    area += x1 * y2 - x2 * y1
  }
  return Math.abs(area) * 0.5
}

test('computeTSNE guards fewer than 3 vectors and clamps perplexity safely', () => {
  assert.equal(computeTSNE([]), null)
  assert.equal(computeTSNE([[1, 2], [3, 4]]), null)

  const small = Array.from({ length: 12 }, (_, i) => [i * 0.1, i * 0.2, 0])
  const res = computeTSNE(small, { perplexity: 30, iterations: 60, seed: 42 })
  assert.ok(res)
  assert.equal(res.coordinates.length, 12)
  assert.ok(res.effectivePerplexity <= 3)
  for (const [x, y] of res.coordinates) {
    assert.ok(Number.isFinite(x) && Number.isFinite(y))
  }
})

test('computeTSNE is deterministic and separates distinct high-dimensional blobs', () => {
  const vectors: number[][] = []
  for (let cluster = 0; cluster < 3; cluster++) {
    for (let i = 0; i < 12; i++) {
      const vec = new Array(10).fill(0)
      vec[cluster * 3] = 4.0 + ((i % 4) - 1.5) * 0.08
      vec[cluster * 3 + 1] = -2.0 + (Math.floor(i / 4) - 1) * 0.08
      vectors.push(vec)
    }
  }

  const a = computeTSNE(vectors, { perplexity: 10, iterations: 200, seed: 42 })
  const b = computeTSNE(vectors, { perplexity: 10, iterations: 200, seed: 42 })
  assert.ok(a && b)
  assert.deepEqual(a.coordinates, b.coordinates)

  const clusterCenter = (cIdx: number): [number, number] => {
    const slice = a.coordinates.slice(cIdx * 12, (cIdx + 1) * 12)
    return [
      slice.reduce((s, [x]) => s + x, 0) / slice.length,
      slice.reduce((s, [, y]) => s + y, 0) / slice.length,
    ]
  }
  const c0 = clusterCenter(0)
  const c1 = clusterCenter(1)
  const c2 = clusterCenter(2)
  const interDist = Math.min(
    Math.hypot(c0[0] - c1[0], c0[1] - c1[1]),
    Math.hypot(c1[0] - c2[0], c1[1] - c2[1]),
    Math.hypot(c0[0] - c2[0], c0[1] - c2[1]),
  )
  const intraDist =
    a.coordinates
      .slice(0, 12)
      .reduce((s, [x, y]) => s + Math.hypot(x - c0[0], y - c0[1]), 0) / 12

  assert.ok(interDist > intraDist * 3, `expected interDist (${interDist}) > 3 * intraDist (${intraDist})`)
})

test('computeVoronoiCells tiles bounded region completely across 2 and 5 sites', () => {
  assert.deepEqual(computeVoronoiCells([{ id: 1, x: 0, y: 0 }], { xMin: -5, xMax: 5, yMin: -5, yMax: 5 }), [])
  assert.deepEqual(computeVoronoiCells([{ id: 1, x: 0, y: 0 }, { id: 2, x: 1, y: 1 }], { xMin: 5, xMax: 5, yMin: 0, yMax: 5 }), [])

  const bounds = { xMin: -10, xMax: 10, yMin: -6, yMax: 8 }
  const totalArea = (bounds.xMax - bounds.xMin) * (bounds.yMax - bounds.yMin)
  const sites = [
    { id: 1, x: -4, y: 2 },
    { id: 2, x: 3, y: 4 },
    { id: 3, x: 5, y: -2 },
    { id: 4, x: -2, y: -3 },
    { id: 5, x: 0, y: 1 },
  ]
  const cells = computeVoronoiCells(sites, bounds)
  assert.equal(cells.length, 5)

  let sumArea = 0
  for (const cell of cells) {
    assert.ok(cell.polygon.length >= 3)
    sumArea += polygonArea(cell.polygon)
    for (const [x, y] of cell.polygon) {
      assert.ok(x >= bounds.xMin - 1e-6 && x <= bounds.xMax + 1e-6)
      assert.ok(y >= bounds.yMin - 1e-6 && y <= bounds.yMax + 1e-6)
    }
  }
  assert.ok(Math.abs(sumArea - totalArea) < 1e-6, `sumArea=${sumArea} !== totalArea=${totalArea}`)
})

test('vectorProjection scales, assigns nearest centroid, samples uniformly, and formats rgba', () => {
  const cluster = {
    scalerStats: {
      scales: {
        f1: { center: 10, scale: 2 },
        f2: { center: 0, scale: 0.5 },
      },
    },
  } as unknown as Cluster
  const scales = extractScalerScales(cluster)
  const scaled = scaleFeatureVector({ f1: 20, f2: -0.5 }, ['f1', 'f2'], scales)
  assert.deepEqual(scaled, [3, -1]) // f1 clipped from +5 to +3

  const centroids: Centroid[] = [
    { id: 1, segment: { id: 10, name: 'A' }, scaled: [2.8, -1.0], source: [], anchor: [], size: 10 },
    { id: 2, segment: { id: 20, name: 'B' }, scaled: [-2.0, 2.0], source: [], anchor: [], size: 20 },
  ]
  const nearest = nearestCentroidForVector(scaled, centroids)
  assert.ok(nearest)
  assert.equal(nearest.centroid.id, 1)

  assert.deepEqual(sampleItemsUniformly([0, 1, 2, 3, 4, 5, 6, 7, 8, 9], 5), [0, 2, 4, 6, 8])
  assert.equal(hexToRgba('#f59e0b', 0.11), 'rgba(245, 158, 11, 0.11)')

  // Well-separated sites do not collide; closely packed sites do
  assert.equal(detectCentroidCollisions([[0, 0], [5, 5], [-5, 4]], 20, 20), false)
  assert.equal(detectCentroidCollisions([[0, 0], [0.2, 0.1], [-5, 4]], 20, 20), true)
})
