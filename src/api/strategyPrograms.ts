// graph-v2 strategy programs API (price-engine/strategy-programs*, strategy-language/*, strategy-program-diagnostics, the paid-changes switch).
// Served by fixtures/strategyPrograms.ts in `dev:fixtures` mode.
import { apiFetch, v1ApiFetch } from './client'
import type { Program } from '../strategyLanguage/ast'
import type { DiagnosticLogEntry, LanguageVersion, OfferSegment, ProgramCard, ProgramCopyReport, ProgramEvaluation, StrategyProgram, Validation } from '../strategyLanguage/programs'
import type { Strategy, SystemFunction } from '../strategyLanguage/catalog'
import type { SegmentStrategy } from '../types/clustering'

export type * from '../strategyLanguage/programs'

const BASE = '/price-engine'
/** The engine's emergency stop for paid price changes (config parameter). */
export const PAID_CHANGES_SLUG = 'price_engine.over_budget_changes_enabled'
/** Program id that decides segments without a pinned program. */
export const DEFAULT_PROGRAM_SLUG = 'price_engine.default_strategy_program'

/** One program body: canonical text or a tree, never both. */
export type ProgramBody = { source: string } | { ast: Program }

export type ProgramFilter = { search?: string; languageVersion?: number; fixRequired?: boolean; paidChangesAllowed?: boolean; usesDeprecatedFunction?: boolean }

export type DiagnosticFilter = { program?: number; severity?: string; category?: string; code?: string; createdAtFrom?: string; createdAtTo?: string; search?: string }

export type Page<T> = { rows: T[]; totalCount: number; pageCount: number }

/** Graph v1 `eneba_offers` row, expanded with its product and seller. Price in euros. */
export type GraphOffer = { id: number; price: number | null; enebaProducts?: { name: string; uuid: string } | null; enebaSellers?: { name: string } | null }

/** `/settings/config` row with its catalog metadata; `type` is `Integer`, `Float`, `Boolean`, `Text` or `Json`. */
export type ConfigParameter = {
  id: number
  slug: string
  group?: string
  type?: string
  value: unknown
  default?: unknown
  min?: number | null
  max?: number | null
  name?: string | null
  description?: string | null
  note: string | null
}

const pageOf = <T>(res: { data: T[]; headers: Headers }): Page<T> => ({
  rows: res.data,
  totalCount: Number(res.headers.get('X-Pagination-Total-Count') ?? res.data.length),
  pageCount: Number(res.headers.get('X-Pagination-Page-Count') ?? 1),
})

/** Yii filter: only the set flags. Booleans stay `true`: the `usesDeprecatedFunction` filter class rejects `1`. */
export function programFilterParams({ search, ...flags }: ProgramFilter): Record<string, unknown> {
  const filter = Object.fromEntries(Object.entries(flags).filter(([, value]) => value !== undefined && value !== false))
  return { filter: Object.keys(filter).length ? filter : undefined, search: search?.trim() || undefined }
}

const post = (body: unknown) => ({ method: 'POST', body: JSON.stringify(body) })

