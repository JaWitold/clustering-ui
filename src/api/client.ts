import type {
  Cluster,
  ClusteringRun,
  ClusterAssignment,
  ClusterMembership,
  AuctionSegment,
  FeatureVectorRow,
  VectorVersion,
  SegmentDailyMembershipTotals,
  SegmentMembershipTotals,
  SegmentStrategy,
  AssignmentChange,
  AssignmentDrift,
  SegmentTransition,
  AuctionDynamics,
} from '../types/clustering'

const DEFAULT_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? 'http://localhost:2080/v2.0'
const DEFAULT_V1_BASE_URL =
  import.meta.env.VITE_V1_API_BASE_URL ?? (DEFAULT_BASE_URL.startsWith('/') ? '/v1.0' : 'http://localhost/v1.0')
const IS_DEV = import.meta.env.DEV

export interface ApiConfig {
  baseUrl: string
  v1BaseUrl: string
  token: string
  /** Dev only: graph credentials for Get token and auto-renew. */
  signinEmail: string
  signinPassword: string
  autoRenew: boolean
}

export function getStoredConfig(): ApiConfig {
  return {
    baseUrl: localStorage.getItem('clustering_api_base_url') || DEFAULT_BASE_URL,
    v1BaseUrl: localStorage.getItem('clustering_v1_api_base_url') || DEFAULT_V1_BASE_URL,
    token: localStorage.getItem('clustering_jwt_token') || '',
    signinEmail: localStorage.getItem('clustering_signin_email') || 'test@test.test',
    signinPassword: localStorage.getItem('clustering_signin_password') || 'password',
    autoRenew: localStorage.getItem('clustering_auto_renew') === '1',
  }
}

export function saveStoredConfig(config: ApiConfig): void {
  localStorage.setItem('clustering_api_base_url', config.baseUrl.trim().replace(/\/+$/, ''))
  localStorage.setItem('clustering_v1_api_base_url', config.v1BaseUrl.trim().replace(/\/+$/, ''))
  localStorage.setItem('clustering_jwt_token', config.token.trim())
  // The password stays out of production builds' storage; Developer tools are dev only.
  if (!IS_DEV) return
  localStorage.setItem('clustering_signin_email', config.signinEmail.trim())
  localStorage.setItem('clustering_signin_password', config.signinPassword)
  localStorage.setItem('clustering_auto_renew', config.autoRenew ? '1' : '0')
}

export class ApiError extends Error {
  public status: number
  public data: any

  constructor(status: number, data: any, message?: string) {
    super(
      message ||
        data?.message ||
        (Array.isArray(data) && data[0]?.message) ||
        `API Error ${status}`,
    )
    this.name = 'ApiError'
    this.status = status
    this.data = data
  }
}

async function fetchWithBase<T>(
  baseUrl: string,
  token: string,
  endpoint: string,
  options: RequestInit & { params?: Record<string, any> } = {},
): Promise<{ data: T; headers: Headers; status: number }> {
  const cleanBase = baseUrl.trim().replace(/\/+$/, '')
  const cleanEndpoint = endpoint.startsWith('/') ? endpoint : `/${endpoint}`

  let url = `${cleanBase}${cleanEndpoint}`

  if (options.params) {
    const searchParams = new URLSearchParams()
    for (const [key, val] of Object.entries(options.params)) {
      if (val !== undefined && val !== null && val !== '') {
        if (typeof val === 'object') {
          searchParams.append(key, JSON.stringify(val))
        } else {
          searchParams.append(key, String(val))
        }
      }
    }
    const qs = searchParams.toString()
    if (qs) {
      url += (url.includes('?') ? '&' : '?') + qs
    }
  }

  const headers = new Headers(options.headers || {})
  headers.set('Accept', 'application/json')
  if (token) {
    headers.set('Authorization', `Bearer ${token}`)
  }
  if (options.body && typeof options.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }

  const response = await fetch(url, {
    ...options,
    headers,
  })

  let responseData: any = null
  const contentType = response.headers.get('content-type')
  if (contentType && contentType.includes('application/json')) {
    try {
      responseData = await response.json()
    } catch {
      responseData = null
    }
  } else {
    const text = await response.text()
    if (text) {
      try {
        responseData = JSON.parse(text)
      } catch {
        responseData = text
      }
    }
  }

  if (!response.ok) {
    throw new ApiError(response.status, responseData)
  }

  return {
    data: responseData as T,
    headers: response.headers,
    status: response.status,
  }
}

