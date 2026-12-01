import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createStore, functionsOf } from '../fixtures/strategyPrograms.ts'
import { actionText, formatValue, humanize, unitOf, unitOfExpr } from '../src/strategyLanguage/describe.ts'

const store = createStore()

test('fixture offers decide through their programs as the spec says', () => {
  const busy = store.evaluate('1001', 'segment_busy')!
  assert.deepEqual(busy.programs.map((p) => p.slug), ['segment_busy', 'standard'])
  assert.equal(busy.programs[1].constants.hike_cooldown_in_seconds, 600, 'override from the calling program')
  assert.deepEqual(busy.programs[1].overridden, ['hike_cooldown_in_seconds'])
  assert.equal(busy.programs[0].exit, '/statements/0/branches/0/block/result', 'the call that handed over')
  assert.deepEqual(busy.decision, { program: 'standard', path: '/statements/1/branches/0/block/result', action: { type: 'action', cut: 'proportional', hike: null } })
  assert.deepEqual(busy.outcome, { strategy: 'proportional', targetPriceInCents: 1948, paid: false })

  assert.equal(store.evaluate('1002', 'standard')!.decision?.path, '/statements/2/branches/0/block/result')
  assert.equal(store.evaluate('1002', 'standard')!.outcome.strategy, 'proportional_max_safe')
  assert.deepEqual(store.evaluate('1003', 'standard')!.outcome, { reason: 'stay' })
  assert.deepEqual(store.evaluate('1006', 'night_pause')!.outcome, { reason: 'direction_not_in_action' })
})

test('any offer of the clustering fixtures gets a decision, the same on every run', () => {
  const id = '00000000-0000-4000-9000-000000000000'
  const first = store.evaluate(id, 'standard')!
  assert.equal(first.offer.segment, 'Bestsellery · duży zysk przy niskiej marży', 'segment of its assignment')
  assert.deepEqual(store.evaluate(id, 'standard')!.outcome, first.outcome)
  assert.equal(store.evaluate('no-such-offer', 'standard'), null)
})

test('a segment runs one program: assigning another moves it, null clears it', () => {
  const own = createStore()
  assert.deepEqual(own.segmentsOf('standard'), [6, 8])
  own.assign(6, 2)
  assert.deepEqual(own.segmentsOf('standard'), [8])
  assert.deepEqual(own.segmentsOf('segment_busy'), [7, 6])
  own.assign(6, null)
  assert.deepEqual(own.segmentsOf('segment_busy'), [7])
})

test('missing data stops the program safely and records which condition got that far', () => {
  const trace = store.evaluate('1005', 'competitor_ladder')!
  assert.deepEqual(trace.outcome, { reason: 'no_data', at: { program: 'competitor_ladder', path: '/statements/0/branches/0/block/statements/0/branches/0/condition' } })
  assert.equal(trace.decision, null)
  assert.equal(trace.functions.cheapest_competitor_price_in_cents, null)
  assert.deepEqual(trace.conditions, [{ program: 'competitor_ladder', path: '/statements/0/branches/0/condition', result: true }])
})

test('validation reports unknown names with the AST path of the node', () => {
  const ast = { type: 'program', version: 1, constants: [], statements: [], result: { type: 'return', value: { type: 'action', cut: 'max_safe', hike: null }, comment: null } }
  const [diagnostic] = store.validate(ast as never, null, 1)
  assert.equal(diagnostic.code, 'E0404')
  assert.equal(diagnostic.path, '/result/value')
})

test('operator wording: names without units, values with units', () => {
  assert.equal(humanize('since_last_change_in_seconds'), 'Since last change')
  assert.equal(humanize('my_price_in_cents'), 'My price')
  assert.equal(unitOf('mapped_margin_ratio'), 'ratio')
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
    statements: [{ type: 'if', comment: null, else: null, branches: [{ type: 'branch', condition: { type: 'binary', op: '<', left: { type: 'sys_call', name: 'mapped_margin_ratio', args: [] }, right: { type: 'literal', kind: 'decimal', value: '0.1' } }, block: { type: 'block', statements: [], result: { type: 'return', value: { type: 'action', cut: null, hike: null }, comment: null } } }] }],
  }
  const [removed] = store.validate(ast as never, null, 2)
  assert.deepEqual([removed.code, removed.severity, removed.path, removed.help], ['E0408', 'error', '/statements/0/branches/0/condition/left', ['use `real_margin_ratio()`']])
  const [deprecated] = store.validate({ ...ast, version: 1 } as never, null, 1)
  assert.deepEqual([deprecated.code, deprecated.severity], ['W1001', 'warning'])
  assert.equal(functionsOf(2).some((fn) => fn.name === 'mapped_margin_ratio'), false)
  assert.equal(functionsOf(1).find((fn) => fn.name === 'mapped_margin_ratio')?.deprecation?.replacement, 'real_margin_ratio')
})

test('programs call programs of their own language version', () => {
  assert.equal(store.evaluate('1001', 'segment_busy', 2)!.programs.every((p) => p.languageVersion === 2), true)
})
