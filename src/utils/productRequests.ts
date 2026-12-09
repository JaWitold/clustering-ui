import type {
  CreateProductRequestPayload,
  EnebaFormOptions,
  FieldError,
  G2aFormOptions,
  G2aProductType,
  KinguinDeliveryType,
  KinguinFormOptions,
  KinguinOption,
  KinguinSteamProduct,
  MarketplaceId,
  PlatformEnum,
  ProductRequest,
  ProductRequestSubmission,
  ProductRequestSubmissionStatus,
  ProductRequestUser,
} from '../types/productRequests.ts'
import {
  findCanonicalDrmKey,
  findCanonicalRegionKey,
  normalizeVocab,
  resolveDrmMapping,
  resolveRegionMapping,
} from './marketplaceMapping.ts'

export const MARKETPLACE_META: Record<
  MarketplaceId,
  { id: MarketplaceId; label: string; platform: PlatformEnum; nameMaxLength: number }
> = {
  eneba: { id: 'eneba', label: 'Eneba', platform: 'Eneba', nameMaxLength: 255 },
  g2a: { id: 'g2a', label: 'G2A', platform: 'G2a', nameMaxLength: 100 },
  kinguin: { id: 'kinguin', label: 'Kinguin', platform: 'Kinguin', nameMaxLength: 255 },
}

export const MARKETPLACE_ORDER: MarketplaceId[] = ['eneba', 'g2a', 'kinguin']

export const G2A_PRODUCT_TYPES: { value: G2aProductType; label: string }[] = [
  { value: 'GamesDlc', label: 'Games & DLC' },
  { value: 'GiftCards', label: 'Gift Cards' },
  { value: 'Subscriptions', label: 'Subscriptions' },
  { value: 'SoftwarePrograms', label: 'Software & Programs' },
  { value: 'Other', label: 'Other' },
]

export const KINGUIN_DELIVERY_TYPES: { value: KinguinDeliveryType; label: string }[] = [
  { value: 'Instant', label: 'Instant' },
  { value: 'Preorder', label: 'Preorder' },
]

/** Curated reference options for Kinguin fields not returned by /v2.0/kinguin/product-request-options. */
export const KINGUIN_PLATFORMS: KinguinOption[] = [
  { id: '2', name: 'Steam' },
  { id: '1', name: 'PC' },
  { id: '4', name: 'Origin / EA App' },
  { id: '5', name: 'Ubisoft Connect' },
  { id: '6', name: 'GOG.com' },
  { id: '7', name: 'Battle.net' },
  { id: '8', name: 'Epic Games' },
  { id: '10', name: 'PlayStation 5' },
  { id: '11', name: 'PlayStation 4' },
  { id: '12', name: 'Xbox Series X|S' },
  { id: '13', name: 'Xbox One' },
  { id: '16', name: 'Nintendo Switch' },
  { id: '24', name: 'Rockstar Games' },
  { id: '28', name: 'Microsoft Store' },
]

export const KINGUIN_CONTENT_TYPES: KinguinOption[] = [
  { id: '1', name: 'Base game' },
  { id: '2', name: 'DLC' },
  { id: '3', name: 'Season Pass' },
  { id: '4', name: 'Bundle' },
  { id: '5', name: 'Gift Card' },
  { id: '6', name: 'Subscription' },
  { id: '7', name: 'Software' },
  { id: '8', name: 'In-game currency' },
]

export const KINGUIN_KEY_TYPES: KinguinOption[] = [
  { id: 'text', name: 'Text key' },
  { id: 'gift', name: 'Gift link' },
  { id: 'account', name: 'Account' },
  { id: 'image', name: 'Image / Scan' },
]

export const KINGUIN_LANGUAGES: KinguinOption[] = [
  { id: 'en_US', name: 'English (en_US)' },
  { id: 'pl_PL', name: 'Polish (pl_PL)' },
  { id: 'de_DE', name: 'German (de_DE)' },
  { id: 'fr_FR', name: 'French (fr_FR)' },
  { id: 'es_ES', name: 'Spanish (es_ES)' },
  { id: 'it_IT', name: 'Italian (it_IT)' },
  { id: 'pt_BR', name: 'Portuguese - Brazil (pt_BR)' },
  { id: 'pt_PT', name: 'Portuguese (pt_PT)' },
  { id: 'ru_RU', name: 'Russian (ru_RU)' },
  { id: 'uk_UA', name: 'Ukrainian (uk_UA)' },
  { id: 'cs_CZ', name: 'Czech (cs_CZ)' },
  { id: 'tr_TR', name: 'Turkish (tr_TR)' },
  { id: 'ja_JP', name: 'Japanese (ja_JP)' },
  { id: 'ko_KR', name: 'Korean (ko_KR)' },
  { id: 'zh_CN', name: 'Simplified Chinese (zh_CN)' },
  { id: 'zh_TW', name: 'Traditional Chinese (zh_TW)' },
]

const STEAM_LANGUAGE_TO_LOCALE: Record<string, string> = {
  english: 'en_US',
  polish: 'pl_PL',
  german: 'de_DE',
  french: 'fr_FR',
  spanish: 'es_ES',
  'spanish - spain': 'es_ES',
  'spanish - latin america': 'es_MX',
  italian: 'it_IT',
  portuguese: 'pt_PT',
  'portuguese - portugal': 'pt_PT',
  'portuguese - brazil': 'pt_BR',
  russian: 'ru_RU',
  ukrainian: 'uk_UA',
  czech: 'cs_CZ',
  turkish: 'tr_TR',
  japanese: 'ja_JP',
  korean: 'ko_KR',
  'simplified chinese': 'zh_CN',
  'traditional chinese': 'zh_TW',
  dutch: 'nl_NL',
  swedish: 'sv_SE',
  danish: 'da_DK',
  finnish: 'fi_FI',
  norwegian: 'nb_NO',
  hungarian: 'hu_HU',
}

export const LOCALE_CODE_RE = /^[a-z]{2}_[A-Z]{2}$/
export const DIGITS_10_RE = /^\d{1,10}$/
export const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/