// shortcut: graph answers POST /auth/signin without CORS headers, so sign-in goes through the Vite dev proxy
// (target V1_API_TARGET, default http://localhost); call graph directly once it sends CORS headers there.
export const SIGNIN_URL = '/auth/signin'

/** Graph `POST /auth/signin` → the new JWT. Errors are worded for the Settings modal. */
export async function signIn(email: string, password: string): Promise<string> {
  const url = SIGNIN_URL
  let response: Response
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ email: email.trim(), password }),
    })
  } catch {
    throw new Error(`Can't reach ${url}. Is the dev server running with graph on V1_API_TARGET?`)
  }
  if (response.status === 401) throw new Error('Email or password rejected by graph.')
  if (!response.ok) throw new Error(`Sign-in failed at ${url} (HTTP ${response.status}).`)
  const jwt = (await response.json().catch(() => null))?.jwt
  if (typeof jwt !== 'string' || !jwt) throw new Error('Signed in, but no token was returned.')
  return jwt
}

// One sign-in shared by every request that hits 401 at the same time.
let renewing: Promise<string> | null = null

/** Dev with auto-renew on: a 401 signs in once, stores the new token and retries the request once. */
async function authedFetch<T>(
  base: (config: ApiConfig) => string,
  endpoint: string,
  options: RequestInit & { params?: Record<string, any> },
): Promise<{ data: T; headers: Headers; status: number }> {
  const config = getStoredConfig()
  try {
    return await fetchWithBase<T>(base(config), config.token, endpoint, options)
  } catch (err) {
    if (!(err instanceof ApiError && err.status === 401) || !IS_DEV || !config.autoRenew) throw err
    let token = localStorage.getItem('clustering_jwt_token') || ''
    if (token === config.token) {
      try {
        renewing ??= signIn(config.signinEmail, config.signinPassword).finally(() => (renewing = null))
        token = await renewing
      } catch (renewErr) {
        throw new ApiError(err.status, err.data, `${err.message} · Auto-renew failed: ${(renewErr as Error).message}`)
      }
      localStorage.setItem('clustering_jwt_token', token)
    }
    return fetchWithBase<T>(base(config), token, endpoint, options)
  }
}

export async function apiFetch<T>(
  endpoint: string,
  options: RequestInit & { params?: Record<string, any> } = {},
): Promise<{ data: T; headers: Headers; status: number }> {
  return authedFetch<T>((config) => config.baseUrl, endpoint, options)
}

export async function v1ApiFetch<T>(
  endpoint: string,
  options: RequestInit & { params?: Record<string, any> } = {},
): Promise<{ data: T; headers: Headers; status: number }> {
  return authedFetch<T>((config) => config.v1BaseUrl, endpoint, options)
}

// ---------------- API Methods ----------------

