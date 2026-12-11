// Business cases of graph-v2 docs/price-engine/strategy-language/business-cases.md §4, run against the fixture backend,
// so the mock keeps the real contract (tree-only saves, text only through /source, config by group and bare name, delete blockers).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { filter, setup } from './fixtureStore.ts'

test('B1/B2: text → PVS tree → PC; PG gives the same tree back and PV prints the same text', async () => {
  const { call } = setup()
  const standard = (await call('GET', '/price-engine/strategy-programs/1')).body
  const checked = (await call('POST', '/price-engine/strategy-program-source-validations', { source: standard.source, mode: 'Live' })).body
  assert.equal(checked.valid, true)
  const created = await call('POST', '/price-engine/strategy-programs', { slug: 'seg_a', name: 'Segment A', ast: checked.ast })
  assert.equal(created.status, 201)
  const detail = (await call('GET', `/price-engine/strategy-programs/${created.body.id}`)).body
  assert.deepEqual(detail.ast, checked.ast)
  assert.equal((await call('POST', '/price-engine/strategy-program-validations', { ast: detail.ast })).body.canonical, checked.canonical)
})

test('saves, drafts and tree checks take only `ast`; text goes only to /source', async () => {
  const { call } = setup()
  const source = (await call('GET', '/price-engine/strategy-programs/1')).body.source
  const astMissing = [{ field: 'ast', message: 'This value should not be blank.' }]
  assert.deepEqual((await call('POST', '/price-engine/strategy-programs', { slug: 'from_text', name: 'From text', source })).body, astMissing)
  assert.deepEqual((await call('PUT', '/price-engine/strategy-programs/1', { name: 'Standard', source })).body, astMissing)
  assert.deepEqual((await call('POST', '/price-engine/strategy-programs/evaluations', { offer: 1001, source })).body, astMissing)
  assert.deepEqual((await call('POST', '/price-engine/strategy-program-validations', { source })).body, astMissing)
  assert.equal((await call('POST', '/price-engine/strategy-program-source-validations', {})).body[0].field, 'source')
  assert.equal((await call('POST', '/price-engine/strategy-program-source-validations', { source, program: 999 })).body[0].field, 'program')
})

test('PU refuses a tree of another language version', async () => {
  const { call } = setup()
  const { ast } = (await call('GET', '/price-engine/strategy-programs/1')).body
  const reply = await call('PUT', '/price-engine/strategy-programs/1', { name: 'Standard', ast: { ...ast, version: 2 } })
  assert.equal(reply.status, 422)
  assert.equal(reply.body[0].field, 'ast')
})

test('C1/E1: tuning the base program reaches a caller at once', async () => {
  const { call } = setup()
  const { ast } = (await call('GET', '/price-engine/strategy-programs/1')).body
  const tuned = structuredClone(ast)
  tuned.constants[0].value.value = '1800'
  assert.equal((await call('PUT', '/price-engine/strategy-programs/1', { name: 'Standard', ast: tuned })).status, 200)
  // night_pause (3) calls fn::standard() without overrides
  const { trace } = (await call('POST', '/price-engine/strategy-programs/3/evaluations', { offer: 1001 })).body
  assert.deepEqual(trace.programs.map((run: any) => run.program.slug), ['night_pause', 'standard'])
  assert.deepEqual(trace.programs[1].constants.hike_cooldown_in_seconds, { type: 'int', value: '1800' })
})

test('D1: a copy points back at its original', async () => {
  const { call } = setup()
  const copy = await call('POST', '/price-engine/strategy-programs/1/copies', { slug: 'standard_v2', name: 'Standard v2' })
  assert.equal(copy.status, 201)
  assert.equal(copy.body.duplicatedFrom.id, 1)
  assert.equal((await call('POST', '/price-engine/strategy-programs/1/copies', { slug: 'standard_v2', name: 'Again' })).body[0].field, 'slug')
})

