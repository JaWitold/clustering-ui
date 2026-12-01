// Shapes of the strategy programs API (graph-v2 plan tasks 23, 24, 34), shared by the client and the fixture backend, and a reader of the trace.
import type { Action, Program } from './ast.ts'
import type { NoChangeReason, Value } from './describe.ts'

export type StrategyProgram = {
  id: number
  slug: string
  name: string
  description: string | null
  languageVersion: number
  needsFix: boolean
  /** Canonical text printed by the backend. */
  source: string | null
  ast: Program
  segments: { id: number; name: string | null }[]
  calls: string[]
  calledBy: string[]
  createdAt: string
  updatedAt: string
}

/** spec §11.1 */
export type Diagnostic = {
  code: string
  severity: 'error' | 'warning'
  category: string
  message: string
  label: string | null
  help: string[]
  path: string | null
  span: { line: number; column: number; length: number } | null
}

/** A language version; `current` is the one the engine runs (parameter `price_engine.strategy_language_version`). */
export type LanguageVersion = { version: number; current: boolean; programs: number; needsFix: number }

export type Validation = { ast: Program | null; text: string | null; diagnostics: Diagnostic[]; total: number; truncated: boolean }

/** spec §10.9 */
export type Trace = {
  offer: { id: string; name: string; segment: string | null; priceInCents: number; cheapestCompetitorInCents: number | null }
  /** The engine decides the direction before the program runs (spec U1). */
  direction: 'cut' | 'hike'
  at: string
  /** Call chain: the program that ran first, then every program it delegated to. */
  programs: { id: number; slug: string; name: string; languageVersion: number; constants: Record<string, Value>; overridden: string[]; exit: string | null }[]
  functions: Record<string, Value>
  conditions: { program: string; path: string; result: boolean }[]
  decision: { program: string; path: string; action: Action } | null
  outcome: { strategy: string; targetPriceInCents: number; paid: boolean; reason?: undefined; at?: undefined } | { reason: NoChangeReason; strategy?: undefined; at?: { program: string; path: string } }
}

/** What one program's run looked like: its slice of the trace. */
export type Run = {
  conditions: Map<string, boolean>
  /** Path of the `return` that ended this program, and whether it decided (or handed over to the next program). */
  exit: string | null
  decided: boolean
  /** Where an interrupted run stopped (spec §9.6, §10.9). */
  stoppedAt: string | null
  constants: Record<string, Value> | null
  overridden: string[]
  functions: Record<string, Value>
}

export function runOf(trace: Trace | null | undefined, slug: string): Run | null {
  if (!trace) return null
  const program = trace.programs.find((candidate) => candidate.slug === slug)
  if (!program) return null
  return {
    conditions: new Map(trace.conditions.filter((c) => c.program === slug).map((c) => [c.path, c.result])),
    exit: program.exit,
    decided: trace.decision?.program === slug,
    stoppedAt: trace.outcome.at?.program === slug ? trace.outcome.at.path : null,
    constants: program.constants,
    overridden: program.overridden,
    functions: trace.functions,
  }
}
