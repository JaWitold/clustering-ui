// graph-v2 strategy program lifecycle feature tests (SP/RolloutLifecycleTest, SP/AuthoringLifecycleTest, SP/EditLifecycleTest),
// replayed against the fixture backend through the calls the UI makes. Steps that need the engine (scans, the pilot list,
// segment enum strategies) have no fixture and are left out; the mock has no parser, so programs are written as trees.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Expr, Program } from '../src/strategyLanguage/ast.ts'
import { filter, setup } from './fixtureStore.ts'

const PROGRAMS = '/price-engine/strategy-programs'
const num = (value: string): Expr => ({ type: 'literal', kind: 'int', value })
const call = (name: string): Expr => ({ type: 'sys_call', name, args: [] })
const cut = (name: string) => ({ type: 'return' as const, value: { type: 'action' as const, cut: name, hike: null }, comment: null })
/** `if <condition> then return cut::minimal_undercut end; return cut::proportional`, with `constants`. */
const undercutWhen = (condition: Expr, constants: Program['constants'] = []): Program => ({
  type: 'program',
  version: 1,
  constants,
  statements: [{ type: 'if', branches: [{ type: 'branch', condition, block: { type: 'block', statements: [], result: cut('minimal_undercut') } }], else: null, comment: null }],
  result: cut('proportional'),
})
// CALM_UNDERCUT: undercut while free changes last
const CALM_UNDERCUT = undercutWhen({ type: 'binary', op: '>', left: call('free_price_changes'), right: num('1') })
// PRICE_GUARD: undercut only above a price; the fixture offers sit at 19.99, so 1900 undercuts and 3500 does not
const priceGuard = (above: string) =>
  undercutWhen({ type: 'binary', op: '>', left: call('my_price_in_cents'), right: { type: 'const_ref', name: 'undercut_above' } }, [
    { type: 'const', name: 'undercut_above', value: num(above), comment: null },
  ])
const callGuard = (overrides: { name: string; value: string }[] = []): Program => ({
  type: 'program',
  version: 1,
  constants: [],
  statements: [],
  result: { type: 'return', value: { type: 'program_call', slug: 'price_guard', overrides: overrides.map(({ name, value }) => ({ type: 'override', name, value: num(value) })) }, comment: null },
})
const PROPORTIONAL: Program = { type: 'program', version: 1, constants: [], statements: [], result: cut('proportional') }

/** An auction of a product in `segment`, whose Graph offer is `offer`; offer segments list it as `GET …/products/{id}/offer-segments` does. */
const auctionIn = (segment: { id: number; name: string | null }) => [{ offerId: `auction-${segment.id}`, productName: 'Fixture game', cluster: { id: 1 }, segment }]

function lifecycle(mappings: Record<string, any>[] = []) {
  const fixture = setup(mappings)
  const { store, call } = fixture
  return {
    ...fixture,
    /** SS-U with `strategyProgram`, as the segment strategy mock does it. */
    pin(mappingId: number, programId: number) {
      const pinned = store.pin(programId)
      assert.notEqual(typeof pinned, 'string', String(pinned))
      fixture.mappings.find((mapping) => mapping.id === mappingId)!.strategyProgram = pinned
    },
    offerSegment: (segment: { id: number; name: string | null }, offer: number) => store.offerSegments(auctionIn(segment), () => offer)[0],
    create: async (slug: string, name: string, ast: Program) => {
      const created = await call('POST', PROGRAMS, { slug, name, ast })
      assert.equal(created.status, 201, JSON.stringify(created.body))
      return created.body
    },
    /** The rollout story's starting config: no default program, programs off. */
    async rolloutStory() {
      for (const [slug, value] of [['price_engine.default_strategy_program', 0], ['price_engine.strategy_programs_enabled', false]] as const) {
        assert.equal((await call('PUT', `/settings/config/${(await fixture.configOf(slug)).id}`, { value })).status, 200)
      }
    },
  }
}

// ------------------------------------------------------------------ SP/RolloutLifecycleTest

