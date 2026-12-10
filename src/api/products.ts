import { ApiError, apiFetch, v1ApiFetch } from './client'
import type { ClusterAssignment } from '../types/clustering'
import type { PlatformSearchType } from '../types/productRequests'

export type { PlatformSearchType }

export interface MainPanelProduct {
  id: number
  name: string
  label?: string | null
  releaseDate?: string | null
  platformsId?: number | null
  regionsId?: number | null
  isPreorder?: boolean
  isDlc?: boolean
  steamAppId?: string | null
}

export interface CatalogProductOption {
  id: number
  name: string
  releaseDate?: string | null
  isPreorder?: boolean
  isDlc?: boolean
  platformsId?: number | null
  regionsId?: number | null
  steamAppId?: string | null
}

export interface PlatformProductHit {
  id: string | number
  name: string
  type: PlatformSearchType | string
}

function normalizeMainPanelProduct(p: MainPanelProduct): CatalogProductOption {
  return {
    id: Number(p.id),
    name: p.name,
    releaseDate: p.releaseDate ?? null,
    isPreorder: Boolean(p.isPreorder),
    isDlc: Boolean(p.isDlc),
    platformsId: p.platformsId ?? null,
    regionsId: p.regionsId ?? null,
    steamAppId: p.steamAppId ?? null,
  }
}

function fromAssignments(rows: ClusterAssignment[]): CatalogProductOption[] {
  const seen = new Map<number, CatalogProductOption>()
  for (const row of rows) {
    const pid = Number(row.productId)
    if (!Number.isInteger(pid) || pid <= 0 || seen.has(pid)) continue
    seen.set(pid, {
      id: pid,
      name: row.productName || `Product #${pid}`,
      steamAppId: null,
    })
  }
  return [...seen.values()]
}

/** Searches Main Panel products (`GET /v1.0/products?search=`), falling back to v2 assignments if /v1.0 is absent. */
export async function searchCatalogProducts(query: string, signal?: AbortSignal): Promise<CatalogProductOption[]> {
  const q = query.trim()
  try {
    const res = await v1ApiFetch<MainPanelProduct[]>('/products', {
      params: { search: q || undefined },
      signal,
    })
    return Array.isArray(res.data) ? res.data.map(normalizeMainPanelProduct) : []
  } catch (caught) {
    if (caught instanceof DOMException && caught.name === 'AbortError') throw caught
    if (caught instanceof ApiError && caught.status === 404) {
      const res = await apiFetch<ClusterAssignment[]>('/price-engine/clustering/assignments', {
        params: { search: q || undefined, 'per-page': 20 },
        signal,
      })
      return fromAssignments(res.data)
    }
    throw caught
  }
}

export async function getCatalogProduct(id: number, signal?: AbortSignal): Promise<CatalogProductOption | null> {
  if (!Number.isInteger(id) || id <= 0) return null
  try {
    const res = await v1ApiFetch<MainPanelProduct>(`/products/${id}`, { signal })
    return res.data ? normalizeMainPanelProduct(res.data) : null
  } catch (caught) {
    if (caught instanceof DOMException && caught.name === 'AbortError') throw caught
    if (caught instanceof ApiError && caught.status === 404) {
      try {
        // assignments take no productId filter: search covers product ids (as substrings), keep the exact match
        // shortcut: only the first 100 hits are checked, enough unless 100 other auctions contain these digits first
        const res = await apiFetch<ClusterAssignment[]>('/price-engine/clustering/assignments', {
          params: { search: String(id), 'per-page': 100 },
          signal,
        })
        return fromAssignments(res.data.filter((row) => Number(row.productId) === id))[0] ?? null
      } catch {
        return null
      }
    }
    throw caught
  }
}

/** Searches all four marketplaces (`GET /v1.0/products/search-platform-products`); requires >= 3 characters. */
export async function searchPlatformProducts(
  query: string,
  options: { platform?: PlatformSearchType; signal?: AbortSignal } = {},
): Promise<PlatformProductHit[]> {
  const q = query.trim()
  if (q.length < 3) return []
  const res = await v1ApiFetch<PlatformProductHit[]>('/products/search-platform-products', {
    params: {
      search: q,
      platform: options.platform,
    },
    signal: options.signal,
  })
  return Array.isArray(res.data) ? res.data : []
}

/** Searches a single marketplace's product table (`GET /v1.0/{eneba,g2a,kinguin,k4g}-products`). */
export async function searchMarketplaceProducts(
  platform: PlatformSearchType,
  query: string,
  options: { useNameFilter?: boolean; signal?: AbortSignal } = {},
): Promise<{ id: string | number; name: string }[]> {
  const q = query.trim()
  const endpoint = `/${platform}-products`
  const params = options.useNameFilter && q ? { filter: { name: q } } : { search: q || undefined }
  const res = await v1ApiFetch<{ id: string | number; name: string }[]>(endpoint, {
    params,
    signal: options.signal,
  })
  return Array.isArray(res.data) ? res.data : []
}