export interface SharedProductDraft {
  productId: string
  name: string
  description: string
  regionKey: string
  drmKey: string
  steamAppId: string
}

export interface EnebaFormDraft {
  name: string
  drmSlug: string
  region: string
  description: string
}

export interface G2aFormDraft {
  productType: G2aProductType
  name: string
  drm: string
  device: string
  productKind: string
  region: string
  amount: string
  duration: string
  licenceType: string
  description: string
  link: string
}

export interface KinguinFormDraft {
  steamAppId: string
  name: string
  deliveryType: KinguinDeliveryType
  regionId: string
  releaseDate: string
  platforms: string[]
  languages: string[]
  edition: string
  contentTypes: string[]
  activationDetailsId: string
  activationDetailsDescription: string
  keyType: string
  displayLanguagesInProductName: boolean
  notes: string[]
  adminComment: string
  description: string
  igdbId: string
  pegi: string
  esrb: string
  usk: string
  heroImage: string
  thumbnail: string
  video: string
  screenshotsText: string
}

export interface DirtyOverrides {
  enebaName: boolean
  enebaDescription: boolean
  enebaRegion: boolean
  enebaDrm: boolean
  g2aName: boolean
  g2aDescription: boolean
  g2aRegion: boolean
  g2aDrm: boolean
  kinguinName: boolean
  kinguinDescription: boolean
  kinguinRegion: boolean
  kinguinPlatforms: boolean
}

export interface ProductRequestFormState {
  shared: SharedProductDraft
  enabled: Record<MarketplaceId, boolean>
  dirtyOverrides: DirtyOverrides
  eneba: EnebaFormDraft
  g2a: G2aFormDraft
  kinguin: KinguinFormDraft
}

export type KinguinCollapsibleKey = 'activation' | 'descriptionRatings' | 'media'

export interface MarketplaceCompleteness {
  filled: number
  required: number
  ready: boolean
  missingFields: string[]
}

export interface LoadedMarketplaceOptions {
  eneba?: EnebaFormOptions | null
  g2a?: G2aFormOptions | null
  kinguin?: KinguinFormOptions | null
}

const DEFAULT_DIRTY_OVERRIDES: DirtyOverrides = {
  enebaName: false,
  enebaDescription: false,
  enebaRegion: false,
  enebaDrm: false,
  g2aName: false,
  g2aDescription: false,
  g2aRegion: false,
  g2aDrm: false,
  kinguinName: false,
  kinguinDescription: false,
  kinguinRegion: false,
  kinguinPlatforms: false,
}

export function extractInitialProductId(query: Record<string, string>): string {
  const raw = (query.productId ?? query.id ?? query.product_id ?? '').trim()
  return /^\d+$/.test(raw) && Number(raw) > 0 ? raw : ''
}

export const createInitialFormState = (productId = ''): ProductRequestFormState => ({
  shared: {
    productId,
    name: '',
    description: '',
    regionKey: '',
    drmKey: '',
    steamAppId: '',
  },
  enabled: { eneba: true, g2a: false, kinguin: false },
  dirtyOverrides: { ...DEFAULT_DIRTY_OVERRIDES },
  eneba: { name: '', drmSlug: '', region: '', description: '' },
  g2a: {
    productType: 'GamesDlc',
    name: '',
    drm: '',
    device: '',
    productKind: '',
    region: '',
    amount: '',
    duration: '',
    licenceType: '',
    description: '',
    link: '',
  },
  kinguin: {
    steamAppId: '',
    name: '',
    deliveryType: 'Instant',
    regionId: '',
    releaseDate: '',
    platforms: [],
    languages: [],
    edition: '',
    contentTypes: [],
    activationDetailsId: '',
    activationDetailsDescription: '',
    keyType: '',
    displayLanguagesInProductName: false,
    notes: [],
    adminComment: '',
    description: '',
    igdbId: '',
    pegi: '',
    esrb: '',
    usk: '',
    heroImage: '',
    thumbnail: '',
    video: '',
    screenshotsText: '',
  },
})

export function shouldHighlightG2aOfferDetails(productType: G2aProductType): boolean {
  return productType === 'GiftCards' || productType === 'Subscriptions'
}

export function normalizeSteamLanguages(raw: string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const item of raw) {
    const trimmed = item.trim()
    if (!trimmed) continue
    const code = LOCALE_CODE_RE.test(trimmed) ? trimmed : STEAM_LANGUAGE_TO_LOCALE[trimmed.toLowerCase()]
    if (code && !seen.has(code)) {
      seen.add(code)
      out.push(code)
    }
  }
  return out
}

export function normalizeReleaseDate(raw: string | null | undefined): string {
  if (!raw) return ''
  const trimmed = raw.trim()
  if (ISO_DATE_RE.test(trimmed)) return trimmed
  const isoPrefix = trimmed.match(/^(\d{4}-\d{2}-\d{2})/)
  if (isoPrefix) return isoPrefix[1]
  const parsed = Date.parse(trimmed)
  if (!Number.isNaN(parsed)) {
    return new Date(parsed).toISOString().slice(0, 10)
  }
  return ''
}

export function parseScreenshotsText(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 20)
}

