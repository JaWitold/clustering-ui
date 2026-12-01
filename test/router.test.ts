import { test } from 'node:test'
import assert from 'node:assert/strict'
import { href, parseRoute } from '../src/router.ts'

test('a hash splits into path parts and a query', () => {
  assert.deepEqual(parseRoute('#/segments/12?view=trends'), { path: ['segments', '12'], query: { view: 'trends' } })
  assert.deepEqual(parseRoute(''), { path: [], query: {} })
  assert.deepEqual(parseRoute('#/'), { path: [], query: {} })
})

test('href and parseRoute round-trip ids that need encoding', () => {
  const link = href(['offers', 'a/b c'], { from: 3, to: 7 })
  assert.equal(link, '#/offers/a%2Fb%20c?from=3&to=7')
  assert.deepEqual(parseRoute(link), { path: ['offers', 'a/b c'], query: { from: '3', to: '7' } })
})

test('empty query values leave the link clean', () => {
  assert.equal(href(['movement'], { pair: '', day: null, search: undefined }), '#/movement')
})
