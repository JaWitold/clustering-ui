// Strategy programs API (graph-v2 plan tasks 23, 24, 25, 34). Served by fixtures/strategyPrograms.ts until the backend exists.
import { apiFetch } from './client'
import type { Program } from '../strategyLanguage/ast'
import type { LanguageVersion, StrategyProgram, Trace, Validation } from '../strategyLanguage/programs'
import type { SystemFunction } from '../strategyLanguage/catalog'

export type { Diagnostic, LanguageVersion, StrategyProgram, Trace, Validation } from '../strategyLanguage/programs'

const BASE = '/price-engine'

export const programsApi = {
  /** graph-v2 task 26; `current` is the version the engine runs. */
  async versions(): Promise<LanguageVersion[]> {
    return (await apiFetch<LanguageVersion[]>(`${BASE}/strategy-language/versions`)).data
  },

  /** System functions of one language version, deprecation included (graph-v2 task 26). */
  async systemFunctions(languageVersion: number): Promise<SystemFunction[]> {
    return (await apiFetch<SystemFunction[]>(`${BASE}/strategy-language/system-functions`, { params: { filter: { languageVersion }, 'per-page': 100 } })).data
  },

  async list(params: { search?: string; languageVersion?: number; needsFix?: boolean } = {}): Promise<StrategyProgram[]> {
    const filter: Record<string, unknown> = {}
    if (params.languageVersion) filter.languageVersion = params.languageVersion
    if (params.needsFix) filter.needsFix = 1
    const res = await apiFetch<StrategyProgram[]>(`${BASE}/strategy-programs`, {
      params: { filter: Object.keys(filter).length ? filter : undefined, search: params.search, sort: 'name', 'per-page': 100 },
    })
    return res.data
  },

  async create(body: { slug: string; name: string; description: string | null; ast: Program }): Promise<StrategyProgram> {
    return (await apiFetch<StrategyProgram>(`${BASE}/strategy-programs`, { method: 'POST', body: JSON.stringify(body) })).data
  },

  async update(id: number, body: { name: string; description: string | null; ast: Program }): Promise<StrategyProgram> {
    return (await apiFetch<StrategyProgram>(`${BASE}/strategy-programs/${id}`, { method: 'PUT', body: JSON.stringify(body) })).data
  },

  async remove(id: number): Promise<void> {
    await apiFetch(`${BASE}/strategy-programs/${id}`, { method: 'DELETE' })
  },

  async copy(id: number): Promise<StrategyProgram> {
    return (await apiFetch<StrategyProgram>(`${BASE}/strategy-programs/${id}/copies`, { method: 'POST', body: '{}' })).data
  },

  /** Nothing is saved; `check` writes the diagnostics to the error log, `live` does not (spec §11.7). */
  async validate(body: { ast: Program; program: number | null; mode: 'live' | 'check' }): Promise<Validation> {
    return (await apiFetch<Validation>(`${BASE}/strategy-program-validations`, { method: 'POST', body: JSON.stringify(body) })).data
  },

  /** Provisional until graph-v2 task 35 defines it: the program a segment runs, `null` for none (cut/hike mapping or global default apply). */
  async assign(segmentId: number, program: number | null): Promise<void> {
    await apiFetch(`${BASE}/strategy-program-assignments/${segmentId}`, { method: 'PUT', body: JSON.stringify({ program }) })
  },

  /** Decision for the offer now. No program and no AST: the program assigned to the offer's segment. Nothing is saved or sent. */
  async evaluate(body: { offerId: string; program?: number; ast?: Program }): Promise<Trace> {
    return (await apiFetch<Trace>(`${BASE}/strategy-program-evaluations`, { method: 'POST', body: JSON.stringify(body) })).data
  },
}
