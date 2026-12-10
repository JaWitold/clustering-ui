import { test } from 'node:test'
import assert from 'node:assert/strict'
import { changesOf, consequenceOf, saveOrder, formatDuration, formatSetting, paidChangesState, parseSetting, SETTINGS } from '../src/utils/pricingSettings.ts'

const def = (slug: string) => SETTINGS.find((candidate) => candidate.slug === slug)!
const param = (slug: string, value: unknown, extra = {}) => ({ id: 1, slug, value, note: null, ...extra })

test('numbers parse as whole numbers inside the API range, else inside the catalog range', () => {
  const limit = def('price_engine.paid_price_changes_daily_limit')
  assert.deepEqual(parseSetting(limit, ' 5 '), { value: 5 })
  assert.deepEqual(parseSetting(limit, '101'), { error: 'Enter a whole number from 0 to 100.' })
  assert.ok('error' in parseSetting(limit, '2.5'))
  assert.ok('error' in parseSetting(limit, ''))
  assert.ok('error' in parseSetting(limit, '50', param(limit.slug, 0, { max: 10 })))
  assert.deepEqual(parseSetting(def('price_engine.default_strategy_program'), '12'), { value: 12 })
  assert.deepEqual(parseSetting(def('price_engine.strategy_programs_enabled'), 'true'), { value: true })
})

test('changes: only valid values that differ from the stored ones; invalid ones block apart', () => {
  const params = new Map([
    ['price_engine.strategy_programs_enabled', param('price_engine.strategy_programs_enabled', true)],
    ['price_engine.paid_price_changes_daily_limit', param('price_engine.paid_price_changes_daily_limit', 3)],
    ['clustering.strategy_grace_hours', param('clustering.strategy_grace_hours', 72)],
  ])
  const { changes, invalid } = changesOf(params, {
    'price_engine.strategy_programs_enabled': 'false',
    'price_engine.paid_price_changes_daily_limit': '3',
    'clustering.strategy_grace_hours': '999',
    'price_engine.default_strategy_program': '4', // not stored on this server: ignored
  })
  assert.deepEqual(changes.map((change) => [change.def.slug, change.from, change.to]), [['price_engine.strategy_programs_enabled', true, false]])
  assert.deepEqual(invalid, ['clustering.strategy_grace_hours'])
})

test('durations and values read in plain units', () => {
  assert.equal(formatDuration(45), '45 s')
  assert.equal(formatDuration(90), '1.5 min')
  assert.equal(formatDuration(3600), '1 h')
  assert.equal(formatDuration(86400), '1 day')
  assert.equal(formatDuration(259200), '3 days')
  assert.equal(formatSetting(def('price_engine.default_strategy_program'), 0), 'None (hold offers)')
  assert.equal(formatSetting(def('price_engine.default_strategy_program'), 4, () => 'Standard'), 'Standard')
  assert.equal(formatSetting(def('clustering.strategy_grace_hours'), 0), 'Off')
  assert.equal(formatSetting(def('price_engine.strategy_language_version'), 2), 'v2')
})

test('paid changes: stopped by the switch, blocked by a 0 limit, else allowed', () => {
  assert.equal(paidChangesState(false, 5).blocked, true)
  assert.match(paidChangesState(true, 0).text, /daily limit is 0/)
  assert.deepEqual(paidChangesState(true, 2), { blocked: false, text: 'Paid changes allowed: up to 2 per offer per day, where the program allows them.' })
})

test('risky changes name their consequence; harmless ones do not', () => {
  const change = (slug: string, from: number | boolean, to: number | boolean) => ({ def: def(slug), param: param(slug, from), from, to })
  assert.match(consequenceOf(change('price_engine.strategy_programs_enabled', true, false))!, /old strategy columns/)
  assert.match(consequenceOf(change('price_engine.default_strategy_program', 1, 0))!, /held/)
  assert.match(consequenceOf(change('price_engine.cluster_strategies_enabled', true, false))!, /default strategies/)
  assert.equal(consequenceOf(change('price_engine.default_strategy_program', 1, 2)), null)
  assert.equal(consequenceOf(change('clustering.segment_strategy_cache_ttl', 86400, 3600)), null)
})

test('save order: programs on is saved last, programs off first', () => {
  const change = (slug: string, from: number | boolean, to: number | boolean) => ({ def: def(slug), param: param(slug, from), from, to })
  const on = change('price_engine.strategy_programs_enabled', false, true)
  const off = change('price_engine.strategy_programs_enabled', true, false)
  const fallback = change('price_engine.default_strategy_program', 0, 1)
  const limit = change('price_engine.paid_price_changes_daily_limit', 0, 2)
  assert.deepEqual(saveOrder([on, fallback, limit]), [fallback, limit, on])
  assert.deepEqual(saveOrder([fallback, off, limit]), [off, fallback, limit])
  assert.deepEqual(saveOrder([fallback, limit]), [fallback, limit])
})
