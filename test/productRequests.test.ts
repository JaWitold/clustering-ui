import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import type { MarketplaceOptionsMap } from '../src/types/productRequests.ts'
import {
  buildCanonicalDrmOptions,
  buildCanonicalRegionOptions,
  resolveDrmMapping,
  resolveRegionMapping,
} from '../src/utils/marketplaceMapping.ts'
import {
  applyCatalogProductToForm,
  applySteamPrefill,
  buildCreatePayload,
  classifyPlatformMatches,
  countG2aCollapsibleSet,
  countKinguinOptionalSet,
  createInitialFormState,
  extractInitialProductId,
  formatRequestedByName,
  formatSubmissionFields,
  formatSubmissionSummary,
  getAllMissingSummary,
  getMarketplaceCompleteness,
  getSubmissionData,
  hydrateFormFromRequest,
  KINGUIN_PLATFORMS,
  mapFieldErrors,
  normalizeReleaseDate,
  normalizeSteamLanguages,
  resetOverrideField,
  shouldHighlightG2aOfferDetails,
  syncSharedToMarketplaces,
  validateRequestForm,
} from '../src/utils/productRequests.ts'

const OPTIONS = JSON.parse(
  readFileSync(new URL('../fixtures/data/product-request-options.json', import.meta.url), 'utf8'),
) as MarketplaceOptionsMap

test('canonical region and DRM options auto-map across all three marketplaces', () => {
  const regions = buildCanonicalRegionOptions(OPTIONS)
  const drms = buildCanonicalDrmOptions(OPTIONS, KINGUIN_PLATFORMS)
  assert.ok(regions.some((r) => r.key === 'global'))
  assert.ok(drms.some((d) => d.key === 'steam'))

  const enabled = { eneba: true, g2a: true, kinguin: true }
  const globalMap = resolveRegionMapping('global', OPTIONS, enabled)
  assert.equal(globalMap.eneba, 'Global')
  assert.equal(globalMap.g2a, 'GLOBAL')
  assert.equal(globalMap.kinguin, '1')
  assert.deepEqual(globalMap.unmatched, [])

  const steamMap = resolveDrmMapping('steam', OPTIONS, KINGUIN_PLATFORMS, enabled)
  assert.equal(steamMap.eneba, 'steam')
  assert.equal(steamMap.g2a, 'Steam')
  assert.equal(steamMap.kinguinPlatformId, '2')
  assert.deepEqual(steamMap.unmatched, [])
})

test('unmatched region or DRM flags only the missing marketplace', () => {
  const enabled = { eneba: true, g2a: true, kinguin: true }
  const latam = resolveRegionMapping('latam', OPTIONS, enabled)
  assert.equal(latam.eneba, 'LATAM')
  assert.equal(latam.kinguin, '7')
  assert.equal(latam.g2a, '')
  assert.deepEqual(latam.unmatched, ['g2a'])

  const bnet = resolveDrmMapping('battlenet', OPTIONS, KINGUIN_PLATFORMS, enabled)
  assert.equal(bnet.g2a, 'Battle.net')
  assert.equal(bnet.kinguinPlatformId, '7')
  assert.equal(bnet.eneba, '')
  assert.deepEqual(bnet.unmatched, ['eneba'])
})

test('1-fill shared propagation updates all payloads while preserving dirty overrides', () => {
  let state = createInitialFormState('18420')
  state.enabled = { eneba: true, g2a: true, kinguin: true }
  state.shared.name = 'Hades II'
  state.shared.description = 'Roguelike sequel.'
  state.shared.regionKey = 'global'
  state.shared.drmKey = 'steam'

  state = syncSharedToMarketplaces(state, OPTIONS).next
  assert.equal(state.eneba.name, 'Hades II')
  assert.equal(state.g2a.name, 'Hades II')
  assert.equal(state.kinguin.name, 'Hades II')
  assert.equal(state.eneba.region, 'Global')
  assert.equal(state.g2a.region, 'GLOBAL')
  assert.equal(state.kinguin.regionId, '1')
  assert.equal(state.eneba.drmSlug, 'steam')
  assert.equal(state.g2a.drm, 'Steam')
  assert.deepEqual(state.kinguin.platforms, ['2'])

  // Mark G2A name as manually overridden; updating shared name keeps G2A intact.
  state.dirtyOverrides.g2aName = true
  state.g2a.name = 'Hades II Short'
  state.shared.name = 'Hades II: Definitive Collector Edition'
  state = syncSharedToMarketplaces(state, OPTIONS).next
  assert.equal(state.eneba.name, 'Hades II: Definitive Collector Edition')
  assert.equal(state.kinguin.name, 'Hades II: Definitive Collector Edition')
  assert.equal(state.g2a.name, 'Hades II Short')

  // Resetting the override re-syncs from shared.
  state = resetOverrideField(state, 'g2aName', OPTIONS)
  assert.equal(state.g2a.name, 'Hades II: Definitive Collector Edition')
  assert.equal(state.dirtyOverrides.g2aName, false)
})

