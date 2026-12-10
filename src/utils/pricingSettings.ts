// Pricing settings: the config parameters that steer strategy programs, with plain labels, typed parsing and the consequences of a change.
import type { ConfigParameter } from '../api/strategyPrograms'

export type SettingKind = 'switch' | 'version' | 'program' | 'count' | 'hours' | 'seconds'
export type SettingSection = 'engine' | 'paid' | 'assignment' | 'advanced'
export type SettingValue = boolean | number

export type SettingDef = {
  slug: string
  label: string
  help: string
  section: SettingSection
  kind: SettingKind
  /** Catalog range and default, used when the API row leaves them out. */
  range: [number, number]
  fallbackDefault: SettingValue
  /** Sentence for value 0, when 0 means something other than a quantity. */
  zero?: string
}

export const SETTING_GROUPS = ['price_engine', 'clustering']
export const PROGRAMS_ENABLED = 'price_engine.strategy_programs_enabled'
export const PAID_ENABLED = 'price_engine.over_budget_changes_enabled'
export const PAID_LIMIT = 'price_engine.paid_price_changes_daily_limit'
export const DEFAULT_PROGRAM = 'price_engine.default_strategy_program'
export const LANGUAGE_VERSION = 'price_engine.strategy_language_version'
export const SEGMENT_RULES = 'price_engine.cluster_strategies_enabled'
/** Read-only: the backend keeps it in step with the segment mappings; an empty list stops the price engine. */
export const PILOT_OFFERS = 'price_engine.pilot_offer_ids'

const MAX_ID = Number.MAX_SAFE_INTEGER

export const SETTINGS: SettingDef[] = [
  {
    slug: PROGRAMS_ENABLED,
    label: 'Programs price offers',
    help: 'On: each offer is priced by the program pinned to its segment. Off: the old strategy columns and default strategies stay in use.',
    section: 'engine',
    kind: 'switch',
    range: [0, 1],
    fallbackDefault: false,
  },
  {
    slug: LANGUAGE_VERSION,
    label: 'Language version',
    help: 'New programs and the editor use this version. Programs written in other versions keep running.',
    section: 'engine',
    kind: 'version',
    range: [1, 99],
    fallbackDefault: 1,
  },
  {
    slug: DEFAULT_PROGRAM,
    label: 'Default program',
    help: 'Prices offers without a pinned program: no segment, a segment with no program, or a new auction still in its grace period.',
    section: 'engine',
    kind: 'program',
    range: [0, MAX_ID],
    fallbackDefault: 0,
    zero: 'None: these offers are held at their price.',
  },
  {
    slug: PAID_ENABLED,
    label: 'Paid changes allowed',
    help: 'On: offers without free price changes left may still be repriced as paid changes, if their program allows it. Off is the emergency stop.',
    section: 'paid',
    kind: 'switch',
    range: [0, 1],
    fallbackDefault: true,
  },
  {
    slug: PAID_LIMIT,
    label: 'Daily limit per offer',
    help: 'Most paid changes one offer may take per day once its free changes run out. Programs cannot go above it.',
    section: 'paid',
    kind: 'count',
    range: [0, 100],
    fallbackDefault: 0,
    zero: '0 = no paid changes at all.',
  },
  {
    slug: 'clustering.strategy_grace_hours',
    label: 'Grace period for new auctions',
    help: 'After an auction is created, it uses the default program for this long before its segment program takes over.',
    section: 'assignment',
    kind: 'hours',
    range: [0, 720],
    fallbackDefault: 72,
    zero: '0 = off: new auctions use their segment program at once.',
  },
  {
    slug: SEGMENT_RULES,
    label: 'Segment cut/hike rules',
    help: 'While programs are off, offers use the cut and hike rules mapped to their segment. Off: every offer uses the default strategies.',
    section: 'assignment',
    kind: 'switch',
    range: [0, 1],
    fallbackDefault: false,
  },
  {
    slug: 'price_engine.strategy_program_cache_ttl',
    label: 'Program cache',
    help: 'How long a compiled program stays cached for pricing. Saving or deleting a program clears it sooner.',
    section: 'advanced',
    kind: 'seconds',
    range: [60, 86400],
    fallbackDefault: 3600,
  },
  {
    slug: 'clustering.segment_strategy_cache_ttl',
    label: 'Segment strategy cache',
    help: "How long an offer's segment strategy stays cached. Assignment, mapping and cluster changes clear it sooner.",
    section: 'advanced',
    kind: 'seconds',
    range: [60, 604800],
    fallbackDefault: 86400,
  },
]

export const rangeOf = (def: SettingDef, param?: ConfigParameter): [number, number] => [param?.min ?? def.range[0], param?.max ?? def.range[1]]

