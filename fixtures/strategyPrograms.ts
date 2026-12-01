// Mock of the strategy programs API (graph-v2 plan tasks 23, 24, 25, 34): in memory, writes are lost on restart.
// The evaluator and validator below are stand-ins for the backend ones; they cover the corpus programs, not the whole spec.
import { readFileSync, readdirSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Action, Block, Expr, If, Program, ProgramCall } from '../src/strategyLanguage/ast.ts'
import type { Diagnostic, StrategyProgram, Trace } from '../src/strategyLanguage/programs.ts'
import type { Value } from '../src/strategyLanguage/describe.ts'
import type { SystemFunction } from '../src/strategyLanguage/catalog.ts'

type Row = Record<string, any>
export type Helpers = {
  send: (res: ServerResponse, status: number, body?: unknown) => void
  error: (res: ServerResponse, status: number, message: string) => void
  invalid: (res: ServerResponse, field: string, message: string) => void
  readBody: (req: IncomingMessage) => Promise<Row>
}

const data = new URL('./data/', import.meta.url)
const json = (path: string) => JSON.parse(readFileSync(new URL(path, data), 'utf8'))
const corpus = new URL('strategy-language/corpus/valid/', data)
const corpusAst = (name: string): Program => json(`strategy-language/corpus/valid/${name}.ast.json`)

const functions: SystemFunction[] = json('strategy-language/system-functions.json')

// Fixture story: v1 is the current version (engine parameter), v2 is being prepared. v2 drops `mapped_margin_ratio`,
// deprecated in v1 (spec §12.5), so the v2 copy of the program that uses it is marked "needs fix" (spec U15, U19).
export const CURRENT_VERSION = 1
const REMOVED_IN_V2 = 'mapped_margin_ratio'
export const functionsOf = (version: number): SystemFunction[] =>
  version === 1
    ? functions.map((fn) => (fn.name === REMOVED_IN_V2 ? { ...fn, deprecation: { since: 1, note: 'the mapped purchase price can differ from what we actually paid', replacement: 'real_margin_ratio' } } : fn))
    : version === 2
      ? functions.filter((fn) => fn.name !== REMOVED_IN_V2)
      : []
const strategies: { direction: string; name: string; worksWithoutFreeChanges: boolean }[] = json('strategy-language/strategies.json')
const segments: { id: number; name: string | null }[] = json('segments.json')
const offers: { id: string; name: string; segment: number; functions: Record<string, Value> }[] = json('strategy-language/offers.json')
const assignments: { offerId: string; productName: string | null; segment: { id: number } }[] = json('assignments.json')

