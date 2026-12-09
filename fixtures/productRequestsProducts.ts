import type { PlatformSearchType } from '../src/types/productRequests.ts'

export interface CatalogProductFixture {
  id: number
  name: string
  label: string | null
  releaseDate: string | null
  codesLifeTime: null
  combinationsQuantity: null
  g2aSales30days: number
  kinguinPopularity: number
  popularitySum: number
  createdAt: string
  updatedAt: string
  value: null
  cheaperStockIgnoreTo: null
  platformsId: number | null
  regionsId: number | null
  productsGroupsId: null
  flag: null
  wantToBuy: boolean
  createdBy: number
  updatedBy: number
  isPreorder: boolean
  withoutTaxRate: boolean
  isCurrencyRelated: boolean
  isDlc: boolean
  steamAppId: string | null
}

const makeProduct = (
  id: number,
  name: string,
  opts: Partial<CatalogProductFixture> = {},
): CatalogProductFixture => ({
  id,
  name,
  label: null,
  releaseDate: opts.releaseDate ?? null,
  codesLifeTime: null,
  combinationsQuantity: null,
  g2aSales30days: opts.g2aSales30days ?? 0,
  kinguinPopularity: opts.kinguinPopularity ?? 0,
  popularitySum: opts.popularitySum ?? 0,
  createdAt: '2026-01-15T10:00:00+00:00',
  updatedAt: '2026-11-10T10:00:00+00:00',
  value: null,
  cheaperStockIgnoreTo: null,
  platformsId: opts.platformsId ?? 1,
  regionsId: opts.regionsId ?? 2,
  productsGroupsId: null,
  flag: null,
  wantToBuy: false,
  createdBy: 1,
  updatedBy: 1,
  isPreorder: opts.isPreorder ?? false,
  withoutTaxRate: false,
  isCurrencyRelated: false,
  isDlc: opts.isDlc ?? false,
  steamAppId: opts.steamAppId ?? null,
})

export const CATALOG_PRODUCTS: CatalogProductFixture[] = [
  makeProduct(123, 'Elden Ring', { releaseDate: '2022-02-25', platformsId: 1, regionsId: 2, steamAppId: '1245620' }),
  makeProduct(18500, 'Cyberpunk 2077: Phantom Liberty (PC)', { releaseDate: '2023-09-26', isDlc: true, steamAppId: '2138330' }),
  makeProduct(18483, 'Hades II (PC) Steam Key GLOBAL', { releaseDate: '2024-05-06', steamAppId: '1145350' }),
  makeProduct(18466, 'Xbox Game Pass Ultimate 1 Month'),
  makeProduct(18449, 'Elden Ring: Shadow of the Erdtree', { releaseDate: '2024-06-21', isDlc: true, steamAppId: '2778580' }),
  makeProduct(18432, 'Balatro (PC) Steam Key GLOBAL', { releaseDate: '2024-02-20', steamAppId: '2379780' }),
  makeProduct(18420, 'Cyberpunk 2077: Phantom Liberty', { releaseDate: '2023-09-26', isDlc: true, steamAppId: '2138330' }),
  makeProduct(18415, 'Steam Gift Card 50 EUR EUROPE'),
  makeProduct(18412, 'Cyberpunk 2077 (PC) Steam Key EUROPE', { releaseDate: '2020-12-10', steamAppId: '1091500' }),
  makeProduct(18411, 'Cyberpunk 2077 (PC) Steam Key GLOBAL', { releaseDate: '2020-12-10', steamAppId: '1091500' }),
  makeProduct(18398, 'Hollow Knight: Silksong (PC)', { isPreorder: true, steamAppId: '1030300' }),
  makeProduct(18381, 'Factorio: Space Age (PC)', { releaseDate: '2024-10-21', isDlc: true, steamAppId: '645390' }),
  makeProduct(18364, 'Satisfactory 1.0 (PC) Steam Key', { releaseDate: '2024-09-10', steamAppId: '526870' }),
  makeProduct(18347, 'Microsoft Office 365 Personal 1 Year'),
  makeProduct(18330, 'PlayStation Network Card 25 EUR (PL)'),
  makeProduct(18313, 'Stardew Valley (PC) GOG Key GLOBAL', { releaseDate: '2016-02-26', steamAppId: '413150' }),
  makeProduct(18296, 'Red Dead Redemption 2 (PC) Rockstar Key', { releaseDate: '2019-11-05', steamAppId: '1174180' }),
  makeProduct(18279, 'Frostpunk 2 Deluxe Edition (PC)', { releaseDate: '2024-09-20', steamAppId: '1601580' }),
  makeProduct(18262, 'Monster Hunter Wilds (PC) Steam Key', { releaseDate: '2025-02-28', steamAppId: '2246340' }),
  makeProduct(18245, 'EA SPORTS FC 26 (PC) EA App Key', { isPreorder: true }),
  makeProduct(18228, 'Kingdom Come: Deliverance II (PC)', { releaseDate: '2025-02-04', steamAppId: '1771300' }),
  makeProduct(18211, 'Civilization VII (PC) Steam Key EUROPE', { releaseDate: '2025-02-11', steamAppId: '1295660' }),
  makeProduct(18194, 'Adobe Creative Cloud 3 Months'),
  makeProduct(18177, 'Nintendo eShop Card 25 EUR EUROPE'),
  makeProduct(18160, 'Lies of P: Overture (PC)', { isDlc: true, steamAppId: '1627720' }),
  makeProduct(18143, 'Doom: The Dark Ages (PC)', { releaseDate: '2025-05-15', steamAppId: '3017860' }),
  makeProduct(18126, 'Subnautica 2 (PC) Steam Key GLOBAL', { isPreorder: true, steamAppId: '1962700' }),
  makeProduct(18109, 'Clair Obscur: Expedition 33 (PC)', { releaseDate: '2025-04-24', steamAppId: '1903340' }),
  makeProduct(18092, 'The Witcher 3: Wild Hunt Complete (PC)', { releaseDate: '2015-05-18', steamAppId: '292030' }),
]

