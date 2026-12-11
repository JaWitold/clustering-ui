// Mock of the graph-v2 strategy programs API, same contract as the real one: in memory, writes are lost on restart.
// The evaluator and validator below are stand-ins for the backend ones; they cover the corpus programs, not the whole spec.
import { readFileSync, readdirSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Action, Block, Expr, If, Program, ProgramCall } from '../src/strategyLanguage/ast.ts'
import type { Decision, Diagnostic, DiagnosticLogEntry, ProgramCard, ProgramEvaluation, StrategyProgram, TypedValue, Validation } from '../src/strategyLanguage/programs.ts'
import type { Value } from '../src/strategyLanguage/describe.ts'
import type { SystemFunction } from '../src/strategyLanguage/catalog.ts'

type Row = Record<string, any>
export type Helpers = {
  send: (res: ServerResponse, status: number, body?: unknown, headers?: Record<string, string>) => void
  error: (res: ServerResponse, status: number, message: string) => void
  invalid: (res: ServerResponse, field: string, message: string) => void
  readBody: (req: IncomingMessage) => Promise<Row>
}

const data = new URL('./data/', import.meta.url)
const json = (path: string) => JSON.parse(readFileSync(new URL(path, data), 'utf8'))
const corpus = new URL('strategy-language/corpus/valid/', data)
const corpusAst = (name: string): Program => json(`strategy-language/corpus/valid/${name}.ast.json`)

const functions: SystemFunction[] = json('strategy-language/system-functions.json')

// Fixture story: v1 is the current version (engine parameter), v2 is being prepared. v2 drops `mapped_markup_ratio`,
// deprecated in v1, so the v2 copy of the program that uses it is marked "needs fix".
export const CURRENT_VERSION = 1
const VERSIONS = [1, 2]
const REMOVED_IN_V2 = 'mapped_markup_ratio'
export const functionsOf = (version: number): SystemFunction[] =>
  version === 1
    ? functions.map((fn) =>
        fn.name === REMOVED_IN_V2 ? { ...fn, deprecatedSinceVersion: 1, deprecationNote: 'the mapped purchase price can differ from what we actually paid', replacement: 'real_markup_ratio' } : fn,
      )
    : version === 2
      ? functions.filter((fn) => fn.name !== REMOVED_IN_V2)
      : []
const strategies: { direction: string; name: string; worksWithoutFreeChanges: boolean }[] = json('strategy-language/strategies.json')
// `priced: false`: the engine does not price the offer (off sale), so previews answer 409
const offers: { id: string; name: string; segment: number; priced?: boolean; functions: Record<string, Value> }[] = json('strategy-language/offers.json')

const num = (value: string): Expr => ({ type: 'literal', kind: 'int', value })
const call = (name: string): Expr => ({ type: 'sys_call', name, args: [] })
const ref = (name: string): Expr => ({ type: 'const_ref', name })
const NIGHT_PAUSE: Program = {
  type: 'program',
  version: 1,
  constants: [
    { type: 'const', name: 'first_hour', value: num('22'), comment: null },
    { type: 'const', name: 'last_hour', value: num('5'), comment: null },
    { type: 'const', name: 'enabled', value: { type: 'literal', kind: 'bool', value: true }, comment: null },
  ],
  statements: [
    {
      type: 'if',
      branches: [
        {
          type: 'branch',
          condition: {
            type: 'binary',
            op: 'and',
            left: ref('enabled'),
            right: {
              type: 'binary',
              op: 'or',
              left: { type: 'binary', op: '>=', left: call('hour_of_day'), right: ref('first_hour') },
              right: { type: 'binary', op: '<', left: call('hour_of_day'), right: ref('last_hour') },
            },
          },
          block: { type: 'block', statements: [], result: { type: 'return', value: { type: 'action', cut: null, hike: null }, comment: null } },
        },
      ],
      else: null,
      comment: 'night hours: market is asleep, keep prices unchanged',
    },
  ],
  result: { type: 'return', value: { type: 'program_call', slug: 'standard', overrides: [] }, comment: null },
}
const NIGHT_PAUSE_TEXT = `version v1

const first_hour = 22
const last_hour = 5
const enabled = true

# night hours: market is asleep, keep prices unchanged
if enabled and (hour_of_day() >= first_hour or hour_of_day() < last_hour) then
    return stay
end

return fn::standard()
`

const STANDARD_COMMENT_TRANSLATIONS: Record<string, string> = {
  'bez darmowych zmian nic nie robimy': 'without free price changes we do nothing',
  'walka o niższe miejsce albo zbyt świeża zmiana: tylko obniżka': 'fighting for a lower rank or change too recent: cut only',
  'ostatnia darmowa zmiana: ostrożniejsze strategie': 'last free price change: use more cautious strategies',
}

const translateProgramComments = (ast: Program): Program => ({
  ...ast,
  statements: ast.statements.map((stmt) => ({
    ...stmt,
    comment: stmt.comment ? (STANDARD_COMMENT_TRANSLATIONS[stmt.comment] ?? stmt.comment) : null,
  })),
})

const STANDARD_SEED = translateProgramComments(corpusAst('14-standard-program'))
const STANDARD_TEXT = `version v1

const hike_cooldown_in_seconds = 3600

# without free price changes we do nothing
if free_price_changes() == 0 then
    return stay
end

# fighting for a lower rank or change too recent: cut only
if competitors_out_of_reach() > 0 or has_last_change() and since_last_change_in_seconds() < hike_cooldown_in_seconds then
    if free_price_changes() == 1 then
        return cut::minimal_undercut
    end
    return cut::proportional
end

# last free price change: use more cautious strategies
if free_price_changes() == 1 then
    return cut::minimal_undercut, hike::proportional_max_safe
end

return cut::proportional, hike::proportional
`