/** Propagates shared name, description, region, and DRM/Platform to non-overridden marketplace drafts. */
export function syncSharedToMarketplaces(
  state: ProductRequestFormState,
  loaded: LoadedMarketplaceOptions,
): {
  next: ProductRequestFormState
  unmatchedRegions: MarketplaceId[]
  unmatchedDrms: MarketplaceId[]
} {
  const regionResolved = resolveRegionMapping(state.shared.regionKey, loaded, state.enabled)
  const drmResolved = resolveDrmMapping(state.shared.drmKey, loaded, KINGUIN_PLATFORMS, state.enabled)

  const kinguinPlatforms = state.dirtyOverrides.kinguinPlatforms
    ? state.kinguin.platforms
    : drmResolved.kinguinPlatformId
      ? [drmResolved.kinguinPlatformId, ...state.kinguin.platforms.filter((p) => p !== drmResolved.kinguinPlatformId)]
      : state.kinguin.platforms

  const next: ProductRequestFormState = {
    ...state,
    eneba: {
      ...state.eneba,
      name: state.dirtyOverrides.enebaName ? state.eneba.name : state.shared.name,
      description: state.dirtyOverrides.enebaDescription ? state.eneba.description : state.shared.description,
      region: state.dirtyOverrides.enebaRegion ? state.eneba.region : regionResolved.eneba,
      drmSlug: state.dirtyOverrides.enebaDrm ? state.eneba.drmSlug : drmResolved.eneba,
    },
    g2a: {
      ...state.g2a,
      name: state.dirtyOverrides.g2aName ? state.g2a.name : state.shared.name,
      description: state.dirtyOverrides.g2aDescription ? state.g2a.description : state.shared.description,
      region: state.dirtyOverrides.g2aRegion ? state.g2a.region : regionResolved.g2a,
      drm: state.dirtyOverrides.g2aDrm ? state.g2a.drm : drmResolved.g2a,
    },
    kinguin: {
      ...state.kinguin,
      steamAppId: state.shared.steamAppId,
      name: state.dirtyOverrides.kinguinName ? state.kinguin.name : state.shared.name,
      description: state.dirtyOverrides.kinguinDescription ? state.kinguin.description : state.shared.description,
      regionId: state.dirtyOverrides.kinguinRegion ? state.kinguin.regionId : regionResolved.kinguin,
      platforms: kinguinPlatforms,
    },
  }

  return {
    next,
    unmatchedRegions: regionResolved.unmatched,
    unmatchedDrms: drmResolved.unmatched,
  }
}

export function resetOverrideField(
  state: ProductRequestFormState,
  overrideKey: keyof DirtyOverrides,
  loaded: LoadedMarketplaceOptions,
): ProductRequestFormState {
  const updated: ProductRequestFormState = {
    ...state,
    dirtyOverrides: {
      ...state.dirtyOverrides,
      [overrideKey]: false,
    },
  }
  return syncSharedToMarketplaces(updated, loaded).next
}

/** Top-down Steam prefill: seeds shared name/description (when empty/non-overridden) plus Kinguin languages, dates & media. */
export function applySteamPrefill(
  state: ProductRequestFormState,
  steam: KinguinSteamProduct,
  steamAppId: string,
  loaded: LoadedMarketplaceOptions = {},
): { next: ProductRequestFormState; kinguinOptionalFilled: boolean } {
  const cleanId = steamAppId.trim()
  const screenshots = (steam.screenshots ?? []).map((u) => u.trim()).filter(Boolean).slice(0, 20)
  const languages = normalizeSteamLanguages(steam.languages ?? [])
  const releaseDate = normalizeReleaseDate(steam.releaseDate)
  const steamName = steam.name?.trim() || ''
  const steamDesc = steam.description?.trim() || ''

  const updatedShared: SharedProductDraft = {
    ...state.shared,
    steamAppId: cleanId,
    name: !state.shared.name.trim() ? steamName : state.shared.name,
    description: !state.shared.description.trim() ? steamDesc : state.shared.description,
  }

  const nextKinguin: KinguinFormDraft = {
    ...state.kinguin,
    steamAppId: cleanId,
    languages: languages.length > 0 ? languages : state.kinguin.languages,
    releaseDate: releaseDate || state.kinguin.releaseDate,
    pegi: steam.pegi !== null && steam.pegi !== undefined ? String(steam.pegi) : state.kinguin.pegi,
    usk: steam.usk !== null && steam.usk !== undefined ? String(steam.usk) : state.kinguin.usk,
    heroImage: steam.heroImage?.trim() || state.kinguin.heroImage,
    thumbnail: steam.heroImage?.trim() || state.kinguin.thumbnail,
    screenshotsText: screenshots.length > 0 ? screenshots.join('\n') : state.kinguin.screenshotsText,
  }

  const synced = syncSharedToMarketplaces(
    {
      ...state,
      shared: updatedShared,
      kinguin: nextKinguin,
    },
    loaded,
  ).next

  return {
    next: synced,
    kinguinOptionalFilled: Boolean(nextKinguin.pegi || nextKinguin.usk || nextKinguin.heroImage || screenshots.length > 0),
  }
}

export function getMarketplaceCompleteness(state: ProductRequestFormState, marketplace: MarketplaceId): MarketplaceCompleteness {
  const pidValid = /^\d+$/.test(state.shared.productId.trim()) && Number(state.shared.productId.trim()) > 0
  if (marketplace === 'eneba') {
    const checks: [string, boolean][] = [
      ['Product ID', pidValid],
      ['Product name', state.eneba.name.trim().length > 0 && state.eneba.name.trim().length <= 255],
      ['Eneba DRM', state.eneba.drmSlug.trim().length > 0],
      ['Eneba region', state.eneba.region.trim().length > 0],
    ]
    const missing = checks.filter(([, ok]) => !ok).map(([label]) => label)
    return { filled: checks.length - missing.length, required: checks.length, ready: missing.length === 0, missingFields: missing }
  }
  if (marketplace === 'g2a') {
    const checks: [string, boolean][] = [
      ['Product ID', pidValid],
      ['Product type', Boolean(state.g2a.productType)],
      ['G2A title (max 100)', state.g2a.name.trim().length > 0 && state.g2a.name.trim().length <= 100],
    ]
    const missing = checks.filter(([, ok]) => !ok).map(([label]) => label)
    return { filled: checks.length - missing.length, required: checks.length, ready: missing.length === 0, missingFields: missing }
  }

  const checks: [string, boolean][] = [
    ['Product ID', pidValid],
    ['Product name', state.kinguin.name.trim().length > 0 && state.kinguin.name.trim().length <= 255],
    ['Delivery type', Boolean(state.kinguin.deliveryType)],
    ['Kinguin region', state.kinguin.regionId.trim().length > 0],
    ['Kinguin platforms', state.kinguin.platforms.length > 0],
    ['Kinguin languages', state.kinguin.languages.length > 0],
  ]
  const missing = checks.filter(([, ok]) => !ok).map(([label]) => label)
  return { filled: checks.length - missing.length, required: checks.length, ready: missing.length === 0, missingFields: missing }
}