export const api = {
  // Clusters
  async listClusters(params?: {
    marking?: string
    sort?: string
    search?: string
    page?: number
    'per-page'?: number
  }): Promise<Cluster[]> {
    const filterObj: Record<string, any> = {}
    if (params?.marking) {
      filterObj.marking = params.marking
    }
    const queryParams: Record<string, any> = {}
    if (Object.keys(filterObj).length > 0) {
      queryParams.filter = filterObj
    }
    if (params?.sort) queryParams.sort = params.sort
    if (params?.search) queryParams.search = params.search
    if (params?.page) queryParams.page = params.page
    if (params?.['per-page']) queryParams['per-page'] = params['per-page']

    const res = await apiFetch<Cluster[]>('/price-engine/clustering/clusters', {
      params: queryParams,
    })
    return res.data
  },

  async getCluster(id: number): Promise<Cluster> {
    const res = await apiFetch<Cluster>(`/price-engine/clustering/clusters/${id}`)
    return res.data
  },

  async trainClusters(dto: {
    day?: string
    minSegments?: number
    maxSegments?: number
    iterations?: number
    restarts?: number
  }): Promise<void> {
    await apiFetch('/price-engine/clustering/clusters', {
      method: 'POST',
      body: JSON.stringify(dto),
    })
  },

  async transitionCluster(id: number, transition: 'Promote' | 'Retire'): Promise<Cluster> {
    const res = await apiFetch<Cluster>(`/price-engine/clustering/clusters/${id}/transitions`, {
      method: 'POST',
      body: JSON.stringify({ transition }),
    })
    return res.data
  },

  // Pipeline Triggers
  async measureMarketDays(dto: { from: string; to: string }): Promise<void> {
    await apiFetch('/price-engine/clustering/market-days', {
      method: 'POST',
      body: JSON.stringify(dto),
    })
  },

  async vectorizeAuctionFeatures(dto: { day: string }): Promise<void> {
    await apiFetch('/price-engine/clustering/feature-vectors', {
      method: 'POST',
      body: JSON.stringify(dto),
    })
  },

  /** Queues the daily segment assignment of the promoted cluster for a finished day (202, deduplicated per day). */
  async assignAuctionSegments(dto: { day: string }): Promise<void> {
    await apiFetch('/price-engine/clustering/segment-assignments', {
      method: 'POST',
      body: JSON.stringify(dto),
    })
  },

  /** Queues the weekly centroid update of the promoted cluster for the window ending on the day (202, deduplicated per day). */
  async updateClusterCentroids(dto: { day: string }): Promise<void> {
    await apiFetch('/price-engine/clustering/centroid-updates', {
      method: 'POST',
      body: JSON.stringify(dto),
    })
  },

  // Runs
  async listRuns(params?: {
    type?: string
    marking?: string
    cluster?: number
    dayFrom?: string
    dayTo?: string
    sort?: string
    page?: number
    'per-page'?: number
  }): Promise<{ runs: ClusteringRun[]; totalCount?: number }> {
    const filterObj: Record<string, any> = {}
    if (params?.type) filterObj.type = params.type
    if (params?.marking) filterObj.marking = params.marking
    if (params?.cluster) filterObj.cluster = params.cluster
    if (params?.dayFrom) filterObj.dayFrom = params.dayFrom
    if (params?.dayTo) filterObj.dayTo = params.dayTo

    const queryParams: Record<string, any> = {}
    if (Object.keys(filterObj).length > 0) queryParams.filter = filterObj
    if (params?.sort) queryParams.sort = params.sort
    if (params?.page) queryParams.page = params.page
    if (params?.['per-page']) queryParams['per-page'] = params['per-page']

    const res = await apiFetch<ClusteringRun[]>('/price-engine/clustering/runs', {
      params: queryParams,
    })
    const totalCount = res.headers.get('X-Pagination-Total-Count')
      ? parseInt(res.headers.get('X-Pagination-Total-Count')!, 10)
      : undefined

    return { runs: res.data, totalCount }
  },

  async getRun(id: number): Promise<ClusteringRun> {
    const res = await apiFetch<ClusteringRun>(`/price-engine/clustering/runs/${id}`)
    return res.data
  },

  // Assignments
  async listAssignments(params?: {
    segment?: number
    marking?: string
    cluster?: number
    offerId?: string
    run?: number
    /** Matches offer id, product id or product name. */
    search?: string
    sort?: string
    page?: number
    'per-page'?: number
  }): Promise<{ assignments: ClusterAssignment[]; totalCount?: number; totalPages?: number }> {
    const filterObj: Record<string, any> = {}
    if (params?.segment) filterObj.segment = params.segment
    if (params?.marking) filterObj.marking = params.marking
    if (params?.cluster) filterObj.cluster = params.cluster
    if (params?.offerId) filterObj.offerId = params.offerId
    if (params?.run) filterObj.run = params.run

    const queryParams: Record<string, any> = {}
    if (Object.keys(filterObj).length > 0) queryParams.filter = filterObj
    if (params?.search) queryParams.search = params.search
    if (params?.sort) queryParams.sort = params.sort
    if (params?.page) queryParams.page = params.page
    if (params?.['per-page']) queryParams['per-page'] = params['per-page']

    const res = await apiFetch<ClusterAssignment[]>('/price-engine/clustering/assignments', {
      params: queryParams,
    })
    const totalCount = res.headers.get('X-Pagination-Total-Count')
      ? parseInt(res.headers.get('X-Pagination-Total-Count')!, 10)
      : undefined
    const totalPages = res.headers.get('X-Pagination-Page-Count')
      ? parseInt(res.headers.get('X-Pagination-Page-Count')!, 10)
      : undefined

    return { assignments: res.data, totalCount, totalPages }
  },

  // Memberships (training-day grouping of a cluster with 14-day sales stats)
  /** sort: distance | -profit | -revenue | -unitsSold | -priceChanges; search matches product name, offer id, product id. */
  async listMemberships(params: {
    cluster: number
    segment?: number
    search?: string
    sort?: string
    page?: number
    'per-page'?: number
  }): Promise<{ memberships: ClusterMembership[]; totalCount?: number; totalPages?: number }> {
    const filter: Record<string, any> = { cluster: params.cluster }
    if (params.segment) filter.segment = params.segment
    const res = await apiFetch<ClusterMembership[]>('/price-engine/clustering/memberships', {
      params: { filter, search: params.search, sort: params.sort, page: params.page, 'per-page': params['per-page'] },
    })
    const totalCount = res.headers.get('X-Pagination-Total-Count')
    const totalPages = res.headers.get('X-Pagination-Page-Count')
    return {
      memberships: res.data,
      totalCount: totalCount ? parseInt(totalCount, 10) : undefined,
      totalPages: totalPages ? parseInt(totalPages, 10) : undefined,
    }
  },

  async getMembershipTotals(clusterId: number): Promise<SegmentMembershipTotals[]> {
    const res = await apiFetch<SegmentMembershipTotals[]>(`/price-engine/clustering/clusters/${clusterId}/membership-totals`)
    return res.data
  },

  /** Per segment, one zero-filled entry per day of from–to (default: yesterday − feature window days … yesterday). */
  async getMembershipDailyTotals(clusterId: number, range: { from?: string; to?: string } = {}): Promise<SegmentDailyMembershipTotals[]> {
    const res = await apiFetch<SegmentDailyMembershipTotals[]>(`/price-engine/clustering/clusters/${clusterId}/membership-daily-totals`, {
      params: { from: range.from, to: range.to },
    })
    return res.data
  },

  /** Queues recording the cluster's memberships (202, deduplicated per cluster). */
  async recordMemberships(clusterId: number): Promise<void> {
    await apiFetch('/price-engine/clustering/memberships', {
      method: 'POST',
      body: JSON.stringify({ cluster: clusterId }),
    })
  },

  // Vector versions (feature-set versions of the auction vector; the promoted one feeds the daily pipeline)
  async listVectorVersions(): Promise<VectorVersion[]> {
    const res = await apiFetch<VectorVersion[]>('/price-engine/clustering/vector-versions', { params: { 'per-page': 100 } })
    return res.data
  },

  async transitionVectorVersion(name: string, transition: 'Promote' | 'Retire'): Promise<VectorVersion> {
    const res = await apiFetch<VectorVersion>(`/price-engine/clustering/vector-versions/${encodeURIComponent(name)}/transitions`, {
      method: 'POST',
      body: JSON.stringify({ transition }),
    })
    return res.data
  },

  /** Vectors of one day; search matches offer id, product id, product name; sort: offerId | productId | productName | distance | segment, "-" for descending. */
  async listVectors(
    name: string,
    params: { day: string; search?: string; sort?: string; page?: number; 'per-page'?: number },
  ): Promise<{ vectors: FeatureVectorRow[]; totalCount?: number; totalPages?: number }> {
    const res = await apiFetch<FeatureVectorRow[]>(`/price-engine/clustering/vector-versions/${encodeURIComponent(name)}/vectors`, { params })
    const totalCount = res.headers.get('X-Pagination-Total-Count')
    const totalPages = res.headers.get('X-Pagination-Page-Count')
    return {
      vectors: res.data,
      totalCount: totalCount ? parseInt(totalCount, 10) : undefined,
      totalPages: totalPages ? parseInt(totalPages, 10) : undefined,
    }
  },

  /** One offer's vectors over a day range, oldest first. */
  async offerVectors(name: string, offerId: string, params: { from: string; to: string }): Promise<FeatureVectorRow[]> {
    const res = await apiFetch<FeatureVectorRow[]>(
      `/price-engine/clustering/vector-versions/${encodeURIComponent(name)}/offers/${encodeURIComponent(offerId)}/vectors`,
      { params },
    )
    return res.data
  },

  // Segments
  /** One page of segments (API caps per-page at 100; sort: id | name | createdAt, "-" for descending). */
  async listSegments(params?: {
    search?: string
    sort?: string
    page?: number
    'per-page'?: number
  }): Promise<{ segments: AuctionSegment[]; totalCount?: number; totalPages?: number }> {
    const queryParams: Record<string, any> = {}
    if (params?.search) queryParams.search = params.search
    if (params?.sort) queryParams.sort = params.sort
    if (params?.page) queryParams.page = params.page
    if (params?.['per-page']) queryParams['per-page'] = params['per-page']
    const res = await apiFetch<AuctionSegment[]>('/price-engine/clustering/segments', { params: queryParams })
    const totalCount = res.headers.get('X-Pagination-Total-Count')
      ? parseInt(res.headers.get('X-Pagination-Total-Count')!, 10)
      : undefined
    const totalPages = res.headers.get('X-Pagination-Page-Count')
      ? parseInt(res.headers.get('X-Pagination-Page-Count')!, 10)
      : undefined
    return { segments: res.data, totalCount, totalPages }
  },

  /** Every segment, fetched page by page (for dropdowns). */
  async listAllSegments(): Promise<AuctionSegment[]> {
    const all: AuctionSegment[] = []
    for (let page = 0; page < 100; page++) {
      const res = await this.listSegments({ page, 'per-page': 100, sort: 'id' })
      all.push(...res.segments)
      if (res.totalPages !== undefined ? page + 1 >= res.totalPages : res.segments.length < 100) break
    }
    return all
  },

  async getSegment(id: number): Promise<AuctionSegment> {
    const res = await apiFetch<AuctionSegment>(`/price-engine/clustering/segments/${id}`)
    return res.data
  },

  async updateSegment(id: number, name: string): Promise<AuctionSegment> {
    const res = await apiFetch<AuctionSegment>(`/price-engine/clustering/segments/${id}`, {
      method: 'PUT',
      body: JSON.stringify({ name }),
    })
    return res.data
  },

  // Segment Strategies
  async listSegmentStrategies(): Promise<SegmentStrategy[]> {
    // shortcut: first 100 mappings only, page through once segments exceed 100
    const res = await apiFetch<SegmentStrategy[]>('/price-engine/clustering/segment-strategies', {
      params: { 'per-page': 100 },
    })
    return res.data
  },

  async createSegmentStrategy(dto: {
    segment: number
    cutStrategy: string
    hikeStrategy: string
    lastFreeChangeCutStrategy: string
    lastFreeChangeHikeStrategy: string
    enabled?: boolean
    note?: string
  }): Promise<SegmentStrategy> {
    const res = await apiFetch<SegmentStrategy>('/price-engine/clustering/segment-strategies', {
      method: 'POST',
      body: JSON.stringify(dto),
    })
    return res.data
  },

  async updateSegmentStrategy(
    id: number,
    dto: {
      cutStrategy: string
      hikeStrategy: string
      lastFreeChangeCutStrategy: string
      lastFreeChangeHikeStrategy: string
      enabled?: boolean
      note?: string
      /** PUT replaces the mapping: leaving the pinned program out unpins it. */
      strategyProgram?: number
    },
  ): Promise<SegmentStrategy> {
    const res = await apiFetch<SegmentStrategy>(`/price-engine/clustering/segment-strategies/${id}`, {
      method: 'PUT',
      body: JSON.stringify(dto),
    })
    return res.data
  },

  async deleteSegmentStrategy(id: number): Promise<void> {
    await apiFetch(`/price-engine/clustering/segment-strategies/${id}`, {
      method: 'DELETE',
    })
  },

  // Segment history, drift and forecast
  /** History rows, newest day first by default; type takes one case name or several. */
  async listAssignmentChanges(params?: {
    offerId?: string
    /** Several auctions at once (takes precedence over offerId). */
    offerIds?: string[]
    type?: string | string[]
    fromSegment?: number
    toSegment?: number
    dayFrom?: string
    dayTo?: string
    search?: string
    sort?: string
    page?: number
    'per-page'?: number
  }): Promise<{ changes: AssignmentChange[]; totalCount?: number; totalPages?: number }> {
    const filter: Record<string, any> = {}
    if (params?.offerIds && params.offerIds.length > 0) filter.offerId = { in: params.offerIds }
    else if (params?.offerId) filter.offerId = params.offerId
    if (params?.type && params.type.length > 0) filter.type = Array.isArray(params.type) ? { in: params.type } : params.type
    if (params?.fromSegment) filter.fromSegment = params.fromSegment
    if (params?.toSegment) filter.toSegment = params.toSegment
    if (params?.dayFrom) filter.dayFrom = { gte: params.dayFrom }
    if (params?.dayTo) filter.dayTo = { lte: params.dayTo }
    const res = await apiFetch<AssignmentChange[]>('/price-engine/clustering/assignment-changes', {
      params: {
        filter: Object.keys(filter).length > 0 ? filter : undefined,
        search: params?.search,
        sort: params?.sort,
        page: params?.page,
        'per-page': params?.['per-page'],
      },
    })
    return { changes: res.data, ...pagination(res.headers) }
  },

  /** Auctions that changed in the period, most cycles first (needs Clustering:report). */
  async listAssignmentDrifts(params: { from: string; to: string; page?: number; 'per-page'?: number }): Promise<{ drifts: AssignmentDrift[]; totalCount?: number; totalPages?: number }> {
    const res = await apiFetch<AssignmentDrift[]>('/price-engine/clustering/assignment-drifts', { params })
    return { drifts: res.data, ...pagination(res.headers) }
  },

  /** Moves per (from segment, to segment) pair in the period, most moves first (needs Clustering:report). */
  async listSegmentTransitions(params: { from: string; to: string }): Promise<SegmentTransition[]> {
    const res = await apiFetch<SegmentTransition[]>('/price-engine/clustering/segment-transitions', { params })
    return res.data
  },

  /** Dynamics of a day; sort: daysToSwitch | switchMargin | switchMarginVelocity | speed | offerId | productName, "-" for descending, missing values last. */
  async listAuctionDynamics(params: {
    day: string
    sort?: string
    search?: string
    segment?: number
    page?: number
    'per-page'?: number
  }): Promise<{ dynamics: AuctionDynamics[]; totalCount?: number; totalPages?: number }> {
    const res = await apiFetch<AuctionDynamics[]>('/price-engine/clustering/auction-dynamics', { params })
    return { dynamics: res.data, ...pagination(res.headers) }
  },

  /** One auction's dynamics over a day range, oldest first (at most 100 days). */
  async offerAuctionDynamics(offerId: string, params: { from: string; to: string }): Promise<AuctionDynamics[]> {
    const res = await apiFetch<AuctionDynamics[]>(`/price-engine/clustering/auction-dynamics/${encodeURIComponent(offerId)}`, { params })
    return res.data
  },
}

function pagination(headers: Headers): { totalCount?: number; totalPages?: number } {
  const totalCount = headers.get('X-Pagination-Total-Count')
  const totalPages = headers.get('X-Pagination-Page-Count')
  return {
    totalCount: totalCount ? parseInt(totalCount, 10) : undefined,
    totalPages: totalPages ? parseInt(totalPages, 10) : undefined,
  }
}