// shortcut: canonical text only for ASTs the corpus has a text for; the backend printer prints any AST (graph-v2 task 12)
const texts = new Map<string, string>([
  [JSON.stringify(NIGHT_PAUSE), NIGHT_PAUSE_TEXT],
  [JSON.stringify(STANDARD_SEED), STANDARD_TEXT],
])
for (const file of readdirSync(corpus).filter((name) => name.endsWith('.ast.json'))) {
  texts.set(JSON.stringify(json(`strategy-language/corpus/valid/${file}`)), readFileSync(new URL(file.replace('.ast.json', '.canonical.sl'), corpus), 'utf8'))
}
const textOf = (ast: Program) => texts.get(JSON.stringify(ast)) ?? null
const astOf = (source: string): Program | null => {
  for (const [ast, text] of texts) if (text.trim() === source.trim()) return JSON.parse(ast)
  return null
}
/** shortcut: the mock has no parser or printer; an AST it cannot print gets a placeholder text that maps back to it. */
const sourceOf = (ast: Program): string => {
  const known = textOf(ast)
  if (known !== null) return known
  const placeholder = `version v${ast.version}\n\n# mock printer: program #${texts.size + 1}\n`
  texts.set(JSON.stringify(ast), placeholder)
  return placeholder
}
const caseName = (name: string) => name.replace(/(^|_)([a-z])/g, (_, __, c: string) => c.toUpperCase())
const typed = (value: number | boolean | string): TypedValue =>
  typeof value === 'boolean' ? { type: 'bool', value } : { type: Number.isInteger(Number(value)) && !String(value).includes('.') ? 'int' : 'decimal', value: String(value) }
const hashOf = (text: string) => {
  let hash = 0
  for (const char of text) hash = (hash * 31 + char.charCodeAt(0)) >>> 0
  return hash.toString(16).padStart(8, '0').repeat(8)
}


const DEFAULT_FUNCTIONS: Record<string, Value> = {
  my_price_in_cents: 1999,
  floor_in_cents: 1500,
  ceiling_in_cents: 2600,
  competitors_in_reach: 3,
  competitors_out_of_reach: 0,
  cheapest_competitor_price_in_cents: 1949,
  free_price_changes: 2,
  has_last_change: true,
  since_last_change_in_seconds: 7200,
  hour_of_day: 14,
  day_of_week: 3,
  has_competitor_ahead: true,
  has_competitor_behind: true,
  is_competitor_ahead_vat_seller: false,
  is_competitor_behind_vat_seller: false,
  has_mapped_margin: true,
  mapped_margin_in_cents: 210,
  mapped_markup_ratio: '0.105',
  has_real_margin: true,
  real_margin_in_cents: 180,
  real_markup_ratio: '0.09',
  my_price_changes_in_short_period: 1,
  competitor_price_changes_in_short_period: 4,
  my_average_daily_price_changes: '6.5',
  competitor_average_daily_price_changes: '21.3',
  has_price_change_statistics: true,
}

/** The scripted offers by Graph offer id, or any other id: its market facts are derived from the id, the same on every run. */
function offerOf(id: number): (typeof offers)[number] {
  const scripted = offers.find((candidate) => candidate.id === String(id))
  if (scripted) return scripted
  const hash = Number.parseInt(hashOf(String(id)).slice(0, 8), 16)
  const price = 999 + (hash % 40) * 100
  return {
    id: String(id),
    name: `Offer ${id}`,
    segment: 0,
    functions: {
      my_price_in_cents: price,
      floor_in_cents: Math.round(price * 0.75),
      ceiling_in_cents: Math.round(price * 1.3),
      cheapest_competitor_price_in_cents: price + (((hash >>> 3) % 9) - 4) * 25,
      competitors_in_reach: (hash >>> 5) % 8,
      free_price_changes: (hash >>> 7) % 4,
      since_last_change_in_seconds: 300 + ((hash >>> 9) % 48) * 300,
    },
  }
}

