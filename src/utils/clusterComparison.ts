import type { Centroid } from '../types/clustering.ts'
import { FEATURE_GROUPS } from '../types/clustering.ts'
import { TRAITS } from './featureFormat.ts'

export type ComparisonSpace = 'source' | 'scaled'

export interface DecodedDelta {
  deltaText: string
  qualifier?: string
  fromText: string
  toText: string
}

const signedNum = (val: number, digits = 1): string => {
  const rounded = Number(val.toFixed(digits))
  if (Object.is(rounded, -0)) return (0).toFixed(digits)
  return `${rounded > 0 ? '+' : ''}${rounded.toFixed(digits)}`
}

const formatMinutesOrHoursDelta = (diffSec: number): string => {
  const absSec = Math.abs(diffSec)
  const sign = diffSec >= 0 ? '+' : '-'
  if (absSec < 3600) {
    const mins = Math.max(1, Math.round(absSec / 60))
    return `${sign}${mins} min`
  }
  return `${sign}${(absSec / 3600).toFixed(1)} h`
}

const formatFeatureValue = (fn: string, rawVal: number, space: ComparisonSpace): string => {
  if (space === 'scaled') return signedNum(rawVal, 2)
  return TRAITS[fn] ? TRAITS[fn].format(rawVal) : rawVal.toFixed(3)
}

const QUALIFIERS: Record<string, [neg: string, pos: string]> = {
  priceLevel: ['cheaper', 'higher price'],
  competitors: ['fewer sellers', 'more sellers'],
  density5Pct: ['looser pack', 'tighter pack'],
  gapToBest: ['closer to / below best', 'further above best'],
  firstPositionShare: ['less often #1', 'more often #1'],
  changeRateTop3: ['calmer top 3', 'more frequent'],
  changeRateMedian: ['calmer market', 'faster repricing'],
  activeChangers: ['fewer repricers', 'more repricers'],
  leaderChurn: ['stabler leader', 'more churn'],
  reactionTime: ['faster reactions', 'slower reactions'],
  reactionTimeMissing: ['fewer unanswered', 'more unanswered'],
  undercutRate: ['fewer undercuts', 'more undercutting'],
  spreadTop3: ['tighter spread', 'wider spread'],
  cutSize: ['smaller cuts', 'deeper cuts'],
  hikeSize: ['smaller raises', 'bigger raises'],
  bestTrend: ['lower trend', 'higher trend'],
  bestVolatility: ['steadier best price', 'jumpier best price'],
}