export function getAllMissingSummary(state: ProductRequestFormState): string[] {
  const seen = new Set<string>()
  for (const m of MARKETPLACE_ORDER) {
    if (!state.enabled[m]) continue
    for (const item of getMarketplaceCompleteness(state, m).missingFields) {
      seen.add(item)
    }
  }
  return [...seen]
}

const optStr = (value: string): string | undefined => {
  const trimmed = value.trim()
  return trimmed ? trimmed : undefined
}

export function buildCreatePayload(state: ProductRequestFormState): CreateProductRequestPayload {
  const payload: CreateProductRequestPayload = {
    productId: Number(state.shared.productId.trim()),
  }

  if (state.enabled.eneba) {
    payload.eneba = {
      name: state.eneba.name.trim(),
      drmSlug: state.eneba.drmSlug.trim(),
      region: state.eneba.region.trim(),
      ...(optStr(state.eneba.description) ? { description: optStr(state.eneba.description) } : {}),
    }
  }

  if (state.enabled.g2a) {
    payload.g2a = {
      productType: state.g2a.productType,
      name: state.g2a.name.trim(),
      ...(optStr(state.g2a.drm) ? { drm: optStr(state.g2a.drm) } : {}),
      ...(optStr(state.g2a.device) ? { device: optStr(state.g2a.device) } : {}),
      ...(optStr(state.g2a.productKind) ? { productKind: optStr(state.g2a.productKind) } : {}),
      ...(optStr(state.g2a.region) ? { region: optStr(state.g2a.region) } : {}),
      ...(optStr(state.g2a.amount) ? { amount: optStr(state.g2a.amount) } : {}),
      ...(optStr(state.g2a.duration) ? { duration: optStr(state.g2a.duration) } : {}),
      ...(optStr(state.g2a.licenceType) ? { licenceType: optStr(state.g2a.licenceType) } : {}),
      ...(optStr(state.g2a.description) ? { description: optStr(state.g2a.description) } : {}),
      ...(optStr(state.g2a.link) ? { link: optStr(state.g2a.link) } : {}),
    }
  }

  if (state.enabled.kinguin) {
    const screenshots = parseScreenshotsText(state.kinguin.screenshotsText)
    payload.kinguin = {
      name: state.kinguin.name.trim(),
      platforms: state.kinguin.platforms,
      languages: state.kinguin.languages,
      regionId: state.kinguin.regionId.trim(),
      deliveryType: state.kinguin.deliveryType,
      ...(optStr(state.kinguin.edition) ? { edition: optStr(state.kinguin.edition) } : {}),
      ...(state.kinguin.contentTypes.length > 0 ? { contentTypes: state.kinguin.contentTypes } : {}),
      ...(optStr(state.kinguin.activationDetailsId) ? { activationDetailsId: optStr(state.kinguin.activationDetailsId) } : {}),
      ...(optStr(state.kinguin.activationDetailsDescription)
        ? { activationDetailsDescription: optStr(state.kinguin.activationDetailsDescription) }
        : {}),
      ...(optStr(state.kinguin.releaseDate) ? { releaseDate: optStr(state.kinguin.releaseDate) } : {}),
      ...(optStr(state.kinguin.keyType) ? { keyType: optStr(state.kinguin.keyType) } : {}),
      ...(optStr(state.kinguin.steamAppId) ? { steamAppId: optStr(state.kinguin.steamAppId) } : {}),
      ...(optStr(state.kinguin.igdbId) ? { igdbId: optStr(state.kinguin.igdbId) } : {}),
      ...(optStr(state.kinguin.pegi) ? { pegi: optStr(state.kinguin.pegi) } : {}),
      ...(optStr(state.kinguin.esrb) ? { esrb: optStr(state.kinguin.esrb) } : {}),
      ...(optStr(state.kinguin.usk) ? { usk: optStr(state.kinguin.usk) } : {}),
      ...(state.kinguin.displayLanguagesInProductName ? { displayLanguagesInProductName: true } : {}),
      ...(optStr(state.kinguin.adminComment) ? { adminComment: optStr(state.kinguin.adminComment) } : {}),
      ...(state.kinguin.notes.length > 0 ? { notes: state.kinguin.notes } : {}),
      ...(optStr(state.kinguin.description) ? { description: optStr(state.kinguin.description) } : {}),
      ...(optStr(state.kinguin.heroImage) ? { heroImage: optStr(state.kinguin.heroImage) } : {}),
      ...(optStr(state.kinguin.thumbnail) ? { thumbnail: optStr(state.kinguin.thumbnail) } : {}),
      ...(optStr(state.kinguin.video) ? { video: optStr(state.kinguin.video) } : {}),
      ...(screenshots.length > 0 ? { screenshots } : {}),
    }
  }

  return payload
}

