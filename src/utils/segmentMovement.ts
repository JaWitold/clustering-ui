import type { AssignmentChange, AssignmentChangeType, AssignmentDrift, AuctionDynamics, SegmentTransition } from '../types/clustering'

export interface SegmentFlow {
  segmentId: number
  moves: number
}

/** What is happening around one segment: who is about to leave or arrive, who moved lately and who keeps bouncing. */
export interface SegmentMovement {
  leaving: AuctionDynamics[]
  arriving: AuctionDynamics[]
  movedOut: number
  movedIn: number
  destinations: SegmentFlow[]
  origins: SegmentFlow[]
  cycling: AssignmentDrift[]
}

export interface MovementSummary {
  bySegment: Map<number, SegmentMovement>
  switchingSoon: number
  cycling: number
  busiest: SegmentTransition | null
  /** The forecast list was cut off, so the counts are lower bounds. */
  capped: boolean
}

const empty = (): SegmentMovement => ({ leaving: [], arriving: [], movedOut: 0, movedIn: 0, destinations: [], origins: [], cycling: [] })

/** Groups the forecast (dynamics with a predicted switch), the recent moves and the cycling auctions by segment. */
export function summarizeMovement(dynamics: AuctionDynamics[], transitions: SegmentTransition[], drifts: AssignmentDrift[], capped = false): MovementSummary {
  const bySegment = new Map<number, SegmentMovement>()
  const of = (segmentId: number): SegmentMovement => {
    const movement = bySegment.get(segmentId) ?? empty()
    bySegment.set(segmentId, movement)
    return movement
  }

  const soon = dynamics.filter((row) => row.daysToSwitch !== null && row.predictedSegment !== null)
  for (const row of soon) {
    of(row.segment).leaving.push(row)
    of(row.predictedSegment!).arriving.push(row)
  }

  for (const transition of transitions) {
    const from = of(transition.fromSegmentId)
    from.movedOut += transition.moves
    from.destinations.push({ segmentId: transition.toSegmentId, moves: transition.moves })
    const to = of(transition.toSegmentId)
    to.movedIn += transition.moves
    to.origins.push({ segmentId: transition.fromSegmentId, moves: transition.moves })
  }

  const cycling = drifts.filter((row) => row.cycles > 0)
  for (const row of cycling) of(row.segmentId).cycling.push(row)

  for (const movement of bySegment.values()) {
    movement.leaving.sort((a, b) => a.daysToSwitch! - b.daysToSwitch!)
    movement.arriving.sort((a, b) => a.daysToSwitch! - b.daysToSwitch!)
    movement.destinations.sort((a, b) => b.moves - a.moves)
    movement.origins.sort((a, b) => b.moves - a.moves)
    movement.cycling.sort((a, b) => b.cycles - a.cycles)
  }

  return {
    bySegment,
    switchingSoon: soon.length,
    cycling: cycling.length,
    busiest: transitions.reduce<SegmentTransition | null>((best, row) => (best === null || row.moves > best.moves ? row : best), null),
    capped,
  }
}

export interface OfferPathSpan {
  segment: number
  left: number
  width: number
  from: string
  to: string
}

export interface OfferPathTick {
  left: number
  type: AssignmentChangeType
  day: string
}

export interface OfferCycleSummary {
  moves: number
  cycles: number
  proposals: number
  cancellations: number
  lastChangeDay: string | null
  from: string
  to: string
  spans: OfferPathSpan[]
  ticks: OfferPathTick[]
  segmentsSeen: number[]
}

const dayNumber = (day: string): number => Date.parse(`${day}T00:00:00Z`) / 86_400_000

const shiftIsoDay = (day: string, days: number): string => {
  const date = new Date(`${day}T00:00:00Z`)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

/** Computes an offer's segment path timeline and cycle count across [from, to] using backend drift rules. */
export function summarizeOfferCycles(changes: AssignmentChange[], currentSegmentId: number, from: string, to: string): OfferCycleSummary {
  const ordered = [...changes].sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : a.id - b.id))
  const inWindow = ordered.filter((c) => c.day >= from && c.day <= to)
  const isRealMove = (c: AssignmentChange) => (c.type === 'Switched' || c.type === 'Promoted') && c.fromSegment !== null && c.fromSegment.id !== c.toSegment.id
  const moves = inWindow.filter(isRealMove)

  const leftSegments = new Set<number>()
  let cycles = 0
  for (const move of moves) {
    leftSegments.add(move.fromSegment!.id)
    if (leftSegments.has(move.toSegment.id)) cycles++
  }

  const totalDays = Math.max(1, dayNumber(to) - dayNumber(from) + 1)
  const share = (day: string) => Math.max(0, Math.min(100, ((dayNumber(day) - dayNumber(from)) / totalDays) * 100))

  const beforeEnd = ordered.filter((c) => c.day <= to)
  let segment = moves[0]?.fromSegment?.id ?? beforeEnd[beforeEnd.length - 1]?.toSegment.id ?? currentSegmentId
  let cursor = from
  const rawSpans: OfferPathSpan[] = []

  for (const move of moves) {
    rawSpans.push({ segment, left: share(cursor), width: share(move.day) - share(cursor), from: cursor, to: shiftIsoDay(move.day, -1) })
    segment = move.toSegment.id
    cursor = move.day
  }
  rawSpans.push({ segment, left: share(cursor), width: 100 - share(cursor), from: cursor, to })

  const spans = rawSpans.filter((s) => s.width > 0)
  const ticks = inWindow
    .filter((c) => c.type === 'Proposed' || c.type === 'Restarted' || c.type === 'Cancelled')
    .map((c) => ({ left: share(c.day), type: c.type, day: c.day }))

  const segmentsSeen = [...new Set(spans.map((s) => s.segment))]

  return {
    moves: moves.length,
    cycles,
    proposals: inWindow.filter((c) => c.type === 'Proposed').length,
    cancellations: inWindow.filter((c) => c.type === 'Cancelled').length,
    lastChangeDay: ordered[ordered.length - 1]?.day ?? null,
    from,
    to,
    spans,
    ticks,
    segmentsSeen,
  }
}
