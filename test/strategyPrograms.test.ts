import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createStore, functionsOf } from '../fixtures/strategyPrograms.ts'
import { actionText, formatValue, humanize, noChangeText, unitOf, unitOfExpr } from '../src/strategyLanguage/describe.ts'
import { diagnosticMark, functionsOf as calledFunctions, languageName, offerSegmentState, runOf, takenPaths, valueOf, type Decision, type Diagnostic, type ProgramEvaluation } from '../src/strategyLanguage/programs.ts'

const store = createStore()

test('fixture offers decide through their programs, in the API evaluation shape', () => {
  const busy = store.evaluate(1001, 'segment_busy')
  assert.deepEqual(busy.trace!.programs.map((p) => p.program.slug), ['segment_busy', 'standard'])
  assert.deepEqual(busy.trace!.programs[1].constants.hike_cooldown_in_seconds, { type: 'int', value: '600' }, 'override from the calling program')
  assert.deepEqual(busy.trace!.return, { program: 'standard', path: '/statements/1/branches/0/block/result', span: null })
  assert.deepEqual(
    [busy.action, busy.strategy, busy.targetPrice, busy.currentPrice, busy.competitorPrice, busy.paid],
    ['Cut', 'Proportional', 1948, 1999, 1949, false],
  )
  assert.equal(busy.trace!.functionCalls[0].function, 'CompetitorsInReach', 'functions by enum case name')

  assert.equal(store.evaluate(1002, 'standard').strategy, 'ProportionalMaxSafe')
  assert.deepEqual(store.evaluate(1003, 'standard').trace!.action, { cut: null, hike: null })
})

test('any other Graph offer id gets a decision, the same on every run', () => {
  assert.deepEqual(store.evaluate(276, 'standard'), store.evaluate(276, 'standard'))
})

test('missing data interrupts the program and records which condition got that far', () => {
  const { targetPrice, trace } = store.evaluate(1005, 'competitor_ladder')
  assert.equal(targetPrice, null)
  assert.deepEqual(trace!.interruption, {
    kind: 'NoData',
    program: 'competitor_ladder',
    path: '/statements/0/branches/0/block/statements/0/branches/0',
    span: null,
    function: 'CheapestCompetitorPriceInCents',
  })
  assert.deepEqual(trace!.conditions, [{ program: 'competitor_ladder', path: '/statements/0/branches/0', span: null, result: true }])
})

test('a trace reads back per program, with values in their own types', () => {
  const run = runOf(store.evaluate(1001, 'segment_busy').trace, 'standard')!
  assert.equal(run.decided, true)
  assert.equal(run.constants!.hike_cooldown_in_seconds, 600)
  assert.equal(run.functions.free_price_changes, 3)
  assert.equal(run.conditions.get('/statements/1/branches/0/condition'), true, 'branch-level trace paths key the condition node')
  assert.equal(run.conditions.get('/statements/1/branches/0/block/statements/0/branches/0/condition'), false)
  assert.equal(runOf(store.evaluate(1001, 'segment_busy').trace, 'segment_busy')!.decided, false)
  assert.equal(runOf(null, 'standard'), null)
  assert.equal(languageName('CheapestCompetitorPriceInCents'), 'cheapest_competitor_price_in_cents')
  assert.deepEqual([valueOf({ type: 'decimal', value: '0.10' }), valueOf({ type: 'int', value: '7' }), valueOf({ type: 'bool', value: false }), valueOf(null)], ['0.10', 7, false, null])
  assert.deepEqual(calledFunctions({ action: null, return: null, interruption: null, programs: [], conditions: [], functionCalls: [{ function: 'HourOfDay', arguments: [], value: null }] }), { hour_of_day: null })
})