const now = () => new Date().toISOString().replace(/\.\d{3}Z$/, '+00:00')
const SEED: [string, string, Program, number[], boolean][] = [
  ['standard', 'Standard', STANDARD_SEED, [6, 8], false],
  ['segment_busy', 'Busy auctions', corpusAst('10-program-call'), [7], true],
  ['night_pause', 'Night pause', NIGHT_PAUSE, [9], false],
  ['competitor_ladder', 'Competitor ladder', corpusAst('03-nested-blocks'), [10], false],
  ['markup_guard', 'Markup guard', corpusAst('17-literal-bounds'), [], false],
  // needs a fix: calls a program that no longer exists (repair through a copy, business case D4)
  ['legacy_ladder', 'Legacy ladder', { ...STANDARD_SEED, result: { type: 'return', value: { type: 'program_call', slug: 'old_base', overrides: [] }, comment: null } }, [], false],
]
const param = (id: number, slug: string, type: 'Boolean' | 'Integer' | 'Json', value: unknown, fallback: unknown, range: [number, number] | null, description: string): Row => ({
  id,
  slug,
  group: slug.split('.')[0],
  type,
  value,
  name: null,
  description,
  default: fallback,
  min: range?.[0] ?? null,
  max: range?.[1] ?? null,
  schema: null,
  note: null,
})
// the config parameters of strategy programs, as GET /settings/config serves them (graph-v2 PriceEngineConfigEnum, ClusteringConfigEnum)
export const CONFIG: Row[] = [
  param(74, 'price_engine.strategy_language_version', 'Integer', 1, 1, [1, 99], 'Current strategy language version: the default for new programs and the version the editor works in'),
  param(75, 'price_engine.strategy_programs_enabled', 'Boolean', true, false, null, 'Price offers with the strategy programs pinned to their auction segments'),
  param(76, 'price_engine.over_budget_changes_enabled', 'Boolean', true, true, null, 'With strategy programs on, let an offer without free price changes left be priced anyway, as paid changes'),
  param(77, 'price_engine.paid_price_changes_daily_limit', 'Integer', 2, 0, [0, 100], 'Paid price changes an offer may take per day once its free changes run out; 0 = none'),
  param(78, 'price_engine.default_strategy_program', 'Integer', 1, 0, [0, Number.MAX_SAFE_INTEGER], 'Id of the strategy program pricing offers without a pinned segment program; 0 = none, such offers hold'),
  param(79, 'price_engine.strategy_program_cache_ttl', 'Integer', 3600, 3600, [60, 86400], 'Seconds a compiled strategy program stays cached for pricing'),
  param(80, 'clustering.strategy_grace_hours', 'Integer', 72, 72, [0, 720], 'Hours after an auction is created during which it keeps the default strategies; 0 = off'),
  param(82, 'price_engine.cluster_strategies_enabled', 'Boolean', false, false, null, 'Price an offer with the strategies mapped to its auction segment in the promoted cluster; off keeps the default cut and hike strategies'),
  param(83, 'price_engine.pilot_offer_ids', 'Json', [1001, 1002, 1003, 1004, 1005, 1006, 1007, 1011, 1012, 1013, 1014, 1015], [], null, 'Eneba offer ids allowed through the price engine during the pilot rollout; an empty list stops the price engine for every offer'),
  param(81, 'clustering.segment_strategy_cache_ttl', 'Integer', 86400, 86400, [60, 604800], 'Seconds the segment strategy of an offer stays cached'),
]