export function validateRequestForm(state: ProductRequestFormState): FieldError[] {
  const errors: FieldError[] = []
  const pid = state.shared.productId.trim()
  if (!pid || !/^\d+$/.test(pid) || Number(pid) <= 0) {
    errors.push({ field: 'productId', message: 'Enter a valid numeric catalog Product ID.' })
  }

  const enabledList = MARKETPLACE_ORDER.filter((m) => state.enabled[m])
  if (enabledList.length === 0) {
    errors.push({ field: 'marketplaceRequests', message: 'Select at least one marketplace to submit.' })
  }

  if (state.enabled.eneba) {
    const name = state.eneba.name.trim()
    if (!name) errors.push({ field: 'eneba.name', message: 'Eneba product name is required.' })
    else if (name.length > 255) errors.push({ field: 'eneba.name', message: 'Eneba name cannot exceed 255 characters.' })
    if (!state.eneba.drmSlug.trim()) errors.push({ field: 'eneba.drmSlug', message: 'Select an Eneba DRM.' })
    if (!state.eneba.region.trim()) errors.push({ field: 'eneba.region', message: 'Select an Eneba region.' })
  }

  if (state.enabled.g2a) {
    const name = state.g2a.name.trim()
    if (!name) errors.push({ field: 'g2a.name', message: 'G2A short title is required.' })
    else if (name.length > 100) errors.push({ field: 'g2a.name', message: 'G2A title cannot exceed 100 characters.' })
  }

  if (state.enabled.kinguin) {
    const k = state.kinguin
    if (!k.name.trim()) errors.push({ field: 'kinguin.name', message: 'Kinguin product name is required.' })
    else if (k.name.trim().length > 255) errors.push({ field: 'kinguin.name', message: 'Kinguin name cannot exceed 255 characters.' })
    if (!k.regionId.trim()) errors.push({ field: 'kinguin.regionId', message: 'Select a Kinguin activation region.' })
    if (k.platforms.length === 0) errors.push({ field: 'kinguin.platforms', message: 'Pick at least one platform.' })
    else if (k.platforms.some((p) => !DIGITS_10_RE.test(p))) {
      errors.push({ field: 'kinguin.platforms', message: 'Platform IDs must be numeric (1–10 digits).' })
    }
    if (k.languages.length === 0) errors.push({ field: 'kinguin.languages', message: 'Pick at least one language.' })
    else if (k.languages.some((l) => !LOCALE_CODE_RE.test(l))) {
      errors.push({ field: 'kinguin.languages', message: 'Languages must use ll_CC format (e.g. en_US, pl_PL).' })
    }
    if (k.releaseDate.trim() && !ISO_DATE_RE.test(k.releaseDate.trim())) {
      errors.push({ field: 'kinguin.releaseDate', message: 'Release date must use YYYY-MM-DD format.' })
    }
    for (const [key, val, label] of [
      ['kinguin.steamAppId', k.steamAppId, 'Steam App ID'],
      ['kinguin.igdbId', k.igdbId, 'IGDB ID'],
      ['kinguin.pegi', k.pegi, 'PEGI'],
      ['kinguin.esrb', k.esrb, 'ESRB'],
      ['kinguin.usk', k.usk, 'USK'],
    ] as const) {
      if (val.trim() && !DIGITS_10_RE.test(val.trim())) {
        errors.push({ field: key, message: `${label} must be a non-negative integer.` })
      }
    }
    if (k.contentTypes.some((c) => !DIGITS_10_RE.test(c))) {
      errors.push({ field: 'kinguin.contentTypes', message: 'Content type IDs must be numeric (1–10 digits).' })
    }
  }

  return errors
}

const G2A_COLLAPSIBLE_FIELDS = new Set(['amount', 'duration', 'licenceType', 'link'])
const KINGUIN_OPTIONAL_FIELDS = new Set([
  'edition',
  'contentTypes',
  'activationDetailsId',
  'activationDetailsDescription',
  'keyType',
  'displayLanguagesInProductName',
  'notes',
  'adminComment',
  'igdbId',
  'pegi',
  'esrb',
  'usk',
  'heroImage',
  'thumbnail',
  'video',
  'screenshots',
])

export interface MappedFormErrors {
  byField: Record<string, string>
  openRegionAdjust: boolean
  openDrmAdjust: boolean
  openCustomizeText: boolean
  openG2aExtra: boolean
  openKinguinOptional: boolean
  generalErrors: string[]
}

export function mapFieldErrors(errors: FieldError[], g2aProductType: G2aProductType = 'GamesDlc'): MappedFormErrors {
  const byField: Record<string, string> = {}
  const generalErrors: string[] = []
  let openRegionAdjust = false
  let openDrmAdjust = false
  let openCustomizeText = false
  let openG2aExtra = false
  let openKinguinOptional = false

  for (const err of errors) {
    const raw = err.field.replace(/\[\d+\]$/, '')
    if (!byField[raw]) byField[raw] = err.message
    const [prefix, subField] = raw.split('.')
    if (prefix === 'eneba' || prefix === 'g2a' || prefix === 'kinguin') {
      if (subField === 'region' || subField === 'regionId') openRegionAdjust = true
      if (subField === 'drmSlug' || subField === 'drm') openDrmAdjust = true
      if (subField === 'name' || subField === 'description') {
        if (!(prefix === 'g2a' && subField === 'name')) openCustomizeText = true
      }
      if (prefix === 'g2a' && subField && G2A_COLLAPSIBLE_FIELDS.has(subField)) {
        const promoted = shouldHighlightG2aOfferDetails(g2aProductType) && (subField === 'amount' || subField === 'duration')
        if (!promoted) openG2aExtra = true
      }
      if (prefix === 'kinguin' && subField && KINGUIN_OPTIONAL_FIELDS.has(subField)) {
        openKinguinOptional = true
      }
    } else if (raw !== 'productId') {
      generalErrors.push(err.message)
    }
  }

  return {
    byField,
    openRegionAdjust,
    openDrmAdjust,
    openCustomizeText,
    openG2aExtra,
    openKinguinOptional,
    generalErrors,
  }
}

export function countKinguinOptionalSet(draft: KinguinFormDraft): number {
  return [
    draft.edition.trim(),
    draft.contentTypes.length > 0 ? '1' : '',
    draft.activationDetailsId.trim(),
    draft.activationDetailsDescription.trim(),
    draft.keyType.trim(),
    draft.displayLanguagesInProductName ? '1' : '',
    draft.notes.length > 0 ? '1' : '',
    draft.adminComment.trim(),
    draft.igdbId.trim(),
    draft.pegi.trim(),
    draft.esrb.trim(),
    draft.usk.trim(),
    draft.heroImage.trim(),
    draft.thumbnail.trim(),
    draft.video.trim(),
    parseScreenshotsText(draft.screenshotsText).length > 0 ? '1' : '',
  ].filter(Boolean).length
}

