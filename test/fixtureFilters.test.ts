import { test } from 'node:test'
import assert from 'node:assert/strict'
import { filterProblem } from '../fixtures/filters.ts'
import { filter } from './fixtureStore.ts'

const problem = (path: string, query: string) => filterProblem(path, new URLSearchParams(query))

test('fixtures refuse a filter field graph-v2 would silently ignore', () => {
  // the old product fallback: assignments have no productId filter, so graph-v2 returned any product's row
  assert.match(problem('/price-engine/clustering/assignments', filter({ productId: '42' }))!, /Unknown filter field "productId"/)
  assert.match(problem('/price-engine/clustering/vector-versions', filter({ current: true }))!, /Known: none/)
  assert.match(problem('/product-requests', 'filter[product]=7')!, /"product"/)
})

test('fixtures accept the declared filter fields, in JSON or bracket form, and no filter at all', () => {
  assert.equal(problem('/price-engine/clustering/memberships', filter({ productId: '42', cluster: 3 })), null)
  assert.equal(problem('/price-engine/clustering/assignment-changes', filter({ offerId: { in: ['a'] }, dayFrom: { gte: '2026-01-01' } })), null)
  assert.equal(problem('/product-requests', 'filter[productId]=7'), null)
  assert.equal(problem('/price-engine/clustering/vector-versions', 'per-page=100'), null)
  assert.equal(problem('/price-engine/clustering/auction-dynamics', filter({ segment: 3, daysToSwitch: { gte: 1 } })), null)
})

test('fixtures refuse a filter that is not a JSON object', () => {
  assert.match(problem('/settings/config', 'filter={oops')!, /not valid JSON/)
  assert.match(problem('/settings/config', 'filter=[1]')!, /JSON object/)
})