test('D4: a program that needs a fix has no tree, stays broken when copied and cannot be pinned', async () => {
  const { store, call } = setup()
  const broken = (await call('GET', `/price-engine/strategy-programs?${filter({ languageVersion: 1, fixRequired: 1 })}`)).body
  assert.deepEqual(broken.map((card: any) => card.slug), ['legacy_ladder'])
  const detail = (await call('GET', `/price-engine/strategy-programs/${broken[0].id}`)).body
  assert.equal(detail.ast, null)
  assert.ok(detail.source.startsWith('version v1'))
  const copy = (await call('POST', `/price-engine/strategy-programs/${broken[0].id}/copies`, { slug: 'legacy_fix', name: 'Legacy fix' })).body
  assert.deepEqual([copy.fixRequired, copy.ast], [true, null])
  assert.equal(typeof store.pin(broken[0].id), 'string')
})

test('the deprecated-function filter takes a boolean, as graph-v2 does, and refuses 1', async () => {
  const { call } = setup()
  const list = (value: unknown) => call('GET', `/price-engine/strategy-programs?${filter({ usesDeprecatedFunction: value })}`)
  assert.deepEqual([(await list(1)).status, (await list(0)).status], [400, 400])
  const using = (await list(true)).body.map((card: any) => card.id)
  assert.deepEqual((await list('1')).body.map((card: any) => card.id), using)
  const rest = (await list(false)).body.map((card: any) => card.id)
  assert.ok(using.length && rest.length && !using.some((id: number) => rest.includes(id)))
})

test('F1/M5/F3: delete names every blocker, then succeeds once they are cleared', async () => {
  const { mappings, call, configOf } = setup()
  const refused = await call('DELETE', '/price-engine/strategy-programs/1')
  assert.equal(refused.status, 409)
  assert.match(refused.body.message, /default strategy program.*segment_busy, night_pause.*Steady sellers/)

  const parameter = await configOf('price_engine.default_strategy_program')
  await call('PUT', `/settings/config/${parameter.id}`, { value: 5 }) // F3: markup_guard becomes the default
  mappings[0].strategyProgram = null // SS-U without strategyProgram unpins
  assert.equal((await call('DELETE', '/price-engine/strategy-programs/2')).status, 204)
  assert.equal((await call('DELETE', '/price-engine/strategy-programs/3')).status, 204)
  assert.equal((await call('DELETE', '/price-engine/strategy-programs/1')).status, 204)
})

test('L2/O3/M8: an offer the engine does not price cannot be previewed', async () => {
  const { call } = setup()
  const { ast } = (await call('GET', '/price-engine/strategy-programs/1')).body
  assert.equal((await call('POST', '/price-engine/strategy-programs/1/evaluations', { offer: 1007 })).status, 409)
  assert.equal((await call('POST', '/price-engine/strategy-programs/evaluations', { offer: 1007, ast })).status, 409)
  assert.equal((await call('POST', '/price-engine/strategy-programs/1/evaluations', { offer: 1001 })).status, 200)
})

test('J2 / A1: a switch is found by group and bare name, set by numeric id, then read back', async () => {
  const { call } = setup()
  // the `slug` filter compares the name without its group, so the full slug finds nothing (graph-v2 T18)
  assert.deepEqual((await call('GET', `/settings/config?${filter({ slug: 'price_engine.over_budget_changes_enabled' })}`)).body, [])
  const found = (await call('GET', `/settings/config?${filter({ configGroup: 'price_engine', slug: 'over_budget_changes_enabled' })}`)).body
  assert.equal(found.length, 1)
  const saved = await call('PUT', `/settings/config/${found[0].id}`, { value: false, note: ' panic ' })
  assert.deepEqual([saved.status, saved.body.value, saved.body.note], [200, false, 'panic'])
  assert.equal((await call('PUT', `/settings/config/${found[0].id}`, { value: false })).body.note, 'panic') // no note: kept
  assert.equal((await call('PUT', `/settings/config/${found[0].id}`, { value: false, note: '' })).body.note, null) // blank: cleared
  assert.deepEqual((await call('GET', `/settings/config/${found[0].id}`)).body.value, false)
  assert.equal((await call('PUT', `/settings/config/${found[0].id}`, {})).status, 400)
})