test('Rollout A1: an operator previews standard, makes it the default and switches programs on: the unpinned offer runs standard as Default', async () => {
  const { call, configOf, offerSegment, rolloutStory } = lifecycle()
  await rolloutStory()
  const segment = { id: 20, name: null }

  const [standard] = (await call('GET', `${PROGRAMS}?${filter({ languageVersion: 1 })}&search=standard`)).body
  assert.equal(standard.slug, 'standard')
  const before = offerSegment(segment, 1001)
  assert.deepEqual([before.strategyProgram, before.programSource, before.platformOffer], [null, null, { platform: 'Eneba', id: 1001 }])

  const preview = (await call('POST', `${PROGRAMS}/${standard.id}/evaluations`, { offer: before.platformOffer.id })).body
  assert.equal(preview.action, 'Cut')

  const fallback = await configOf('price_engine.default_strategy_program')
  assert.deepEqual([fallback.slug, fallback.value], ['price_engine.default_strategy_program', 0])
  const saved = await call('PUT', `/settings/config/${fallback.id}`, { value: standard.id, note: 'Programs rollout: standard decides every offer.' })
  assert.deepEqual([saved.body.value, saved.body.note], [standard.id, 'Programs rollout: standard decides every offer.'])
  const programsSwitch = await configOf('price_engine.strategy_programs_enabled')
  assert.equal((await call('PUT', `/settings/config/${programsSwitch.id}`, { value: true })).body.value, true)

  const after = offerSegment(segment, 1001)
  assert.deepEqual([after.strategyProgram?.id, after.strategyProgram?.slug, after.programSource], [standard.id, 'standard', 'Default'])
  // the scan has no fixture: the program the offer now runs decides what the preview showed
  const live = (await call('POST', `${PROGRAMS}/${after.strategyProgram!.id}/evaluations`, { offer: 1001 })).body
  assert.deepEqual([live.action, live.targetPrice, live.strategy], [preview.action, preview.targetPrice, preview.strategy])
})

test('Rollout A3: switching programs on while the default program is still 0 leaves an unpinned offer without a program', async () => {
  const { call, configOf, offerSegment, rolloutStory } = lifecycle()
  await rolloutStory()
  await call('PUT', `/settings/config/${(await configOf('price_engine.strategy_programs_enabled')).id}`, { value: true })
  assert.equal((await configOf('price_engine.default_strategy_program')).value, 0)
  const offer = offerSegment({ id: 20, name: null }, 1001)
  assert.deepEqual([offer.strategyProgram, offer.programSource], [null, null])
})

// ------------------------------------------------------------------ SP/AuthoringLifecycleTest

test('Authoring B1: palette, draft preview on a segment offer, save and pin: the live preview matches the draft', async () => {
  const { call, pin, offerSegment } = lifecycle([{ id: 1, segment: { id: 11, name: 'calm' }, enabled: true, strategyProgram: null }])
  const calm = { id: 11, name: 'calm' }

  const version = (await call('GET', '/price-engine/strategy-language/versions')).body.find((v: any) => v.current).number
  assert.equal(version, 1)
  const functions = (await call('GET', `/price-engine/strategy-language/system-functions?${filter({ languageVersion: version })}`)).body.map((fn: any) => fn.name)
  assert.ok(functions.includes('free_price_changes'))
  const cuts = (await call('GET', '/price-engine/strategy-language/strategies?direction=cut')).body.filter((s: any) => s.direction === 'cut').map((s: any) => s.name)
  assert.ok(cuts.includes('minimal_undercut') && cuts.includes('proportional'))
  const callable = (await call('GET', `${PROGRAMS}?${filter({ languageVersion: version, fixRequired: false })}`)).body
  assert.ok(callable.some((card: any) => card.slug === 'standard'))
  assert.ok(callable.every((card: any) => !card.fixRequired))

  const checked = (await call('POST', '/price-engine/strategy-program-validations', { ast: CALM_UNDERCUT })).body
  assert.deepEqual([checked.valid, checked.diagnostics], [true, []])
  const offer = offerSegment(calm, 1001)
  assert.deepEqual(offer.segment, calm)

  const draft = (await call('POST', `${PROGRAMS}/evaluations`, { offer: offer.platformOffer.id, ast: checked.ast })).body
  assert.deepEqual([draft.action, draft.strategy, draft.paid], ['Cut', 'MinimalUndercut', false])
  assert.deepEqual(draft.trace.conditions.map((condition: any) => condition.result), [true])
  assert.equal(draft.trace.return.program, 'draft')

  const program = (await call('POST', PROGRAMS, { slug: 'calm_undercut', name: 'Calm undercut', description: 'Undercut while free changes last.', ast: checked.ast })).body
  assert.deepEqual([program.slug, program.paidChangesAllowed, program.fixRequired, typeof program.source], ['calm_undercut', false, false, 'string'])
  pin(1, program.id)
  const pinned = offerSegment(calm, 1001)
  assert.deepEqual([pinned.strategyProgram?.id, pinned.strategyProgram?.slug, pinned.programSource], [program.id, 'calm_undercut', 'Pinned'])

  const live = (await call('POST', `${PROGRAMS}/${program.id}/evaluations`, { offer: offer.platformOffer.id })).body
  assert.deepEqual([live.action, live.targetPrice, live.strategy, live.paid], [draft.action, draft.targetPrice, draft.strategy, draft.paid])
  assert.deepEqual([live.trace.return.program, live.trace.return.path], ['calm_undercut', draft.trace.return.path])
})

