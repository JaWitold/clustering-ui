import type { ScalerStat } from '../types/clustering.ts'
import { decodeFeatureDelta, featureDisplayName } from './clusterComparison.ts'
import { TRAITS } from './featureFormat.ts'

export const QUIET_SHIFT_THRESHOLD = 0.15
export const SHIFT_SCALE_FLOOR = 0.5
export const MAX_OFFER_SHIFTS = 5

export interface FeatureVelocityItem {
  feature: string
  value: number
}

export interface OfferFeatureShift {
  feature: string
  label: string
  hint?: string
  /** Raw scaled IQR delta from AuctionDynamics.velocity. */
  iqrDelta: number
  /** Percentage of the directional half-axis [0..100], using denominator = max(0.5, maxAbsIqr). */
  sharePct: number
  direction: 'up' | 'down' | 'flat'
  /** Business-unit signed delta when source vector + scalerStats are available, else signed IQR delta. */
  deltaLabel: string
  /** Hover details including exact before -> after unit values and raw IQR delta. */
  tooltipText: string
  hasBusinessUnit: boolean
}

export interface OfferFeatureShiftSummary {
  totalFeatures: number
  isQuietDay: boolean
  movers: OfferFeatureShift[]
  maxAbsIqr: number
  scaleDenominator: number
}

const formatSignedIqr = (value: number): string => {
  const fixed = value.toFixed(3)
  if (fixed === '-0.000' || fixed === '0.000') return '0.000'
  return `${value > 0 ? '+' : ''}${fixed}`
}

/** Builds ranked offer feature shifts with business-unit decoding, quiet-day detection, and a 0.5 IQR scale floor. */
export function buildOfferFeatureShifts(
  velocity: readonly FeatureVelocityItem[],
  options: {
    latestFeatures?: Record<string, number>
    scales?: Record<string, ScalerStat>
    maxShifts?: number
  } = {},
): OfferFeatureShiftSummary {
  const { latestFeatures, scales, maxShifts = MAX_OFFER_SHIFTS } = options
  if (velocity.length === 0) {
    return {
      totalFeatures: 0,
      isQuietDay: false,
      movers: [],
      maxAbsIqr: 0,
      scaleDenominator: SHIFT_SCALE_FLOOR,
    }
  }

  const isQuietDay = velocity.every((item) => Math.abs(item.value) < QUIET_SHIFT_THRESHOLD)
  const top = [...velocity].sort((a, b) => Math.abs(b.value) - Math.abs(a.value)).slice(0, maxShifts)
  const maxAbsIqr = Math.max(...top.map((item) => Math.abs(item.value)), 0)
  const scaleDenominator = Math.max(SHIFT_SCALE_FLOOR, maxAbsIqr)

  const movers: OfferFeatureShift[] = top.map((item) => {
    const iqrDelta = item.value
    const absIqr = Math.abs(iqrDelta)
    const sharePct = Math.min(100, (absIqr / scaleDenominator) * 100)
    let direction: OfferFeatureShift['direction'] = iqrDelta > 0 ? 'up' : iqrDelta < 0 ? 'down' : 'flat'
    const rawIqrText = `${formatSignedIqr(iqrDelta)} IQR`

    const toSource = latestFeatures?.[item.feature]
    const stat = scales?.[item.feature]
    const trait = TRAITS[item.feature]
    const canDecode =
      trait !== undefined &&
      toSource !== undefined &&
      Number.isFinite(toSource) &&
      stat !== undefined &&
      Number.isFinite(stat.scale) &&
      stat.scale > 0

    let deltaLabel = formatSignedIqr(iqrDelta)
    let tooltipText = rawIqrText
    let hasBusinessUnit = false

    if (canDecode) {
      const fromSource = toSource - iqrDelta * stat.scale
      const decoded = decodeFeatureDelta(item.feature, fromSource, toSource, 0, iqrDelta)
      deltaLabel = iqrDelta === 0 ? '0' : decoded.deltaText
      // a shift that rounds to zero in business units gets no sign and no arrow (`+0.0 / day` read as a rise)
      if (!/[1-9]/.test(deltaLabel)) {
        deltaLabel = deltaLabel.replace(/^[+−-]\s*/, '')
        direction = 'flat'
      }
      tooltipText = `${decoded.fromText} → ${decoded.toText} (${rawIqrText})`
      hasBusinessUnit = true
    }

    return {
      feature: item.feature,
      label: featureDisplayName(item.feature),
      hint: trait?.hint,
      iqrDelta,
      sharePct,
      direction,
      deltaLabel,
      tooltipText,
      hasBusinessUnit,
    }
  })

  return {
    totalFeatures: velocity.length,
    isQuietDay,
    movers,
    maxAbsIqr,
    scaleDenominator,
  }
}