test('settings: a group lists its parameters with catalog ranges; PUT refuses a wrong type or a value out of range', async () => {
  const { call, configOf } = setup()
  const clustering = (await call('GET', `/settings/config?${filter({ configGroup: 'clustering' })}`)).body
  assert.deepEqual(clustering.map((parameter: any) => parameter.slug), ['clustering.strategy_grace_hours', 'clustering.segment_strategy_cache_ttl'])
  const limit = await configOf('price_engine.paid_price_changes_daily_limit')
  assert.deepEqual([limit.min, limit.max, limit.default], [0, 100, 0])
  assert.deepEqual((await call('PUT', `/settings/config/${limit.id}`, { value: 101 })).body, [{ field: 'value', message: 'This value should be between 0 and 100.' }])
  assert.equal((await call('PUT', `/settings/config/${limit.id}`, { value: '5' })).status, 422)
  assert.equal((await call('PUT', `/settings/config/${limit.id}`, { value: 5 })).status, 200)
})

test('the current language version follows its config parameter', async () => {
  const { call, configOf } = setup()
  const version = await configOf('price_engine.strategy_language_version')
  await call('PUT', `/settings/config/${version.id}`, { value: 2 })
  assert.deepEqual((await call('GET', '/price-engine/strategy-language/versions')).body, [{ number: 1, current: false }, { number: 2, current: true }])
})

test('D5: LCP copies the missing programs callees first, reports Exists on repeat, and refuses a bad fromVersion', async () => {
  const { call } = setup()
  const v2 = async () => (await call('GET', `/price-engine/strategy-programs?${filter({ languageVersion: 2 })}`)).body.map((p: any) => p.slug).sort()
  assert.ok(!(await v2()).includes('markup_guard')) // the seed leaves two v1 programs to copy
  const first = await call('POST', '/price-engine/strategy-language/versions/2/program-copies', { fromVersion: 1 })
  assert.equal(first.status, 201)
  assert.deepEqual([first.body.fromVersion, first.body.toVersion], [1, 2])
  const created = first.body.copies.filter((copy: any) => copy.status === 'Created')
  assert.deepEqual(created.map((copy: any) => copy.slug).sort(), ['competitor_ladder', 'markup_guard'])
  assert.ok(created.every((copy: any) => copy.copyId !== null && typeof copy.rendering === 'string'))
  const v1 = (await call('GET', `/price-engine/strategy-programs?${filter({ languageVersion: 1 })}`)).body.map((p: any) => p.slug).sort()
  assert.deepEqual(await v2(), v1)
  const copy = (await call('GET', `/price-engine/strategy-programs/${created[0].copyId}`)).body
  assert.equal(copy.languageVersion, 2)
  assert.equal(copy.duplicatedFrom.id, created[0].originalId)
  // a caller never comes before the program it calls
  const order = first.body.copies.map((c: any) => c.slug)
  assert.ok(order.indexOf('standard') < order.indexOf('segment_busy'))
  const again = (await call('POST', '/price-engine/strategy-language/versions/2/program-copies', { fromVersion: 1 })).body
  assert.ok(again.copies.every((c: any) => c.status === 'Exists' && c.diagnostics.length === 0 && c.rendering === ''))
  assert.equal(again.copies.find((c: any) => c.slug === 'legacy_ladder').fixRequired, true)
  assert.equal((await call('POST', '/price-engine/strategy-language/versions/2/program-copies', { fromVersion: 2 })).body[0].field, 'fromVersion')
  assert.equal((await call('POST', '/price-engine/strategy-language/versions/2/program-copies', {})).body[0].field, 'fromVersion')
  assert.equal((await call('POST', '/price-engine/strategy-language/versions/9/program-copies', { fromVersion: 1 })).status, 404)
})
