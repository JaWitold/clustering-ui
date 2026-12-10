import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildOfferFeatureShifts } from '../src/utils/offerFeatureShifts.ts'

test('buildOfferFeatureShifts handles empty velocity cleanly', () => {
  const res = buildOfferFeatureShifts([])
  assert.equal(res.totalFeatures, 0)
  assert.equal(res.isQuietDay, false)
  assert.deepEqual(res.movers, [])
  assert.equal(res.scaleDenominator, 0.5)
})

test('buildOfferFeatureShifts detects quiet day and caps tiny noise with 0.5 IQR floor', () => {
  const velocity = [
    { feature: 'priceLevel', value: -0.015 },
    { feature: 'gapToBest', value: 0.019 },
    { feature: 'firstPositionShare', value: -0.012 },
    { feature: 'changeRateTop3', value: 0.008 },
    { feature: 'reactionTime', value: 0.005 },
    { feature: 'competitors', value: 0.002 },
  ]
  const res = buildOfferFeatureShifts(velocity)
  assert.equal(res.totalFeatures, 6)
  assert.equal(res.isQuietDay, true)
  assert.equal(res.scaleDenominator, 0.5)
  assert.equal(res.movers.length, 5)
  assert.equal(res.movers[0].feature, 'gapToBest')
  assert.equal(res.movers[0].direction, 'up')
  assert.ok(Math.abs(res.movers[0].sharePct - 3.8) < 1e-9)
  assert.equal(res.movers[1].feature, 'priceLevel')
  assert.equal(res.movers[1].direction, 'down')
})

test('buildOfferFeatureShifts decodes business-unit deltas and tooltip before->after values', () => {
  const toPrice = Math.log(2097) // €20.97
  const fromPrice = Math.log(2099) // €20.99
  const iqrDelta = -0.015
  const scale = (toPrice - fromPrice) / iqrDelta

  const res = buildOfferFeatureShifts(
    [
      { feature: 'priceLevel', value: iqrDelta },
      { feature: 'firstPositionShare', value: 0.25 },
      { feature: 'leaderChurn', value: 0.4 },
    ],
    {
      latestFeatures: {
        priceLevel: toPrice,
        firstPositionShare: 0.52,
        leaderChurn: Math.log1p(1.5),
      },
      scales: {
        priceLevel: { center: Math.log(1500), scale },
        firstPositionShare: { center: 0.5, scale: 0.08 },
        leaderChurn: { center: 0.4, scale: 0.3 },
      },
    },
  )

  assert.equal(res.isQuietDay, false)
  assert.equal(res.scaleDenominator, 0.5)

  const price = res.movers.find((m) => m.feature === 'priceLevel')!
  assert.equal(price.hasBusinessUnit, true)
  assert.equal(price.deltaLabel, '-€0.02')
  assert.equal(price.tooltipText, '€20.99 → €20.97 (-0.015 IQR)')
  assert.equal(price.direction, 'down')

  const share = res.movers.find((m) => m.feature === 'firstPositionShare')!
  assert.equal(share.hasBusinessUnit, true)
  assert.equal(share.deltaLabel, '+2.0%')
  assert.equal(share.direction, 'up')

  const churn = res.movers.find((m) => m.feature === 'leaderChurn')!
  assert.equal(churn.hasBusinessUnit, true)
  assert.match(churn.deltaLabel, /^\+\d+\.\d+ \/ day$/)
})

test('buildOfferFeatureShifts scales above 0.5 when a shift exceeds the floor', () => {
  const res = buildOfferFeatureShifts([
    { feature: 'priceLevel', value: 1.25 },
    { feature: 'competitors', value: -0.625 },
  ])
  assert.equal(res.isQuietDay, false)
  assert.equal(res.scaleDenominator, 1.25)
  assert.equal(res.movers[0].sharePct, 100)
  assert.equal(res.movers[1].sharePct, 50)
})

test('buildOfferFeatureShifts drops sign and arrow when the business-unit shift rounds to zero', () => {
  const res = buildOfferFeatureShifts([{ feature: 'leaderChurn', value: 0.02 }], {
    latestFeatures: { leaderChurn: Math.log1p(0.01) },
    scales: { leaderChurn: { center: 0.4, scale: 0.3 } },
  })
  const [mover] = res.movers
  assert.equal(mover.direction, 'flat')
  assert.doesNotMatch(mover.deltaLabel, /^[+−-]/)
  assert.doesNotMatch(mover.deltaLabel, /[1-9]/)
})