test('Authoring B2: the saved tree validates against its program to the same canonical text and tree', async () => {
  const { call, create } = lifecycle()
  const program = await create('calm_undercut', 'Calm undercut', CALM_UNDERCUT)
  const saved = (await call('GET', `${PROGRAMS}/${program.id}`)).body
  assert.deepEqual(saved.ast, CALM_UNDERCUT)
  const checked = (await call('POST', '/price-engine/strategy-program-validations', { program: program.id, ast: saved.ast })).body
  assert.deepEqual([checked.valid, checked.diagnostics, checked.canonical], [true, [], saved.source])
  assert.deepEqual(checked.ast, saved.ast)
})

test('Authoring B4: an operator renames a pinned program in place, then moves it to a new slug by copy, repin and delete', async () => {
  const { call, create, pin, offerSegment } = lifecycle([{ id: 1, segment: { id: 11, name: 'calm' }, enabled: true, strategyProgram: null }])
  const program = await create('calm_undercut', 'Calm undercut', CALM_UNDERCUT)
  pin(1, program.id)

  const { ast } = (await call('GET', `${PROGRAMS}/${program.id}`)).body
  const renamed = (await call('PUT', `${PROGRAMS}/${program.id}`, { name: 'Calm market undercut', ast })).body
  assert.deepEqual([renamed.id, renamed.slug, renamed.name, renamed.segmentStrategies.map((pin: any) => pin.id)], [program.id, 'calm_undercut', 'Calm market undercut', [1]])

  const copy = (await call('POST', `${PROGRAMS}/${program.id}/copies`, { slug: 'calm_market_undercut', name: 'Calm market undercut' })).body
  assert.deepEqual([copy.slug, copy.duplicatedFrom.id, copy.segmentStrategies], ['calm_market_undercut', program.id, []])
  for (const { id } of (await call('GET', `${PROGRAMS}/${program.id}`)).body.segmentStrategies) pin(id, copy.id)

  assert.equal((await call('DELETE', `${PROGRAMS}/${program.id}`)).status, 204)
  assert.equal((await call('GET', `${PROGRAMS}/${program.id}`)).status, 404)
  const offer = offerSegment({ id: 11, name: 'calm' }, 1001)
  assert.deepEqual([offer.strategyProgram, offer.programSource], [{ id: copy.id, slug: 'calm_market_undercut', name: 'Calm market undercut', languageVersion: 1 }, 'Pinned'])
})

test('Authoring M8: a draft previewed on a segment sample skips the offer the engine does not price and covers both sides of the condition', async () => {
  const { call } = lifecycle()
  const draft = (offer: number) => call('POST', `${PROGRAMS}/evaluations`, { offer, ast: CALM_UNDERCUT })
  const busy = (await draft(1001)).body // 3 free changes
  assert.deepEqual([busy.strategy, busy.trace.conditions.map((c: any) => c.result)], ['MinimalUndercut', [true]])
  assert.equal((await draft(1007)).status, 409) // off sale
  const lastChange = (await draft(1003)).body // no free changes left
  assert.deepEqual([lastChange.strategy, lastChange.trace.conditions.map((c: any) => c.result), lastChange.trace.return.path], ['Proportional', [false], '/result'])
})

// ------------------------------------------------------------------ SP/EditLifecycleTest

test('Edit C1: tuning a threshold of a program a pinned program calls: the draft shows the new decision, after the save the caller decides with it', async () => {
  const { call, create, pin } = lifecycle([{ id: 1, segment: { id: 11, name: 'calm' }, enabled: true, strategyProgram: null }])
  const guard = await create('price_guard', 'Price guard', priceGuard('1900'))
  const caller = await create('calm_guard', 'Calm guard', callGuard())
  pin(1, caller.id)

  const before = (await call('GET', `${PROGRAMS}/${guard.id}`)).body
  assert.deepEqual(before.segmentStrategies, [])
  assert.deepEqual(before.callers.map((card: any) => [card.id, card.slug]), [[caller.id, 'calm_guard']])
  assert.deepEqual(before.constants, [{ name: 'undercut_above', type: 'int', value: '1900' }])

  const tuned = (await call('POST', '/price-engine/strategy-program-validations', { program: guard.id, ast: priceGuard('3500') })).body
  assert.equal(tuned.valid, true)
  const current = (await call('POST', `${PROGRAMS}/${caller.id}/evaluations`, { offer: 1001 })).body
  assert.deepEqual([current.strategy, current.trace.return.program], ['MinimalUndercut', 'price_guard'])
  assert.equal((await call('POST', `${PROGRAMS}/evaluations`, { offer: 1001, ast: tuned.ast })).body.strategy, 'Proportional')

  const saved = (await call('PUT', `${PROGRAMS}/${guard.id}`, { name: 'Price guard', description: 'Undercut only above 35.00.', ast: tuned.ast })).body
  assert.deepEqual(saved.constants, [{ name: 'undercut_above', type: 'int', value: '3500' }])
  assert.notEqual(saved.sourceHash, before.sourceHash)
  const after = (await call('POST', `${PROGRAMS}/${caller.id}/evaluations`, { offer: 1001 })).body
  assert.deepEqual([after.strategy, after.trace.return.program, after.trace.return.path], ['Proportional', 'price_guard', '/result'])
})