/** Decodes source-space feature values into business-unit values and human-readable signed deltas. */
export function decodeFeatureDelta(
  fn: string,
  fromSource: number,
  toSource: number,
  fromScaled: number,
  toScaled: number,
): DecodedDelta {
  const fromText = formatFeatureValue(fn, fromSource, 'source')
  const toText = formatFeatureValue(fn, toSource, 'source')
  const scaledDiff = toScaled - fromScaled
  const qualPair = QUALIFIERS[fn]
  const qualifier = Math.abs(scaledDiff) >= 0.15 && qualPair ? (scaledDiff > 0 ? qualPair[1] : qualPair[0]) : undefined

  let deltaText = signedNum(toSource - fromSource, 2)
  switch (fn) {
    case 'priceLevel': {
      const diffCents = Math.exp(toSource) - Math.exp(fromSource)
      const sign = diffCents >= 0 ? '+' : '-'
      deltaText = `${sign}€${(Math.abs(diffCents) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
      break
    }
    case 'competitors': {
      const diff = Math.expm1(toSource) - Math.expm1(fromSource)
      deltaText = `${signedNum(diff, Math.abs(diff) >= 10 ? 0 : 1)} sellers`
      break
    }
    case 'density5Pct': {
      const diff = toSource - fromSource
      deltaText = `${signedNum(diff, Math.abs(diff) >= 10 ? 0 : 1)} within 5%`
      break
    }
    case 'changeRateTop3':
    case 'changeRateMedian': {
      const diff = (Math.expm1(toSource) - Math.expm1(fromSource)) * 24
      deltaText = `${signedNum(diff, Math.abs(diff) >= 10 ? 0 : 1)} / day`
      break
    }
    case 'leaderChurn':
    case 'undercutRate': {
      const diff = Math.expm1(toSource) - Math.expm1(fromSource)
      deltaText = `${signedNum(diff, Math.abs(diff) >= 10 ? 0 : 1)} / day`
      break
    }
    case 'reactionTime': {
      const diffSec = Math.exp(toSource) - Math.exp(fromSource)
      deltaText = formatMinutesOrHoursDelta(diffSec)
      break
    }
    case 'gapToBest':
    case 'spreadTop3':
    case 'hikeSize': {
      const diffPct = (Math.exp(toSource) - Math.exp(fromSource)) * 100
      deltaText = `${signedNum(diffPct, Math.abs(diffPct) >= 10 ? 0 : 1)}%`
      break
    }
    case 'cutSize': {
      const diffPct = ((1 - Math.exp(-toSource)) - (1 - Math.exp(-fromSource))) * 100
      deltaText = `${signedNum(diffPct, Math.abs(diffPct) >= 10 ? 0 : 1)}%`
      break
    }
    case 'bestTrend': {
      const diffPct = (Math.exp(toSource) - Math.exp(fromSource)) * 100
      deltaText = `${signedNum(diffPct, 1)}% / day`
      break
    }
    case 'firstPositionShare':
    case 'activeChangers':
    case 'reactionTimeMissing':
    case 'bestVolatility': {
      const diffPct = (toSource - fromSource) * 100
      deltaText = `${signedNum(diffPct, Math.abs(diffPct) >= 10 ? 0 : 1)}%`
      break
    }
    case 'cutHikeBalance': {
      const diffPct = (toSource - fromSource) * 100
      deltaText = `${signedNum(diffPct, 0)}% (${toSource >= fromSource ? 'more cuts' : 'more hikes'})`
      break
    }
    case 'bestAccel': {
      const diffPp = (toSource - fromSource) * 100
      deltaText = `${signedNum(diffPp, 2)} pp / day`
      break
    }
  }

  return { deltaText, qualifier, fromText, toText }
}

export type ChangeTier = 'Unchanged' | 'Minor drift' | 'Major shift'

export function classifyCentroidChange(shift: number, drift: number): {
  tier: ChangeTier
  tone: 'neutral' | 'info' | 'warning'
} {
  if (shift > 0.5) return { tier: 'Major shift', tone: 'warning' }
  if (shift >= 0.05 || drift >= 0.05) return { tier: 'Minor drift', tone: 'info' }
  return { tier: 'Unchanged', tone: 'neutral' }
}

export function featureDisplayName(fn: string): string {
  return TRAITS[fn]?.label || FEATURE_GROUPS[fn]?.label || fn
}

export interface FeatureMoveItem {
  fn: string
  label: string
  scaledDelta: number
  fromScaled: number
  toScaled: number
  fromSource: number
  toSource: number
  decoded: DecodedDelta
}

export function computeSegmentMoves(
  featureNames: string[],
  a: Centroid,
  b: Centroid,
  minScaledAbs = 0.15,
): FeatureMoveItem[] {
  return featureNames
    .map((fn, i) => {
      const fromScaled = a.scaled[i] ?? 0
      const toScaled = b.scaled[i] ?? 0
      const fromSource = a.source[i] ?? 0
      const toSource = b.source[i] ?? 0
      return {
        fn,
        label: featureDisplayName(fn),
        scaledDelta: toScaled - fromScaled,
        fromScaled,
        toScaled,
        fromSource,
        toSource,
        decoded: decodeFeatureDelta(fn, fromSource, toSource, fromScaled, toScaled),
      }
    })
    .filter((item) => Math.abs(item.scaledDelta) >= minScaledAbs)
    .sort((x, y) => Math.abs(y.scaledDelta) - Math.abs(x.scaledDelta))
}
