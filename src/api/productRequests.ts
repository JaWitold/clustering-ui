import { apiFetch } from './client'
import type {
  CreateProductRequestPayload,
  EnebaFormOptions,
  G2aFormOptions,
  KinguinFormOptions,
  KinguinSteamProduct,
  MarketplaceId,
  MarketplaceOptionsMap,
  ProductRequest,
} from '../types/productRequests'

const optionsCache: Partial<MarketplaceOptionsMap> = {}

export function clearProductRequestOptionsCache(): void {
  delete optionsCache.eneba
  delete optionsCache.g2a
  delete optionsCache.kinguin
}

export const productRequestsApi = {
  async list(params: {
    search?: string
    productId?: number
    sort?: string
    page?: number
    perPage?: number
  } = {}): Promise<{ requests: ProductRequest[]; totalCount?: number; totalPages?: number }> {
    const filter: Record<string, unknown> = {}
    if (params.productId !== undefined && Number.isFinite(params.productId)) {
      filter.productId = params.productId
    }
    const res = await apiFetch<ProductRequest[]>('/product-requests', {
      params: {
        search: params.search?.trim() || undefined,
        filter: Object.keys(filter).length > 0 ? filter : undefined,
        sort: params.sort || '-createdAt',
        page: params.page ?? 0,
        'per-page': params.perPage ?? 20,
      },
    })
    const totalCount = res.headers.get('X-Pagination-Total-Count')
    const totalPages = res.headers.get('X-Pagination-Page-Count')
    return {
      requests: res.data,
      totalCount: totalCount ? parseInt(totalCount, 10) : undefined,
      totalPages: totalPages ? parseInt(totalPages, 10) : undefined,
    }
  },

  async get(id: number): Promise<ProductRequest> {
    return (await apiFetch<ProductRequest>(`/product-requests/${id}`)).data
  },

  async create(payload: CreateProductRequestPayload): Promise<ProductRequest> {
    return (
      await apiFetch<ProductRequest>('/product-requests', {
        method: 'POST',
        body: JSON.stringify(payload),
      })
    ).data
  },

  async getOptions<M extends MarketplaceId>(
    marketplace: M,
    options: { forceRefresh?: boolean } = {},
  ): Promise<MarketplaceOptionsMap[M]> {
    if (!options.forceRefresh && optionsCache[marketplace]) {
      return optionsCache[marketplace] as MarketplaceOptionsMap[M]
    }
    const endpoint =
      marketplace === 'eneba'
        ? '/eneba/product-request-options'
        : marketplace === 'g2a'
          ? '/g2a/product-request-options'
          : '/kinguin/product-request-options'

    const data = (await apiFetch<EnebaFormOptions | G2aFormOptions | KinguinFormOptions>(endpoint)).data
    optionsCache[marketplace] = data as MarketplaceOptionsMap[M]
    return data as MarketplaceOptionsMap[M]
  },

  /** Explicit user-triggered prefill only; each server call copies Steam images onto Kinguin's CDN. */
  async fetchKinguinSteamProduct(steamAppId: string): Promise<KinguinSteamProduct> {
    return (await apiFetch<KinguinSteamProduct>(`/kinguin/steam-products/${encodeURIComponent(steamAppId.trim())}`)).data
  },
}
