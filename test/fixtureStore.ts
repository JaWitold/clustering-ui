// The fixture backend of strategy programs driven in process, for the business-case tests.
import { createStore, type Helpers } from '../fixtures/strategyPrograms.ts'

export type Reply = { status: number; body: any }

/** A fixture store over `mappings` (by default segment 6 mapped; standard is pinned there) and a request helper over its routes. */
export function setup(mappings: Record<string, any>[] = [{ id: 1, segment: { id: 6, name: 'Steady sellers' }, enabled: true }]) {
  const store = createStore(mappings)
  const call = async (method: string, path: string, body?: unknown): Promise<Reply> => {
    let reply: Reply = { status: 0, body: undefined }
    const h: Helpers = {
      send: (_res, status, sent) => void (reply = { status, body: sent }),
      error: (_res, status, message) => void (reply = { status, body: { message } }),
      invalid: (_res, field, message) => void (reply = { status: 422, body: [{ field, message }] }),
      readBody: async () => (body ?? {}) as Record<string, any>,
    }
    await store.handle({ method } as never, new URL(`/v2.0${path}`, 'http://fixtures'), {} as never, h)
    return reply
  }
  /** `GET /settings/config` filtered as graph-v2 does: group plus the name without it. */
  const configOf = async (slug: string) => {
    const [configGroup, name] = slug.split('.')
    return (await call('GET', `/settings/config?${filter({ configGroup, slug: name })}`)).body[0]
  }
  return { store, mappings, call, configOf }
}

export const filter = (value: object) => `filter=${encodeURIComponent(JSON.stringify(value))}`