test('G2A >100 char shared title fails G2A completeness until shortened inline', () => {
  let state = createInitialFormState('18420')
  state.enabled = { eneba: true, g2a: true, kinguin: false }
  state.shared.name = 'A'.repeat(110)
  state.shared.regionKey = 'global'
  state.shared.drmKey = 'steam'
  state = syncSharedToMarketplaces(state, OPTIONS).next

  assert.equal(getMarketplaceCompleteness(state, 'eneba').ready, true)
  assert.equal(getMarketplaceCompleteness(state, 'g2a').ready, false)
  assert.ok(getAllMissingSummary(state).includes('G2A title (max 100)'))

  state.dirtyOverrides.g2aName = true
  state.g2a.name = 'Short G2A Title'
  assert.equal(getMarketplaceCompleteness(state, 'g2a').ready, true)
})

test('top-down Steam prefill populates shared name/description and Kinguin media/languages', () => {
  const form = createInitialFormState('18420')
  form.enabled = { eneba: true, g2a: true, kinguin: true }
  const screenshots = Array.from({ length: 25 }, (_, i) => `https://cdn.example.com/ss_${i + 1}.jpg`)
  const { next, kinguinOptionalFilled } = applySteamPrefill(
    form,
    {
      name: 'Cyberpunk 2077: Phantom Liberty',
      description: 'Spy-thriller expansion.',
      heroImage: 'https://cdn.example.com/hero.jpg',
      screenshots,
      languages: ['English', 'Polish', 'German', 'pl_PL', 'UnknownLang'],
      releaseDate: '2023-09-26T00:00:00Z',
      pegi: 18,
      usk: 18,
    },
    '2138330',
    OPTIONS,
  )

  assert.equal(next.shared.steamAppId, '2138330')
  assert.equal(next.shared.name, 'Cyberpunk 2077: Phantom Liberty')
  assert.equal(next.eneba.name, 'Cyberpunk 2077: Phantom Liberty')
  assert.equal(next.g2a.description, 'Spy-thriller expansion.')
  assert.equal(next.kinguin.releaseDate, '2023-09-26')
  assert.deepEqual(next.kinguin.languages, ['en_US', 'pl_PL', 'de_DE'])
  assert.equal(next.kinguin.pegi, '18')
  assert.equal(next.kinguin.screenshotsText.split('\n').length, 20)
  assert.equal(kinguinOptionalFilled, true)
  assert.ok(countKinguinOptionalSet(next.kinguin) >= 4)

  const zeroUskForm = createInitialFormState('18313')
  zeroUskForm.enabled = { eneba: false, g2a: false, kinguin: true }
  const { next: zeroUsk } = applySteamPrefill(
    zeroUskForm,
    {
      name: 'Stardew Valley',
      description: 'Farm RPG.',
      heroImage: null,
      screenshots: [],
      languages: ['en_US', 'de_DE'],
      releaseDate: '2019-08-12',
      pegi: null,
      usk: 0,
    },
    '413150',
    OPTIONS,
  )
  assert.equal(zeroUsk.kinguin.releaseDate, '2019-08-12')
  assert.equal(zeroUsk.kinguin.pegi, '')
  assert.equal(zeroUsk.kinguin.usk, '0')
})

test('G2A highlights amount and duration only for GiftCards and Subscriptions', () => {
  assert.equal(shouldHighlightG2aOfferDetails('GamesDlc'), false)
  assert.equal(shouldHighlightG2aOfferDetails('GiftCards'), true)
  assert.equal(shouldHighlightG2aOfferDetails('Subscriptions'), true)

  const form = createInitialFormState('1')
  form.g2a.amount = '50 EUR'
  form.g2a.duration = '1 Month'
  form.g2a.productType = 'GamesDlc'
  assert.equal(countG2aCollapsibleSet(form.g2a), 2)
  form.g2a.productType = 'GiftCards'
  assert.equal(countG2aCollapsibleSet(form.g2a), 0)
})