test('Edit C2: an edit dropping a constant a caller overrides is refused and logged; once the caller stops overriding it the same edit saves', async () => {
  const { call, create } = lifecycle()
  const guard = await create('price_guard', 'Price guard', priceGuard('2000'))
  const caller = await create('calm_guard', 'Calm guard', callGuard([{ name: 'undercut_above', value: '2500' }]))

  const asEdit = (await call('POST', '/price-engine/strategy-program-validations', { program: guard.id, ast: PROPORTIONAL })).body
  assert.deepEqual([asEdit.valid, asEdit.ast, asEdit.diagnostics.map((d: any) => d.code)], [false, null, ['BreaksCallers']])
  const { ast: withoutConstant } = (await call('POST', '/price-engine/strategy-program-validations', { ast: PROPORTIONAL })).body
  const refused = await call('PUT', `${PROGRAMS}/${guard.id}`, { name: 'Price guard', ast: withoutConstant })
  assert.deepEqual([refused.status, refused.body.map((error: any) => error.field)], [422, ['ast']])

  const [logged] = (await call('GET', `/price-engine/strategy-program-diagnostics?${filter({ program: guard.id })}`)).body
  assert.deepEqual([logged.event, logged.code, logged.program.id], ['Save', 'BreaksCallers', guard.id])
  const kept = (await call('GET', `${PROGRAMS}/${guard.id}`)).body
  assert.deepEqual([kept.callers.map((card: any) => card.id), kept.constants.length], [[caller.id], 1])

  assert.equal((await call('PUT', `${PROGRAMS}/${caller.id}`, { name: 'Calm guard', ast: callGuard() })).status, 200)
  const saved = await call('PUT', `${PROGRAMS}/${guard.id}`, { name: 'Price guard', ast: withoutConstant })
  assert.deepEqual([saved.status, saved.body.constants], [200, []])
})

test('Edit M4: to change a program for one of its two segments, the operator copies it, edits the copy and repins only that segment', async () => {
  const { call, create, pin, mappings } = lifecycle([
    { id: 1, segment: { id: 11, name: 'calm' }, enabled: true, strategyProgram: null },
    { id: 2, segment: { id: 12, name: 'storm' }, enabled: true, strategyProgram: null },
  ])
  const shared = await create('price_guard', 'Price guard', priceGuard('2000'))
  pin(1, shared.id)
  pin(2, shared.id)
  const both = (await call('GET', `${PROGRAMS}/${shared.id}`)).body
  assert.deepEqual([both.segmentStrategies.map((pin: any) => pin.id), both.callers], [[1, 2], []])

  const fork = (await call('POST', `${PROGRAMS}/${shared.id}/copies`, { slug: 'storm_guard', name: 'Storm guard' })).body
  const { ast } = (await call('POST', '/price-engine/strategy-program-validations', { program: fork.id, ast: priceGuard('3500') })).body
  const edited = (await call('PUT', `${PROGRAMS}/${fork.id}`, { name: 'Storm guard', ast })).body
  assert.deepEqual([edited.slug, edited.duplicatedFrom.id, edited.constants[0].value], ['storm_guard', shared.id, '3500'])
  pin(2, fork.id)

  const kept = (await call('GET', `${PROGRAMS}/${shared.id}`)).body
  assert.deepEqual([kept.segmentStrategies.map((pin: any) => pin.id), kept.constants[0].value], [[1], '2000'])
  assert.deepEqual((await call('GET', `${PROGRAMS}/${fork.id}`)).body.segmentStrategies.map((pin: any) => pin.id), [2])
  assert.equal(mappings[0].strategyProgram.id, shared.id)
})