export function countG2aCollapsibleSet(draft: G2aFormDraft): number {
  const highlighted = shouldHighlightG2aOfferDetails(draft.productType)
  const fields = highlighted
    ? [draft.licenceType, draft.link]
    : [draft.amount, draft.duration, draft.licenceType, draft.link]
  return fields.filter((v) => v.trim().length > 0).length
}

export function formatPlatformLabel(platform: PlatformEnum): string {
  if (platform === 'G2a') return 'G2A'
  if (platform === 'K4g') return 'K4G'
  return platform
}

export function submissionStatusBadgeVariant(status?: ProductRequestSubmissionStatus): 'sky' | 'emerald' | 'danger' | 'neutral' {
  if (status === 'Queued') return 'sky'
  if (status === 'Sent') return 'emerald'
  if (status === 'Failed') return 'danger'
  return 'neutral'
}

export function hasQueuedSubmission(request: ProductRequest | null | undefined): boolean {
  return Boolean(request?.submissions.some((s) => s.status === 'Queued'))
}

export function formatRequestTimestamp(iso: string): { date: string; time: string } {
  const match = iso.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/)
  if (match) return { date: match[1], time: match[2] }
  const dt = new Date(iso)
  if (Number.isNaN(dt.getTime())) return { date: iso, time: '' }
  const full = dt.toISOString()
  return { date: full.slice(0, 10), time: full.slice(11, 16) }
}

export interface CatalogProductSeed {
  id: number
  name: string
  releaseDate?: string | null
  isPreorder?: boolean
  steamAppId?: string | null
}

/** Applies a Main Panel product selection to shared fields + Kinguin releaseDate/deliveryType hints. */
export function applyCatalogProductToForm(
  state: ProductRequestFormState,
  product: CatalogProductSeed,
  canSeedName: boolean,
  loaded: LoadedMarketplaceOptions = {},
): ProductRequestFormState {
  const nextName = canSeedName ? product.name : state.shared.name
  const nextSteam = !state.shared.steamAppId.trim() && product.steamAppId ? product.steamAppId : state.shared.steamAppId
  const releaseDate = !state.kinguin.releaseDate.trim() ? normalizeReleaseDate(product.releaseDate) : state.kinguin.releaseDate
  const deliveryType: KinguinDeliveryType = product.isPreorder ? 'Preorder' : state.kinguin.deliveryType

  return syncSharedToMarketplaces(
    {
      ...state,
      shared: {
        ...state.shared,
        productId: String(product.id),
        name: nextName,
        steamAppId: nextSteam,
      },
      kinguin: {
        ...state.kinguin,
        releaseDate,
        deliveryType,
      },
    },
    loaded,
  ).next
}

export interface PlatformMatchItem {
  id: string | number
  name: string
  type: string
  exact: boolean
}

export interface PlatformMatchSummary {
  byPlatform: Record<'eneba' | 'g2a' | 'kinguin' | 'k4g', { exact: PlatformMatchItem[]; similar: PlatformMatchItem[] }>
  exactPlatforms: ('eneba' | 'g2a' | 'kinguin' | 'k4g')[]
  similarPlatforms: ('eneba' | 'g2a' | 'kinguin' | 'k4g')[]
  exactCount: number
  similarCount: number
  all: PlatformMatchItem[]
}

/** Classifies `/v1.0/products/search-platform-products` hits into exact vs similar matches per marketplace. */
export function classifyPlatformMatches(
  targetName: string,
  hits: { id: string | number; name: string; type: string }[],
): PlatformMatchSummary {
  const normTarget = normalizeVocab(targetName)
  const byPlatform: PlatformMatchSummary['byPlatform'] = {
    eneba: { exact: [], similar: [] },
    g2a: { exact: [], similar: [] },
    kinguin: { exact: [], similar: [] },
    k4g: { exact: [], similar: [] },
  }
  const all: PlatformMatchItem[] = []

  for (const hit of hits) {
    const typeKey = hit.type.toLowerCase() as 'eneba' | 'g2a' | 'kinguin' | 'k4g'
    if (!(typeKey in byPlatform)) continue
    const exact = normTarget.length >= 3 && normalizeVocab(hit.name) === normTarget
    const item: PlatformMatchItem = { id: hit.id, name: hit.name, type: typeKey, exact }
    all.push(item)
    if (exact) byPlatform[typeKey].exact.push(item)
    else byPlatform[typeKey].similar.push(item)
  }

  const exactPlatforms = (['eneba', 'g2a', 'kinguin', 'k4g'] as const).filter((p) => byPlatform[p].exact.length > 0)
  const similarPlatforms = (['eneba', 'g2a', 'kinguin', 'k4g'] as const).filter((p) => byPlatform[p].similar.length > 0)
  const exactCount = all.filter((i) => i.exact).length
  const similarCount = all.length - exactCount
  return { byPlatform, exactPlatforms, similarPlatforms, exactCount, similarCount, all }
}

const KINGUIN_PLATFORM_NAMES = new Map(KINGUIN_PLATFORMS.map((p) => [p.id, p.name]))
const KINGUIN_LANGUAGE_NAMES = new Map(KINGUIN_LANGUAGES.map((l) => [l.id, l.name]))

const SUBMISSION_META_KEYS = new Set([
  'id',
  'platform',
  'status',
  'failureMessage',
  'requestId',
  'createdAt',
  'updatedAt',
  'payload',
])

/** Formats requestedBy into a readable full name, or null when missing. */
export function formatRequestedByName(user: ProductRequestUser | null | undefined): string | null {
  if (!user) return null
  const full = [user.forename, user.surname]
    .map((part) => part?.trim())
    .filter(Boolean)
    .join(' ')
  return full || `User #${user.id}`
}

/** Extracts marketplace fields from either flat API submissions or a nested payload fallback. */
export function getSubmissionData(submission: ProductRequestSubmission | null | undefined): Record<string, unknown> | null {
  if (!submission) return null
  if (submission.payload && typeof submission.payload === 'object' && Object.keys(submission.payload).length > 0) {
    return submission.payload
  }
  const fields: Record<string, unknown> = {}
  for (const [key, val] of Object.entries(submission)) {
    if (SUBMISSION_META_KEYS.has(key) || val === undefined) continue
    fields[key] = val
  }
  return Object.keys(fields).length > 0 ? fields : null
}