test('Steam helper functions normalize languages and dates', () => {
  assert.deepEqual(normalizeSteamLanguages(['English', 'Portuguese - Brazil', 'en_US']), ['en_US', 'pt_BR'])
  assert.equal(normalizeReleaseDate('2026-12-03'), '2026-12-03')
  assert.equal(normalizeReleaseDate('2026-12-03T12:00:00+00:00'), '2026-12-03')
})

test('buildCreatePayload omits disabled platforms and blank optional fields', () => {
  let form = createInitialFormState('18420')
  form.enabled = { eneba: true, g2a: false, kinguin: true }
  form.shared.name = 'Test Game'
  form.shared.regionKey = 'global'
  form.shared.drmKey = 'steam'
  form = syncSharedToMarketplaces(form, OPTIONS).next
  form.kinguin.languages = ['en_US']

  const payload = buildCreatePayload(form)
  assert.deepEqual(payload, {
    productId: 18420,
    eneba: { name: 'Test Game', drmSlug: 'steam', region: 'Global' },
    kinguin: {
      name: 'Test Game',
      platforms: ['2'],
      languages: ['en_US'],
      regionId: '1',
      deliveryType: 'Instant',
    },
  })
})

test('validateRequestForm and mapFieldErrors open affected sections on 422', () => {
  const form = createInitialFormState('')
  form.enabled = { eneba: false, g2a: false, kinguin: true }
  form.kinguin.igdbId = 'abc'

  const errs = validateRequestForm(form)
  assert.ok(errs.some((e) => e.field === 'productId'))
  assert.ok(errs.some((e) => e.field === 'kinguin.igdbId'))

  const mapped = mapFieldErrors([
    { field: 'kinguin.igdbId', message: 'Invalid IGDB ID' },
    { field: 'g2a.link', message: 'Invalid URL' },
    { field: 'eneba.region', message: 'Invalid region' },
  ])
  assert.equal(mapped.openKinguinOptional, true)
  assert.equal(mapped.openG2aExtra, true)
  assert.equal(mapped.openRegionAdjust, true)
})

test('formatSubmissionSummary and formatSubmissionFields format flat Eneba, G2A, and Kinguin submissions', () => {
  const kinguinSub = {
    id: 1,
    platform: 'Kinguin' as const,
    status: 'Sent' as const,
    requestId: 'k-1',
    failureMessage: null,
    createdAt: '2026-12-03T12:00:00+00:00',
    updatedAt: '2026-12-03T12:01:00+00:00',
    name: 'Hades II',
    regionId: '1',
    platforms: ['2', '1'],
    deliveryType: 'Instant' as const,
    languages: ['en_US', 'pl_PL'],
    releaseDate: '2026-12-03',
    usk: '0',
    pegi: null,
  }

  assert.equal(
    formatSubmissionSummary(kinguinSub, OPTIONS.kinguin.regions),
    'Region Free (GLOBAL) · Steam +1 · Instant · 2 langs',
  )
  assert.ok(getSubmissionData(kinguinSub))
  const fields = formatSubmissionFields(kinguinSub, OPTIONS.kinguin.regions)
  assert.ok(fields.some((f) => f.label === 'Region' && f.value === 'Region Free (GLOBAL) (#1)'))
  assert.ok(fields.some((f) => f.label === 'Platforms' && f.value === 'Steam (#2), PC (#1)'))
  assert.ok(fields.some((f) => f.label === 'PEGI / USK' && f.value === 'USK 0'))
  assert.ok(fields.some((f) => f.label === 'Release date' && f.value === '2026-12-03'))
  const langsField = fields.find((f) => f.label === 'Languages')
  assert.equal(langsField?.value, 'English (en_US), Polish (pl_PL)')
  assert.equal(langsField?.fullWidth, false)

  const longLangFields = formatSubmissionFields(
    {
      ...kinguinSub,
      languages: ['en_US', 'pl_PL', 'de_DE', 'fr_FR'],
    },
    OPTIONS.kinguin.regions,
  )
  assert.equal(longLangFields.find((f) => f.label === 'Languages')?.fullWidth, true)
})

