import { readFileSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { getFixtureCatalogProduct } from './productRequestsProducts.ts'
import type {
  CreateProductRequestPayload,
  EnebaFormOptions,
  FieldError,
  G2aFormOptions,
  KinguinFormOptions,
  KinguinSteamProduct,
  ProductRequest,
  ProductRequestSubmission,
} from '../src/types/productRequests.ts'

type Helpers = {
  send: (res: ServerResponse, status: number, body?: unknown, headers?: Record<string, string>) => void
  error: (res: ServerResponse, status: number, message: string) => void
  invalid: (res: ServerResponse, field: string, message: string) => void
  readBody: (req: IncomingMessage) => Promise<Record<string, any>>
}

const dataDir = new URL('./data/', import.meta.url)
const loadJson = <T,>(name: string): T => JSON.parse(readFileSync(new URL(name, dataDir), 'utf8')) as T

const PER_PAGE = [10, 20, 100]
const nowIso = () => new Date().toISOString().replace(/\.\d{3}Z$/, '+00:00')

const STEAM_PRODUCTS: Record<string, KinguinSteamProduct> = {
  '2138330': {
    name: 'Cyberpunk 2077: Phantom Liberty',
    description:
      'Phantom Liberty is a new spy-thriller adventure for Cyberpunk 2077. Return as cyber-enhanced mercenary V and embark on a high-stakes mission of espionage and intrigue in Dogtown.',
    heroImage: 'https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/2138330/header.jpg',
    screenshots: [
      'https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/2138330/ss_1.jpg',
      'https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/2138330/ss_2.jpg',
      'https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/2138330/ss_3.jpg',
      'https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/2138330/ss_4.jpg',
    ],
    languages: ['English', 'Polish', 'German', 'French', 'Spanish - Spain', 'Italian', 'Japanese', 'Portuguese - Brazil'],
    releaseDate: '2023-09-26',
    pegi: 18,
    usk: 18,
  },
  '1145360': {
    name: 'Hades',
    description:
      'Defy the god of the dead as you hack and slash out of the Underworld in this rogue-like dungeon crawler from the creators of Bastion, Transistor, and Pyre.',
    heroImage: 'https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/1145360/header.jpg',
    screenshots: [
      'https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/1145360/ss_1.jpg',
      'https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/1145360/ss_2.jpg',
    ],
    languages: ['English', 'Polish', 'French', 'German', 'Spanish - Spain', 'Russian', 'Simplified Chinese'],
    releaseDate: '2020-09-17',
    pegi: 12,
    usk: 12,
  },
  '1091500': {
    name: 'Cyberpunk 2077',
    description: 'Cyberpunk 2077 is an open-world, action-adventure RPG set in the dark future of Night City.',
    heroImage: 'https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/1091500/header.jpg',
    screenshots: ['https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/1091500/ss_1.jpg'],
    languages: ['English', 'Polish', 'German', 'French'],
    releaseDate: '2020-12-10',
    pegi: 18,
    usk: 18,
  },
  '413150': {
    name: 'Stardew Valley',
    description: 'You have inherited your grandfather’s old farm plot in Stardew Valley.',
    heroImage: 'https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/413150/header.jpg',
    screenshots: ['https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/413150/ss_1.jpg'],
    languages: ['English', 'German', 'Spanish - Spain', 'Portuguese - Brazil', 'Russian', 'Japanese'],
    releaseDate: '2016-02-26',
    pegi: null,
    usk: 0,
  },
}

function parseFilterProductId(query: URLSearchParams): number | null {
  const direct = query.get('filter[productId]') ?? query.get('filter[productId][eq]')
  if (direct && /^\d+$/.test(direct)) return Number(direct)
  const jsonFilter = query.get('filter')
  if (jsonFilter) {
    try {
      const parsed = JSON.parse(jsonFilter) as Record<string, unknown>
      const val = parsed.productId
      if (typeof val === 'number' || (typeof val === 'string' && /^\d+$/.test(val))) return Number(val)
    } catch {
      return null
    }
  }
  return null
}

function validateCreatePayload(body: CreateProductRequestPayload): FieldError[] {
  const errors: FieldError[] = []
  if (!body || typeof body.productId !== 'number' || !Number.isInteger(body.productId) || body.productId <= 0) {
    errors.push({ field: 'productId', message: 'productId must be a positive integer.' })
  }
  if (!body?.eneba && !body?.g2a && !body?.kinguin) {
    errors.push({ field: 'marketplaceRequests', message: 'Pick at least one marketplace (eneba, g2a, or kinguin).' })
  }
  if (body?.eneba) {
    if (!body.eneba.name?.trim()) errors.push({ field: 'eneba.name', message: 'This value should not be blank.' })
    else if (body.eneba.name.trim().length > 255) errors.push({ field: 'eneba.name', message: 'Maximum length is 255 characters.' })
    if (!body.eneba.drmSlug?.trim()) errors.push({ field: 'eneba.drmSlug', message: 'This value should not be blank.' })
    if (!body.eneba.region?.trim()) errors.push({ field: 'eneba.region', message: 'This value should not be blank.' })
  }
  if (body?.g2a) {
    if (!body.g2a.productType) errors.push({ field: 'g2a.productType', message: 'This value should not be blank.' })
    if (!body.g2a.name?.trim()) errors.push({ field: 'g2a.name', message: 'This value should not be blank.' })
    else if (body.g2a.name.trim().length > 100) errors.push({ field: 'g2a.name', message: 'Maximum length is 100 characters.' })
  }
  if (body?.kinguin) {
    if (!body.kinguin.name?.trim()) errors.push({ field: 'kinguin.name', message: 'This value should not be blank.' })
    if (!body.kinguin.regionId?.trim()) errors.push({ field: 'kinguin.regionId', message: 'This value should not be blank.' })
    if (!body.kinguin.deliveryType) errors.push({ field: 'kinguin.deliveryType', message: 'This value should not be blank.' })
    if (!Array.isArray(body.kinguin.platforms) || body.kinguin.platforms.length === 0) {
      errors.push({ field: 'kinguin.platforms', message: 'Select at least one platform.' })
    }
    if (!Array.isArray(body.kinguin.languages) || body.kinguin.languages.length === 0) {
      errors.push({ field: 'kinguin.languages', message: 'Select at least one language.' })
    }
  }
  return errors
}

export function createProductRequestsStore(config: { autoAdvanceMs?: number } = {}) {
  const autoAdvanceMs = config.autoAdvanceMs ?? 3500
  const options = loadJson<{ eneba: EnebaFormOptions; g2a: G2aFormOptions; kinguin: KinguinFormOptions }>('product-request-options.json')
  const requests: ProductRequest[] = loadJson<ProductRequest[]>('product-requests.json')
  const queuedTimers = new Map<number, number>()
  let nextRequestId = Math.max(400, ...requests.map((r) => r.id)) + 1
  let nextSubmissionId = Math.max(1000, ...requests.flatMap((r) => r.submissions.map((s) => s.id))) + 1

  function maybeAdvance(request: ProductRequest): ProductRequest {
    const queuedAt = queuedTimers.get(request.id)
    if (!queuedAt || Date.now() - queuedAt < autoAdvanceMs) return request

    const updatedAt = nowIso()
    let changed = false
    for (const sub of request.submissions) {
      if (sub.status !== 'Queued') continue
      changed = true
      const name = String(sub.name ?? request.product?.name ?? '').toLowerCase()
      if (name.includes('fail')) {
        sub.status = 'Failed'
        sub.failureMessage = `${sub.platform} rejected product creation in fixture simulation.`
        sub.updatedAt = updatedAt
      } else {
        sub.status = 'Sent'
        sub.requestId = `${sub.platform.toLowerCase()}-req-${request.id}-${sub.id}`
        sub.updatedAt = updatedAt
      }
    }
    if (changed) queuedTimers.delete(request.id)
    return request
  }

  function list(query: URLSearchParams): { rows: ProductRequest[]; totalCount: number; pageCount: number; page: number; perPage: number } | { error: string } {
    const page = Number(query.get('page') ?? 0)
    const perPage = Number(query.get('per-page') ?? 20)
    if (!PER_PAGE.includes(perPage) || page < 0 || !Number.isInteger(page)) {
      return { error: 'Invalid pagination parameters.' }
    }

    const search = query.get('search')?.trim().toLowerCase() ?? ''
    const filterProductId = parseFilterProductId(query)
    const sort = query.get('sort') ?? '-createdAt'
    const desc = sort.startsWith('-')

    const filtered = requests
      .map(maybeAdvance)
      .filter((r) => {
        if (filterProductId !== null && r.product?.id !== filterProductId) return false
        if (!search) return true
        return (
          String(r.id).includes(search) ||
          (r.product?.name ?? '').toLowerCase().includes(search)
        )
      })
      .sort((a, b) => {
        const cmp = a.createdAt === b.createdAt ? a.id - b.id : a.createdAt < b.createdAt ? -1 : 1
        return desc ? -cmp : cmp
      })

    return {
      rows: filtered.slice(page * perPage, (page + 1) * perPage),
      totalCount: filtered.length,
      pageCount: Math.ceil(filtered.length / perPage),
      page,
      perPage,
    }
  }

  function create(body: CreateProductRequestPayload): { status: 202; request: ProductRequest } | { status: 404; message: string } | { status: 422; errors: FieldError[] } {
    const errors = validateCreatePayload(body)
    if (errors.length > 0) return { status: 422, errors }
    if (body.productId === 999999) return { status: 404, message: 'Product not found.' }

    const createdAt = nowIso()
    const id = nextRequestId++
    const submissions: ProductRequestSubmission[] = []
    const catalogProduct = getFixtureCatalogProduct(body.productId)

    if (body.eneba) {
      submissions.push({
        id: nextSubmissionId++,
        platform: 'Eneba',
        status: 'Queued',
        failureMessage: null,
        requestId: null,
        createdAt,
        updatedAt: createdAt,
        ...body.eneba,
      })
    }
    if (body.g2a) {
      submissions.push({
        id: nextSubmissionId++,
        platform: 'G2a',
        status: 'Queued',
        failureMessage: null,
        requestId: null,
        createdAt,
        updatedAt: createdAt,
        ...body.g2a,
      })
    }
    if (body.kinguin) {
      submissions.push({
        id: nextSubmissionId++,
        platform: 'Kinguin',
        status: 'Queued',
        failureMessage: null,
        requestId: null,
        createdAt,
        updatedAt: createdAt,
        ...body.kinguin,
      })
    }

    const request: ProductRequest = {
      id,
      product: {
        id: body.productId,
        name: catalogProduct?.name ?? body.kinguin?.name ?? body.eneba?.name ?? body.g2a?.name ?? `Product #${body.productId}`,
      },
      requestedBy: { id: 1, forename: 'Jan', surname: 'Kowalski' },
      createdAt,
      submissions,
    }
    requests.unshift(request)
    queuedTimers.set(request.id, Date.now())
    return { status: 202, request }
  }

  function get(id: number): ProductRequest | null {
    const found = requests.find((r) => r.id === id)
    return found ? maybeAdvance(found) : null
  }

  function getSteamProduct(steamAppId: string): KinguinSteamProduct | null {
    if (steamAppId === '0000' || steamAppId === '999999') return null
    if (STEAM_PRODUCTS[steamAppId]) return STEAM_PRODUCTS[steamAppId]
    return {
      name: `Steam App #${steamAppId} (PC)`,
      description: `Imported Steam store description for app ${steamAppId}.`,
      heroImage: `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${steamAppId}/header.jpg`,
      screenshots: [
        `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${steamAppId}/ss_1.jpg`,
        `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${steamAppId}/ss_2.jpg`,
      ],
      languages: ['English', 'Polish', 'German'],
      releaseDate: '2025-10-15',
      pegi: 16,
      usk: 16,
    }
  }

  async function handle(req: IncomingMessage, url: URL, res: ServerResponse, helpers: Helpers): Promise<void> {
    const method = req.method ?? 'GET'
    const path = url.pathname

    const sim403 = req.headers['x-simulate-403'] ?? url.searchParams.get('simulate403')
    if (sim403 === 'list' && method === 'GET' && path.startsWith('/v2.0/product-requests')) {
      return helpers.error(res, 403, 'Missing the ProductRequests:list permission.')
    }
    if (sim403 === 'manage' && ((method === 'POST' && path === '/v2.0/product-requests') || path.startsWith('/v2.0/kinguin/steam-products/'))) {
      return helpers.error(res, 403, 'Missing the ProductRequests:manage permission.')
    }

    if (method === 'GET' && path === '/v2.0/eneba/product-request-options') {
      if (url.searchParams.get('simulate') === '503' || req.headers['x-simulate-503'] === 'eneba') {
        return helpers.error(res, 503, 'Eneba did not return the region and DRM lists.')
      }
      return helpers.send(res, 200, options.eneba)
    }

    if (method === 'GET' && path === '/v2.0/g2a/product-request-options') {
      if (url.searchParams.get('simulate') === '503' || req.headers['x-simulate-503'] === 'g2a') {
        return helpers.error(res, 503, 'G2A did not return the value lists.')
      }
      return helpers.send(res, 200, options.g2a)
    }

    if (method === 'GET' && path === '/v2.0/kinguin/product-request-options') {
      if (url.searchParams.get('simulate') === '503' || req.headers['x-simulate-503'] === 'kinguin') {
        return helpers.error(res, 503, 'Kinguin did not return the option lists.')
      }
      return helpers.send(res, 200, options.kinguin)
    }

    if (method === 'GET' && path.startsWith('/v2.0/kinguin/steam-products/')) {
      const steamAppId = decodeURIComponent(path.slice('/v2.0/kinguin/steam-products/'.length))
      if (!/^\d{1,10}$/.test(steamAppId)) return helpers.error(res, 404, 'Kinguin knows no Steam product with this app id.')
      if (url.searchParams.get('simulate') === '503') return helpers.error(res, 503, 'Kinguin did not return the Steam product.')
      const product = getSteamProduct(steamAppId)
      return product ? helpers.send(res, 200, product) : helpers.error(res, 404, 'Kinguin knows no Steam product with this app id.')
    }

    if (path === '/v2.0/product-requests') {
      if (method === 'GET') {
        const result = list(url.searchParams)
        if ('error' in result) return helpers.invalid(res, 'per-page', result.error)
        return helpers.send(res, 200, result.rows, {
          'X-Pagination-Total-Count': String(result.totalCount),
          'X-Pagination-Page-Count': String(result.pageCount),
          'X-Pagination-Current-Page': String(result.page + 1),
          'X-Pagination-Per-Page': String(result.perPage),
        })
      }
      if (method === 'POST') {
        const body = (await helpers.readBody(req)) as CreateProductRequestPayload
        const created = create(body)
        if (created.status === 422) return helpers.send(res, 422, created.errors)
        if (created.status === 404) return helpers.error(res, 404, created.message)
        return helpers.send(res, 202, created.request)
      }
      return helpers.error(res, 405, 'Method not allowed.')
    }

    const detailMatch = path.match(/^\/v2\.0\/product-requests\/(\d+)$/)
    if (detailMatch && method === 'GET') {
      const row = get(Number(detailMatch[1]))
      return row ? helpers.send(res, 200, row) : helpers.error(res, 404, 'Product request not found.')
    }

    return helpers.error(res, 404, 'No route found.')
  }

  return { options, list, create, get, getSteamProduct, handle }
}