export interface PlatformProductSeed {
  id: string
  name: string
  type: PlatformSearchType
  deleted?: boolean
}

export const PLATFORM_PRODUCTS: PlatformProductSeed[] = [
  { id: 'enb-901', name: 'Elden Ring', type: 'eneba' },
  { id: 'enb-902', name: 'Elden Ring: Shadow of the Erdtree (PC) Steam Key EUROPE', type: 'eneba' },
  { id: 'enb-903', name: 'Deleted Elden Ring Listing', type: 'eneba', deleted: true },
  { id: 'enb-910', name: 'The Witcher 3: Wild Hunt Complete Edition', type: 'eneba' },
  { id: 'enb-911', name: 'Balatro (PC) Steam Key EUROPE', type: 'eneba' },

  { id: 'g2a-441', name: 'Elden Ring: Shadow of the Erdtree', type: 'g2a' },
  { id: 'g2a-442', name: 'Elden Ring (PC) - Steam Key - GLOBAL', type: 'g2a' },
  { id: 'g2a-443', name: 'Steam Gift Card 50 EUR EUROPE', type: 'g2a' },
  { id: 'g2a-444', name: 'Deleted G2A Elden Ring', type: 'g2a', deleted: true },

  { id: 'kng-710', name: 'Elden Ring Deluxe Edition', type: 'kinguin' },
  { id: 'kng-805', name: 'Balatro (PC) Steam Key GLOBAL', type: 'kinguin' },
  { id: 'kng-812', name: 'Cyberpunk 2077 (PC) Steam Key GLOBAL', type: 'kinguin' },
  { id: 'kng-813', name: 'Hades II', type: 'kinguin' },

  { id: 'k4g-120', name: 'Elden Ring (PC) Steam Key GLOBAL', type: 'k4g' },
  { id: 'k4g-125', name: 'Cyberpunk 2077: Phantom Liberty (PC) Steam Key', type: 'k4g' },
]

export function searchFixtureCatalogProducts(query: string, limit = 15): CatalogProductFixture[] {
  const q = query.trim().toLowerCase()
  if (!q) return CATALOG_PRODUCTS.slice(0, limit)
  const cleanId = q.replace(/^#/, '')
  return CATALOG_PRODUCTS.filter(
    (p) => p.name.toLowerCase().includes(q) || String(p.id).startsWith(cleanId) || String(p.id) === cleanId,
  ).slice(0, limit)
}

export function getFixtureCatalogProduct(id: number): CatalogProductFixture | null {
  return CATALOG_PRODUCTS.find((p) => p.id === id) ?? null
}

export function searchFixturePlatformProducts(
  query: string,
  platform?: PlatformSearchType,
): { id: string; name: string; type: PlatformSearchType }[] {
  const q = query.trim().toLowerCase()
  if (q.length < 3) return []

  const perPlatformCount = new Map<PlatformSearchType, number>()
  const out: { id: string; name: string; type: PlatformSearchType }[] = []

  for (const row of PLATFORM_PRODUCTS) {
    if (row.deleted) continue
    if (platform && row.type !== platform) continue
    if (!row.name.toLowerCase().includes(q)) continue
    const count = perPlatformCount.get(row.type) ?? 0
    if (count >= 30) continue
    perPlatformCount.set(row.type, count + 1)
    out.push({ id: row.id, name: row.name, type: row.type })
  }
  return out
}

export function listFixtureMarketplaceProducts(
  platform: PlatformSearchType,
  query: URLSearchParams,
): { id: string; name: string }[] {
  const rawSearch = query.get('search')?.trim() ?? ''
  let filterName = ''
  const rawFilter = query.get('filter')
  if (rawFilter) {
    try {
      filterName = String((JSON.parse(rawFilter) as Record<string, unknown>).name ?? '').trim()
    } catch {
      filterName = ''
    }
  }
  const needle = (filterName || rawSearch).toLowerCase()
  return PLATFORM_PRODUCTS.filter(
    (r) => !r.deleted && r.type === platform && (!needle || r.name.toLowerCase().includes(needle)),
  )
    .slice(0, 30)
    .map(({ id, name }) => ({ id, name }))
}
