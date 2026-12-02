import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  classifyCentroidChange,
  computeSegmentMoves,
  decodeFeatureDelta,
} from '../src/utils/clusterComparison.ts'
import type { Centroid } from '../src/types/clustering.ts'

test('classifyCentroidChange maps unchanged, minor drift, and major shift cleanly', () => {
  assert.deepEqual(classifyCentroidChange(0, 0), { tier: 'Unchanged', tone: 'neutral' })
  assert.deepEqual(classifyCentroidChange(0, 0.13), { tier: 'Minor drift', tone: 'info' })
  assert.deepEqual(classifyCentroidChange(0.22, 0), { tier: 'Minor drift', tone: 'info' })
  assert.deepEqual(classifyCentroidChange(3.399, 0.13), { tier: 'Major shift', tone: 'warning' })
})

test('decodeFeatureDelta decodes log-encoded source values into business units', () => {
  // priceLevel: ln(cents) -> EUR delta
  const price = decodeFeatureDelta('priceLevel', Math.log(1000), Math.log(1140), 0, 0.4)
  assert.equal(price.deltaText, '+€1.40')
  assert.equal(price.qualifier, 'higher price')

  // reactionTime: ln(seconds) -> min delta
  const react = decodeFeatureDelta('reactionTime', Math.log(3600), Math.log(2880), 0.5, -0.5)
  assert.equal(react.deltaText, '-12 min')
  assert.equal(react.qualifier, 'faster reactions')

  // competitors: ln1p(sellers) -> seller delta
  const sellers = decodeFeatureDelta('competitors', Math.log1p(4), Math.log1p(10), 0, 0.8)
  assert.equal(sellers.deltaText, '+6.0 sellers')
  assert.equal(sellers.qualifier, 'more sellers')
})

test('computeSegmentMoves filters unchanged features and ranks by |scaledDelta|', () => {
  const names = ['priceLevel', 'competitors', 'reactionTime']
  const a: Centroid = {
    id: 1,
    segment: { id: 1, name: 'Old' },
    scaled: [0, 0, 0.5],
    source: [Math.log(1000), Math.log1p(4), Math.log(3600)],
    anchor: [],
    size: 20,
  }
  const b: Centroid = {
    id: 2,
    segment: { id: 2, name: 'New' },
    scaled: [0.05, 1.5, -1.5], // priceLevel |Δ|=0.05 filtered out, reactionTime |Δ|=2.0 first
    source: [Math.log(1020), Math.log1p(15), Math.log(1800)],
    anchor: [],
    size: 25,
  }
  const moves = computeSegmentMoves(names, a, b, 0.15)
  assert.deepEqual(
    moves.map((m) => m.fn),
    ['reactionTime', 'competitors'],
  )
})