test('a decision without a new price says why in plain words', () => {
  const base: ProgramEvaluation = { action: 'Cut', currentPrice: 100, targetPrice: null, lowerPrice: 90, upperPrice: 120, competitorPrice: 99, strategy: null, paid: false, trace: null }
  const trace = { action: { cut: null, hike: null }, return: null, interruption: null, programs: [], functionCalls: [], conditions: [] }
  assert.equal(noChangeText({ ...base, targetPrice: 98 }), null)
  assert.match(noChangeText({ ...base, trace: { ...trace, interruption: { kind: 'NoData', program: 'p', path: '', span: null, function: 'FloorInCents' } } })!, /\(floor_in_cents\)$/)
  assert.match(noChangeText({ ...base, action: 'None' })!, /needs no change/)
  assert.match(noChangeText(base)!, /without running a program/)
  assert.match(noChangeText({ ...base, trace })!, /stay/)
  assert.match(noChangeText({ ...base, trace: { ...trace, action: { cut: null, hike: 'max_safe' } } })!, /no strategy/)
  assert.match(noChangeText({ ...base, strategy: 'MinimalUndercut', trace: { ...trace, action: { cut: 'minimal_undercut', hike: null } } })!, /declined/)
})

test('a segment strategy pins only a program that compiles', () => {
  const own = createStore([{ id: 1, segment: { id: 6 } }])
  assert.deepEqual(own.pin(2), { id: 2, slug: 'segment_busy', name: 'Busy auctions' })
  assert.equal(typeof own.pin(999), 'string')
})

test('validation reports unknown names with the AST path of the node', () => {
  const ast = { type: 'program', version: 1, constants: [], statements: [], result: { type: 'return', value: { type: 'action', cut: 'max_safe', hike: null }, comment: null } }
  const [diagnostic] = store.validate(ast as never, null, 1)
  assert.equal(diagnostic.code, 'StrategyDirection')
  assert.equal(diagnostic.path, '/result/value')
})

test('operator wording: names without units, values with units', () => {
  assert.equal(humanize('since_last_change_in_seconds'), 'Since last change')
  assert.equal(humanize('my_price_in_cents'), 'My price')
  assert.equal(unitOf('mapped_markup_ratio'), 'ratio')
  assert.equal(formatValue(3600, 'duration'), '1h')
  assert.equal(formatValue(5430, 'duration'), '1h 30m 30s')
  assert.equal(formatValue(45, 'duration'), '45s')
  assert.equal(formatValue(1999, 'money'), '€19.99')
  assert.equal(formatValue('0.105', 'ratio'), '10.5%')
  assert.equal(formatValue(null), 'no data')
  assert.equal(formatValue(true), 'yes')
  const difference = { type: 'binary', op: '-', left: { type: 'sys_call', name: 'my_price_in_cents', args: [] }, right: { type: 'sys_call', name: 'floor_in_cents', args: [] } } as const
  assert.equal(unitOfExpr(difference as never), 'money')
  assert.equal(actionText({ type: 'action', cut: null, hike: null }), 'stay (no change)')
  assert.equal(actionText({ type: 'action', cut: 'minimal_undercut', hike: 'max_safe' }), 'cut: minimal undercut · hike: max safe')
})

test('a function removed in the next version is an error there and a deprecation warning in the current one', () => {
  const ast = {
    type: 'program', version: 2, constants: [], result: { type: 'return', value: { type: 'action', cut: null, hike: null }, comment: null },
    statements: [{ type: 'if', comment: null, else: null, branches: [{ type: 'branch', condition: { type: 'binary', op: '<', left: { type: 'sys_call', name: 'mapped_markup_ratio', args: [] }, right: { type: 'literal', kind: 'decimal', value: '0.1' } }, block: { type: 'block', statements: [], result: { type: 'return', value: { type: 'action', cut: null, hike: null }, comment: null } } }] }],
  }
  const [removed] = store.validate(ast as never, null, 2)
  assert.deepEqual([removed.code, removed.severity, removed.path, removed.help], ['RemovedFunction', 'Error', '/statements/0/branches/0/condition/left', ['use `real_markup_ratio()`']])
  const [deprecated] = store.validate({ ...ast, version: 1 } as never, null, 1)
  assert.deepEqual([deprecated.code, deprecated.severity], ['DeprecatedFunction', 'Warning'])
  assert.equal(functionsOf(2).some((fn) => fn.name === 'mapped_markup_ratio'), false)
  assert.equal(functionsOf(1).find((fn) => fn.name === 'mapped_markup_ratio')?.replacement, 'real_markup_ratio')
})

