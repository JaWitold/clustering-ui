import { test } from 'node:test'
import assert from 'node:assert/strict'
import { FEATURE_GROUPS } from '../src/types/clustering.ts'
import {
  FINGERPRINT_AXES,
  RESTING_MEDIAN_RADIUS,
  buildMarketMedianFingerprint,
  compareCategoryFingerprints,
  computeCategoryFingerprint,
  extractOfferVectorArrays,
  peakWeightedCategoryScore,
  rankSegmentTraits,
  scaledToRadarRadius,
} from '../src/utils/fingerprint.ts'

test('scaledToRadarRadius rests median at 60% and clamps +-2.5 IQR to [15, 100]', () => {
  assert.equal(scaledToRadarRadius(0), RESTING_MEDIAN_RADIUS)
  assert.equal(RESTING_MEDIAN_RADIUS, 60)
  assert.equal(scaledToRadarRadius(2.5), 100)
  assert.equal(scaledToRadarRadius(5), 100)
  assert.equal(scaledToRadarRadius(-2.5), 15)
  assert.equal(scaledToRadarRadius(-5), 15)
  assert.equal(scaledToRadarRadius(Number.NaN), 60)
})

test('computeCategoryFingerprint aggregates all 19 features into 5 permanent spokes', () => {
  const featureNames = Object.keys(FEATURE_GROUPS)
  const scaled = featureNames.map((fn) => {
    if (fn === 'competitors') return 2.0
    if (fn === 'density5Pct') return 1.5
    if (fn === 'spreadTop3') return 1.0
    if (fn === 'cutHikeBalance') return -1.5
    return 0
  })
  const source = featureNames.map((fn) => {
    if (fn === 'competitors') return Math.log1p(24)
    if (fn === 'cutHikeBalance') return -0.6
    return 0
  })

  const profile = computeCategoryFingerprint({ featureNames, scaled, source })
  assert.equal(profile.axes.length, 5)
  assert.deepEqual(
    profile.axes.map((a) => a.key),
    FINGERPRINT_AXES.map((a) => a.key),
  )

  const competition = profile.axes.find((a) => a.key === 'competition')!
  const pricePos = profile.axes.find((a) => a.key === 'price_position')!
  const cutsHikes = profile.axes.find((a) => a.key === 'cuts_hikes')!

  assert.ok(competition.score > 80)
  assert.equal(competition.topDriver?.fn, 'competitors')
  assert.equal(competition.topDriver?.valueText, '24.0')
  assert.equal(pricePos.score, 60)
  assert.ok(cutsHikes.score < 60)
  assert.equal(profile.topDriver?.fn, 'competitors')
})

test('compareCategoryFingerprints encodes material radius shifts and decodes from/to/delta in business units', () => {
  const featureNames = Object.keys(FEATURE_GROUPS)
  const baselineScaled = featureNames.map(() => 0)
  const baselineSource = featureNames.map((fn) => (fn === 'changeRateTop3' ? Math.log1p(2) : fn === 'competitors' ? Math.log1p(10) : 0))

  const currentScaled = featureNames.map((fn) => {
    if (fn === 'changeRateTop3') return 2.5
    if (fn === 'activeChangers') return 1.8
    if (fn === 'cutHikeBalance') return -1.8
    if (fn === 'competitors') return 0.08 // largest flat delta in Competition
    return 0.05
  })
  const currentSource = featureNames.map((fn) => {
    if (fn === 'changeRateTop3') return Math.log1p(13.25) // +270/day vs baseline
    if (fn === 'cutHikeBalance') return -0.7
    if (fn === 'competitors') return Math.log1p(10) // 0 sellers
    return 0
  })

  const rows = compareCategoryFingerprints({
    featureNames,
    currentScaled,
    currentSource,
    baselineScaled,
    baselineSource,
  })

  const dynamics = rows.find((r) => r.key === 'dynamics')!
  const cutsHikes = rows.find((r) => r.key === 'cuts_hikes')!
  const pricePos = rows.find((r) => r.key === 'price_position')!
  const competition = rows.find((r) => r.key === 'competition')!

  assert.equal(dynamics.direction, 'up')
  assert.equal(dynamics.topDriver?.fn, 'changeRateTop3')
  assert.match(dynamics.topDriver?.deltaText ?? '', /\+270 \/ day/)
  assert.ok(dynamics.topDriver?.fromText && dynamics.topDriver?.toText)

  assert.equal(cutsHikes.direction, 'down')
  assert.equal(cutsHikes.topDriver?.fn, 'cutHikeBalance')

  assert.equal(pricePos.direction, 'flat')
  assert.equal(competition.direction, 'flat')
  assert.equal(competition.topDriver?.deltaText, '0 sellers')
})

test('buildMarketMedianFingerprint rests at 60 across all 5 axes', () => {
  const median = buildMarketMedianFingerprint()
  assert.equal(median.axes.length, 5)
  assert.ok(median.axes.every((a) => a.score === 60 && a.topDriver === null))
})

test('extractOfferVectorArrays aligns feature map and clips scaled IQR values to +-3', () => {
  const featureNames = ['priceLevel', 'competitors']
  const { source, scaled } = extractOfferVectorArrays(
    featureNames,
    { priceLevel: 10, competitors: 5 },
    { priceLevel: { center: 2, scale: 2 }, competitors: { center: 5, scale: 1 } },
  )
  assert.deepEqual(source, [10, 5])
  assert.deepEqual(scaled, [3, 0])
})

test('peakWeightedCategoryScore preserves single-feature 10x spikes without dilution', () => {
  const dilutedFlatMean = 2.2 / 7
  const peakWeighted = peakWeightedCategoryScore([2.2, 0, 0, 0, 0, 0, 0])
  assert.ok(peakWeighted > 1.7 && peakWeighted > dilutedFlatMean * 4)
  assert.equal(peakWeightedCategoryScore([0, 0, 0]), 0)
})

test('rankSegmentTraits filters |scaled| >= 0.15 and sorts strictly descending by impact', () => {
  const names = ['competitors', 'changeRateTop3', 'priceLevel', 'cutSize']
  const scaled = [0.02, 2.4, -1.1, -0.35]
  const { allRanked, keyShifts } = rankSegmentTraits(names, scaled)

  assert.deepEqual(
    allRanked.map((t) => t.name),
    ['changeRateTop3', 'priceLevel', 'cutSize', 'competitors'],
  )
  assert.deepEqual(
    keyShifts.map((t) => t.name),
    ['changeRateTop3', 'priceLevel', 'cutSize'],
  )
  assert.equal(keyShifts[0].direction, 'up')
  assert.equal(keyShifts[1].direction, 'down')
})