const optScalar = (val: unknown): string =>
  val !== null && val !== undefined && String(val).trim() !== '' ? String(val) : ''

/** Hydrates a fresh ProductRequestFormState from an existing request for "Duplicate & fix". */
export function hydrateFormFromRequest(
  request: ProductRequest,
  loaded: LoadedMarketplaceOptions = {},
): {
  state: ProductRequestFormState
  hasOverrides: boolean
  hasKinguinOptional: boolean
  hasG2aExtra: boolean
} {
  const productIdStr = request.product?.id ? String(request.product.id) : ''
  const base = createInitialFormState(productIdStr)
  const enebaSub = getSubmissionData(request.submissions.find((s) => s.platform === 'Eneba'))
  const g2aSub = getSubmissionData(request.submissions.find((s) => s.platform === 'G2a'))
  const kinguinSub = getSubmissionData(request.submissions.find((s) => s.platform === 'Kinguin'))

  base.enabled = {
    eneba: Boolean(enebaSub || request.submissions.some((s) => s.platform === 'Eneba')),
    g2a: Boolean(g2aSub || request.submissions.some((s) => s.platform === 'G2a')),
    kinguin: Boolean(kinguinSub || request.submissions.some((s) => s.platform === 'Kinguin')),
  }

  const sharedName = String(
    kinguinSub?.name ?? enebaSub?.name ?? g2aSub?.name ?? request.product?.name ?? '',
  )
  const sharedDesc = String(kinguinSub?.description ?? enebaSub?.description ?? g2aSub?.description ?? '')
  const rawRegion = String(
    enebaSub?.region ??
      g2aSub?.region ??
      (typeof kinguinSub?.regionId === 'string'
        ? loaded.kinguin?.regions.find((r) => r.id === kinguinSub.regionId)?.name ?? ''
        : ''),
  )
  const rawDrm = String(
    enebaSub?.drmSlug ??
      g2aSub?.drm ??
      (Array.isArray(kinguinSub?.platforms) && kinguinSub.platforms.length > 0
        ? KINGUIN_PLATFORM_NAMES.get(String(kinguinSub.platforms[0])) ?? ''
        : ''),
  )

  base.shared = {
    productId: productIdStr,
    name: sharedName,
    description: sharedDesc,
    regionKey: findCanonicalRegionKey(rawRegion),
    drmKey: findCanonicalDrmKey(rawDrm),
    steamAppId: typeof kinguinSub?.steamAppId === 'string' ? kinguinSub.steamAppId : '',
  }

  let hasOverrides = false
  if (enebaSub) {
    base.eneba = {
      name: String(enebaSub.name ?? sharedName),
      drmSlug: String(enebaSub.drmSlug ?? ''),
      region: String(enebaSub.region ?? ''),
      description: String(enebaSub.description ?? ''),
    }
    if (base.eneba.name !== sharedName) {
      base.dirtyOverrides.enebaName = true
      hasOverrides = true
    }
    if (base.eneba.description && base.eneba.description !== sharedDesc) {
      base.dirtyOverrides.enebaDescription = true
      hasOverrides = true
    }
    if (base.eneba.region) base.dirtyOverrides.enebaRegion = !base.shared.regionKey
    if (base.eneba.drmSlug) base.dirtyOverrides.enebaDrm = !base.shared.drmKey
  }

  let hasG2aExtra = false
  if (g2aSub) {
    base.g2a = {
      productType: (typeof g2aSub.productType === 'string' ? g2aSub.productType : 'GamesDlc') as G2aProductType,
      name: String(g2aSub.name ?? sharedName),
      drm: String(g2aSub.drm ?? ''),
      device: String(g2aSub.device ?? ''),
      productKind: String(g2aSub.productKind ?? ''),
      region: String(g2aSub.region ?? ''),
      amount: String(g2aSub.amount ?? ''),
      duration: String(g2aSub.duration ?? ''),
      licenceType: String(g2aSub.licenceType ?? ''),
      description: String(g2aSub.description ?? ''),
      link: String(g2aSub.link ?? ''),
    }
    if (base.g2a.name !== sharedName) base.dirtyOverrides.g2aName = true
    if (base.g2a.description && base.g2a.description !== sharedDesc) {
      base.dirtyOverrides.g2aDescription = true
      hasOverrides = true
    }
    if (base.g2a.region) base.dirtyOverrides.g2aRegion = !base.shared.regionKey
    if (base.g2a.drm) base.dirtyOverrides.g2aDrm = !base.shared.drmKey
    hasG2aExtra = countG2aCollapsibleSet(base.g2a) > 0
  }

  let hasKinguinOptional = false
  if (kinguinSub) {
    base.kinguin = {
      steamAppId: String(kinguinSub.steamAppId ?? ''),
      name: String(kinguinSub.name ?? sharedName),
      deliveryType: (kinguinSub.deliveryType === 'Preorder' ? 'Preorder' : 'Instant') as KinguinDeliveryType,
      regionId: String(kinguinSub.regionId ?? ''),
      releaseDate: String(kinguinSub.releaseDate ?? ''),
      platforms: Array.isArray(kinguinSub.platforms) ? kinguinSub.platforms.map(String) : [],
      languages: Array.isArray(kinguinSub.languages) ? kinguinSub.languages.map(String) : [],
      edition: String(kinguinSub.edition ?? ''),
      contentTypes: Array.isArray(kinguinSub.contentTypes) ? kinguinSub.contentTypes.map(String) : [],
      activationDetailsId: String(kinguinSub.activationDetailsId ?? ''),
      activationDetailsDescription: String(kinguinSub.activationDetailsDescription ?? ''),
      keyType: String(kinguinSub.keyType ?? ''),
      displayLanguagesInProductName: Boolean(kinguinSub.displayLanguagesInProductName),
      notes: Array.isArray(kinguinSub.notes) ? kinguinSub.notes.map(String) : [],
      adminComment: String(kinguinSub.adminComment ?? ''),
      description: String(kinguinSub.description ?? ''),
      igdbId: optScalar(kinguinSub.igdbId),
      pegi: optScalar(kinguinSub.pegi),
      esrb: optScalar(kinguinSub.esrb),
      usk: optScalar(kinguinSub.usk),
      heroImage: String(kinguinSub.heroImage ?? ''),
      thumbnail: String(kinguinSub.thumbnail ?? ''),
      video: String(kinguinSub.video ?? ''),
      screenshotsText: Array.isArray(kinguinSub.screenshots) ? kinguinSub.screenshots.join('\n') : '',
    }
    if (base.kinguin.name !== sharedName) {
      base.dirtyOverrides.kinguinName = true
      hasOverrides = true
    }
    if (base.kinguin.description && base.kinguin.description !== sharedDesc) {
      base.dirtyOverrides.kinguinDescription = true
      hasOverrides = true
    }
    if (base.kinguin.regionId) base.dirtyOverrides.kinguinRegion = true
    if (base.kinguin.platforms.length > 0) base.dirtyOverrides.kinguinPlatforms = true
    hasKinguinOptional = countKinguinOptionalSet(base.kinguin) > 0
  }

  return {
    state: base,
    hasOverrides,
    hasKinguinOptional,
    hasG2aExtra,
  }
}