test('programs call programs of their own language version', () => {
  assert.equal(store.evaluate(1001, 'segment_busy', 2).trace!.programs.every((p) => p.program.languageVersion === 2), true)
})

test('graph v1 offer search matches the offer id or every word of the product name', () => {
  const store = createStore()
  assert.deepEqual(store.graphOffers('1002').map((offer) => offer.id), [1002])
  assert.deepEqual(store.graphOffers('elden ring').map((offer) => [offer.id, offer.enebaProducts.name]), [[1002, 'Elden Ring · Steam key']])
  assert.equal(store.graphOffers('ring cyberpunk').length, 0)
  assert.equal(store.graphOffers('').length, 7)
})

test('offer segments: the pinned program, else the default one, with the Graph offer of the auction', () => {
  const store = createStore([{ id: 1, segment: { id: 7, name: 'war' }, enabled: true, strategyProgram: { id: 2 } }])
  const auction = (offerId: string, segment: number) => ({ offerId, productName: 'P', cluster: { id: 16 }, segment: { id: segment, name: `s${segment}` } })
  const [pinned, fallback] = store.offerSegments([auction('a', 7), auction('b', 8)], (offerId) => (offerId === 'a' ? 276 : null))
  assert.deepEqual([pinned.strategyProgram?.id, pinned.programSource, pinned.platformOffer], [2, 'Pinned', { platform: 'Eneba', id: 276 }])
  assert.deepEqual([fallback.strategyProgram?.id, fallback.programSource, fallback.platformOffer], [1, 'Default', null])
})

test('offer segment line: in this program, outside it, or not in the live grouping', () => {
  const row = (id: number, program: number | null) =>
    ({
      offerId: `o${id}`,
      productName: null,
      clusterId: 16,
      segment: { id: 3, name: 'war' },
      strategyProgram: program === null ? null : { id: program, slug: 's', name: 'S', languageVersion: 1 },
      programSource: program === null ? null : 'Pinned',
      platformOffer: { platform: 'Eneba', id },
    }) as const
  const rows = [row(276, 5), row(277, null)]
  assert.equal(offerSegmentState(rows, 276, 5).kind, 'in')
  assert.equal(offerSegmentState(rows, 276, 6).kind, 'out')
  assert.equal(offerSegmentState(rows, 277, 5).kind, 'out', 'a segment no program decides is outside every program')
  assert.equal(offerSegmentState(rows, 999, 5).kind, 'unassigned')
  assert.equal(offerSegmentState([], 276, 5).kind, 'unassigned')
  assert.equal(offerSegmentState(rows, 276, 6, ['s']).kind, 'called', 'the segment program calls this one')
  assert.equal(offerSegmentState(rows, 276, 6, ['other']).kind, 'out')
  assert.equal(offerSegmentState(rows, 277, 5, ['s']).kind, 'out')
})

test('taken path keys fired conditions by their condition node and ends at the return of that program', () => {
  const trace = {
    conditions: [
      { program: 'main', path: '/body/0/branches/0', span: null, result: false },
      { program: 'main', path: '/body/0/branches/1', span: null, result: true },
      { program: 'base', path: '/body/0/branches/0', span: null, result: true },
    ],
    return: { program: 'main', path: '/body/0/branches/1/block/0', span: null },
  } as unknown as Decision
  assert.deepEqual(takenPaths(trace, 'main'), ['/body/0/branches/1/condition', '/body/0/branches/1/block/0'])
  assert.deepEqual(takenPaths(trace, 'base'), ['/body/0/branches/0/condition'], 'a called program decided nothing here')
  assert.deepEqual(takenPaths(null, 'main'), [])
})

test('diagnostic text on a block: code and message, then one hint per line', () => {
  const d = { code: 'E0405', message: 'unknown program `standrd`', help: ['did you mean `standard`?', 'or create it first'] } as Diagnostic
  assert.equal(diagnosticMark(d), 'E0405: unknown program `standrd`\ndid you mean `standard`?\nor create it first')
  assert.equal(diagnosticMark({ ...d, help: [] }), 'E0405: unknown program `standrd`')
})
