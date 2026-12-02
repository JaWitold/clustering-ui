import { test } from 'node:test'
import assert from 'node:assert/strict'
import { FEATURE_GROUPS } from '../src/types/clustering.ts'
import {
  FINGERPRINT_AXES,
  buildMarketMedianFingerprint,
  compareCategoryFingerprints,
  computeCategoryFingerprint,
  extractOfferVectorArrays,
  scaledToPercentile,
} from '../src/utils/fingerprint.ts'

test('scaledToPercentile maps zero to 50 and bounds extremes to [0, 100]', () => {
  assert.equal(scaledToPercentile(0), 50)
  assert.ok(scaledToPercentile(3) > 95 && scaledToPercentile(3) <= 100)
  assert.ok(scaledToPercentile(-3) < 5 && scaledToPercentile(-3) >= 0)
  assert.equal(Math.round(scaledToPercentile(1.5) + scaledToPercentile(-1.5)), 100)
  assert.equal(scaledToPercentile(Number.NaN), 50)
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

  assert.ok(competition.score > 85)
  assert.equal(competition.topDriver?.fn, 'competitors')
  assert.equal(competition.topDriver?.valueText, '24.0')
  assert.equal(pricePos.score, 50)
  assert.ok(cutsHikes.score < 40)
  assert.equal(profile.topDriver?.fn, 'competitors')
})

test('compareCategoryFingerprints encodes >= 8 percentile shifts and top business-unit drivers', () => {
  const featureNames = Object.keys(FEATURE_GROUPS)
  const baselineScaled = featureNames.map(() => 0)
  const baselineSource = featureNames.map((fn) => (fn === 'changeRateTop3' ? Math.log1p(2) : 0))

  const currentScaled = featureNames.map((fn) => {
    if (fn === 'changeRateTop3') return 2.2
    if (fn === 'cutHikeBalance') return -1.8
    return 0.05 // tiny shift < 8 pts
  })
  const currentSource = featureNames.map((fn) => {
    if (fn === 'changeRateTop3') return Math.log1p(13.25) // ~+270/day vs baseline
    if (fn === 'cutHikeBalance') return -0.7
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

  assert.equal(dynamics.direction, 'up')
  assert.ok(dynamics.delta >= 8)
  assert.equal(dynamics.topDriver?.fn, 'changeRateTop3')
  assert.match(dynamics.topDriver?.deltaText ?? '', /\+270 \/ day/)

  assert.equal(cutsHikes.direction, 'down')
  assert.ok(cutsHikes.delta <= -8)
  assert.equal(cutsHikes.topDriver?.fn, 'cutHikeBalance')

  assert.equal(pricePos.direction, 'flat')
  assert.ok(Math.abs(pricePos.delta) < 8)
})

test('buildMarketMedianFingerprint returns 50 across all 5 axes', () => {
  const median = buildMarketMedianFingerprint()
  assert.equal(median.axes.length, 5)
  assert.ok(median.axes.every((a) => a.score === 50 && a.topDriver === null))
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