/** Produces a concise 1-line business summary for a submission row without needing raw JSON. */
export function formatSubmissionSummary(
  submission: ProductRequestSubmission,
  kinguinRegions: KinguinOption[] = [],
): string {
  const p = getSubmissionData(submission)
  if (!p) return ''

  if (submission.platform === 'Eneba') {
    const parts = [p.region, p.drmSlug].filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    return parts.join(' · ')
  }

  if (submission.platform === 'G2a') {
    const typeLabel = G2A_PRODUCT_TYPES.find((t) => t.value === p.productType)?.label ?? (typeof p.productType === 'string' ? p.productType : '')
    const parts = [typeLabel, p.region, p.drm, p.device].filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    return parts.join(' · ')
  }

  if (submission.platform === 'Kinguin') {
    const regionLabel =
      typeof p.regionId === 'string'
        ? kinguinRegions.find((r) => r.id === p.regionId)?.name ?? `Region #${p.regionId}`
        : ''
    const firstPlatform =
      Array.isArray(p.platforms) && p.platforms.length > 0
        ? KINGUIN_PLATFORM_NAMES.get(String(p.platforms[0])) ?? `Platform #${p.platforms[0]}`
        : ''
    const extraPlatforms = Array.isArray(p.platforms) && p.platforms.length > 1 ? ` +${p.platforms.length - 1}` : ''
    const delivery = typeof p.deliveryType === 'string' ? p.deliveryType : ''
    const langCount = Array.isArray(p.languages) && p.languages.length > 0 ? `${p.languages.length} lang${p.languages.length === 1 ? '' : 's'}` : ''
    return [regionLabel, firstPlatform ? `${firstPlatform}${extraPlatforms}` : '', delivery, langCount].filter(Boolean).join(' · ')
  }

  return ''
}

export interface FormattedPayloadField {
  label: string
  value: string
  fullWidth?: boolean
}

/** Converts a submission payload into labeled human-readable pairs (short fields first, full-width last). */
export function formatSubmissionFields(
  submission: ProductRequestSubmission,
  kinguinRegions: KinguinOption[] = [],
): FormattedPayloadField[] {
  const p = getSubmissionData(submission)
  if (!p) return []

  const fields: FormattedPayloadField[] = []
  const push = (label: string, val: unknown, fullWidth = false) => {
    if (val === undefined || val === null || val === '') return
    if (Array.isArray(val)) {
      if (val.length === 0) return
      fields.push({ label, value: val.join(', '), fullWidth })
      return
    }
    fields.push({ label, value: String(val), fullWidth })
  }

  push('Title', p.name)
  if (submission.platform === 'Eneba') {
    push('Region', p.region)
    push('DRM slug', p.drmSlug)
    push('Description', p.description, true)
  } else if (submission.platform === 'G2a') {
    const typeLabel = G2A_PRODUCT_TYPES.find((t) => t.value === p.productType)?.label ?? p.productType
    push('Product type', typeLabel)
    push('Region', p.region)
    push('DRM', p.drm)
    push('Device', p.device)
    push('Product kind', p.productKind)
    push('Amount', p.amount)
    push('Duration', p.duration)
    push('Licence type', p.licenceType)
    push('Link', p.link, true)
    push('Description', p.description, true)
  } else if (submission.platform === 'Kinguin') {
    const regionName =
      typeof p.regionId === 'string' ? kinguinRegions.find((r) => r.id === p.regionId)?.name ?? p.regionId : undefined
    push('Delivery', p.deliveryType)
    push('Region', regionName ? `${regionName} (#${p.regionId})` : undefined)
    if (Array.isArray(p.platforms) && p.platforms.length > 0) {
      push(
        'Platforms',
        p.platforms.map((id) => `${KINGUIN_PLATFORM_NAMES.get(String(id)) ?? 'Platform'} (#${id})`).join(', '),
      )
    }
    push('Steam App ID', p.steamAppId)
    push('Release date', p.releaseDate)
    push('Edition', p.edition)
    push('Key type', p.keyType)
    push('PEGI / USK', [optScalar(p.pegi) ? `PEGI ${p.pegi}` : '', optScalar(p.usk) ? `USK ${p.usk}` : ''].filter(Boolean).join(' · '))
    if (Array.isArray(p.screenshots) && p.screenshots.length > 0) {
      push('Screenshots', `${p.screenshots.length} attached`)
    }
    if (Array.isArray(p.languages) && p.languages.length > 0) {
      push(
        'Languages',
        p.languages.map((code) => KINGUIN_LANGUAGE_NAMES.get(String(code)) ?? String(code)).join(', '),
        p.languages.length > 3,
      )
    }
    push('Description', p.description, true)
  }

  return fields
}