export const programsApi = {
  /** `current` is the version the engine runs. */
  async versions(): Promise<LanguageVersion[]> {
    return (await apiFetch<LanguageVersion[]>(`${BASE}/strategy-language/versions`)).data
  },

  /** Copies every `fromVersion` program into `version` (callees first); safe to repeat. 409: another save held the lock, copies so far are kept. */
  async copyToVersion(version: number, fromVersion: number): Promise<ProgramCopyReport> {
    return (await apiFetch<ProgramCopyReport>(`${BASE}/strategy-language/versions/${version}/program-copies`, post({ fromVersion }))).data
  },

  async systemFunctions(languageVersion: number): Promise<SystemFunction[]> {
    return (await apiFetch<SystemFunction[]>(`${BASE}/strategy-language/system-functions`, { params: { filter: { languageVersion }, 'per-page': 100 } })).data
  },

  async strategies(): Promise<Strategy[]> {
    return (await apiFetch<Strategy[]>(`${BASE}/strategy-language/strategies`)).data
  },

  // shortcut: first 100 programs only, add a pager once a version holds more
  async list(filter: ProgramFilter = {}): Promise<ProgramCard[]> {
    return (await apiFetch<ProgramCard[]>(`${BASE}/strategy-programs`, { params: { ...programFilterParams(filter), sort: 'name', 'per-page': 100 } })).data
  },

  /** Without a cluster: the promoted one, from the live assignments. */
  async offerSegments(productId: string, cluster?: number, signal?: AbortSignal): Promise<OfferSegment[]> {
    return (await apiFetch<OfferSegment[]>(`${BASE}/clustering/products/${productId}/offer-segments`, { params: { cluster }, signal })).data
  },

  async get(id: number): Promise<StrategyProgram> {
    return (await apiFetch<StrategyProgram>(`${BASE}/strategy-programs/${id}`)).data
  },

  /** Saves take only a tree: text goes through `validate({ source })` first. */
  async create(body: { slug: string; name: string; description: string | null; ast: Program }): Promise<StrategyProgram> {
    return (await apiFetch<StrategyProgram>(`${BASE}/strategy-programs`, post(body))).data
  },

  async update(id: number, body: { name: string; description: string | null; ast: Program }): Promise<StrategyProgram> {
    return (await apiFetch<StrategyProgram>(`${BASE}/strategy-programs/${id}`, { method: 'PUT', body: JSON.stringify(body) })).data
  },

  /** 409 while a segment pins it or another program calls it. */
  async remove(id: number): Promise<void> {
    await apiFetch(`${BASE}/strategy-programs/${id}`, { method: 'DELETE' })
  },

  async copy(id: number, body: { slug: string; name: string }): Promise<StrategyProgram> {
    return (await apiFetch<StrategyProgram>(`${BASE}/strategy-programs/${id}/copies`, post(body))).data
  },

  /** Nothing is saved; `Check` writes the diagnostics to the log, `Live` does not. `program`: the edited program, so it may call itself. Text has its own endpoint. */
  async validate(body: ProgramBody & { program?: number | null; mode: 'Live' | 'Check' }): Promise<Validation> {
    return (await apiFetch<Validation>(`${BASE}/${'source' in body ? 'strategy-program-source-validations' : 'strategy-program-validations'}`, post(body))).data
  },

  /** What the saved program decides for a Graph offer now; nothing is saved or sent. 409: the engine does not price the offer. */
  async evaluate(program: number, offer: number): Promise<ProgramEvaluation> {
    return (await apiFetch<ProgramEvaluation>(`${BASE}/strategy-programs/${program}/evaluations`, post({ offer }))).data
  },

  /** Same for an unsaved tree. */
  async evaluateDraft(offer: number, body: { ast: Program }): Promise<ProgramEvaluation> {
    return (await apiFetch<ProgramEvaluation>(`${BASE}/strategy-programs/evaluations`, post({ offer, ...body }))).data
  },

  async diagnostics(filter: DiagnosticFilter, page: number, perPage = 20): Promise<Page<DiagnosticLogEntry>> {
    const { search, ...fields } = filter
    const set = Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined && value !== ''))
    return pageOf(
      await apiFetch<DiagnosticLogEntry[]>(`${BASE}/strategy-program-diagnostics`, {
        params: { filter: Object.keys(set).length ? set : undefined, search: search?.trim() || undefined, sort: '-createdAt', page, 'per-page': perPage },
      }),
    )
  },

  /** Pin `program` to a segment's strategy mapping, `null` unpins. PUT replaces the mapping, so it is re-read first. 422 when the program needs a fix. */
  async pin(mappingId: number, program: number | null): Promise<SegmentStrategy> {
    const { cutStrategy, hikeStrategy, lastFreeChangeCutStrategy, lastFreeChangeHikeStrategy, enabled, note } = (await apiFetch<SegmentStrategy>(`${BASE}/clustering/segment-strategies/${mappingId}`)).data
    // `note` is not nullable in the request; an absent `strategyProgram` unpins
    const body = { cutStrategy, hikeStrategy, lastFreeChangeCutStrategy, lastFreeChangeHikeStrategy, enabled, ...(note ? { note } : {}), ...(program === null ? {} : { strategyProgram: program }) }
    return (await apiFetch<SegmentStrategy>(`${BASE}/clustering/segment-strategies/${mappingId}`, { method: 'PUT', body: JSON.stringify(body) })).data
  },

  /** Graph v1 offers matching a product name or an offer id: the offers evaluations take. */
  async offers(search: string, signal?: AbortSignal): Promise<GraphOffer[]> {
    return (await v1ApiFetch<GraphOffer[]>('/eneba-offers', { params: { search: search.trim() || undefined, expand: 'enebaProducts,enebaSellers', 'per-page': 20 }, signal })).data
  },

  async offer(id: number, signal?: AbortSignal): Promise<GraphOffer> {
    return (await v1ApiFetch<GraphOffer>(`/eneba-offers/${id}`, { params: { expand: 'enebaProducts,enebaSellers' }, signal })).data
  },

  async config(slug: string): Promise<ConfigParameter | null> {
    // the `slug` filter takes the name without its group: `price_engine.x` → configGroup `price_engine`, slug `x`
    const dot = slug.indexOf('.')
    const filter = { configGroup: slug.slice(0, dot), slug: slug.slice(dot + 1) }
    return (await apiFetch<ConfigParameter[]>('/settings/config', { params: { filter } })).data[0] ?? null
  },

  /** Every stored parameter of one group (`price_engine`, `clustering`, …). */
  async configGroup(group: string): Promise<ConfigParameter[]> {
    return (await apiFetch<ConfigParameter[]>('/settings/config', { params: { filter: { configGroup: group }, 'per-page': 100 } })).data
  },

  /** The PUT answers with an empty 200, so the parameter is read back. */
  async setConfig(id: number, value: unknown, note: string | null): Promise<ConfigParameter> {
    await apiFetch(`/settings/config/${id}`, { method: 'PUT', body: JSON.stringify({ value, ...(note ? { note } : {}) }) })
    return (await apiFetch<ConfigParameter>(`/settings/config/${id}`)).data
  },
}