export const defaultOf = (def: SettingDef, param?: ConfigParameter): SettingValue =>
  param?.default === undefined || param.default === null ? def.fallbackDefault : def.kind === 'switch' ? param.default === true : Number(param.default)

export const valueOf = (def: SettingDef, param: ConfigParameter): SettingValue => (def.kind === 'switch' ? param.value === true : Number(param.value))

/** Text the form keeps while the operator types: numbers stay raw until saved. */
export const toRaw = (value: SettingValue): string => String(value)

export const parseSetting = (def: SettingDef, raw: string, param?: ConfigParameter): { value: SettingValue } | { error: string } => {
  if (def.kind === 'switch') return { value: raw === 'true' }
  const [min, max] = rangeOf(def, param)
  const text = raw.trim()
  const number = Number(text)
  if (!/^\d+$/.test(text) || number < min || number > max) {
    return { error: max >= MAX_ID ? `Enter a whole number from ${min}.` : `Enter a whole number from ${min} to ${max}.` }
  }
  return { value: number }
}

/** 90 → "1.5 min", 3600 → "1 h", 259200 → "3 days". */
export const formatDuration = (seconds: number): string => {
  const [size, unit] = seconds >= 86400 ? [86400, 'day'] : seconds >= 3600 ? [3600, 'h'] : seconds >= 60 ? [60, 'min'] : [1, 's']
  const amount = Math.round((seconds / size) * 10) / 10
  return `${amount} ${unit === 'day' && amount !== 1 ? 'days' : unit}`
}

export type Change = { def: SettingDef; param: ConfigParameter; from: SettingValue; to: SettingValue }

/** Valid edits that differ from the stored value, in catalog order; invalid ones are listed apart and block saving. */
export const changesOf = (params: Map<string, ConfigParameter>, draft: Record<string, string>): { changes: Change[]; invalid: string[] } => {
  const changes: Change[] = []
  const invalid: string[] = []
  for (const def of SETTINGS) {
    const param = params.get(def.slug)
    const raw = draft[def.slug]
    if (!param || raw === undefined) continue
    const parsed = parseSetting(def, raw, param)
    if ('error' in parsed) invalid.push(def.slug)
    else if (parsed.value !== valueOf(def, param)) changes.push({ def, param, from: valueOf(def, param), to: parsed.value })
  }
  return { changes, invalid }
}

/** Turning programs on goes last and turning them off goes first, so a partial failure never leaves programs live with the old default or limits. */
export const saveOrder = (changes: Change[]): Change[] => {
  const main = changes.find((change) => change.def.slug === PROGRAMS_ENABLED)
  if (!main) return changes
  const rest = changes.filter((change) => change !== main)
  return main.to ? [...rest, main] : [main, ...rest]
}

export const formatSetting = (def: SettingDef, value: SettingValue, programName: (id: number) => string = (id) => `Program #${id}`): string => {
  if (def.kind === 'switch') return value ? 'On' : 'Off'
  const number = Number(value)
  if (def.kind === 'version') return `v${number}`
  if (def.kind === 'program') return number === 0 ? 'None (hold offers)' : programName(number)
  if (def.kind === 'hours') return number === 0 ? 'Off' : `${number} h`
  if (def.kind === 'seconds') return formatDuration(number)
  return number === 0 ? '0 (none)' : `${number} per day`
}

/** What a change does to live pricing, for the review dialog; null when it needs no explaining. */
export const consequenceOf = ({ def, to }: Change): string | null => {
  if (def.slug === PROGRAMS_ENABLED) return to ? 'Offers are priced by the programs pinned to their segments.' : 'Offers go back to the old strategy columns and default strategies.'
  if (def.slug === PAID_ENABLED && !to) return 'Every offer without free price changes left stays at its price.'
  if (def.slug === PAID_LIMIT && to === 0) return 'No offer may take a paid change, whatever its program allows.'
  if (def.slug === DEFAULT_PROGRAM && to === 0) return 'Offers without a pinned program are held at their price.'
  if (def.slug === SEGMENT_RULES) return to ? 'While programs are off, offers use the rules mapped to their segment.' : 'While programs are off, every offer uses the default strategies.'
  if (def.slug === LANGUAGE_VERSION) return `New programs and the editor switch to v${to}; programs in other versions keep running.`
  return null
}

/** Whether paid changes can happen at all, from the switch and the daily limit (the engine checks `paid >= limit`). */
export const paidChangesState = (paidOn: boolean, limit: number): { blocked: boolean; text: string } =>
  !paidOn
    ? { blocked: true, text: 'Paid changes are stopped: offers without free changes left stay at their price.' }
    : limit === 0
      ? { blocked: true, text: 'Paid changes are blocked: the daily limit is 0, so the switch has no effect.' }
      : { blocked: false, text: `Paid changes allowed: up to ${limit} per offer per day, where the program allows them.` }
