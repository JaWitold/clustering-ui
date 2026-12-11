// Shapes of the graph-v2 strategy programs API, shared by the client and the fixture backend, and a reader of the evaluation trace.
import type { Program } from './ast.ts'
import type { Value } from './describe.ts'

export type Span = { line: number; column: number; start: number; length: number }

/** Row of `GET /strategy-programs`. */
export type ProgramCard = {
  id: number
  slug: string
  name: string
  languageVersion: number
  fixRequired: boolean
  paidChangesAllowed: boolean
  createdAt: string
  updatedAt: string
}

export type ProgramConstant = { name: string; type: string; value: string }

export type PinnedSegmentStrategy = {
  id: number
  segment: { id: number; name: string | null }
  cutStrategy: string
  hikeStrategy: string
  lastFreeChangeCutStrategy: string
  lastFreeChangeHikeStrategy: string
  enabled: boolean
}

/** `GET /strategy-programs/{id}`: no AST, the views get it from a Live validation of `source`. */
export type StrategyProgram = ProgramCard & {
  description: string | null
  source: string
  sourceHash: string
  /** null while the program needs a fix: then only `source` can repair it. */
  ast: Program | null
  duplicatedFrom: ProgramCard | null
  callees: ProgramCard[]
  callers: ProgramCard[]
  segmentStrategies: PinnedSegmentStrategy[]
  constants: ProgramConstant[]
}

export type DiagnosticCategory = 'Lexical' | 'Syntax' | 'Type' | 'Reference' | 'Constant' | 'Limit' | 'Dependency' | 'Ast' | 'Flow' | 'Deprecation'

/** `code`, `severity` and `category` are enum case names (`UnknownProgram`, `Error`, `Reference`). */
export type Diagnostic = {
  code: string
  severity: 'Error' | 'Warning'
  category: DiagnosticCategory
  message: string
  template: string
  parameters: Record<string, string>
  label: string | null
  help: string[]
  path: string | null
  span: Span | null
  secondary: { span: Span; label: string }[]
  notes: string[]
}

export type LanguageVersion = { number: number; current: boolean }

/** One program of `LCP`: `Exists` = already in the target version (left as it is, no diagnostics); `Missing` = original deleted while copying. */
export type ProgramCopy = {
  slug: string
  originalId: number
  copyId: number | null
  status: 'Created' | 'Exists' | 'Missing'
  fixRequired: boolean
  diagnostics: Diagnostic[]
  /** rustc-style printout of the diagnostics; empty unless created. */
  rendering: string
}

export type ProgramCopyReport = { fromVersion: number; toVersion: number; copies: ProgramCopy[] }

export type Validation = {
  languageVersion: number
  ast: Program | null
  canonical: string | null
  diagnostics: Diagnostic[]
  total: number
  /** rustc-style printout of the diagnostics. */
  rendering: string
  truncated: boolean
  valid: boolean
}

/** Runtime value: decimals and ints as text, booleans as booleans. */
export type TypedValue = { type: string; value: string | boolean }

export type InterruptionKind = 'NoData' | 'ArithmeticError' | 'FunctionFailure' | 'InvalidProgram' | 'MissingProgram'

export type Decision = {
  action: { cut: string | null; hike: string | null } | null
  return: { program: string; path: string; span: Span | null } | null
  interruption: { kind: InterruptionKind; program: string; path: string; span: Span | null; function: string | null } | null
  /** Call chain: the program that ran first, then every program it delegated to. `id` is null for a draft. */
  programs: { program: { id: number | null; slug: string; languageVersion: number; sourceHash: string }; constants: Record<string, TypedValue> }[]
  /** `function` is the enum case name (`CompetitorsInReach`); `languageName()` gives `competitors_in_reach`. `value` null: no data. */
  functionCalls: { function: string; arguments: TypedValue[]; value: TypedValue | null }[]
  conditions: { program: string; path: string; span: Span | null; result: boolean }[]
}

export type EngineAction = 'Cut' | 'Hike' | 'RecoverToFloor' | 'ProbeFloor' | 'ReturnFromProbe' | 'None'

/** `POST /strategy-programs/{id}/evaluations` and `/strategy-programs/evaluations`: prices in cents, `strategy` a case name. */
export type ProgramEvaluation = {
  action: EngineAction
  currentPrice: number
  targetPrice: number | null
  lowerPrice: number | null
  upperPrice: number | null
  competitorPrice: number | null
  strategy: string | null
  paid: boolean
  /** null when the engine decided without running a program (e.g. recover to floor). */
  trace: Decision | null
}

