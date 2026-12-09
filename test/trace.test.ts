import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Expr } from '../src/strategyLanguage/ast.ts'
import { clauseMarks, evaluate, summaryText, type EvalContext } from '../src/utils/trace.ts'

const fn = (name: string): Expr => ({ type: 'sys_call', name, args: [] })
const int = (value: number): Expr => ({ type: 'literal', kind: 'int', value: String(value) })
const dec = (value: string): Expr => ({ type: 'literal', kind: 'decimal', value })
const bin = (op: string, left: Expr, right: Expr): Expr => ({ type: 'binary', op, left, right })

// Rule 2 from the review: competitors_out_of_reach > 0 OR (has_last_change AND minutes_since_last_change < 60)
const outOfReach = bin('>', fn('competitors_out_of_reach'), int(0))
const hasChange = bin('==', fn('has_last_change'), { type: 'literal', kind: 'bool', value: true })
const recent = bin('<', fn('minutes_since_last_change'), { type: 'const_ref', name: 'hour' })
const both = bin('and', hasChange, recent)
const rule2 = bin('or', outOfReach, both)

const ctx = (functions: EvalContext['functions'], constants: EvalContext['constants'] = { hour: 60 }): EvalContext => ({
  functions,
  constants,
  declared: [{ type: 'const', name: 'hour', value: int(60), comment: null }],
})

test('marks each clause of the passing OR branch', () => {
  const marks = clauseMarks(rule2, ctx({ competitors_out_of_reach: 0, has_last_change: true, minutes_since_last_change: 7 }), true)
  assert.equal(marks.get(outOfReach), false)
  assert.equal(marks.get(hasChange), true)
  assert.equal(marks.get(recent), true)
  assert.equal(marks.has(both), false, 'AND/OR nodes carry no mark of their own')
})

test('clauses the engine short-circuited get no mark', () => {
  const marks = clauseMarks(rule2, ctx({ competitors_out_of_reach: 3, has_last_change: true, minutes_since_last_change: 7 }), true)
  assert.deepEqual([...marks.values()], [true])
  assert.equal(marks.has(hasChange), false)

  const andFirstFalse = clauseMarks(both, ctx({ has_last_change: false, minutes_since_last_change: 7 }), false)
  assert.equal(andFirstFalse.get(hasChange), false)
  assert.equal(andFirstFalse.has(recent), false)
})

test('no marks when the worked-out result disagrees with the trace, or cannot be known', () => {
  const values = { competitors_out_of_reach: 0, has_last_change: true, minutes_since_last_change: 7 }
  assert.equal(clauseMarks(rule2, ctx(values), false).size, 0)
  assert.equal(clauseMarks(rule2, ctx(values), undefined).size, 0)
  assert.equal(clauseMarks(rule2, ctx({ competitors_out_of_reach: null, has_last_change: true, minutes_since_last_change: 7 }), true).size, 0)
  assert.equal(clauseMarks(outOfReach, ctx(values), false).size, 0, 'a single comparison has its own true/false badge')
})

test('settings fall back to the declared value, decimals compare as numbers', () => {
  assert.equal(evaluate(recent, ctx({ minutes_since_last_change: 59 }, null)), true)
  assert.equal(evaluate(bin('<=', fn('margin'), dec('0.30')), ctx({ margin: '0.3' })), true)
  assert.equal(evaluate(bin('/', int(7), int(2)), ctx({})), undefined, 'division semantics are the engine’s')
  assert.equal(evaluate({ type: 'sys_call', name: 'price_of', args: [int(1)] }, ctx({ price_of: 5 })), undefined)
})

test('summary rows count rules in words', () => {
  assert.equal(summaryText('skipped', 1), '1 rule skipped · condition false')
  assert.equal(summaryText('skipped', 3), '3 rules skipped · condition false')
  assert.equal(summaryText('unreached', 1), '1 rule not reached')
  assert.equal(summaryText('unreached', 2), '2 rules not reached')
  assert.equal(summaryText('unreached', 1, true), '1 rule and fallback not reached')
  assert.equal(summaryText('unreached', 2, true), '2 rules and fallback not reached')
  assert.equal(summaryText('unreached', 0, true), 'Fallback not reached')
})