/** `mappings` = the segment strategy rows of the clustering mock: a program is pinned through their `strategyProgram`. */
export function createStore(mappings: Row[] = []) {
  const programs: Row[] = SEED.map(([slug, name, ast, , paid], index) => ({
    id: index + 1,
    slug,
    name,
    description: null,
    languageVersion: 1,
    fixRequired: false,
    paidChangesAllowed: paid,
    ast,
    duplicatedFrom: null,
    createdAt: now(),
    updatedAt: now(),
  }))
  const log: DiagnosticLogEntry[] = []
  const config = structuredClone(CONFIG)
  const bySlug = (slug: string, version: number) => programs.find((program) => program.slug === slug && program.languageVersion === version)
  const defaultProgramId = () => Number(config.find((parameter) => parameter.slug === 'price_engine.default_strategy_program')?.value)
  const diagnostic = (code: string, category: Diagnostic['category'], message: string, path: string | null, help: string[] = [], severity: Diagnostic['severity'] = 'Error'): Diagnostic =>
    ({ code, severity, category, message, template: message, parameters: {}, label: null, help, path, span: null, secondary: [], notes: [] })

  const callsOf = (ast: Program): string[] => {
    const found = new Set<string>()
    walk(ast, (node) => node.type === 'program_call' && found.add(node.slug))
    return [...found]
  }
  const usesDeprecated = (row: Row) => {
    let found = false
    walk(row.ast, (node) => {
      if (node.type === 'sys_call' && functionsOf(row.languageVersion).find((fn) => fn.name === node.name)?.deprecatedSinceVersion != null) found = true
    })
    return found
  }
  const card = (row: Row): ProgramCard => ({
    id: row.id,
    slug: row.slug,
    name: row.name,
    languageVersion: row.languageVersion,
    fixRequired: row.fixRequired,
    paidChangesAllowed: row.paidChangesAllowed,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  })
  const pinnedTo = (row: Row) => mappings.filter((mapping) => mapping.strategyProgram?.id === row.id)
  const callersOf = (row: Row) => programs.filter((other) => other.languageVersion === row.languageVersion && callsOf(other.ast).includes(row.slug))
  const constantsOf = (ast: Program) =>
    ast.constants.map((constant) => {
      const value = constant.value
      return value.type === 'literal' ? { name: constant.name, ...typed(value.kind === 'bool' ? value.value : String(value.value)) } : { name: constant.name, type: 'int', value: '?' }
    })

  const view = (row: Row): StrategyProgram => {
    const source = sourceOf(row.ast)
    return {
      ...card(row),
      description: row.description,
      source,
      sourceHash: hashOf(source),
      ast: row.fixRequired ? null : row.ast,
      duplicatedFrom: row.duplicatedFrom ? card(programs.find((p) => p.id === row.duplicatedFrom) ?? row) : null,
      callees: callsOf(row.ast).flatMap((slug) => {
        const callee = bySlug(slug, row.languageVersion)
        return callee ? [card(callee)] : []
      }),
      callers: callersOf(row).map(card),
      segmentStrategies: pinnedTo(row).map(({ id, segment, cutStrategy, hikeStrategy, lastFreeChangeCutStrategy, lastFreeChangeHikeStrategy, enabled }) => ({
        id,
        segment,
        cutStrategy,
        hikeStrategy,
        lastFreeChangeCutStrategy,
        lastFreeChangeHikeStrategy,
        enabled,
      })),
      constants: constantsOf(row.ast) as StrategyProgram['constants'],
    }
  }

  for (const [slug, , , segmentIds] of SEED) {
    for (const mapping of mappings.filter((candidate) => segmentIds.includes(candidate.segment.id))) {
      const row = bySlug(slug, CURRENT_VERSION)!
      mapping.strategyProgram = { id: row.id, slug: row.slug, name: row.name }
    }
  }

  // ------------------------------------------------------------------ validation
  function validate(ast: Program, self: string | null, version: number): Diagnostic[] {
    const diagnostics: Diagnostic[] = []
    const available = functionsOf(version)
    const error = (code: string, message: string, path: string, help: string[] = [], severity: Diagnostic['severity'] = 'Error') =>
      diagnostics.push(diagnostic(code, severity === 'Error' ? 'Reference' : 'Deprecation', message, path, help, severity))
    const reaches = (from: string, target: string, seen = new Set<string>()): boolean => {
      if (from === target) return true
      if (seen.has(from)) return false
      seen.add(from)
      const program = bySlug(from, version)
      return !!program && callsOf(program.ast).some((next) => reaches(next, target, seen))
    }
    walk(ast, (node, path) => {
      if (node.type === 'sys_call') {
        const fn = available.find((candidate) => candidate.name === node.name)
        const removed = !fn && functionsOf(version - 1).find((candidate) => candidate.name === node.name)
        if (removed) error('RemovedFunction', `function \`${node.name}\` does not exist in language version ${version}`, path, removed.replacement ? [`use \`${removed.replacement}()\``] : [])
        else if (!fn) error('UnknownFunction', `unknown function \`${node.name}\``, path)
        else if (fn.deprecatedSinceVersion != null) error('DeprecatedFunction', `function \`${node.name}\` is deprecated`, path, fn.replacement ? [`use \`${fn.replacement}()\` instead`] : [], 'Warning')
      }
      if (node.type === 'action') {
        for (const direction of ['cut', 'hike'] as const) {
          const name = node[direction]
          if (!name || strategies.some((s) => s.direction === direction && s.name === name)) continue
          const other = strategies.find((s) => s.name === name)
          if (other) error('StrategyDirection', `\`${name}\` is a ${other.direction} strategy`, path, [`write \`${other.direction}::${name}\``])
          else error('UnknownStrategy', `unknown ${direction} strategy \`${name}\``, path)
        }
      }
      if (node.type === 'program_call') {
        if (!bySlug(node.slug, version)) error('UnknownProgram', `unknown program \`${node.slug}\` in language version ${version}`, path)
        else if (self && reaches(node.slug, self)) error('ProgramCallsItself', `program calls itself: ${self} → ${node.slug} → … → ${self}`, path)
      }
    })
    return diagnostics
  }

  /** The body's program: `ast` as sent, or `source` looked up among the texts the mock knows; checked as `owner`'s new version when given. */
  function compile(body: Row, owner: Row | null): Validation {
    const ast: Program | null = body.ast ?? (typeof body.source === 'string' ? astOf(body.source) : null)
    const diagnostics: Diagnostic[] = ast
      ? validate(ast, owner?.slug ?? null, ast.version)
      : [{ ...diagnostic('MissingVersionHeader', 'Syntax', 'the mock parses only texts it printed itself; edit the blocks instead', null), span: { line: 1, column: 1, start: 0, length: 1 } }]
    if (ast && owner && programs.includes(owner)) {
      // shortcut: a caller breaks only when it overrides a constant the edit removes; the backend re-checks the whole caller
      const kept = new Set(ast.constants.map((constant) => constant.name))
      for (const caller of callersOf(owner)) {
        const lost = overridesOf(caller.ast, owner.slug).filter((name) => !kept.has(name))
        if (lost.length) diagnostics.push(diagnostic('BreaksCallers', 'Dependency', `program \`${caller.slug}\` overrides ${lost.map((name) => `\`${name}\``).join(', ')}, which this change removes`, null, [`fix \`${caller.slug}\` first`]))
      }
    }
    const valid = !diagnostics.some((d) => d.severity === 'Error')
    return {
      languageVersion: ast?.version ?? CURRENT_VERSION,
      ast: valid ? ast : null, // the backend gives a tree only for a valid program
      canonical: ast ? sourceOf(ast) : null,
      diagnostics,
      total: diagnostics.length,
      rendering: diagnostics.map((d) => `${d.severity.toLowerCase()}[${d.code}]: ${d.message}\n${d.help.map((help) => `  = help: ${help}\n`).join('')}`).join('\n'),
      truncated: false,
      valid,
    }
  }

  function record(event: DiagnosticLogEntry['event'], row: Row | null, validation: Validation) {
    const source = validation.canonical ?? ''
    for (const d of validation.diagnostics) {
      log.unshift({
        id: log.length + 1,
        user: { id: 1, email: 'fixtures@example.test' },
        createdAt: now(),
        event,
        program: row ? { id: row.id, slug: row.slug, name: row.name } : null,
        sourceHash: hashOf(source),
        sourceLength: source.length,
        code: d.code,
        severity: d.severity,
        category: d.category,
        message: d.message,
        line: d.span?.line ?? null,
        column: d.span?.column ?? null,
        start: d.span?.start ?? null,
        length: d.span?.length ?? null,
        path: d.path,
        total: validation.total,
      } as DiagnosticLogEntry)
    }
  }

  // ------------------------------------------------------------------ evaluation
  class Stop {
    kind: 'NoData' | 'ArithmeticError' | 'InvalidProgram'
    at = where
    fn: string | null
    constructor(kind: 'NoData' | 'ArithmeticError' | 'InvalidProgram', fn: string | null = null) {
      this.kind = kind
      this.fn = fn
    }
  }

  type Entry = { id: number | null; slug: string; ast: Program; languageVersion: number; paidChangesAllowed: boolean }
  // the expression being evaluated, so an interruption knows where it happened
  let where: { program: string; path: string } = { program: '', path: '' }
  function evaluate(offerId: number, entry: Entry): ProgramEvaluation {
    const offer = offerOf(offerId)
    const values: Record<string, Value> = { ...DEFAULT_FUNCTIONS, ...offer.functions }
    const price = Number(values.my_price_in_cents)
    const floor = Number(values.floor_in_cents)
    const ceiling = Number(values.ceiling_in_cents)
    const cheapest = values.cheapest_competitor_price_in_cents === null ? null : Number(values.cheapest_competitor_price_in_cents)
    const action = cheapest === null || cheapest - price > 1 ? 'Hike' : price >= cheapest ? 'Cut' : 'None'
    const trace: Decision = { action: null, return: null, interruption: null, programs: [], functionCalls: [], conditions: [] }

    const run = (program: Entry, overrides: Map<string, number | boolean>, depth: number): Action => {
      if (depth > 8) throw new Stop('InvalidProgram')
      const constants = new Map<string, number | boolean>()
      const expr = (node: Expr): number | boolean => {
        switch (node.type) {
          case 'literal':
            return node.kind === 'bool' ? node.value : Number(node.value)
          case 'const_ref':
            return constants.get(node.name) ?? 0
          case 'sys_call': {
            const value = values[node.name] ?? null
            trace.functionCalls.push({ function: caseName(node.name), arguments: [], value: value === null ? null : typed(value) })
            if (value === null) throw new Stop('NoData', caseName(node.name))
            return typeof value === 'string' ? Number(value) : value
          }
          case 'unary':
            return node.op === 'not' ? !expr(node.operand) : -expr(node.operand)
          case 'binary': {
            if (node.op === 'and') return Boolean(expr(node.left)) && Boolean(expr(node.right))
            if (node.op === 'or') return Boolean(expr(node.left)) || Boolean(expr(node.right))
            // shortcut: JS numbers instead of exact decimals; fine for the fixture values
            const [a, b] = [expr(node.left), expr(node.right)] as [number, number]
            switch (node.op) {
              case '==': return a === b
              case '!=': return a !== b
              case '<': return a < b
              case '<=': return a <= b
              case '>': return a > b
              case '>=': return a >= b
              case '+': return a + b
              case '-': return a - b
              case '*': return a * b
              default:
                if (b === 0) throw new Stop('ArithmeticError')
                return a / b
            }
          }
        }
      }
      for (const [index, constant] of program.ast.constants.entries()) {
        where = { program: program.slug, path: `/constants/${index}/value` }
        constants.set(constant.name, overrides.get(constant.name) ?? expr(constant.value))
      }
      trace.programs.push({
        program: { id: program.id, slug: program.slug, languageVersion: program.languageVersion, sourceHash: hashOf(sourceOf(program.ast)) },
        constants: Object.fromEntries([...constants].map(([name, value]) => [name, typed(value)])),
      })

      type Found = { value: Action | ProgramCall; path: string }
      const block = (node: Block, path: string): Found | null => {
        for (const [index, statement] of node.statements.entries()) {
          const found = ifStatement(statement, `${path}/statements/${index}`)
          if (found) return found
        }
        return node.result ? { value: node.result.value, path: `${path}/result` } : null
      }
      const ifStatement = (node: If, path: string): Found | null => {
        for (const [index, branch] of node.branches.entries()) {
          where = { program: program.slug, path: `${path}/branches/${index}` }
          const result = Boolean(expr(branch.condition))
          trace.conditions.push({ program: program.slug, path: `${path}/branches/${index}`, span: null, result })
          if (result) return block(branch.block, `${path}/branches/${index}/block`)
        }
        return node.else ? block(node.else, `${path}/else`) : null
      }
      const found = block({ type: 'block', statements: program.ast.statements, result: program.ast.result }, '')!
      if (found.value.type === 'action') {
        trace.return = { program: program.slug, path: found.path, span: null }
        return found.value
      }
      const callee = bySlug(found.value.slug, program.languageVersion)
      where = { program: program.slug, path: found.path }
      if (!callee) throw new Stop('InvalidProgram')
      return run(callee as Entry, new Map(found.value.overrides.map((override) => [override.name, expr(override.value)])), depth + 1)
    }

    const result: ProgramEvaluation = { action, currentPrice: price, targetPrice: null, lowerPrice: floor, upperPrice: ceiling, competitorPrice: cheapest, strategy: null, paid: false, trace }
    try {
      const decided = run(entry, new Map(), 0)
      trace.action = { cut: decided.cut, hike: decided.hike }
      const strategy = action === 'Cut' ? decided.cut : action === 'Hike' ? decided.hike : null
      if (!strategy) return result
      result.strategy = caseName(strategy)
      const paid = Number(values.free_price_changes) === 0
      if (paid && !entry.paidChangesAllowed) return result
      // shortcut: every strategy targets one cent below the cheapest rival within the corridor; real formulas live in graph-v2
      const target = action === 'Cut' ? Math.max(floor, (cheapest ?? price) - 1) : Math.min(ceiling, (cheapest ?? ceiling + 1) - 1)
      if (target !== price) Object.assign(result, { targetPrice: target, paid })
    } catch (caught) {
      if (!(caught instanceof Stop)) throw caught
      trace.interruption = { kind: caught.kind, program: caught.at.program, path: caught.at.path, span: null, function: caught.fn }
    }
    return result
  }

  // ------------------------------------------------------------------ routes
  const filterOf = (url: URL): Row => (url.searchParams.get('filter') ? JSON.parse(url.searchParams.get('filter')!) : {})
  const page = <T,>(rows: T[], url: URL, res: ServerResponse, h: Helpers) => {
    const perPage = Number(url.searchParams.get('per-page') ?? 20)
    const index = Number(url.searchParams.get('page') ?? 0)
    return h.send(res, 200, rows.slice(index * perPage, (index + 1) * perPage), {
      'X-Pagination-Total-Count': String(rows.length),
      'X-Pagination-Page-Count': String(Math.max(1, Math.ceil(rows.length / perPage))),
      'X-Pagination-Current-Page': String(index + 1),
      'X-Pagination-Per-Page': String(perPage),
    })
  }

  async function handle(req: IncomingMessage, url: URL, res: ServerResponse, h: Helpers) {
    const [resource, idPart, action] = url.pathname.split('/').slice(3)
    const method = req.method ?? 'GET'
    const row = idPart && /^\d+$/.test(idPart) ? programs.find((program) => program.id === Number(idPart)) : undefined

    if (resource === 'config') {
      const parameter = config.find((candidate) => candidate.id === Number(idPart))
      const { slug, configGroup } = filterOf(url)
      if (!idPart && method === 'GET') {
        const search = url.searchParams.get('search') ?? ''
        // `slug` matches the name without its group, though rows carry `group.name` (graph-v2 T18)
        return h.send(res, 200, config.filter((candidate) => (slug ? candidate.slug === `${candidate.group}.${slug}` : candidate.slug.includes(search)) && (!configGroup || candidate.group === configGroup)))
      }
      if (!parameter) return h.error(res, 404, `No config parameter with id ${idPart}.`)
      if (method === 'GET') return h.send(res, 200, parameter)
      if (method !== 'PUT') return h.error(res, 405, 'Method not allowed.')
      const body = await h.readBody(req)
      if (body.value === undefined || body.value === null) return h.error(res, 400, 'Missing "value" field.')
      if (parameter.type === 'Boolean' && typeof body.value !== 'boolean') return h.invalid(res, 'value', 'This value should be of type bool.')
      if (parameter.type === 'Integer' && !Number.isInteger(body.value)) return h.invalid(res, 'value', 'This value should be of type int.')
      if (parameter.type === 'Integer' && (body.value < parameter.min || body.value > parameter.max)) {
        return h.invalid(res, 'value', `This value should be between ${parameter.min} and ${parameter.max}.`)
      }
      // no `note`: the stored one stays; a blank one clears it
      Object.assign(parameter, { value: body.value, note: 'note' in body ? String(body.note ?? '').trim() || null : parameter.note })
      return h.send(res, 200, parameter)
    }
    if (resource === 'strategy-language' && method === 'POST' && idPart === 'versions' && url.pathname.split('/')[6] === 'program-copies') {
      const to = Number(action)
      if (!VERSIONS.includes(to)) return h.error(res, 404, 'Language version not supported.')
      const from = (await h.readBody(req)).fromVersion
      if (!Number.isInteger(from) || from < 1) return h.invalid(res, 'fromVersion', 'This value should be positive.')
      if (from >= to) return h.invalid(res, 'fromVersion', `This value should be less than ${to}.`)
      return h.send(res, 201, { fromVersion: from, toVersion: to, copies: copyVersion(from, to) })
    }
    if (resource === 'strategy-language' && method === 'GET' && idPart === 'versions') {
      const current = Number(config.find((parameter) => parameter.slug === 'price_engine.strategy_language_version')?.value ?? CURRENT_VERSION)
      return h.send(res, 200, VERSIONS.map((number) => ({ number, current: number === current })))
    }
    if (resource === 'strategy-language' && method === 'GET' && idPart === 'system-functions') {
      return h.send(res, 200, functionsOf(Number(filterOf(url).languageVersion ?? CURRENT_VERSION)))
    }
    if (resource === 'strategy-language' && method === 'GET' && idPart === 'strategies') return h.send(res, 200, strategies)

    if ((resource === 'strategy-program-validations' || resource === 'strategy-program-source-validations') && method === 'POST' && !idPart) {
      const body = await h.readBody(req)
      const text = resource === 'strategy-program-source-validations'
      const owner = programs.find((program) => program.id === body.program) ?? null
      if (body.program != null && !owner) return h.invalid(res, 'program', 'This strategy program does not exist.')
      // the tree endpoint takes only `ast`, the source endpoint only `source`
      if (text && !(typeof body.source === 'string' && body.source.trim())) return h.invalid(res, 'source', 'This value should not be blank.')
      if (!text && !body.ast) return h.invalid(res, 'ast', 'This value should not be blank.')
      const validation = compile(text ? { source: body.source } : { ast: body.ast }, owner)
      if (body.mode === 'Check') record('Check', owner, validation)
      return h.send(res, 200, validation)
    }

    if (resource === 'strategy-program-diagnostics' && method === 'GET') {
      const filter = filterOf(url)
      const search = url.searchParams.get('search')?.toLowerCase()
      const rows = log
        .filter((entry) => !filter.program || entry.program?.id === Number(filter.program))
        .filter((entry) => !filter.severity || entry.severity === filter.severity)
        .filter((entry) => !filter.category || entry.category === filter.category)
        .filter((entry) => !filter.code || entry.code === filter.code)
        .filter((entry) => !filter.createdAtFrom || entry.createdAt >= filter.createdAtFrom)
        .filter((entry) => !filter.createdAtTo || entry.createdAt <= filter.createdAtTo)
        .filter((entry) => !search || entry.message.toLowerCase().includes(search) || !!entry.program?.name.toLowerCase().includes(search))
      return page(rows, url, res, h)
    }

    if (resource !== 'strategy-programs') return h.error(res, 404, 'No route found.')

    if ((idPart === 'evaluations' || (row && action === 'evaluations')) && method === 'POST') {
      const body = await h.readBody(req)
      if (!Number.isInteger(body.offer) || body.offer <= 0) return h.invalid(res, 'offer', 'Offer not found.')
      if (!row && !body.ast) return h.invalid(res, 'ast', 'This value should not be blank.')
      // a saved program runs as saved; a draft is only a tree
      const draft = row ? null : compile({ ast: body.ast }, null)
      if (draft && !draft.valid) return h.send(res, 422, draft.diagnostics.filter((d) => d.severity === 'Error').map((d) => ({ field: 'ast', message: `${d.message} [${d.code}]` })))
      if (offerOf(body.offer).priced === false) return h.error(res, 409, 'The price engine does not price the offer: nothing on sale, or the price rules exclude it.')
      const entry = { ...(row ?? { id: null, slug: 'draft', languageVersion: draft!.languageVersion, paidChangesAllowed: false }), ...(draft ? { ast: draft.ast } : {}) }
      return h.send(res, 200, evaluate(body.offer, entry as Entry))
    }
    if (idPart && !row) return h.error(res, 404, `No strategy program with id ${idPart}.`)

    if (!row && method === 'GET') {
      const filter = filterOf(url)
      // graph-v2's filter class takes a JSON boolean or a string, never the number 1/0 the `bool` fields take
      const deprecated = filter.usesDeprecatedFunction
      if (deprecated !== undefined && ![true, false, '1', '0', 'true', 'false'].includes(deprecated)) return h.error(res, 400, 'Invalid value for filter "usesDeprecatedFunction".')
      const search = url.searchParams.get('search')?.toLowerCase()
      const rows = programs
        .filter((program) => !filter.languageVersion || program.languageVersion === Number(filter.languageVersion))
        .filter((program) => filter.fixRequired === undefined || program.fixRequired === Boolean(Number(filter.fixRequired)))
        .filter((program) => filter.paidChangesAllowed === undefined || program.paidChangesAllowed === Boolean(Number(filter.paidChangesAllowed)))
        .filter((program) => deprecated === undefined || usesDeprecated(program) === [true, '1', 'true'].includes(deprecated))
        .filter((program) => !search || program.name.toLowerCase().includes(search) || program.slug.includes(search))
        .sort((a, b) => a.name.localeCompare(b.name))
      return page(rows.map(card), url, res, h)
    }

    if (!row && method === 'POST') {
      const body = await h.readBody(req)
      if (!/^[a-z][a-z0-9_]{0,63}$/.test(body.slug ?? '')) return h.invalid(res, 'slug', 'Use lowercase letters, digits and _, starting with a letter.')
      const version = Number(body.ast?.version ?? CURRENT_VERSION)
      if (bySlug(body.slug, version)) return h.invalid(res, 'slug', `A program \`${body.slug}\` already exists in language version ${version}.`)
      return save({ id: Math.max(0, ...programs.map((p) => p.id)) + 1, slug: body.slug, languageVersion: version, fixRequired: false, duplicatedFrom: null, createdAt: now() }, body, res, h, true)
    }

    if (row && !action && method === 'GET') return h.send(res, 200, view(row))
    if (row && !action && method === 'PUT') return save(row, await h.readBody(req), res, h, false)

    if (row && !action && method === 'DELETE') {
      const callers = callersOf(row)
      const pinned = pinnedTo(row)
      const blockers = [
        ...(defaultProgramId() === row.id ? ['it is the default strategy program'] : []),
        ...(callers.length ? [`it is called by ${callers.map((c) => c.slug).join(', ')}`] : []),
        ...(pinned.length ? [`it is pinned to ${pinned.map((m) => m.segment.name ?? `segment #${m.segment.id}`).join(', ')}`] : []),
      ]
      if (blockers.length) return h.error(res, 409, `The program cannot be deleted: ${blockers.join('; ')}.`)
      programs.splice(programs.indexOf(row), 1)
      return h.send(res, 204)
    }

    if (row && action === 'copies' && method === 'POST') {
      const body = await h.readBody(req)
      if (!/^[a-z][a-z0-9_]{0,63}$/.test(body.slug ?? '')) return h.invalid(res, 'slug', 'Use lowercase letters, digits and _, starting with a letter.')
      if (bySlug(body.slug, row.languageVersion)) return h.invalid(res, 'slug', `A program \`${body.slug}\` already exists in language version ${row.languageVersion}.`)
      if (!String(body.name ?? '').trim()) return h.invalid(res, 'name', 'This value should not be blank.')
      const copy = { ...structuredClone(row), id: Math.max(0, ...programs.map((p) => p.id)) + 1, slug: body.slug, name: body.name.trim(), duplicatedFrom: row.id, createdAt: now(), updatedAt: now() }
      programs.push(copy)
      return h.send(res, 201, view(copy))
    }
    return h.error(res, 405, 'Method not allowed.')
  }

  function save(row: Row, body: Row, res: ServerResponse, h: Helpers, created: boolean) {
    if (!String(body.name ?? '').trim()) return h.invalid(res, 'name', 'This value should not be blank.')
    if (!body.ast) return h.invalid(res, 'ast', 'This value should not be blank.')
    if (!created && Number(body.ast.version) !== row.languageVersion) return h.invalid(res, 'ast', `The program is in language version ${row.languageVersion}, the tree in ${body.ast.version}.`)
    const validation = compile({ ast: body.ast }, row)
    if (!validation.valid) {
      record('Save', created ? null : row, validation)
      return h.send(res, 422, validation.diagnostics.filter((d) => d.severity === 'Error').map((d) => ({ field: 'ast', message: `${d.message} [${d.code}]` })))
    }
    Object.assign(row, {
      name: body.name.trim(),
      description: body.description ?? null,
      paidChangesAllowed: body.paidChangesAllowed ?? row.paidChangesAllowed ?? false,
      ast: { ...validation.ast!, version: row.languageVersion },
      fixRequired: false,
      updatedAt: now(),
    })
    if (created) programs.push(row)
    h.send(res, created ? 201 : 200, view(row))
  }

  /** `LCP`: every `from` program copied to `to` under its slug, called programs first; one already there is reported `Exists` and left alone. */
  function copyVersion(from: number, to: number) {
    const originals = programs.filter((program) => program.languageVersion === from).sort((a, b) => Number(a.fixRequired) - Number(b.fixRequired) || a.slug.localeCompare(b.slug))
    const ordered: Row[] = []
    const visit = (row: Row, path: Set<Row>) => {
      if (ordered.includes(row) || path.has(row)) return
      path.add(row)
      for (const slug of callsOf(row.ast)) {
        const callee = originals.find((candidate) => candidate.slug === slug)
        if (callee) visit(callee, path)
      }
      ordered.push(row)
    }
    for (const original of originals) visit(original, new Set())
    return ordered.map((original) => {
      const existing = bySlug(original.slug, to)
      if (existing) return { slug: original.slug, originalId: original.id, copyId: existing.id, status: 'Exists', fixRequired: existing.fixRequired, diagnostics: [], rendering: '' }
      const ast = { ...structuredClone(original.ast), version: to }
      const copy: Row = { ...structuredClone(original), id: Math.max(0, ...programs.map((p) => p.id)) + 1, languageVersion: to, ast, duplicatedFrom: original.id, createdAt: now(), updatedAt: now() }
      programs.push(copy)
      const validation = compile({ ast }, null)
      copy.fixRequired = !validation.valid
      record('Copy', copy, validation)
      return { slug: copy.slug, originalId: original.id, copyId: copy.id, status: 'Created', fixRequired: copy.fixRequired, diagnostics: validation.diagnostics, rendering: validation.rendering }
    })
  }

  for (const program of programs) program.fixRequired = validate(program.ast, program.slug, program.languageVersion).some((d) => d.severity === 'Error')
  // v2 = a copy run cut short: most v1 programs are there, two still to copy (the version copy flow on #/pricing?version=2)
  for (const row of copyVersion(1, 2)) {
    if (!['competitor_ladder', 'markup_guard'].includes(row.slug)) continue
    programs.splice(programs.findIndex((program) => program.id === row.copyId), 1)
  }
  log.length = 0

  /** For the segment strategy mock: the pin a program id gives, or why it cannot be pinned. */
  const pin = (id: number): Row | string => {
    const program = programs.find((candidate) => candidate.id === id)
    if (!program) return 'This strategy program does not exist.'
    if (program.fixRequired) return 'This program needs a fix before it can be pinned.'
    return { id: program.id, slug: program.slug, name: program.name }
  }

  /** `GET …/clustering/products/{id}/offer-segments` over the given auctions: the segment's enabled pin, else the default program; `graphOffer` maps an auction to its Graph offer. */
  function offerSegments(rows: Row[], graphOffer: (offerId: string) => number | null) {
    const fallback = programs.find((program) => program.id === defaultProgramId()) ?? null
    return rows.map((row) => {
      const pinned = mappings.find((mapping) => mapping.enabled !== false && mapping.segment.id === row.segment.id)?.strategyProgram ?? null
      const program = pinned ? (programs.find((candidate) => candidate.id === pinned.id) ?? null) : fallback
      const id = graphOffer(row.offerId)
      return {
        offerId: row.offerId,
        productName: row.productName ?? null,
        clusterId: row.cluster.id,
        segment: { id: row.segment.id, name: row.segment.name },
        strategyProgram: program && { id: program.id, slug: program.slug, name: program.name, languageVersion: program.languageVersion },
        programSource: program ? (pinned ? 'Pinned' : 'Default') : null,
        platformOffer: id === null ? null : { platform: 'Eneba', id },
      }
    })
  }

  /** Graph v1 `GET /eneba-offers?search=` over the scripted offers: search matches the offer id or words of the product name. */
  function graphOffers(search: string) {
    const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean)
    return offers
      .filter((offer) => offer.id === search.trim() || words.every((word) => offer.name.toLowerCase().includes(word)))
      .map((offer) => ({
        id: Number(offer.id),
        price: Number({ ...DEFAULT_FUNCTIONS, ...offer.functions }.my_price_in_cents) / 100,
        enebaProducts: { name: offer.name },
        enebaSellers: { name: 'Digital Imperium' },
      }))
  }

  return { handle, pin, graphOffers, offerSegments, evaluate: (offerId: number, slug: string, version = CURRENT_VERSION) => evaluate(offerId, bySlug(slug, version) as never), validate }
}

/** Names of the constants `ast` overrides in its calls to `slug`. */
function overridesOf(ast: Program, slug: string): string[] {
  const names: string[] = []
  walk(ast, (node) => node.type === 'program_call' && node.slug === slug && names.push(...node.overrides.map((override: Row) => override.name)))
  return names
}

/** Calls `visit` on every AST node with its JSON Pointer. */
function walk(node: unknown, visit: (node: Row, path: string) => unknown, path = ''): void {
  if (Array.isArray(node)) return node.forEach((item, index) => walk(item, visit, `${path}/${index}`))
  if (!node || typeof node !== 'object') return
  if ('type' in node) visit(node as Row, path)
  for (const [key, value] of Object.entries(node)) if (typeof value === 'object') walk(value, visit, `${path}/${key}`)
}