export type DiagnosticEvent = 'Save' | 'Check' | 'Copy'

export type DiagnosticLogEntry = {
  id: number
  user: { id: number; email: string } | null
  createdAt: string
  event: DiagnosticEvent
  program: { id: number; slug: string; name: string } | null
  sourceHash: string
  sourceLength: number
  code: string
  severity: 'Error' | 'Warning'
  category: DiagnosticCategory
  message: string
  line: number | null
  column: number | null
  start: number | null
  length: number | null
  path: string | null
  total: number
}

/** `CompetitorsInReach` → `competitors_in_reach`: the API's case names are the language names in PascalCase. */
/** One own auction of a product in a cluster, with the program that decides its segment and our offer on the platform. */
export type OfferSegment = {
  offerId: string
  productName: string | null
  clusterId: number
  segment: { id: number; name: string }
  strategyProgram: Pick<ProgramCard, 'id' | 'slug' | 'name' | 'languageVersion'> | null
  programSource: 'Pinned' | 'Default' | null
  platformOffer: { platform: string; id: number } | null
}

export type OfferSegmentState = { kind: 'in' | 'called' | 'out'; row: OfferSegment } | { kind: 'unassigned' }

/**
 * Whether the engine runs the given program for this Graph offer, read from the product's offer segments:
 * `in` as the segment's program, `called` by the segment's program (`callerSlugs`, direct callers only).
 */
export const offerSegmentState = (rows: OfferSegment[], graphOffer: number, programId: number, callerSlugs: string[] = []): OfferSegmentState => {
  const row = rows.find((candidate) => candidate.platformOffer?.id === graphOffer)
  if (!row) return { kind: 'unassigned' }
  if (row.strategyProgram?.id === programId) return { kind: 'in', row }
  return { kind: row.strategyProgram && callerSlugs.includes(row.strategyProgram.slug) ? 'called' : 'out', row }
}

export const languageName = (caseName: string): string => caseName.replace(/(?<!^)(?=[A-Z])/g, '_').toLowerCase()

export const valueOf = (typed: TypedValue | null | undefined): Value =>
  !typed ? null : typeof typed.value === 'boolean' ? typed.value : typed.type === 'int' ? Number(typed.value) : typed.value

/** Functions called without arguments, by language name. */
export const functionsOf = (trace: Decision): Record<string, Value> =>
  Object.fromEntries(trace.functionCalls.filter((call) => call.arguments.length === 0).map((call) => [languageName(call.function), valueOf(call.value)]))

/** What one program's run looked like: its slice of the trace. */
export type Run = {
  conditions: Map<string, boolean>
  /** Path of the `return` that decided, when this program decided. */
  exit: string | null
  decided: boolean
  /** Where an interrupted run stopped. */
  stoppedAt: string | null
  constants: Record<string, Value> | null
  functions: Record<string, Value>
}

// The API traces a condition at its branch (`…/branches/0`); the outline keys it by the condition node (`…/branches/0/condition`).
const conditionPath = (path: string): string => (/\/branches\/\d+$/.test(path) ? `${path}/condition` : path)

/** Nodes of `slug` the run went through: conditions that held and the deciding `return`, keyed like the block map. */
export const takenPaths = (trace: Decision | null | undefined, slug: string): string[] =>
  trace
    ? [...trace.conditions.filter((c) => c.program === slug && c.result).map((c) => conditionPath(c.path)), ...(trace.return?.program === slug ? [trace.return.path] : [])]
    : []

/** Text of a diagnostic on its block: code, message, then each hint on its own line. */
export const diagnosticMark = (d: Diagnostic): string => [`${d.code}: ${d.message}`, ...d.help].join('\n')

export function runOf(trace: Decision | null | undefined, slug: string): Run | null {
  const program = trace?.programs.find((candidate) => candidate.program.slug === slug)
  if (!trace || !program) return null
  const exit = trace.return?.program === slug ? trace.return.path : null
  return {
    conditions: new Map(trace.conditions.filter((c) => c.program === slug).map((c) => [conditionPath(c.path), c.result])),
    exit,
    decided: exit !== null,
    stoppedAt: trace.interruption?.program === slug ? conditionPath(trace.interruption.path) : null,
    constants: Object.fromEntries(Object.entries(program.constants).map(([name, typed]) => [name, valueOf(typed)])),
    functions: functionsOf(trace),
  }
}
