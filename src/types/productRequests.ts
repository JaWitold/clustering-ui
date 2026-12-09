export type MarketplaceId = 'eneba' | 'g2a' | 'kinguin'

export type PlatformEnum = 'Eneba' | 'Kinguin' | 'G2a' | 'K4g'

export type PlatformSearchType = 'eneba' | 'g2a' | 'kinguin' | 'k4g'

export type ProductRequestSubmissionStatus = 'Queued' | 'Sent' | 'Failed'

export type G2aProductType = 'GamesDlc' | 'GiftCards' | 'Subscriptions' | 'SoftwarePrograms' | 'Other'

export type KinguinDeliveryType = 'Instant' | 'Preorder'

export interface EnebaProductRegion {
  name: string
}

export interface EnebaDrm {
  slug: string
  name: string
}

export interface EnebaFormOptions {
  regions: EnebaProductRegion[]
  drms: EnebaDrm[]
}

export interface G2aFormOptions {
  drms: string[]
  devices: string[]
  productKinds: string[]
  regions: string[]
  amounts: string[]
  durations: string[]
  licenceTypes: string[]
}

export interface KinguinOption {
  id: string
  name: string
}

export interface KinguinFormOptions {
  activationDetails: KinguinOption[]
  regions: KinguinOption[]
  notes: KinguinOption[]
}

export interface KinguinSteamProduct {
  name: string
  description: string | null
  heroImage: string | null
  screenshots: string[]
  languages: string[]
  releaseDate: string | null
  pegi: number | null
  usk: number | null
}

export interface EnebaProductRequestInput {
  name: string
  drmSlug: string
  region: string
  description?: string
}

export interface G2aProductRequestInput {
  productType: G2aProductType
  name: string
  drm?: string
  device?: string
  productKind?: string
  region?: string
  amount?: string
  duration?: string
  licenceType?: string
  description?: string
  link?: string
}

export interface KinguinProductRequestInput {
  name: string
  platforms: string[]
  languages: string[]
  regionId: string
  deliveryType: KinguinDeliveryType
  edition?: string
  contentTypes?: string[]
  activationDetailsId?: string
  activationDetailsDescription?: string
  releaseDate?: string
  keyType?: string
  steamAppId?: string
  igdbId?: string
  pegi?: string
  esrb?: string
  usk?: string
  displayLanguagesInProductName?: boolean
  adminComment?: string
  notes?: string[]
  description?: string
  heroImage?: string
  thumbnail?: string
  video?: string
  screenshots?: string[]
}

export interface CreateProductRequestPayload {
  productId: number
  eneba?: EnebaProductRequestInput
  g2a?: G2aProductRequestInput
  kinguin?: KinguinProductRequestInput
}

export interface ProductRequestProduct {
  id: number
  name: string | null
}

export interface ProductRequestUser {
  id: number
  forename: string | null
  surname: string | null
}

export interface ProductRequestSubmission {
  id: number
  status?: ProductRequestSubmissionStatus
  failureMessage: string | null
  requestId: string | null
  createdAt: string
  updatedAt: string
  platform: PlatformEnum
  /** Flattened submission fields returned directly by the v2 API. */
  name?: string | null
  drmSlug?: string | null
  region?: string | null
  description?: string | null
  productType?: G2aProductType | null
  drm?: string | null
  device?: string | null
  productKind?: string | null
  amount?: string | null
  duration?: string | null
  licenceType?: string | null
  link?: string | null
  title?: string | null
  edition?: string | null
  platforms?: string[]
  contentTypes?: string[]
  languages?: string[]
  regionId?: string | null
  activationDetailsId?: string | null
  activationDetailsDescription?: string | null
  deliveryType?: KinguinDeliveryType | null
  releaseDate?: string | null
  keyType?: string | null
  steamAppId?: string | null
  igdbId?: string | null
  pegi?: string | null
  esrb?: string | null
  usk?: string | null
  displayLanguagesInProductName?: boolean
  adminComment?: string | null
  notes?: string[]
  heroImage?: string | null
  thumbnail?: string | null
  video?: string | null
  screenshots?: string[]
  /** Optional legacy nested payload fallback for tests or older mocks. */
  payload?: Record<string, unknown> | null
}

export interface ProductRequest {
  id: number
  submissions: ProductRequestSubmission[]
  createdAt: string
  product: ProductRequestProduct | null
  requestedBy: ProductRequestUser | null
}

export interface FieldError {
  field: string
  message: string
}

export type MarketplaceOptionsMap = {
  eneba: EnebaFormOptions
  g2a: G2aFormOptions
  kinguin: KinguinFormOptions
}
