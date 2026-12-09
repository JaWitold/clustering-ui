import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createProductRequestsStore } from '../fixtures/productRequests.ts'
import {
  getFixtureCatalogProduct,
  listFixtureMarketplaceProducts,
  searchFixtureCatalogProducts,
  searchFixturePlatformProducts,
} from '../fixtures/productRequestsProducts.ts'

test('fixture store lists requests with pagination, search, requestedBy, and productId filter', () => {
  const store = createProductRequestsStore()
  const page0 = store.list(new URLSearchParams({ 'per-page': '10', page: '0' }))
  assert.ok('rows' in page0)
  assert.equal(page0.rows.length, 10)
  assert.equal(page0.totalCount, 25)
  assert.equal(page0.pageCount, 3)
  assert.ok(page0.rows[0].product?.id)
  assert.equal(page0.rows[0].requestedBy?.forename, 'Anna')
  assert.equal(page0.rows[1].requestedBy, null)

  const targetPid = page0.rows[0].product!.id
  const filtered = store.list(new URLSearchParams({ 'filter[productId]': String(targetPid) }))
  assert.ok('rows' in filtered)
  assert.ok(filtered.rows.length >= 1)
  assert.ok(filtered.rows.every((r) => r.product?.id === targetPid))

  const bySearch = store.list(new URLSearchParams({ search: 'Balatro' }))
  assert.ok('rows' in bySearch)
  assert.ok(bySearch.rows.some((r) => r.id === 421))

  const byId = store.list(new URLSearchParams({ search: '421' }))
  assert.ok('rows' in byId)
  assert.ok(byId.rows.some((r) => r.id === 421))
})

test('fixture store creates 202 queued request with flat submissions and advances on subsequent poll', async () => {
  const store = createProductRequestsStore({ autoAdvanceMs: 10 })
  const created = store.create({
    productId: 18420,
    eneba: { name: 'Hades II', drmSlug: 'steam', region: 'Global' },
    g2a: { productType: 'GamesDlc', name: 'Hades II' },
  })
  assert.equal(created.status, 202)
  if (created.status !== 202) return

  assert.equal(created.request.product?.id, 18420)
  assert.equal(created.request.submissions.length, 2)
  assert.equal(created.request.submissions[0].name, 'Hades II')
  assert.ok(created.request.submissions.every((s) => s.status === 'Queued'))

  await new Promise((r) => setTimeout(r, 20))
  const polled = store.get(created.request.id)
  assert.ok(polled)
  assert.ok(polled.submissions.every((s) => s.status === 'Sent' && Boolean(s.requestId)))
})

test('fixture store returns 422 on invalid or snake_case product_id and 404 on unknown product', () => {
  const store = createProductRequestsStore()

  const invalid = store.create({ productId: 0 })
  assert.equal(invalid.status, 422)
  if (invalid.status === 422) {
    assert.ok(invalid.errors.some((e) => e.field === 'productId'))
    assert.ok(invalid.errors.some((e) => e.field === 'marketplaceRequests'))
  }

  const snakeCase = store.create({
    product_id: 18420,
    eneba: { name: 'Hades II', drmSlug: 'steam', region: 'Global' },
  } as unknown as Parameters<typeof store.create>[0])
  assert.equal(snakeCase.status, 422)
  if (snakeCase.status === 422) {
    assert.ok(snakeCase.errors.some((e) => e.field === 'productId'))
  }

  const missingProduct = store.create({
    productId: 999999,
    eneba: { name: 'Unknown', drmSlug: 'steam', region: 'Global' },
  })
  assert.equal(missingProduct.status, 404)
})

test('fixture store provides marketplace options and Steam prefill including pegi null and usk 0', () => {
  const store = createProductRequestsStore()
  assert.ok(store.options.eneba.drms.length > 0)
  assert.ok(store.options.g2a.regions.length > 0)
  assert.ok(store.options.kinguin.regions.length > 0)

  const steam = store.getSteamProduct('2138330')
  assert.ok(steam)
  assert.equal(steam.name, 'Cyberpunk 2077: Phantom Liberty')

  const stardew = store.getSteamProduct('413150')
  assert.ok(stardew)
  assert.equal(stardew.releaseDate, '2016-02-26')
  assert.equal(stardew.pegi, null)
  assert.equal(stardew.usk, 0)
  assert.equal(store.getSteamProduct('0000'), null)
})

test('catalog product fixtures match by name or numeric ID and #421 aligns flat failure with fields', () => {
  const byName = searchFixtureCatalogProducts('cyberpunk')
  assert.ok(byName.some((p) => p.id === 18420))
  const byId = searchFixtureCatalogProducts('18432')
  assert.equal(byId[0]?.id, 18432)
  assert.equal(getFixtureCatalogProduct(18432)?.steamAppId, '2379780')
  assert.equal(getFixtureCatalogProduct(123123123), null)

  const store = createProductRequestsStore()
  const req421 = store.get(421)
  assert.ok(req421)
  assert.equal(req421.submissions[0].regionId, '2')
  assert.equal(req421.submissions[0].steamAppId, '2379780')
})

test('platform product fixtures enforce >=3 chars, skip deleted, and support filter={"name":...}', () => {
  assert.deepEqual(searchFixturePlatformProducts('el'), [])

  const hits = searchFixturePlatformProducts('Elden Ring')
  assert.ok(hits.some((h) => h.id === 'enb-901' && h.type === 'eneba'))
  assert.ok(!hits.some((h) => h.id === 'enb-903' || h.id === 'g2a-444'), 'deleted products skipped')

  const g2aOnly = searchFixturePlatformProducts('Elden Ring', 'g2a')
  assert.ok(g2aOnly.length >= 1 && g2aOnly.every((h) => h.type === 'g2a'))

  const byFilter = listFixtureMarketplaceProducts(
    'eneba',
    new URLSearchParams({ filter: JSON.stringify({ name: 'Elden Ring' }) }),
  )
  assert.ok(byFilter.some((r) => r.id === 'enb-901'))
  assert.ok(!byFilter.some((r) => r.id === 'enb-903'))
})