test('formatRequestedByName handles full name, partial name, missing name, and null', () => {
  assert.equal(formatRequestedByName({ id: 12, forename: 'Anna', surname: 'Nowak' }), 'Anna Nowak')
  assert.equal(formatRequestedByName({ id: 12, forename: 'Anna', surname: null }), 'Anna')
  assert.equal(formatRequestedByName({ id: 12, forename: null, surname: null }), 'User #12')
  assert.equal(formatRequestedByName(null), null)
})

test('hydrateFormFromRequest restores flat failed submission fields and zero USK for Duplicate & fix', () => {
  const hydrated = hydrateFormFromRequest(
    {
      id: 421,
      product: { id: 18432, name: 'Balatro (PC) Steam Key GLOBAL' },
      requestedBy: { id: 12, forename: 'Anna', surname: 'Nowak' },
      createdAt: '2026-11-11T14:52:00+00:00',
      submissions: [
        {
          id: 4211,
          platform: 'Kinguin',
          status: 'Failed',
          failureMessage: 'regionId "2" conflicts',
          requestId: null,
          createdAt: '2026-11-11T14:52:00+00:00',
          updatedAt: '2026-11-11T14:53:00+00:00',
          name: 'Balatro (PC) Steam Key GLOBAL',
          regionId: '2',
          deliveryType: 'Instant',
          platforms: ['2'],
          languages: ['en_US', 'pl_PL'],
          steamAppId: '2379780',
          usk: '0',
        },
      ],
    },
    OPTIONS,
  )

  assert.equal(hydrated.state.shared.productId, '18432')
  assert.equal(hydrated.state.shared.steamAppId, '2379780')
  assert.equal(hydrated.state.enabled.kinguin, true)
  assert.equal(hydrated.state.enabled.eneba, false)
  assert.equal(hydrated.state.kinguin.regionId, '2')
  assert.equal(hydrated.state.kinguin.usk, '0')
  assert.deepEqual(hydrated.state.kinguin.platforms, ['2'])
  assert.deepEqual(hydrated.state.kinguin.languages, ['en_US', 'pl_PL'])
})

test('applyCatalogProductToForm seeds releaseDate and Preorder deliveryType from Main Panel product', () => {
  const form = createInitialFormState('')
  form.enabled = { eneba: true, g2a: false, kinguin: true }
  const next = applyCatalogProductToForm(
    form,
    {
      id: 123,
      name: 'Elden Ring',
      releaseDate: '2022-02-25',
      isPreorder: true,
      steamAppId: '1245620',
    },
    true,
    OPTIONS,
  )

  assert.equal(next.shared.productId, '123')
  assert.equal(next.shared.name, 'Elden Ring')
  assert.equal(next.shared.steamAppId, '1245620')
  assert.equal(next.kinguin.releaseDate, '2022-02-25')
  assert.equal(next.kinguin.deliveryType, 'Preorder')
})

test('classifyPlatformMatches separates exact and similar marketplace matches', () => {
  const summary = classifyPlatformMatches('Elden Ring', [
    { id: 'enb-901', name: 'Elden Ring', type: 'eneba' },
    { id: 'g2a-441', name: 'Elden Ring: Shadow of the Erdtree', type: 'g2a' },
    { id: 'kng-710', name: 'Elden Ring Deluxe Edition', type: 'kinguin' },
    { id: 'k4g-120', name: 'Elden Ring (PC) Steam Key GLOBAL', type: 'k4g' },
  ])

  assert.deepEqual(summary.exactPlatforms, ['eneba'])
  assert.deepEqual(summary.similarPlatforms, ['g2a', 'kinguin', 'k4g'])
  assert.equal(summary.exactCount, 1)
  assert.equal(summary.similarCount, 3)
  assert.equal(summary.byPlatform.eneba.exact[0].id, 'enb-901')
  assert.equal(summary.byPlatform.g2a.similar[0].id, 'g2a-441')
  assert.equal(summary.byPlatform.k4g.similar[0].id, 'k4g-120')
})

test('extractInitialProductId supports ?id=, ?productId=, and ?product_id= query params', () => {
  assert.equal(extractInitialProductId({ id: '123' }), '123')
  assert.equal(extractInitialProductId({ productId: '18500' }), '18500')
  assert.equal(extractInitialProductId({ product_id: '18420' }), '18420')
  assert.equal(extractInitialProductId({ productId: '18500', id: '123' }), '18500')
  assert.equal(extractInitialProductId({ id: 'abc' }), '')
  assert.equal(extractInitialProductId({ id: '0' }), '')
  assert.equal(extractInitialProductId({}), '')
})
