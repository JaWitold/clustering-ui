// Business cases of graph-v2 docs/price-engine/strategy-language/business-cases.md §4, run against the fixture backend,
// so the mock keeps the real contract (tree-only saves, text only through /source, empty config PUT, delete blockers).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createStore, type Helpers } from '../fixtures/strategyPrograms.ts'

type Reply = { status: number; body: any }

/** A fixture store with segment 6 mapped (standard is pinned there) and a request helper over its routes. */
function setup() {
  const mappings: Record<string, any>[] = [{ id: 1, segment: { id: 6, name: 'Steady sellers' }, enabled: true }]
  const store = createStore(mappings)
  const call = async (method: string, path: string, body?: unknown): Promise<Reply> => {
    let reply: Reply = { status: 0, body: undefined }
    const h: Helpers = {
      send: (_res, status, sent) => void (reply = { status, body: sent }),
      error: (_res, status, message) => void (reply = { status, body: { message } }),
      invalid: (_res, field, message) => void (reply = { status: 422, body: [{ field, message }] }),
      readBody: async () => (body ?? {}) as Record<string, any>,
    }
    await store.handle({ method } as never, new URL(`/v2.0${path}`, 'http://fixtures'), {} as never, h)
    return reply
  }
  return { store, mappings, call }
}

const filter = (value: object) => `filter=${encodeURIComponent(JSON.stringify(value))}`

test('B1/B2: text → PVS tree → PC; PG gives the same tree back and PV prints the same text', async () => {
  const { call } = setup()
  const standard = (await call('GET', '/price-engine/strategy-programs/1')).body
  const checked = (await call('POST', '/price-engine/strategy-program-validations/source', { source: standard.source, mode: 'Live' })).body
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
  assert.equal((await call('POST', '/price-engine/strategy-program-validations/source', {})).body[0].field, 'source')
  assert.equal((await call('POST', '/price-engine/strategy-program-validations/source', { source, program: 999 })).body[0].field, 'program')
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

test('C2: an edit dropping a constant a caller overrides is refused and logged as a Save', async () => {
  const { call } = setup()
  const { ast } = (await call('GET', '/price-engine/strategy-programs/1')).body
  const reply = await call('PUT', '/price-engine/strategy-programs/1', { name: 'Standard', ast: { ...ast, constants: [] } })
  assert.equal(reply.status, 422)
  assert.equal(reply.body[0].field, 'ast')
  assert.match(reply.body[0].message, /segment_busy.*\[BreaksCallers\]/)
  const [logged] = (await call('GET', `/price-engine/strategy-program-diagnostics?${filter({ program: 1 })}`)).body
  assert.deepEqual([logged.event, logged.code], ['Save', 'BreaksCallers'])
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

test('F1/M5/F3: delete names every blocker, then succeeds once they are cleared', async () => {
  const { mappings, call } = setup()
  const refused = await call('DELETE', '/price-engine/strategy-programs/1')
  assert.equal(refused.status, 409)
  assert.match(refused.body.message, /default strategy program.*segment_busy, night_pause.*Steady sellers/)

  const [parameter] = (await call('GET', `/settings/config?${filter({ slug: 'price_engine.default_strategy_program' })}`)).body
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

test('J2 / A1: a switch is found by slug, set by numeric id with an empty 200, then read back', async () => {
  const { call } = setup()
  const found = (await call('GET', `/settings/config?${filter({ slug: 'price_engine.over_budget_changes_enabled' })}`)).body
  assert.equal(found.length, 1)
  const saved = await call('PUT', `/settings/config/${found[0].id}`, { value: false, note: 'panic' })
  assert.deepEqual(saved, { status: 200, body: undefined })
  assert.deepEqual((await call('GET', `/settings/config/${found[0].id}`)).body.value, false)
  assert.equal((await call('PUT', `/settings/config/${found[0].id}`, {})).status, 400)
})
