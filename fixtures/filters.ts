// Filter fields each graph-v2 list takes (from its `#[YiiFilter]` declarations / doc.json).
// graph-v2 logs an unknown field and ignores it, so a typo returns unfiltered rows with 200; the fixtures refuse it
// instead, so a client asking for a filter the backend does not have fails loudly in fixture mode.

const FILTERS: [RegExp, string[]][] = [
  [/^\/price-engine\/clustering\/clusters$/, ['marking', 'featureSetVersion', 'vectorVersion', 'trainingRun']],
  [/^\/price-engine\/clustering\/runs$/, ['type', 'marking', 'dayFrom', 'dayTo', 'cluster']],
  [/^\/price-engine\/clustering\/segments$/, ['name']],
  [/^\/price-engine\/clustering\/segment-strategies$/, ['enabled', 'strategyProgram', 'cutStrategy', 'hikeStrategy', 'segment']],
  [/^\/price-engine\/clustering\/assignments$/, ['run', 'offerId', 'marking', 'segment', 'cluster']],
  [/^\/price-engine\/clustering\/memberships$/, ['offerId', 'productId', 'cluster', 'segment']],
  [/^\/price-engine\/clustering\/assignment-changes$/, ['offerId', 'type', 'fromSegment', 'toSegment', 'run', 'dayFrom', 'dayTo', 'cluster']],
  [/^\/price-engine\/clustering\/assignment-drifts$/, ['segment', 'cluster', 'minCycles']],
  [/^\/price-engine\/clustering\/auction-dynamics$/, ['segment', 'predictedSegment', 'daysToSwitch']],
  [/^\/price-engine\/strategy-programs$/, ['languageVersion', 'fixRequired', 'paidChangesAllowed', 'systemFunction', 'usesDeprecatedFunction']],
  [/^\/price-engine\/strategy-language\/system-functions$/, ['languageVersion', 'category', 'deprecated']],
  [/^\/price-engine\/strategy-program-diagnostics$/, ['user', 'program', 'code', 'category', 'severity', 'createdAtFrom', 'createdAtTo']],
  [/^\/settings\/config$/, ['slug', 'configGroup']],
  [/^\/product-requests$/, ['productId']],
]

/** Why graph-v2 would ignore this request's filter (`filter=<json>` or `filter[field]=`), or null when every field is known. `path` is without `/v2.0`. */
export function filterProblem(path: string, query: URLSearchParams): string | null {
  const fields = [...query.keys()].flatMap((key) => key.match(/^filter\[([^\]]+)\]/)?.[1] ?? [])
  const json = query.get('filter')
  if (json !== null) {
    try {
      const parsed = JSON.parse(json)
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return 'The filter must be a JSON object.'
      fields.push(...Object.keys(parsed))
    } catch {
      return 'The filter is not valid JSON.'
    }
  }
  if (!fields.length) return null
  const allowed = FILTERS.find(([pattern]) => pattern.test(path))?.[1] ?? []
  const unknown = fields.find((field) => !allowed.includes(field))
  if (unknown === undefined) return null
  return `Unknown filter field "${unknown}" for ${path} (graph-v2 ignores it and returns unfiltered rows). Known: ${allowed.join(', ') || 'none'}.`
}