/** The scripted offers, or any offer of the clustering fixtures: its market facts are derived from the id, the same on every run. */
function offerOf(id: string): (typeof offers)[number] | undefined {
  const scripted = offers.find((candidate) => candidate.id === id)
  const row = scripted ? undefined : assignments.find((candidate) => candidate.offerId === id)
  if (!row) return scripted
  let hash = 0
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0
  const price = 999 + (hash % 40) * 100
  return {
    id,
    name: row.productName ?? `Offer ${id}`,
    segment: row.segment.id,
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
  mapped_margin_ratio: '0.105',
  has_real_margin: true,
  real_margin_in_cents: 180,
  real_margin_ratio: '0.09',
  my_price_changes_in_short_period: 1,
  competitor_price_changes_in_short_period: 4,
  my_average_daily_price_changes: '6.5',
  competitor_average_daily_price_changes: '21.3',
  has_price_change_statistics: true,
}

const now = () => new Date().toISOString().replace(/\.\d{3}Z$/, '+00:00')
const SEED: [string, string, Program, number[]][] = [
  ['standard', 'Standard', STANDARD_SEED, [6, 8]],
  ['segment_busy', 'Busy auctions', corpusAst('10-program-call'), [7]],
  ['night_pause', 'Night pause', NIGHT_PAUSE, [9]],
  ['competitor_ladder', 'Competitor ladder', corpusAst('03-nested-blocks'), [10]],
  ['cooldown_and_margin', 'Cooldown and margin guard', corpusAst('04-constants'), []],
]

export function createStore() {
  const programs: Row[] = SEED.map(([slug, name, ast, segmentIds], index) => ({
    id: index + 1,
    slug,
    name,
    description: null,
    languageVersion: 1,
    needsFix: false,
    ast,
    segmentIds,
    createdAt: now(),
    updatedAt: now(),
  }))
  const bySlug = (slug: string, version: number) => programs.find((program) => program.slug === slug && program.languageVersion === version)

  const callsOf = (ast: Program): string[] => {
    const found = new Set<string>()
    walk(ast, (node) => node.type === 'program_call' && found.add(node.slug))
    return [...found]
  }

  const view = (row: Row): StrategyProgram => ({
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    languageVersion: row.languageVersion,
    needsFix: row.needsFix,
    source: textOf(row.ast),
    ast: row.ast,
    segments: row.segmentIds.map((id: number) => ({ id, name: segments.find((segment) => segment.id === id)?.name ?? null })),
    calls: callsOf(row.ast),
    calledBy: programs.filter((other) => other.languageVersion === row.languageVersion && callsOf(other.ast).includes(row.slug)).map((other) => other.slug),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  })

  // ------------------------------------------------------------------ validation (spec §11.2 codes)
  function validate(ast: Program, self: string | null, version: number): Diagnostic[] {
    const diagnostics: Diagnostic[] = []
    const available = functionsOf(version)
    const error = (code: string, message: string, path: string, help: string[] = [], severity: 'error' | 'warning' = 'error') =>
      diagnostics.push({ code, severity, category: severity === 'error' ? 'reference' : 'deprecation', message, label: null, help, path, span: null })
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
        if (removed) error('E0408', `function \`${node.name}\` does not exist in language version ${version}`, path, removed.deprecation?.replacement ? [`use \`${removed.deprecation.replacement}()\``] : [])
        else if (!fn) error('E0401', `unknown function \`${node.name}\``, path)
        else if (fn.deprecation) error('W1001', `function \`${node.name}\` is deprecated`, path, fn.deprecation.replacement ? [`use \`${fn.deprecation.replacement}()\` instead`] : [], 'warning')
      }
      if (node.type === 'action') {
        for (const direction of ['cut', 'hike'] as const) {
          const name = node[direction]
          if (!name || strategies.some((s) => s.direction === direction && s.name === name)) continue
          const other = strategies.find((s) => s.name === name)
          if (other) error('E0404', `\`${name}\` is a ${other.direction} strategy`, path, [`write \`${other.direction}::${name}\``])
          else error('E0403', `unknown ${direction} strategy \`${name}\``, path)
        }
      }
      if (node.type === 'program_call') {
        if (!bySlug(node.slug, version)) error('E0405', `unknown program \`${node.slug}\` in language version ${version}`, path)
        else if (self && reaches(node.slug, self)) error('E0406', `program calls itself: ${self} → ${node.slug} → … → ${self}`, path)
      }
    })
    return diagnostics
  }

  // ------------------------------------------------------------------ evaluation (spec §9, §10.9)
  class Stop {
    reason: 'no_data' | 'arithmetic_error' | 'invalid_program'
    at = where
    constructor(reason: 'no_data' | 'arithmetic_error' | 'invalid_program') {
      this.reason = reason
    }
  }

  type Entry = { slug: string; ast: Program; id: number; name: string; languageVersion: number }
  // the expression being evaluated, so an interruption knows where it happened
  let where: { program: string; path: string } | undefined
  function evaluate(offerId: string, entry: Entry): Trace | null {
    const offer = offerOf(offerId)
    if (!offer) return null
    const values: Record<string, Value> = { ...DEFAULT_FUNCTIONS, ...offer.functions }
    const price = Number(values.my_price_in_cents)
    const cheapest = values.cheapest_competitor_price_in_cents === null ? null : Number(values.cheapest_competitor_price_in_cents)
    const direction = cheapest !== null && price > cheapest ? 'cut' : 'hike'
    const trace: Trace = {
      offer: { id: offer.id, name: offer.name, segment: segments.find((s) => s.id === offer.segment)?.name ?? `Segment ${offer.segment}`, priceInCents: price, cheapestCompetitorInCents: cheapest },
      direction,
      at: now(),
      programs: [],
      functions: {},
      conditions: [],
      decision: null,
      outcome: { reason: 'stay' },
    }

    const run = (program: Entry, overrides: Map<string, number | boolean>, depth: number): Action => {
      if (depth > 8) throw new Stop('invalid_program')
      const constants = new Map<string, number | boolean>()
      const expr = (node: Expr): number | boolean => {
        switch (node.type) {
          case 'literal':
            return node.kind === 'bool' ? node.value : Number(node.value)
          case 'const_ref':
            return constants.get(node.name) ?? 0
          case 'sys_call': {
            const value = values[node.name] ?? null
            trace.functions[node.name] = value
            if (value === null) throw new Stop('no_data')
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
                if (b === 0) throw new Stop('arithmetic_error')
                return a / b
            }
          }
        }
      }
      for (const [index, constant] of program.ast.constants.entries()) {
        where = { program: program.slug, path: `/constants/${index}/value` }
        constants.set(constant.name, overrides.get(constant.name) ?? expr(constant.value))
      }
      const entry: Trace['programs'][number] = { id: program.id, slug: program.slug, name: program.name, constants: Object.fromEntries(constants), overridden: [...overrides.keys()], exit: null, languageVersion: program.languageVersion }
      trace.programs.push(entry)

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
          where = { program: program.slug, path: `${path}/branches/${index}/condition` }
          const result = Boolean(expr(branch.condition))
          trace.conditions.push({ program: program.slug, path: `${path}/branches/${index}/condition`, result })
          if (result) return block(branch.block, `${path}/branches/${index}/block`)
        }
        return node.else ? block(node.else, `${path}/else`) : null
      }
      const found = block({ type: 'block', statements: program.ast.statements, result: program.ast.result }, '')!
      entry.exit = found.path
      if (found.value.type === 'action') {
        trace.decision = { program: program.slug, path: found.path, action: found.value }
        return found.value
      }
      const callee = bySlug(found.value.slug, program.languageVersion)
      if (!callee) throw new Stop('invalid_program')
      where = { program: program.slug, path: found.path }
      return run(callee as Entry, new Map(found.value.overrides.map((override) => [override.name, expr(override.value)])), depth + 1)
    }

    try {
      const action = run(entry, new Map(), 0)
      const strategy = action[direction]
      const free = Number(values.free_price_changes)
      if (!action.cut && !action.hike) trace.outcome = { reason: 'stay' }
      else if (!strategy) trace.outcome = { reason: 'direction_not_in_action' }
      else if (free === 0) {
        // the paid-changes limit defaults to 0 (spec §10.6)
        trace.outcome = { reason: strategies.find((s) => s.direction === direction && s.name === strategy)?.worksWithoutFreeChanges ? 'paid_limit' : 'not_without_free_changes' }
      } else {
        // shortcut: every strategy targets one cent below the cheapest rival within the corridor; real formulas live in graph-v2
        const target = direction === 'cut' ? Math.max(Number(values.floor_in_cents), (cheapest ?? price) - 1) : Math.min(Number(values.ceiling_in_cents), (cheapest ?? Number(values.ceiling_in_cents) + 1) - 1)
        trace.outcome = target === price ? { reason: 'strategy_declined' } : { strategy, targetPriceInCents: target, paid: false }
      }
    } catch (caught) {
      if (!(caught instanceof Stop)) throw caught
      trace.outcome = { reason: caught.reason, at: caught.at }
    }
    return trace
  }

  function assign(segmentId: number, programId: number | null) {
    for (const program of programs) program.segmentIds = program.segmentIds.filter((id: number) => id !== segmentId)
    programs.find((program) => program.id === programId)?.segmentIds.push(segmentId)
  }

  // ------------------------------------------------------------------ routes
  async function handle(req: IncomingMessage, url: URL, res: ServerResponse, h: Helpers) {
    const [resource, idPart, action] = url.pathname.split('/').slice(3)
    const method = req.method ?? 'GET'
    const row = idPart ? programs.find((program) => program.id === Number(idPart)) : undefined

    if (resource === 'strategy-language' && method === 'GET' && idPart === 'versions') {
      return h.send(res, 200, [1, 2].map((version) => {
        const own = programs.filter((program) => program.languageVersion === version)
        return { version, current: version === CURRENT_VERSION, programs: own.length, needsFix: own.filter((program) => program.needsFix).length }
      }))
    }
    if (resource === 'strategy-language' && method === 'GET' && idPart === 'system-functions') {
      const filter = url.searchParams.get('filter') ? JSON.parse(url.searchParams.get('filter')!) : {}
      return h.send(res, 200, functionsOf(Number(filter.languageVersion ?? CURRENT_VERSION)))
    }
    if (resource === 'strategy-programs' && idPart && !row) return h.error(res, 404, `No strategy program with id ${idPart}.`)

    if (resource === 'strategy-program-validations' && method === 'POST') {
      const body = await h.readBody(req)
      if (body.ast?.type !== 'program') return h.invalid(res, 'ast', 'This value should be a program AST.')
      const diagnostics = validate(body.ast, programs.find((program) => program.id === body.program)?.slug ?? null, body.ast.version)
      return h.send(res, 200, { ast: body.ast, text: textOf(body.ast), diagnostics, total: diagnostics.length, truncated: false })
    }

    if (resource === 'strategy-program-evaluations' && method === 'POST') {
      const body = await h.readBody(req)
      const offer = offerOf(String(body.offerId ?? '').trim())
      if (!offer) return h.invalid(res, 'offerId', `No offer ${body.offerId}.`)
      // the engine runs programs of the current language version only
      const saved = body.program ? programs.find((program) => program.id === body.program) : programs.find((program) => program.languageVersion === CURRENT_VERSION && program.segmentIds.includes(offer.segment))
      if (!saved && !body.ast) return h.error(res, 409, `Offer ${offer.id} has no program assigned to its segment.`)
      const entry = { ...(saved ?? { id: 0, slug: 'draft', name: 'Draft', languageVersion: body.ast.version }), ...(body.ast ? { ast: body.ast } : {}) } as Row
      return h.send(res, 200, evaluate(offer.id, entry as never))
    }

    // provisional (graph-v2 task 35): one program per segment, among the programs the engine runs
    if (resource === 'strategy-program-assignments' && method === 'PUT') {
      const body = await h.readBody(req)
      const target = body.program === null ? null : programs.find((program) => program.id === body.program && program.languageVersion === CURRENT_VERSION)
      if (target === undefined) return h.invalid(res, 'program', 'Choose a program of the current language version, or null.')
      assign(Number(idPart), target?.id ?? null)
      return h.send(res, 200, { segment: Number(idPart), program: target?.id ?? null })
    }

    if (resource !== 'strategy-programs') return h.error(res, 404, 'No route found.')

    if (!row && method === 'GET') {
      const filter = url.searchParams.get('filter') ? JSON.parse(url.searchParams.get('filter')!) : {}
      const search = url.searchParams.get('search')?.toLowerCase()
      const rows = programs
        .filter((program) => !filter.languageVersion || program.languageVersion === Number(filter.languageVersion))
        .filter((program) => !filter.needsFix || program.needsFix)
        .filter((program) => !search || program.name.toLowerCase().includes(search) || program.slug.includes(search))
        .sort((a, b) => a.name.localeCompare(b.name))
      return h.send(res, 200, rows.map(view))
    }

    if (!row && method === 'POST') {
      const body = await h.readBody(req)
      if (!/^[a-z][a-z0-9_]{0,63}$/.test(body.slug ?? '')) return h.invalid(res, 'slug', 'Use lowercase letters, digits and _, starting with a letter.')
      const version = Number(body.ast?.version ?? CURRENT_VERSION)
      if (bySlug(body.slug, version)) return h.invalid(res, 'slug', `A program \`${body.slug}\` already exists in language version ${version}.`)
      return save({ id: Math.max(0, ...programs.map((p) => p.id)) + 1, slug: body.slug, languageVersion: version, needsFix: false, segmentIds: [], createdAt: now() }, body, res, h, true)
    }

    if (row && !action && method === 'GET') return h.send(res, 200, view(row))
    if (row && !action && method === 'PUT') return save(row, await h.readBody(req), res, h, false)

    if (row && !action && method === 'DELETE') {
      const callers = programs.filter((other) => other.languageVersion === row.languageVersion && callsOf(other.ast).includes(row.slug))
      if (callers.length) return h.error(res, 409, `Program \`${row.slug}\` is called by ${callers.map((c) => `\`${c.slug}\``).join(', ')}.`)
      if (row.segmentIds.length) return h.error(res, 409, `Program \`${row.slug}\` is assigned to ${row.segmentIds.length} segment(s).`)
      programs.splice(programs.indexOf(row), 1)
      return h.send(res, 204)
    }

    if (row && action === 'copies' && method === 'POST') {
      let slug = `${row.slug}_copy`
      for (let n = 2; bySlug(slug, row.languageVersion); n++) slug = `${row.slug}_copy_${n}`
      const copy = { ...structuredClone(row), id: Math.max(0, ...programs.map((p) => p.id)) + 1, slug, name: `${row.name} (copy)`, segmentIds: [], duplicatedFrom: row.id, createdAt: now(), updatedAt: now() }
      programs.push(copy)
      return h.send(res, 201, view(copy))
    }
    return h.error(res, 405, 'Method not allowed.')
  }

  function save(row: Row, body: Row, res: ServerResponse, h: Helpers, created: boolean) {
    if (!String(body.name ?? '').trim()) return h.invalid(res, 'name', 'This value should not be blank.')
    if (body.ast?.type !== 'program') return h.invalid(res, 'source', 'This value should be a program AST.')
    const errors = validate(body.ast, row.slug, row.languageVersion).filter((d) => d.severity === 'error')
    if (errors.length) return h.send(res, 422, errors.map((d) => ({ field: 'source', message: `${d.code}: ${d.message}` })))
    // a copy that compiles again is no longer "needs fix" (spec U15)
    Object.assign(row, { name: body.name.trim(), description: body.description ?? null, ast: { ...body.ast, version: row.languageVersion }, needsFix: false, updatedAt: now() })
    if (created) programs.push(row)
    h.send(res, created ? 201 : 200, view(row))
  }

  // v2 = what the copy command (graph-v2 task 37) leaves: every v1 program copied, unassigned, "needs fix" when it does not compile
  for (const original of programs.filter((program) => program.languageVersion === 1)) {
    const ast = { ...structuredClone(original.ast), version: 2 }
    programs.push({ ...original, id: programs.length + 1, languageVersion: 2, ast, segmentIds: [], duplicatedFrom: original.id, needsFix: false })
  }
  for (const copy of programs.filter((program) => program.languageVersion === 2)) {
    copy.needsFix = validate(copy.ast, copy.slug, 2).some((d) => d.severity === 'error')
  }

  return { handle, evaluate: (offerId: string, slug: string, version = CURRENT_VERSION) => evaluate(offerId, bySlug(slug, version) as never), validate, assign, segmentsOf: (slug: string) => bySlug(slug, CURRENT_VERSION)?.segmentIds as number[] }
}

/** Calls `visit` on every AST node with its JSON Pointer (spec §6.2). */
function walk(node: unknown, visit: (node: Row, path: string) => unknown, path = ''): void {
  if (Array.isArray(node)) return node.forEach((item, index) => walk(item, visit, `${path}/${index}`))
  if (!node || typeof node !== 'object') return
  if ('type' in node) visit(node as Row, path)
  for (const [key, value] of Object.entries(node)) if (typeof value === 'object') walk(value, visit, `${path}/${key}`)
}
