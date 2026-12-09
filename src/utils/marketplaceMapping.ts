import type {
  EnebaFormOptions,
  G2aFormOptions,
  KinguinFormOptions,
  KinguinOption,
  MarketplaceId,
} from '../types/productRequests.ts'

export interface CanonicalOption {
  key: string
  label: string
}

export interface RegionMappingResult {
  eneba: string
  g2a: string
  kinguin: string
  unmatched: MarketplaceId[]
}

export interface DrmMappingResult {
  eneba: string
  g2a: string
  kinguinPlatformId: string
  unmatched: MarketplaceId[]
}

interface CanonicalGroup {
  key: string
  label: string
  synonyms: string[]
  kinguinPlatformId?: string
}

export function normalizeVocab(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

const REGION_GROUPS: CanonicalGroup[] = [
  {
    key: 'global',
    label: 'Global / Region Free',
    synonyms: ['global', 'region free', 'region free global', 'worldwide', 'ww'],
  },
  {
    key: 'europe',
    label: 'Europe (EU)',
    synonyms: ['europe', 'eu', 'european union'],
  },
  {
    key: 'north-america',
    label: 'North America / US',
    synonyms: ['north america', 'united states', 'usa', 'us', 'na'],
  },
  {
    key: 'united-kingdom',
    label: 'United Kingdom (UK)',
    synonyms: ['united kingdom', 'uk', 'great britain', 'gb'],
  },
  {
    key: 'poland',
    label: 'Poland',
    synonyms: ['poland', 'pl'],
  },
  {
    key: 'germany',
    label: 'Germany',
    synonyms: ['germany', 'de'],
  },
  {
    key: 'latam',
    label: 'LATAM',
    synonyms: ['latam', 'latin america'],
  },
  {
    key: 'asia',
    label: 'Asia',
    synonyms: ['asia', 'sea', 'apac'],
  },
  {
    key: 'row',
    label: 'Rest of World (ROW)',
    synonyms: ['row', 'rest of world'],
  },
]

const DRM_GROUPS: CanonicalGroup[] = [
  {
    key: 'steam',
    label: 'Steam',
    synonyms: ['steam'],
    kinguinPlatformId: '2',
  },
  {
    key: 'gog',
    label: 'GOG.com',
    synonyms: ['gog', 'gog com'],
    kinguinPlatformId: '6',
  },
  {
    key: 'epic',
    label: 'Epic Games',
    synonyms: ['epic', 'epic games', 'epic games store'],
    kinguinPlatformId: '8',
  },
  {
    key: 'origin',
    label: 'EA App / Origin',
    synonyms: ['origin', 'ea app', 'ea app origin', 'ea'],
    kinguinPlatformId: '4',
  },
  {
    key: 'uplay',
    label: 'Ubisoft Connect',
    synonyms: ['uplay', 'ubisoft connect', 'ubisoft'],
    kinguinPlatformId: '5',
  },
  {
    key: 'xbox',
    label: 'Xbox Live',
    synonyms: ['xbox', 'xbox live', 'xbox series x s', 'xbox one', 'microsoft store'],
    kinguinPlatformId: '12',
  },
  {
    key: 'psn',
    label: 'PlayStation Network (PSN)',
    synonyms: ['psn', 'playstation', 'playstation network', 'playstation 5', 'playstation 4'],
    kinguinPlatformId: '10',
  },
  {
    key: 'nintendo',
    label: 'Nintendo eShop',
    synonyms: ['nintendo', 'nintendo eshop', 'nintendo switch'],
    kinguinPlatformId: '16',
  },
  {
    key: 'rockstar',
    label: 'Rockstar Games',
    synonyms: ['rockstar', 'rockstar games', 'rockstar games launcher'],
    kinguinPlatformId: '24',
  },
  {
    key: 'battlenet',
    label: 'Battle.net',
    synonyms: ['battle net', 'battlenet', 'blizzard'],
    kinguinPlatformId: '7',
  },
  {
    key: 'other',
    label: 'Other / PC',
    synonyms: ['other', 'pc', 'drm free'],
    kinguinPlatformId: '1',
  },
]

function matchGroup(groups: CanonicalGroup[], value: string): CanonicalGroup | undefined {
  const norm = normalizeVocab(value)
  if (!norm) return undefined
  return groups.find((g) => g.key === value || normalizeVocab(g.label) === norm || g.synonyms.includes(norm))
}

export function findCanonicalRegionKey(raw: string): string {
  return matchGroup(REGION_GROUPS, raw)?.key ?? ''
}

export function findCanonicalDrmKey(raw: string): string {
  return matchGroup(DRM_GROUPS, raw)?.key ?? ''
}

function findMatchingOption(
  candidates: { value: string; label: string }[],
  canonicalKey: string,
  groups: CanonicalGroup[],
): string {
  const group = groups.find((g) => g.key === canonicalKey)
  const targetNorm = group ? group.synonyms : [normalizeVocab(canonicalKey)]

  // Prefer exact normalized match on value or label first.
  const exact = candidates.find((c) => {
    const nv = normalizeVocab(c.value)
    const nl = normalizeVocab(c.label)
    return nv === normalizeVocab(canonicalKey) || nl === normalizeVocab(canonicalKey)
  })
  if (exact) return exact.value

  // Then synonym match.
  const syn = candidates.find((c) => {
    const nv = normalizeVocab(c.value)
    const nl = normalizeVocab(c.label)
    return targetNorm.includes(nv) || targetNorm.includes(nl)
  })
  return syn?.value ?? ''
}

type NullableMarketplaceOptions = {
  eneba?: EnebaFormOptions | null
  g2a?: G2aFormOptions | null
  kinguin?: KinguinFormOptions | null
}

export function buildCanonicalRegionOptions(loaded: NullableMarketplaceOptions): CanonicalOption[] {
  const seen = new Map<string, CanonicalOption>()
  const addRaw = (raw: string) => {
    if (!raw.trim()) return
    const group = matchGroup(REGION_GROUPS, raw)
    if (group) {
      if (!seen.has(group.key)) seen.set(group.key, { key: group.key, label: group.label })
      return
    }
    const key = normalizeVocab(raw)
    if (key && !seen.has(key)) seen.set(key, { key, label: raw.trim() })
  }

  for (const r of loaded.eneba?.regions ?? []) addRaw(r.name)
  for (const r of loaded.kinguin?.regions ?? []) addRaw(r.name)
  for (const r of loaded.g2a?.regions ?? []) addRaw(r)

  if (seen.size === 0) {
    for (const g of REGION_GROUPS.slice(0, 8)) {
      seen.set(g.key, { key: g.key, label: g.label })
    }
  }
  return [...seen.values()]
}

export function buildCanonicalDrmOptions(
  loaded: NullableMarketplaceOptions,
  kinguinPlatforms: KinguinOption[],
): CanonicalOption[] {
  const seen = new Map<string, CanonicalOption>()
  const addRaw = (raw: string) => {
    if (!raw.trim()) return
    const group = matchGroup(DRM_GROUPS, raw)
    if (group) {
      if (!seen.has(group.key)) seen.set(group.key, { key: group.key, label: group.label })
      return
    }
    const key = normalizeVocab(raw)
    if (key && !seen.has(key)) seen.set(key, { key, label: raw.trim() })
  }

  for (const d of loaded.eneba?.drms ?? []) addRaw(d.name)
  for (const d of loaded.g2a?.drms ?? []) addRaw(d)
  for (const p of kinguinPlatforms) addRaw(p.name)

  if (seen.size === 0) {
    for (const g of DRM_GROUPS) {
      seen.set(g.key, { key: g.key, label: g.label })
    }
  }
  return [...seen.values()]
}

export function resolveRegionMapping(
  canonicalKey: string,
  loaded: {
    eneba?: EnebaFormOptions | null
    g2a?: G2aFormOptions | null
    kinguin?: KinguinFormOptions | null
  },
  enabled: Record<MarketplaceId, boolean>,
): RegionMappingResult {
  if (!canonicalKey.trim()) {
    return { eneba: '', g2a: '', kinguin: '', unmatched: [] }
  }

  const eneba = loaded.eneba
    ? findMatchingOption(
        loaded.eneba.regions.map((r) => ({ value: r.name, label: r.name })),
        canonicalKey,
        REGION_GROUPS,
      )
    : ''

  const g2a = loaded.g2a
    ? findMatchingOption(
        loaded.g2a.regions.map((r) => ({ value: r, label: r })),
        canonicalKey,
        REGION_GROUPS,
      )
    : ''

  const kinguin = loaded.kinguin
    ? findMatchingOption(
        loaded.kinguin.regions.map((r) => ({ value: r.id, label: r.name })),
        canonicalKey,
        REGION_GROUPS,
      )
    : ''

  const unmatched: MarketplaceId[] = []
  if (enabled.eneba && loaded.eneba && !eneba) unmatched.push('eneba')
  if (enabled.g2a && loaded.g2a && !g2a) unmatched.push('g2a')
  if (enabled.kinguin && loaded.kinguin && !kinguin) unmatched.push('kinguin')

  return { eneba, g2a, kinguin, unmatched }
}

export function resolveDrmMapping(
  canonicalKey: string,
  loaded: {
    eneba?: EnebaFormOptions | null
    g2a?: G2aFormOptions | null
  },
  kinguinPlatforms: KinguinOption[],
  enabled: Record<MarketplaceId, boolean>,
): DrmMappingResult {
  if (!canonicalKey.trim()) {
    return { eneba: '', g2a: '', kinguinPlatformId: '', unmatched: [] }
  }

  const eneba = loaded.eneba
    ? findMatchingOption(
        loaded.eneba.drms.map((d) => ({ value: d.slug, label: d.name })),
        canonicalKey,
        DRM_GROUPS,
      )
    : ''

  const g2a = loaded.g2a
    ? findMatchingOption(
        loaded.g2a.drms.map((d) => ({ value: d, label: d })),
        canonicalKey,
        DRM_GROUPS,
      )
    : ''

  const group = DRM_GROUPS.find((g) => g.key === canonicalKey)
  const kinguinPlatformId =
    group?.kinguinPlatformId ??
    findMatchingOption(
      kinguinPlatforms.map((p) => ({ value: p.id, label: p.name })),
      canonicalKey,
      DRM_GROUPS,
    )

  const unmatched: MarketplaceId[] = []
  if (enabled.eneba && loaded.eneba && !eneba) unmatched.push('eneba')
  if (enabled.g2a && loaded.g2a && !g2a) unmatched.push('g2a')
  if (enabled.kinguin && !kinguinPlatformId) unmatched.push('kinguin')

  return { eneba, g2a, kinguinPlatformId, unmatched }
}
