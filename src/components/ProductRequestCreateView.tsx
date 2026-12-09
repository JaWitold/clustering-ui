import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertCircle, AlertTriangle, Check, ChevronDown, Download, Loader2, RotateCcw, SlidersHorizontal } from 'lucide-react'
import { ApiError } from '../api/client'
import { productRequestsApi } from '../api/productRequests'
import { getCatalogProduct, searchPlatformProducts, type CatalogProductOption, type PlatformProductHit } from '../api/products'
import { href, navigate, setLeaveGuard, useRoute } from '../router'
import type {
  EnebaFormOptions,
  FieldError,
  G2aFormOptions,
  G2aProductType,
  KinguinDeliveryType,
  KinguinFormOptions,
  KinguinSteamProduct,
  MarketplaceId,
} from '../types/productRequests'
import { buildCanonicalDrmOptions, buildCanonicalRegionOptions } from '../utils/marketplaceMapping'
import {
  applyCatalogProductToForm,
  applySteamPrefill,
  buildCreatePayload,
  classifyPlatformMatches,
  countG2aCollapsibleSet,
  countKinguinOptionalSet,
  createInitialFormState,
  DIGITS_10_RE,
  extractInitialProductId,
  G2A_PRODUCT_TYPES,
  getAllMissingSummary,
  getMarketplaceCompleteness,
  hydrateFormFromRequest,
  KINGUIN_CONTENT_TYPES,
  KINGUIN_DELIVERY_TYPES,
  KINGUIN_KEY_TYPES,
  KINGUIN_LANGUAGES,
  KINGUIN_PLATFORMS,
  LOCALE_CODE_RE,
  mapFieldErrors,
  MARKETPLACE_META,
  MARKETPLACE_ORDER,
  parseScreenshotsText,
  resetOverrideField,
  shouldHighlightG2aOfferDetails,
  syncSharedToMarketplaces,
  validateRequestForm,
  type DirtyOverrides,
  type LoadedMarketplaceOptions,
  type ProductRequestFormState,
} from '../utils/productRequests'
import {
  CreatableCombobox,
  CreatableMultiSelect,
  SearchableCombobox,
  type ComboboxOption,
} from './MarketplaceCombobox'
import { ProductCombobox } from './ProductCombobox'
import { Button, ErrorBox, IsoDateInput, PageHeader, SegmentedControl, SelectField } from './ui'
import { Badge } from './ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from './ui/card'
import { Checkbox } from './ui/checkbox'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from './ui/collapsible'
import { Input } from './ui/input'
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover'
import { Textarea } from './ui/textarea'

const PLATFORM_DISPLAY_NAMES: Record<string, string> = {
  eneba: 'Eneba',
  g2a: 'G2A',
  kinguin: 'Kinguin',
  k4g: 'K4G',
}

function formatLookupPlatformName(type: string): string {
  return PLATFORM_DISPLAY_NAMES[type.toLowerCase()] ?? type
}

interface OptionsState<T> {
  loading: boolean
  data: T | null
  error: string | null
  status?: number
}

const FieldLabel: React.FC<{
  htmlFor?: string
  label: string
  required?: boolean
  right?: React.ReactNode
}> = ({ htmlFor, label, required, right }) => (
  <div className="flex items-baseline justify-between gap-2 mb-1.5">
    <label htmlFor={htmlFor} className="text-xs font-medium text-foreground">
      {label}
      {required && <span className="text-destructive ml-0.5">*</span>}
    </label>
    {right}
  </div>
)

const FieldHintError: React.FC<{ error?: string; hint?: string }> = ({ error, hint }) => {
  if (error) return <p className="text-[11px] text-destructive mt-1">{error}</p>
  if (hint) return <p className="text-[11px] text-muted-foreground mt-1">{hint}</p>
  return null
}

const ResetButton: React.FC<{ onClick: () => void }> = ({ onClick }) => (
  <button
    type="button"
    onClick={onClick}
    className="inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary/50 rounded px-1"
  >
    <RotateCcw className="size-2.5" />
    <span>Reset to shared</span>
  </button>
)

export const ProductRequestCreateView: React.FC = () => {
  const { query } = useRoute()
  const initialProductId = extractInitialProductId(query)
  const fromRequestId = query.fromRequest && /^\d+$/.test(query.fromRequest) ? Number(query.fromRequest) : null

  const [form, setForm] = useState<ProductRequestFormState>(() => createInitialFormState(initialProductId))
  const [selectedProduct, setSelectedProduct] = useState<CatalogProductOption | null>(null)
  const [sourceBanner, setSourceBanner] = useState<string | null>(null)
  const [dirty, setDirty] = useState(false)
  const submittedRef = useRef(false)
  const nameFromCatalogRef = useRef(false)

  const [enebaOpts, setEnebaOpts] = useState<OptionsState<EnebaFormOptions>>({ loading: false, data: null, error: null })
  const [g2aOpts, setG2aOpts] = useState<OptionsState<G2aFormOptions>>({ loading: false, data: null, error: null })
  const [kinguinOpts, setKinguinOpts] = useState<OptionsState<KinguinFormOptions>>({ loading: false, data: null, error: null })

  const [steamDrawerOpen, setSteamDrawerOpen] = useState(false)
  const [steamCache, setSteamCache] = useState<Record<string, KinguinSteamProduct>>({})
  const [steamLoading, setSteamLoading] = useState(false)
  const [steamStatusNote, setSteamStatusNote] = useState<{ tone: 'success' | 'warning' | 'error'; text: string } | null>(null)

  const [adjustRegionOpen, setAdjustRegionOpen] = useState(false)
  const [adjustDrmOpen, setAdjustDrmOpen] = useState(false)
  const [customizeTextOpen, setCustomizeTextOpen] = useState(false)
  const [g2aExtraOpen, setG2aExtraOpen] = useState(false)
  const [kinguinOptionalOpen, setKinguinOptionalOpen] = useState(false)

  const [fieldErrors, setFieldErrors] = useState<FieldError[]>([])
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [manageForbidden, setManageForbidden] = useState(false)
  const [submitting, setSubmitting] = useState(false)

  const [platformHits, setPlatformHits] = useState<PlatformProductHit[]>([])
  const [platformCheckLoading, setPlatformCheckLoading] = useState(false)
  const [platformCheckError, setPlatformCheckError] = useState<string | null>(null)

  const loadedOptions: LoadedMarketplaceOptions = useMemo(
    () => ({
      eneba: enebaOpts.data,
      g2a: g2aOpts.data,
      kinguin: kinguinOpts.data,
    }),
    [enebaOpts.data, g2aOpts.data, kinguinOpts.data],
  )
  const loadedOptionsRef = useRef<LoadedMarketplaceOptions>(loadedOptions)
  useEffect(() => {
    loadedOptionsRef.current = loadedOptions
  }, [loadedOptions])

  useEffect(() => {
    return setLeaveGuard(() => {
      if (!dirty || submittedRef.current) return true
      return window.confirm('You have unsaved changes in this product request. Leave anyway?')
    })
  }, [dirty])

  // Resolve deep-linked ?fromRequest=<id> or ?productId=<id> on mount.
  useEffect(() => {
    let cancelled = false
    if (fromRequestId !== null) {
      productRequestsApi
        .get(fromRequestId)
        .then(async (req) => {
          if (cancelled) return
          const hydrated = hydrateFormFromRequest(req, loadedOptionsRef.current)
          setForm(hydrated.state)
          setCustomizeTextOpen(hydrated.hasOverrides)
          setG2aExtraOpen(hydrated.hasG2aExtra)
          setKinguinOptionalOpen(hydrated.hasKinguinOptional)
          setSourceBanner(`Duplicated from Request #${fromRequestId}. Review and adjust fields before queuing.`)
          if (req.product) {
            const prod = await getCatalogProduct(req.product.id).catch(() => null)
            if (!cancelled) {
              setSelectedProduct(prod ?? { id: req.product.id, name: req.product.name || `Product #${req.product.id}` })
            }
          }
        })
        .catch(() => {})
      return () => {
        cancelled = true
      }
    }

    if (initialProductId) {
      const pid = Number(initialProductId)
      getCatalogProduct(pid)
        .then((prod) => {
          if (cancelled) return
          const resolved = prod ?? { id: pid, name: `Product #${pid}` }
          setSelectedProduct(resolved)
          if (prod) {
            setForm((prev) => {
              const canSeedName = !prev.shared.name.trim()
              nameFromCatalogRef.current = canSeedName
              return applyCatalogProductToForm(prev, prod, canSeedName, loadedOptionsRef.current)
            })
          }
        })
        .catch(() => {})
    }
    return () => {
      cancelled = true
    }
  }, [fromRequestId, initialProductId])

  const loadMarketplaceOptions = useCallback(async (marketplace: MarketplaceId, forceRefresh = false) => {
    const updateTarget = (next: OptionsState<EnebaFormOptions | G2aFormOptions | KinguinFormOptions>) => {
      if (marketplace === 'eneba') setEnebaOpts(next as OptionsState<EnebaFormOptions>)
      else if (marketplace === 'g2a') setG2aOpts(next as OptionsState<G2aFormOptions>)
      else setKinguinOpts(next as OptionsState<KinguinFormOptions>)
    }
    const startLoading = () => {
      if (marketplace === 'eneba') setEnebaOpts((prev) => ({ ...prev, loading: true, error: null, status: undefined }))
      else if (marketplace === 'g2a') setG2aOpts((prev) => ({ ...prev, loading: true, error: null, status: undefined }))
      else setKinguinOpts((prev) => ({ ...prev, loading: true, error: null, status: undefined }))
    }

    startLoading()
    try {
      const data = await productRequestsApi.getOptions(marketplace, { forceRefresh })
      const nextLoaded: LoadedMarketplaceOptions = {
        ...loadedOptionsRef.current,
        [marketplace]: data,
      }
      loadedOptionsRef.current = nextLoaded
      updateTarget({ loading: false, data, error: null })
      setForm((prev) => syncSharedToMarketplaces(prev, nextLoaded).next)
    } catch (caught) {
      const status = caught instanceof ApiError ? caught.status : undefined
      const message =
        status === 403
          ? 'Missing ProductRequests:list permission.'
          : status === 503
            ? 'Options unavailable'
            : caught instanceof Error
              ? caught.message
              : 'Options unavailable'
      updateTarget({ loading: false, data: null, error: message, status })
    }
  }, [])

  useEffect(() => {
    if (form.enabled.eneba && !enebaOpts.data && !enebaOpts.loading && !enebaOpts.error) {
      void loadMarketplaceOptions('eneba')
    }
    if (form.enabled.g2a && !g2aOpts.data && !g2aOpts.loading && !g2aOpts.error) {
      void loadMarketplaceOptions('g2a')
    }
    if (form.enabled.kinguin && !kinguinOpts.data && !kinguinOpts.loading && !kinguinOpts.error) {
      void loadMarketplaceOptions('kinguin')
    }
  }, [
    form.enabled,
    enebaOpts.data,
    enebaOpts.loading,
    enebaOpts.error,
    g2aOpts.data,
    g2aOpts.loading,
    g2aOpts.error,
    kinguinOpts.data,
    kinguinOpts.loading,
    kinguinOpts.error,
    loadMarketplaceOptions,
  ])

  const syncPreview = useMemo(() => syncSharedToMarketplaces(form, loadedOptions), [form, loadedOptions])
  const unmatchedRegions = syncPreview.unmatchedRegions
  const unmatchedDrms = syncPreview.unmatchedDrms
  const showRegionOverrideRow = adjustRegionOpen || (Boolean(form.shared.regionKey) && unmatchedRegions.length > 0)
  const showDrmOverrideRow =
    adjustDrmOpen || (Boolean(form.shared.drmKey) && unmatchedDrms.some((m) => m !== 'kinguin'))

  const updateForm = (updater: (prev: ProductRequestFormState) => ProductRequestFormState, resyncShared = false) => {
    setDirty(true)
    setForm((prev) => {
      const updated = updater(prev)
      return resyncShared ? syncSharedToMarketplaces(updated, loadedOptions).next : updated
    })
  }

  const platformLookupQuery = (form.shared.name.trim() || selectedProduct?.name.trim() || '').trim()

  useEffect(() => {
    if (platformLookupQuery.length < 3) {
      const t = window.setTimeout(() => {
        setPlatformHits([])
        setPlatformCheckLoading(false)
        setPlatformCheckError(null)
      }, 0)
      return () => window.clearTimeout(t)
    }

    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      setPlatformCheckLoading(true)
      setPlatformCheckError(null)
      searchPlatformProducts(platformLookupQuery, { signal: controller.signal })
        .then((hits) => {
          if (!controller.signal.aborted) {
            setPlatformHits(hits)
            setPlatformCheckLoading(false)
          }
        })
        .catch((caught) => {
          if (controller.signal.aborted || (caught instanceof DOMException && caught.name === 'AbortError')) return
          setPlatformHits([])
          setPlatformCheckLoading(false)
          setPlatformCheckError(caught instanceof Error ? caught.message : 'Marketplace duplicate check unavailable')
        })
    }, 350)

    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [platformLookupQuery])

  const platformMatches = useMemo(
    () => classifyPlatformMatches(platformLookupQuery, platformHits),
    [platformLookupQuery, platformHits],
  )

  const handleSelectCatalogProduct = (product: CatalogProductOption | null) => {
    setSelectedProduct(product)
    setDirty(true)
    setForm((prev) => {
      if (!product) {
        return {
          ...prev,
          shared: { ...prev.shared, productId: '' },
        }
      }
      const canSeedName = !prev.shared.name.trim() || nameFromCatalogRef.current
      if (canSeedName) nameFromCatalogRef.current = true
      return applyCatalogProductToForm(prev, product, canSeedName, loadedOptions)
    })
  }

  const toggleMarketplace = (m: MarketplaceId, checked: boolean) => {
    updateForm(
      (prev) => ({
        ...prev,
        enabled: { ...prev.enabled, [m]: checked },
      }),
      true,
    )
  }

  const handleResetOverride = (key: keyof DirtyOverrides) => {
    setDirty(true)
    setForm((prev) => resetOverrideField(prev, key, loadedOptions))
  }

  const applySteamData = (steam: KinguinSteamProduct, appId: string, fromCache: boolean) => {
    let optionalOpened = false
    nameFromCatalogRef.current = false
    updateForm((prev) => {
      const applied = applySteamPrefill(prev, steam, appId, loadedOptions)
      optionalOpened = applied.kinguinOptionalFilled
      return applied.next
    })
    if (optionalOpened) setKinguinOptionalOpen(true)
    setSteamStatusNote({
      tone: 'success',
      text: fromCache ? `Prefilled · Cached (#${appId})` : `Prefilled from Steam (#${appId})`,
    })
  }

  const handleFetchFromSteam = async () => {
    const appId = form.shared.steamAppId.trim()
    if (!DIGITS_10_RE.test(appId)) {
      setSteamStatusNote({ tone: 'error', text: 'Enter a valid numeric Steam App ID.' })
      return
    }
    if (steamCache[appId]) {
      applySteamData(steamCache[appId], appId, true)
      return
    }

    setSteamLoading(true)
    setSteamStatusNote(null)
    try {
      const steam = await productRequestsApi.fetchKinguinSteamProduct(appId)
      setSteamCache((prev) => ({ ...prev, [appId]: steam }))
      applySteamData(steam, appId, false)
    } catch (caught) {
      if (caught instanceof ApiError && caught.status === 403) {
        setManageForbidden(true)
        setSteamStatusNote({ tone: 'error', text: 'Missing ProductRequests:manage permission.' })
      } else if (caught instanceof ApiError && caught.status === 404) {
        setSteamStatusNote({ tone: 'warning', text: `Steam App #${appId} not found.` })
      } else if (caught instanceof ApiError && caught.status === 503) {
        setSteamStatusNote({ tone: 'error', text: 'Steam prefill unavailable (503).' })
      } else {
        setSteamStatusNote({
          tone: 'error',
          text: caught instanceof Error ? caught.message : 'Failed to fetch Steam product.',
        })
      }
    } finally {
      setSteamLoading(false)
    }
  }

  const applyErrors = (errors: FieldError[]) => {
    setFieldErrors(errors)
    const mapped = mapFieldErrors(errors, form.g2a.productType)
    if (mapped.openRegionAdjust) setAdjustRegionOpen(true)
    if (mapped.openDrmAdjust) setAdjustDrmOpen(true)
    if (mapped.openCustomizeText) setCustomizeTextOpen(true)
    if (mapped.openG2aExtra) setG2aExtraOpen(true)
    if (mapped.openKinguinOptional) setKinguinOptionalOpen(true)
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setSubmitError(null)
    const clientErrors = validateRequestForm(form)
    if (clientErrors.length > 0) {
      applyErrors(clientErrors)
      setSubmitError('Please resolve the highlighted fields before queuing submissions.')
      return
    }

    setFieldErrors([])
    setSubmitting(true)
    try {
      const created = await productRequestsApi.create(buildCreatePayload(form))
      submittedRef.current = true
      setDirty(false)
      navigate(href(['requests', created.id], { created: 1 }))
    } catch (caught) {
      if (caught instanceof ApiError && caught.status === 403) {
        setManageForbidden(true)
        setSubmitError('You do not have ProductRequests:manage permission to submit new product requests.')
      } else if (caught instanceof ApiError && caught.status === 404) {
        applyErrors([{ field: 'productId', message: caught.message || 'Catalog product not found.' }])
        setSubmitError(caught.message || 'Catalog product not found.')
      } else if (caught instanceof ApiError && caught.status === 422 && Array.isArray(caught.data)) {
        applyErrors(caught.data as FieldError[])
        setSubmitError('Validation failed. Review the highlighted fields below.')
      } else {
        setSubmitError(caught instanceof Error ? caught.message : 'Failed to queue product request.')
      }
    } finally {
      setSubmitting(false)
    }
  }

  const enabledMarketplaces = useMemo(() => MARKETPLACE_ORDER.filter((m) => form.enabled[m]), [form.enabled])
  const completeness = useMemo(
    () => ({
      eneba: getMarketplaceCompleteness(form, 'eneba'),
      g2a: getMarketplaceCompleteness(form, 'g2a'),
      kinguin: getMarketplaceCompleteness(form, 'kinguin'),
    }),
    [form],
  )
  const missingSummary = useMemo(() => getAllMissingSummary(form), [form])
  const mappedErrors = useMemo(() => mapFieldErrors(fieldErrors, form.g2a.productType), [fieldErrors, form.g2a.productType])

  const canonicalRegionOptions: ComboboxOption[] = useMemo(
    () => buildCanonicalRegionOptions(loadedOptions).map((o) => ({ value: o.key, label: o.label })),
    [loadedOptions],
  )
  const canonicalDrmOptions: ComboboxOption[] = useMemo(
    () => buildCanonicalDrmOptions(loadedOptions, KINGUIN_PLATFORMS).map((o) => ({ value: o.key, label: o.label })),
    [loadedOptions],
  )

  const enebaDrmOptions: ComboboxOption[] = useMemo(
    () => (enebaOpts.data?.drms ?? []).map((d) => ({ value: d.slug, label: d.name, hint: d.slug })),
    [enebaOpts.data],
  )
  const enebaRegionOptions: ComboboxOption[] = useMemo(
    () => (enebaOpts.data?.regions ?? []).map((r) => ({ value: r.name, label: r.name })),
    [enebaOpts.data],
  )
  const g2aOptionsMap = useMemo(() => {
    const toOpts = (items?: string[]): ComboboxOption[] => (items ?? []).map((v) => ({ value: v, label: v }))
    return {
      drms: toOpts(g2aOpts.data?.drms),
      devices: toOpts(g2aOpts.data?.devices),
      productKinds: toOpts(g2aOpts.data?.productKinds),
      regions: toOpts(g2aOpts.data?.regions),
      amounts: toOpts(g2aOpts.data?.amounts),
      durations: toOpts(g2aOpts.data?.durations),
      licenceTypes: toOpts(g2aOpts.data?.licenceTypes),
    }
  }, [g2aOpts.data])

  const kinguinRegionOptions: ComboboxOption[] = useMemo(
    () => (kinguinOpts.data?.regions ?? []).map((r) => ({ value: r.id, label: r.name, hint: r.id })),
    [kinguinOpts.data],
  )
  const kinguinActivationOptions: ComboboxOption[] = useMemo(
    () => (kinguinOpts.data?.activationDetails ?? []).map((a) => ({ value: a.id, label: a.name, hint: a.id })),
    [kinguinOpts.data],
  )
  const kinguinNotesOptions: ComboboxOption[] = useMemo(
    () => (kinguinOpts.data?.notes ?? []).map((n) => ({ value: n.id, label: n.name })),
    [kinguinOpts.data],
  )
  const kinguinPlatformOptions: ComboboxOption[] = useMemo(
    () => KINGUIN_PLATFORMS.map((p) => ({ value: p.id, label: p.name })),
    [],
  )
  const kinguinContentTypeOptions: ComboboxOption[] = useMemo(
    () => KINGUIN_CONTENT_TYPES.map((c) => ({ value: c.id, label: c.name })),
    [],
  )
  const kinguinLanguageOptions: ComboboxOption[] = useMemo(
    () => KINGUIN_LANGUAGES.map((l) => ({ value: l.id, label: l.name })),
    [],
  )
  const kinguinKeyTypeOptions: ComboboxOption[] = useMemo(
    () => KINGUIN_KEY_TYPES.map((k) => ({ value: k.id, label: k.name, hint: k.id })),
    [],
  )

  const g2aNeedsShortTitle = form.enabled.g2a && (form.shared.name.trim().length > 100 || form.dirtyOverrides.g2aName)
  const g2aNameLen = form.g2a.name.trim().length
  const g2aOfferHighlighted = shouldHighlightG2aOfferDetails(form.g2a.productType)
  const showSteamBar = form.enabled.kinguin || steamDrawerOpen
  const showMarketplaceSpecificCard = form.enabled.g2a || form.enabled.kinguin
  const canSubmit = !manageForbidden && !submitting && enabledMarketplaces.length > 0 && missingSummary.length === 0

  const getOptionState = (m: MarketplaceId) => (m === 'eneba' ? enebaOpts : m === 'g2a' ? g2aOpts : kinguinOpts)

  const kinguinRegionDisplay =
    kinguinRegionOptions.find((r) => r.value === form.kinguin.regionId)?.label ?? (form.kinguin.regionId || 'Unmatched')
  const kinguinPlatformDisplay =
    form.kinguin.platforms.length > 0
      ? form.kinguin.platforms
          .map((id) => `${KINGUIN_PLATFORMS.find((p) => p.id === id)?.name ?? 'Platform'} (#${id})`)
          .join(', ')
      : 'Unmatched'

  return (
    <form onSubmit={handleSubmit} className="max-w-4xl mx-auto flex flex-col gap-4 pb-10">
      <PageHeader
        backHref={href(['requests'])}
        backLabel="Requests"
        title="New product request"
        subtitle="Submit one catalog product to selected marketplaces."
      />

      {sourceBanner && (
        <div className="rounded-xl border border-sky-500/35 bg-sky-500/10 px-4 py-2.5 text-xs text-sky-800 dark:text-sky-200">
          {sourceBanner}
        </div>
      )}
      {manageForbidden && (
        <ErrorBox message="Read-only mode: missing ProductRequests:manage permission. Steam prefill and submission queuing are disabled; your current form entries remain intact." />
      )}
      {submitError && <ErrorBox message={submitError} />}
      {mappedErrors.generalErrors.length > 0 && <ErrorBox message={mappedErrors.generalErrors.join(' ')} />}

      {/* Target Marketplaces: compact neutral pills + non-blocking duplicate warning */}
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-medium text-muted-foreground uppercase tracking-wider mr-1">Marketplaces</span>
          {MARKETPLACE_ORDER.map((m) => {
            const checked = form.enabled[m]
            const stats = completeness[m]
            const opt = getOptionState(m)
            const missingCount = stats.required - stats.filled
            const exactOnPlatform = platformMatches.byPlatform[m].exact
            return (
              <div
                key={m}
                className={`inline-flex items-center gap-2 rounded-lg border px-2.5 py-1 text-xs transition-colors ${
                  checked ? 'border-border bg-card text-foreground shadow-2xs' : 'border-border/60 bg-background/40 text-muted-foreground'
                }`}
              >
                <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                  <Checkbox checked={checked} onCheckedChange={(val) => toggleMarketplace(m, val === true)} />
                  <span className="font-medium">{MARKETPLACE_META[m].label}</span>
                </label>
                {exactOnPlatform.length > 0 && (
                  <Badge
                    variant="warning"
                    className="gap-1 px-1.5 py-0 text-[10px]"
                    title={`Exact match found on ${MARKETPLACE_META[m].label}: ${exactOnPlatform[0].name} (#${exactOnPlatform[0].id})`}
                  >
                    <AlertTriangle className="size-2.5" />
                    <span>Exists</span>
                  </Badge>
                )}
                {checked && opt.error ? (
                  <button
                    type="button"
                    onClick={() => loadMarketplaceOptions(m, true)}
                    className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] border border-amber-500/35 bg-amber-500/10 text-amber-800 dark:text-amber-200 hover:bg-amber-500/20"
                  >
                    <AlertCircle className="size-3" />
                    <span>{opt.error} · Retry</span>
                  </button>
                ) : checked ? (
                  stats.ready ? (
                    <Badge variant="emerald" className="gap-1 px-1.5 py-0 text-[10px]">
                      <Check className="size-2.5" />
                      <span>Ready</span>
                    </Badge>
                  ) : (
                    <Badge variant="neutral" className="px-1.5 py-0 text-[10px] font-mono">
                      {missingCount} missing
                    </Badge>
                  )
                ) : null}
              </div>
            )
          })}
          {platformCheckLoading && (
            <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
              <Loader2 className="size-3 animate-spin" />
              <span>Checking platforms…</span>
            </span>
          )}
        </div>
      </div>

      {/* Section 1: Product Details */}
      <Card className="gap-3 py-3.5">
        <CardHeader className="pb-0 flex flex-row items-center justify-between gap-2">
          <CardTitle className="text-sm font-semibold">1. Product details</CardTitle>
          {!form.enabled.kinguin && (
            <button
              type="button"
              onClick={() => setSteamDrawerOpen((v) => !v)}
              className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary/50 rounded px-1.5 py-0.5"
            >
              <Download className="size-3.5" />
              <span>Prefill from Steam</span>
              <ChevronDown className={`size-3.5 transition-transform ${showSteamBar ? 'rotate-180' : ''}`} />
            </button>
          )}
        </CardHeader>

        <CardContent className="flex flex-col gap-3.5">
          {showSteamBar && (
            <div className="rounded-lg border border-border bg-muted/30 px-3 py-2 flex flex-col gap-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <label htmlFor="req-steam-app-id" className="text-xs font-medium text-foreground shrink-0">
                  Steam App ID
                </label>
                <Input
                  id="req-steam-app-id"
                  type="text"
                  inputMode="numeric"
                  value={form.shared.steamAppId}
                  onChange={(e) =>
                    updateForm(
                      (p) => ({
                        ...p,
                        shared: { ...p.shared, steamAppId: e.target.value.replace(/[^\d]/g, '') },
                      }),
                      true,
                    )
                  }
                  placeholder="e.g. 2138330"
                  className="font-mono text-xs h-8 w-36"
                />
                <Button
                  variant="outline"
                  onClick={handleFetchFromSteam}
                  disabled={manageForbidden || steamLoading || !form.shared.steamAppId.trim()}
                  className="h-8 px-2.5 text-xs shrink-0"
                >
                  <Download className={`size-3.5 ${steamLoading ? 'animate-pulse' : ''}`} />
                  <span>{steamLoading ? 'Fetching…' : 'Fetch from Steam'}</span>
                </Button>
                {steamStatusNote ? (
                  <Badge
                    variant={
                      steamStatusNote.tone === 'success'
                        ? 'emerald'
                        : steamStatusNote.tone === 'warning'
                          ? 'warning'
                          : 'danger'
                    }
                    className="gap-1"
                  >
                    {steamStatusNote.tone === 'success' && <Check className="size-3" />}
                    <span>{steamStatusNote.text}</span>
                  </Badge>
                ) : form.shared.steamAppId.trim() && steamCache[form.shared.steamAppId.trim()] ? (
                  <Badge variant="emerald">Cached in session</Badge>
                ) : (
                  <span className="text-[11px] text-muted-foreground">Copies graphics to Kinguin CDN when clicked.</span>
                )}
              </div>
              {mappedErrors.byField['kinguin.steamAppId'] && (
                <FieldHintError error={mappedErrors.byField['kinguin.steamAppId']} />
              )}
            </div>
          )}

          {/* Catalog Product & Product Name */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 items-start">
            <div>
              <FieldLabel htmlFor="req-catalog-product" label="Catalog product" required />
              <ProductCombobox
                id="req-catalog-product"
                value={selectedProduct}
                onChange={handleSelectCatalogProduct}
                invalid={Boolean(mappedErrors.byField.productId)}
              />
              <FieldHintError
                error={mappedErrors.byField.productId}
                hint={
                  selectedProduct
                    ? [
                        `Main Panel #${selectedProduct.id}`,
                        selectedProduct.releaseDate ? `Release ${selectedProduct.releaseDate.slice(0, 10)}` : '',
                        selectedProduct.isPreorder ? 'Preorder' : '',
                        selectedProduct.isDlc ? 'DLC' : '',
                      ]
                        .filter(Boolean)
                        .join(' · ')
                    : 'Search Main Panel products by name or ID.'
                }
              />
            </div>

            <div className="flex flex-col gap-2">
              <div>
                <FieldLabel
                  htmlFor="req-product-name"
                  label="Product name"
                  required
                  right={
                    <span className="text-[11px] font-mono text-muted-foreground tabular-nums">
                      {form.shared.name.trim().length}/255
                    </span>
                  }
                />
                <Input
                  id="req-product-name"
                  type="text"
                  value={form.shared.name}
                  onChange={(e) => {
                    nameFromCatalogRef.current = false
                    updateForm((p) => ({ ...p, shared: { ...p.shared, name: e.target.value } }), true)
                  }}
                  placeholder="e.g. Cyberpunk 2077: Phantom Liberty (PC)"
                  aria-invalid={Boolean(mappedErrors.byField['eneba.name'] || mappedErrors.byField['kinguin.name']) || undefined}
                  className="text-xs"
                />
                <FieldHintError error={mappedErrors.byField['eneba.name'] || mappedErrors.byField['kinguin.name']} />
              </div>

              {g2aNeedsShortTitle && (
                <div className="rounded-lg border border-amber-500/35 bg-amber-500/5 p-2.5">
                  <FieldLabel
                    htmlFor="g2a-short-title"
                    label="G2A short title (max 100)"
                    required
                    right={
                      <span className="inline-flex items-center gap-2">
                        {form.dirtyOverrides.g2aName && form.shared.name.trim().length <= 100 && (
                          <ResetButton onClick={() => handleResetOverride('g2aName')} />
                        )}
                        <span
                          className={`text-[11px] font-mono tabular-nums ${
                            g2aNameLen > 100 ? 'text-destructive font-semibold' : 'text-amber-700 dark:text-amber-300'
                          }`}
                        >
                          {g2aNameLen}/100
                        </span>
                      </span>
                    }
                  />
                  <Input
                    id="g2a-short-title"
                    type="text"
                    value={form.g2a.name}
                    onChange={(e) =>
                      updateForm((p) => ({
                        ...p,
                        dirtyOverrides: { ...p.dirtyOverrides, g2aName: true },
                        g2a: { ...p.g2a, name: e.target.value },
                      }))
                    }
                    placeholder="Shortened title for G2A (<= 100 chars)"
                    aria-invalid={g2aNameLen > 100 || Boolean(mappedErrors.byField['g2a.name']) || undefined}
                    className="text-xs"
                  />
                  <FieldHintError
                    error={
                      mappedErrors.byField['g2a.name'] ||
                      (g2aNameLen > 100 ? 'G2A limits product titles to 100 characters.' : undefined)
                    }
                  />
                </div>
              )}
            </div>
          </div>

          {platformMatches.all.length > 0 && (
            <div className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-1.5 text-xs text-amber-800 dark:text-amber-200 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <AlertTriangle className="size-3.5 shrink-0 text-warning" />
                <span className="min-w-0 break-words">
                  {platformMatches.exactCount > 0 ? (
                    <>
                      Already exists on{' '}
                      <strong className="font-semibold">
                        {platformMatches.exactPlatforms
                          .map((p) => {
                            const first = platformMatches.byPlatform[p].exact[0]
                            return `${formatLookupPlatformName(p)} (#${first.id})`
                          })
                          .join(', ')}
                      </strong>
                      {platformMatches.similarCount > 0 && (
                        <span>
                          {' '}
                          · {platformMatches.similarCount} similar on{' '}
                          {platformMatches.similarPlatforms.map(formatLookupPlatformName).join(', ')}
                        </span>
                      )}
                    </>
                  ) : (
                    <>
                      {platformMatches.similarCount} similar product{platformMatches.similarCount === 1 ? '' : 's'} found on{' '}
                      <strong className="font-semibold">
                        {platformMatches.similarPlatforms.map(formatLookupPlatformName).join(', ')}
                      </strong>
                    </>
                  )}
                </span>
              </div>
              <Popover>
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    className="inline-flex items-center gap-1 rounded border border-amber-500/40 bg-background/70 px-2 py-0.5 text-[11px] font-medium text-foreground hover:bg-background shrink-0 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary/50"
                  >
                    <span>View matches ({platformMatches.all.length})</span>
                  </button>
                </PopoverTrigger>
                <PopoverContent align="end" className="w-80 sm:w-96 p-3 flex flex-col gap-2">
                  <div className="text-xs font-semibold text-foreground">
                    Existing marketplace products for “{platformLookupQuery}”
                  </div>
                  <div className="max-h-60 overflow-y-auto divide-y divide-border/60">
                    {platformMatches.all.map((hit) => (
                      <div key={`${hit.type}-${hit.id}`} className="py-1.5 flex items-start justify-between gap-2 text-xs">
                        <div className="min-w-0">
                          <div className="text-foreground break-words">{hit.name}</div>
                          <div className="text-[11px] font-mono text-muted-foreground">
                            {formatLookupPlatformName(hit.type)} · #{hit.id}
                          </div>
                        </div>
                        <Badge variant={hit.exact ? 'warning' : 'neutral'} className="shrink-0 text-[10px]">
                          {hit.exact ? 'Exact' : 'Similar'}
                        </Badge>
                      </div>
                    ))}
                  </div>
                </PopoverContent>
              </Popover>
            </div>
          )}

          {platformCheckError && (
            <p className="text-[11px] text-muted-foreground">
              Existing marketplace duplicate check unavailable ({platformCheckError}). You can still submit requests normally.
            </p>
          )}

          {/* Shared Region & DRM / Platform */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 items-start">
            <div>
              <FieldLabel
                htmlFor="req-region"
                label="Region"
                required={form.enabled.eneba || form.enabled.kinguin}
                right={
                  enabledMarketplaces.length > 0 && (form.shared.regionKey || showRegionOverrideRow) ? (
                    <button
                      type="button"
                      onClick={() => setAdjustRegionOpen((v) => !v)}
                      className="inline-flex items-center gap-1 rounded border border-border bg-background/70 px-1.5 py-0.5 text-[11px] font-medium text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary/50"
                    >
                      <SlidersHorizontal className="size-3" />
                      <span>{showRegionOverrideRow ? 'Hide mapping' : 'Adjust'}</span>
                    </button>
                  ) : undefined
                }
              />
              <SearchableCombobox
                id="req-region"
                options={canonicalRegionOptions}
                value={form.shared.regionKey}
                onChange={(key) => updateForm((p) => ({ ...p, shared: { ...p.shared, regionKey: key } }), true)}
                placeholder="Select region…"
                searchPlaceholder="Search region…"
              />
              {enabledMarketplaces.length > 0 && (form.shared.regionKey || showRegionOverrideRow) && (
                <div className="mt-1.5 flex flex-wrap gap-1.5 text-[11px]">
                  {enabledMarketplaces.map((m) => {
                    const val =
                      m === 'eneba'
                        ? form.eneba.region
                        : m === 'g2a'
                          ? form.g2a.region
                          : form.kinguin.regionId
                            ? kinguinRegionDisplay
                            : ''
                    const missing = !val
                    return (
                      <span
                        key={m}
                        className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 border ${
                          missing
                            ? 'border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-200'
                            : 'border-border/80 bg-muted/40 text-muted-foreground'
                        }`}
                      >
                        <span className="font-medium text-foreground">{MARKETPLACE_META[m].label}:</span>
                        <span>{val || 'Unmatched'}</span>
                      </span>
                    )
                  })}
                </div>
              )}
            </div>

            <div>
              <FieldLabel
                htmlFor="req-drm"
                label="DRM / Platform"
                required={form.enabled.eneba || form.enabled.kinguin}
                right={
                  enabledMarketplaces.length > 0 && (form.shared.drmKey || showDrmOverrideRow) ? (
                    <button
                      type="button"
                      onClick={() => setAdjustDrmOpen((v) => !v)}
                      className="inline-flex items-center gap-1 rounded border border-border bg-background/70 px-1.5 py-0.5 text-[11px] font-medium text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary/50"
                    >
                      <SlidersHorizontal className="size-3" />
                      <span>{showDrmOverrideRow ? 'Hide mapping' : 'Adjust'}</span>
                    </button>
                  ) : undefined
                }
              />
              <SearchableCombobox
                id="req-drm"
                options={canonicalDrmOptions}
                value={form.shared.drmKey}
                onChange={(key) => updateForm((p) => ({ ...p, shared: { ...p.shared, drmKey: key } }), true)}
                placeholder="Select DRM / Platform…"
                searchPlaceholder="Search DRM or platform…"
              />
              {enabledMarketplaces.length > 0 && (form.shared.drmKey || showDrmOverrideRow) && (
                <div className="mt-1.5 flex flex-wrap gap-1.5 text-[11px]">
                  {enabledMarketplaces.map((m) => {
                    const val =
                      m === 'eneba'
                        ? form.eneba.drmSlug
                        : m === 'g2a'
                          ? form.g2a.drm
                          : form.kinguin.platforms.length > 0
                            ? kinguinPlatformDisplay
                            : ''
                    const missing = !val
                    return (
                      <span
                        key={m}
                        className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 border ${
                          missing
                            ? 'border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-200'
                            : 'border-border/80 bg-muted/40 text-muted-foreground'
                        }`}
                      >
                        <span className="font-medium text-foreground">{MARKETPLACE_META[m].label}:</span>
                        <span>{val || 'Unmatched'}</span>
                      </span>
                    )
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Inline Region override row */}
          {showRegionOverrideRow && enabledMarketplaces.length > 0 && (
            <div className="rounded-lg border border-border bg-muted/25 p-3 grid grid-cols-1 sm:grid-cols-3 gap-3">
              {form.enabled.eneba && (
                <div>
                  <FieldLabel
                    htmlFor="override-eneba-region"
                    label="Eneba region"
                    required
                    right={form.dirtyOverrides.enebaRegion ? <ResetButton onClick={() => handleResetOverride('enebaRegion')} /> : undefined}
                  />
                  <SearchableCombobox
                    id="override-eneba-region"
                    options={enebaRegionOptions}
                    value={form.eneba.region}
                    onChange={(val) =>
                      updateForm((p) => ({
                        ...p,
                        dirtyOverrides: { ...p.dirtyOverrides, enebaRegion: true },
                        eneba: { ...p.eneba, region: val },
                      }))
                    }
                    disabled={Boolean(enebaOpts.error)}
                    invalid={Boolean(mappedErrors.byField['eneba.region'])}
                    className={unmatchedRegions.includes('eneba') && !form.eneba.region ? 'border-amber-500 ring-2 ring-amber-500/35' : undefined}
                  />
                  <FieldHintError error={mappedErrors.byField['eneba.region']} />
                </div>
              )}
              {form.enabled.g2a && (
                <div>
                  <FieldLabel
                    htmlFor="override-g2a-region"
                    label="G2A region"
                    right={form.dirtyOverrides.g2aRegion ? <ResetButton onClick={() => handleResetOverride('g2aRegion')} /> : undefined}
                  />
                  <CreatableCombobox
                    id="override-g2a-region"
                    options={g2aOptionsMap.regions}
                    value={form.g2a.region}
                    onChange={(val) =>
                      updateForm((p) => ({
                        ...p,
                        dirtyOverrides: { ...p.dirtyOverrides, g2aRegion: true },
                        g2a: { ...p.g2a, region: val },
                      }))
                    }
                    disabled={Boolean(g2aOpts.error)}
                    className={unmatchedRegions.includes('g2a') && !form.g2a.region ? 'border-amber-500 ring-2 ring-amber-500/35' : undefined}
                  />
                </div>
              )}
              {form.enabled.kinguin && (
                <div>
                  <FieldLabel
                    htmlFor="override-kinguin-region"
                    label="Kinguin region"
                    required
                    right={form.dirtyOverrides.kinguinRegion ? <ResetButton onClick={() => handleResetOverride('kinguinRegion')} /> : undefined}
                  />
                  <SearchableCombobox
                    id="override-kinguin-region"
                    options={kinguinRegionOptions}
                    value={form.kinguin.regionId}
                    onChange={(val) =>
                      updateForm((p) => ({
                        ...p,
                        dirtyOverrides: { ...p.dirtyOverrides, kinguinRegion: true },
                        kinguin: { ...p.kinguin, regionId: val },
                      }))
                    }
                    disabled={Boolean(kinguinOpts.error)}
                    invalid={Boolean(mappedErrors.byField['kinguin.regionId'])}
                    className={unmatchedRegions.includes('kinguin') && !form.kinguin.regionId ? 'border-amber-500 ring-2 ring-amber-500/35' : undefined}
                  />
                  <FieldHintError error={mappedErrors.byField['kinguin.regionId']} />
                </div>
              )}
            </div>
          )}

          {/* Inline DRM override row (Eneba + G2A only; Kinguin platforms stay in Section 2 to avoid duplication) */}
          {showDrmOverrideRow && (form.enabled.eneba || form.enabled.g2a) && (
            <div className="rounded-lg border border-border bg-muted/25 p-3 flex flex-col gap-2">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {form.enabled.eneba && (
                  <div>
                    <FieldLabel
                      htmlFor="override-eneba-drm"
                      label="Eneba DRM"
                      required
                      right={form.dirtyOverrides.enebaDrm ? <ResetButton onClick={() => handleResetOverride('enebaDrm')} /> : undefined}
                    />
                    <SearchableCombobox
                      id="override-eneba-drm"
                      options={enebaDrmOptions}
                      value={form.eneba.drmSlug}
                      onChange={(val) =>
                        updateForm((p) => ({
                          ...p,
                          dirtyOverrides: { ...p.dirtyOverrides, enebaDrm: true },
                          eneba: { ...p.eneba, drmSlug: val },
                        }))
                      }
                      disabled={Boolean(enebaOpts.error)}
                      invalid={Boolean(mappedErrors.byField['eneba.drmSlug'])}
                      className={unmatchedDrms.includes('eneba') && !form.eneba.drmSlug ? 'border-amber-500 ring-2 ring-amber-500/35' : undefined}
                    />
                    <FieldHintError error={mappedErrors.byField['eneba.drmSlug']} />
                  </div>
                )}
                {form.enabled.g2a && (
                  <div>
                    <FieldLabel
                      htmlFor="override-g2a-drm"
                      label="G2A DRM"
                      right={form.dirtyOverrides.g2aDrm ? <ResetButton onClick={() => handleResetOverride('g2aDrm')} /> : undefined}
                    />
                    <CreatableCombobox
                      id="override-g2a-drm"
                      options={g2aOptionsMap.drms}
                      value={form.g2a.drm}
                      onChange={(val) =>
                        updateForm((p) => ({
                          ...p,
                          dirtyOverrides: { ...p.dirtyOverrides, g2aDrm: true },
                          g2a: { ...p.g2a, drm: val },
                        }))
                      }
                      disabled={Boolean(g2aOpts.error)}
                      className={unmatchedDrms.includes('g2a') && !form.g2a.drm ? 'border-amber-500 ring-2 ring-amber-500/35' : undefined}
                    />
                  </div>
                )}
              </div>
              {form.enabled.kinguin && (
                <p className="text-[11px] text-muted-foreground">
                  Kinguin platforms are configured in Section 2 below.
                </p>
              )}
            </div>
          )}

          {/* Shared Description + clear Override button */}
          <div>
            <FieldLabel
              htmlFor="req-description"
              label="Description (optional, shared)"
              right={
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setCustomizeTextOpen((v) => !v)}
                  className="h-6 px-2 text-[11px] font-medium"
                >
                  <SlidersHorizontal className="size-3" />
                  <span>
                    {customizeTextOpen ? 'Hide title & description overrides' : 'Override title & description per marketplace'}
                  </span>
                </Button>
              }
            />
            <Textarea
              id="req-description"
              rows={2}
              value={form.shared.description}
              onChange={(e) => updateForm((p) => ({ ...p, shared: { ...p.shared, description: e.target.value } }), true)}
              placeholder="Enter product description once…"
              className="text-xs"
            />
          </div>

          {customizeTextOpen && enabledMarketplaces.length > 0 && (
            <div className="rounded-lg border border-border bg-muted/25 p-3 flex flex-col gap-3">
              {form.enabled.eneba && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <FieldLabel
                      htmlFor="override-eneba-name"
                      label="Eneba name"
                      right={form.dirtyOverrides.enebaName ? <ResetButton onClick={() => handleResetOverride('enebaName')} /> : undefined}
                    />
                    <Input
                      id="override-eneba-name"
                      value={form.eneba.name}
                      onChange={(e) =>
                        updateForm((p) => ({
                          ...p,
                          dirtyOverrides: { ...p.dirtyOverrides, enebaName: true },
                          eneba: { ...p.eneba, name: e.target.value },
                        }))
                      }
                      className="text-xs"
                    />
                  </div>
                  <div>
                    <FieldLabel
                      htmlFor="override-eneba-desc"
                      label="Eneba description"
                      right={form.dirtyOverrides.enebaDescription ? <ResetButton onClick={() => handleResetOverride('enebaDescription')} /> : undefined}
                    />
                    <Textarea
                      id="override-eneba-desc"
                      rows={2}
                      value={form.eneba.description}
                      onChange={(e) =>
                        updateForm((p) => ({
                          ...p,
                          dirtyOverrides: { ...p.dirtyOverrides, enebaDescription: true },
                          eneba: { ...p.eneba, description: e.target.value },
                        }))
                      }
                      className="text-xs"
                    />
                  </div>
                </div>
              )}
              {form.enabled.g2a && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <FieldLabel
                      htmlFor="override-g2a-name"
                      label="G2A name (max 100)"
                      right={form.dirtyOverrides.g2aName ? <ResetButton onClick={() => handleResetOverride('g2aName')} /> : undefined}
                    />
                    <Input
                      id="override-g2a-name"
                      value={form.g2a.name}
                      onChange={(e) =>
                        updateForm((p) => ({
                          ...p,
                          dirtyOverrides: { ...p.dirtyOverrides, g2aName: true },
                          g2a: { ...p.g2a, name: e.target.value },
                        }))
                      }
                      className="text-xs"
                    />
                  </div>
                  <div>
                    <FieldLabel
                      htmlFor="override-g2a-desc"
                      label="G2A description"
                      right={form.dirtyOverrides.g2aDescription ? <ResetButton onClick={() => handleResetOverride('g2aDescription')} /> : undefined}
                    />
                    <Textarea
                      id="override-g2a-desc"
                      rows={2}
                      value={form.g2a.description}
                      onChange={(e) =>
                        updateForm((p) => ({
                          ...p,
                          dirtyOverrides: { ...p.dirtyOverrides, g2aDescription: true },
                          g2a: { ...p.g2a, description: e.target.value },
                        }))
                      }
                      className="text-xs"
                    />
                  </div>
                </div>
              )}
              {form.enabled.kinguin && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <FieldLabel
                      htmlFor="override-kinguin-name"
                      label="Kinguin name"
                      right={form.dirtyOverrides.kinguinName ? <ResetButton onClick={() => handleResetOverride('kinguinName')} /> : undefined}
                    />
                    <Input
                      id="override-kinguin-name"
                      value={form.kinguin.name}
                      onChange={(e) =>
                        updateForm((p) => ({
                          ...p,
                          dirtyOverrides: { ...p.dirtyOverrides, kinguinName: true },
                          kinguin: { ...p.kinguin, name: e.target.value },
                        }))
                      }
                      className="text-xs"
                    />
                  </div>
                  <div>
                    <FieldLabel
                      htmlFor="override-kinguin-desc"
                      label="Kinguin description"
                      right={form.dirtyOverrides.kinguinDescription ? <ResetButton onClick={() => handleResetOverride('kinguinDescription')} /> : undefined}
                    />
                    <Textarea
                      id="override-kinguin-desc"
                      rows={2}
                      value={form.kinguin.description}
                      onChange={(e) =>
                        updateForm((p) => ({
                          ...p,
                          dirtyOverrides: { ...p.dirtyOverrides, kinguinDescription: true },
                          kinguin: { ...p.kinguin, description: e.target.value },
                        }))
                      }
                      className="text-xs"
                    />
                  </div>
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Section 2: Marketplace-Specific Options (only for G2A / Kinguin) */}
      {showMarketplaceSpecificCard && (
        <Card className="gap-3 py-3.5">
          <CardHeader className="pb-0">
            <CardTitle className="text-sm font-semibold">2. Marketplace-specific options</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-5 divide-y divide-border/70">
            {form.enabled.g2a && (
              <div className="flex flex-col gap-3.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">G2A</span>
                  {completeness.g2a.ready ? (
                    <Badge variant="emerald">Ready</Badge>
                  ) : (
                    <Badge variant="neutral">{completeness.g2a.required - completeness.g2a.filled} missing</Badge>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <FieldLabel htmlFor="g2a-type" label="Product type" required />
                    <SelectField
                      id="g2a-type"
                      value={form.g2a.productType}
                      options={G2A_PRODUCT_TYPES}
                      onChange={(val) => updateForm((p) => ({ ...p, g2a: { ...p.g2a, productType: val as G2aProductType } }))}
                      className="w-full sm:w-full h-9"
                    />
                    <FieldHintError error={mappedErrors.byField['g2a.productType']} />
                  </div>

                  <div>
                    <FieldLabel htmlFor="g2a-device" label="Device (optional)" />
                    <CreatableCombobox
                      id="g2a-device"
                      options={g2aOptionsMap.devices}
                      value={form.g2a.device}
                      onChange={(val) => updateForm((p) => ({ ...p, g2a: { ...p.g2a, device: val } }))}
                      placeholder="Pick or type device…"
                      disabled={Boolean(g2aOpts.error)}
                    />
                  </div>
                </div>

                {g2aOfferHighlighted && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <div>
                      <FieldLabel htmlFor="g2a-amount" label="Amount (for Gift Cards)" />
                      <CreatableCombobox
                        id="g2a-amount"
                        options={g2aOptionsMap.amounts}
                        value={form.g2a.amount}
                        onChange={(val) => updateForm((p) => ({ ...p, g2a: { ...p.g2a, amount: val } }))}
                        placeholder="e.g. 50 EUR"
                        disabled={Boolean(g2aOpts.error)}
                      />
                    </div>
                    <div>
                      <FieldLabel htmlFor="g2a-duration" label="Duration (for Subscriptions)" />
                      <CreatableCombobox
                        id="g2a-duration"
                        options={g2aOptionsMap.durations}
                        value={form.g2a.duration}
                        onChange={(val) => updateForm((p) => ({ ...p, g2a: { ...p.g2a, duration: val } }))}
                        placeholder="e.g. 1 Month"
                        disabled={Boolean(g2aOpts.error)}
                      />
                    </div>
                  </div>
                )}

                <Collapsible open={g2aExtraOpen} onOpenChange={setG2aExtraOpen}>
                  <CollapsibleTrigger className="flex w-full items-center justify-between gap-2 py-1 text-left text-xs font-medium text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary/50 rounded">
                    <span className="flex items-center gap-2">
                      <ChevronDown className={`size-4 transition-transform ${g2aExtraOpen ? 'rotate-180' : ''}`} />
                      <span>More G2A fields (product kind, licence, link)</span>
                    </span>
                    <span className="font-mono text-[11px]">{countG2aCollapsibleSet(form.g2a)} set</span>
                  </CollapsibleTrigger>
                  <CollapsibleContent className="pt-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                      <div>
                        <FieldLabel htmlFor="g2a-kind" label="Product kind" />
                        <CreatableCombobox
                          id="g2a-kind"
                          options={g2aOptionsMap.productKinds}
                          value={form.g2a.productKind}
                          onChange={(val) => updateForm((p) => ({ ...p, g2a: { ...p.g2a, productKind: val } }))}
                          placeholder="Pick or type custom…"
                          disabled={Boolean(g2aOpts.error)}
                        />
                      </div>
                      <div>
                        <FieldLabel htmlFor="g2a-licence" label="Licence type" />
                        <CreatableCombobox
                          id="g2a-licence"
                          options={g2aOptionsMap.licenceTypes}
                          value={form.g2a.licenceType}
                          onChange={(val) => updateForm((p) => ({ ...p, g2a: { ...p.g2a, licenceType: val } }))}
                          placeholder="Pick or type custom…"
                          disabled={Boolean(g2aOpts.error)}
                        />
                      </div>
                      {!g2aOfferHighlighted && (
                        <>
                          <div>
                            <FieldLabel htmlFor="g2a-amount-extra" label="Amount" />
                            <CreatableCombobox
                              id="g2a-amount-extra"
                              options={g2aOptionsMap.amounts}
                              value={form.g2a.amount}
                              onChange={(val) => updateForm((p) => ({ ...p, g2a: { ...p.g2a, amount: val } }))}
                              placeholder="Pick or type custom…"
                              disabled={Boolean(g2aOpts.error)}
                            />
                          </div>
                          <div>
                            <FieldLabel htmlFor="g2a-duration-extra" label="Duration" />
                            <CreatableCombobox
                              id="g2a-duration-extra"
                              options={g2aOptionsMap.durations}
                              value={form.g2a.duration}
                              onChange={(val) => updateForm((p) => ({ ...p, g2a: { ...p.g2a, duration: val } }))}
                              placeholder="Pick or type custom…"
                              disabled={Boolean(g2aOpts.error)}
                            />
                          </div>
                        </>
                      )}
                      <div className="sm:col-span-2">
                        <FieldLabel htmlFor="g2a-link" label="Reference link (URL)" />
                        <Input
                          id="g2a-link"
                          value={form.g2a.link}
                          onChange={(e) => updateForm((p) => ({ ...p, g2a: { ...p.g2a, link: e.target.value } }))}
                          placeholder="https://…"
                          className="text-xs"
                        />
                        <FieldHintError error={mappedErrors.byField['g2a.link']} />
                      </div>
                    </div>
                  </CollapsibleContent>
                </Collapsible>
              </div>
            )}

            {form.enabled.kinguin && (
              <div className={`flex flex-col gap-3.5 ${form.enabled.g2a ? 'pt-4' : ''}`}>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Kinguin</span>
                  {completeness.kinguin.ready ? (
                    <Badge variant="emerald">Ready</Badge>
                  ) : (
                    <Badge variant="neutral">{completeness.kinguin.required - completeness.kinguin.filled} missing</Badge>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <FieldLabel label="Delivery type" required />
                    <SegmentedControl<KinguinDeliveryType>
                      value={form.kinguin.deliveryType}
                      options={KINGUIN_DELIVERY_TYPES}
                      onChange={(val) => updateForm((p) => ({ ...p, kinguin: { ...p.kinguin, deliveryType: val } }))}
                      ariaLabel="Kinguin delivery type"
                    />
                  </div>

                  <div>
                    <FieldLabel
                      htmlFor="kinguin-release-date"
                      label={form.kinguin.deliveryType === 'Preorder' ? 'Release date (for Preorder)' : 'Release date (optional)'}
                    />
                    <IsoDateInput
                      id="kinguin-release-date"
                      value={form.kinguin.releaseDate}
                      onChange={(val) => updateForm((p) => ({ ...p, kinguin: { ...p.kinguin, releaseDate: val } }))}
                      ariaLabel="Kinguin release date"
                      className="w-full"
                    />
                    <FieldHintError error={mappedErrors.byField['kinguin.releaseDate']} />
                  </div>

                  <div>
                    <FieldLabel htmlFor="kinguin-languages" label="Languages (min 1)" required />
                    <CreatableMultiSelect
                      id="kinguin-languages"
                      options={kinguinLanguageOptions}
                      values={form.kinguin.languages}
                      onChange={(vals) => updateForm((p) => ({ ...p, kinguin: { ...p.kinguin, languages: vals } }))}
                      placeholder="Select or enter ll_CC…"
                      searchPlaceholder="Search language or type ll_CC (e.g. en_US)…"
                      validateValue={(v) => (LOCALE_CODE_RE.test(v) ? null : 'Use ll_CC format (e.g. en_US, pl_PL).')}
                      invalid={Boolean(mappedErrors.byField['kinguin.languages'])}
                    />
                    <FieldHintError error={mappedErrors.byField['kinguin.languages']} />
                  </div>

                  <div>
                    <FieldLabel
                      htmlFor="kinguin-platforms"
                      label="Platforms (seeded from DRM, min 1)"
                      required
                      right={
                        form.dirtyOverrides.kinguinPlatforms ? (
                          <ResetButton onClick={() => handleResetOverride('kinguinPlatforms')} />
                        ) : undefined
                      }
                    />
                    <CreatableMultiSelect
                      id="kinguin-platforms"
                      options={kinguinPlatformOptions}
                      values={form.kinguin.platforms}
                      onChange={(vals) =>
                        updateForm((p) => ({
                          ...p,
                          dirtyOverrides: { ...p.dirtyOverrides, kinguinPlatforms: true },
                          kinguin: { ...p.kinguin, platforms: vals },
                        }))
                      }
                      placeholder="Add extra platforms…"
                      searchPlaceholder="Search platform or enter numeric ID…"
                      validateValue={(v) => (DIGITS_10_RE.test(v) ? null : 'Platform ID must be 1–10 digits.')}
                      invalid={Boolean(mappedErrors.byField['kinguin.platforms'])}
                    />
                    <FieldHintError error={mappedErrors.byField['kinguin.platforms']} />
                  </div>
                </div>

                <Collapsible open={kinguinOptionalOpen} onOpenChange={setKinguinOptionalOpen}>
                  <CollapsibleTrigger className="flex w-full items-center justify-between gap-2 py-1 text-left text-xs font-medium text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary/50 rounded">
                    <span className="flex items-center gap-2">
                      <ChevronDown className={`size-4 transition-transform ${kinguinOptionalOpen ? 'rotate-180' : ''}`} />
                      <span>Edition, activation details, ratings &amp; media (up to 20 screenshots)</span>
                    </span>
                    <span className="font-mono text-[11px]">{countKinguinOptionalSet(form.kinguin)} set</span>
                  </CollapsibleTrigger>
                  <CollapsibleContent className="pt-3 flex flex-col gap-4">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <FieldLabel htmlFor="kinguin-edition" label="Edition" />
                        <Input
                          id="kinguin-edition"
                          value={form.kinguin.edition}
                          onChange={(e) => updateForm((p) => ({ ...p, kinguin: { ...p.kinguin, edition: e.target.value } }))}
                          placeholder="e.g. Deluxe Edition"
                          className="text-xs"
                        />
                      </div>
                      <div>
                        <FieldLabel htmlFor="kinguin-key-type" label="Key type" />
                        <CreatableCombobox
                          id="kinguin-key-type"
                          options={kinguinKeyTypeOptions}
                          value={form.kinguin.keyType}
                          onChange={(val) => updateForm((p) => ({ ...p, kinguin: { ...p.kinguin, keyType: val } }))}
                          placeholder="Pick or enter key type…"
                        />
                      </div>
                      <div>
                        <FieldLabel htmlFor="kinguin-content-types" label="Content types" />
                        <CreatableMultiSelect
                          id="kinguin-content-types"
                          options={kinguinContentTypeOptions}
                          values={form.kinguin.contentTypes}
                          onChange={(vals) => updateForm((p) => ({ ...p, kinguin: { ...p.kinguin, contentTypes: vals } }))}
                          placeholder="Select or enter numeric ID…"
                          validateValue={(v) => (DIGITS_10_RE.test(v) ? null : 'Content type ID must be 1–10 digits.')}
                        />
                      </div>
                      <div>
                        <FieldLabel htmlFor="kinguin-activation-id" label="Activation details preset" />
                        <SearchableCombobox
                          id="kinguin-activation-id"
                          options={kinguinActivationOptions}
                          value={form.kinguin.activationDetailsId}
                          onChange={(val) => updateForm((p) => ({ ...p, kinguin: { ...p.kinguin, activationDetailsId: val } }))}
                          allowClear
                          placeholder="Select activation instructions…"
                          disabled={Boolean(kinguinOpts.error)}
                        />
                      </div>
                    </div>

                    <div>
                      <FieldLabel htmlFor="kinguin-notes" label="Notes" />
                      <CreatableMultiSelect
                        id="kinguin-notes"
                        options={kinguinNotesOptions}
                        values={form.kinguin.notes}
                        onChange={(vals) => updateForm((p) => ({ ...p, kinguin: { ...p.kinguin, notes: vals } }))}
                        placeholder="Select Kinguin notes…"
                        disabled={Boolean(kinguinOpts.error)}
                      />
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                      {(
                        [
                          ['igdbId', 'IGDB ID'],
                          ['pegi', 'PEGI'],
                          ['esrb', 'ESRB'],
                          ['usk', 'USK'],
                        ] as const
                      ).map(([field, label]) => (
                        <div key={field}>
                          <FieldLabel htmlFor={`kinguin-${field}`} label={label} />
                          <Input
                            id={`kinguin-${field}`}
                            type="text"
                            inputMode="numeric"
                            value={form.kinguin[field]}
                            onChange={(e) =>
                              updateForm((p) => ({
                                ...p,
                                kinguin: { ...p.kinguin, [field]: e.target.value.replace(/[^\d]/g, '') },
                              }))
                            }
                            className="font-mono text-xs"
                          />
                          <FieldHintError error={mappedErrors.byField[`kinguin.${field}`]} />
                        </div>
                      ))}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <FieldLabel htmlFor="kinguin-hero" label="Hero image URL" />
                        <Input
                          id="kinguin-hero"
                          value={form.kinguin.heroImage}
                          onChange={(e) => updateForm((p) => ({ ...p, kinguin: { ...p.kinguin, heroImage: e.target.value } }))}
                          placeholder="https://…"
                          className="text-xs"
                        />
                      </div>
                      <div>
                        <FieldLabel htmlFor="kinguin-thumb" label="Thumbnail URL" />
                        <Input
                          id="kinguin-thumb"
                          value={form.kinguin.thumbnail}
                          onChange={(e) => updateForm((p) => ({ ...p, kinguin: { ...p.kinguin, thumbnail: e.target.value } }))}
                          placeholder="https://…"
                          className="text-xs"
                        />
                      </div>
                      <div>
                        <FieldLabel htmlFor="kinguin-video" label="Video URL" />
                        <Input
                          id="kinguin-video"
                          value={form.kinguin.video}
                          onChange={(e) => updateForm((p) => ({ ...p, kinguin: { ...p.kinguin, video: e.target.value } }))}
                          placeholder="https://…"
                          className="text-xs"
                        />
                      </div>
                    </div>

                    <div>
                      <FieldLabel
                        htmlFor="kinguin-screenshots"
                        label="Screenshot URLs (one per line, max 20)"
                        right={
                          <span className="text-[11px] font-mono text-muted-foreground tabular-nums">
                            {parseScreenshotsText(form.kinguin.screenshotsText).length}/20
                          </span>
                        }
                      />
                      <Textarea
                        id="kinguin-screenshots"
                        rows={3}
                        value={form.kinguin.screenshotsText}
                        onChange={(e) =>
                          updateForm((p) => ({ ...p, kinguin: { ...p.kinguin, screenshotsText: e.target.value } }))
                        }
                        placeholder="https://…"
                        className="font-mono text-[11px]"
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <FieldLabel htmlFor="kinguin-activation-desc" label="Custom activation description" />
                        <Textarea
                          id="kinguin-activation-desc"
                          rows={2}
                          value={form.kinguin.activationDetailsDescription}
                          onChange={(e) =>
                            updateForm((p) => ({
                              ...p,
                              kinguin: { ...p.kinguin, activationDetailsDescription: e.target.value },
                            }))
                          }
                          className="text-xs"
                        />
                      </div>
                      <div>
                        <FieldLabel htmlFor="kinguin-admin-comment" label="Admin comment" />
                        <Textarea
                          id="kinguin-admin-comment"
                          rows={2}
                          value={form.kinguin.adminComment}
                          onChange={(e) =>
                            updateForm((p) => ({ ...p, kinguin: { ...p.kinguin, adminComment: e.target.value } }))
                          }
                          className="text-xs"
                        />
                      </div>
                    </div>

                    <label className="inline-flex items-center gap-2 text-xs text-foreground cursor-pointer w-fit">
                      <Checkbox
                        checked={form.kinguin.displayLanguagesInProductName}
                        onCheckedChange={(val) =>
                          updateForm((p) => ({
                            ...p,
                            kinguin: { ...p.kinguin, displayLanguagesInProductName: val === true },
                          }))
                        }
                      />
                      <span>Display languages in product name</span>
                    </label>
                  </CollapsibleContent>
                </Collapsible>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* Honest Sticky Footer */}
      <div className="sticky bottom-3 z-20 mt-1 rounded-xl border border-border bg-card/90 backdrop-blur-md px-4 py-2.5 shadow-lg ring-1 ring-border/40 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="text-xs min-w-0">
          {enabledMarketplaces.length === 0 ? (
            <span className="text-warning">Select at least one marketplace above.</span>
          ) : missingSummary.length > 0 ? (
            <span className="text-muted-foreground">
              Missing: <span className="text-foreground font-medium">{missingSummary.join(', ')}</span>
            </span>
          ) : (
            <span className="text-emerald-600 dark:text-emerald-400 font-medium">
              Ready to queue {enabledMarketplaces.length} submission{enabledMarketplaces.length === 1 ? '' : 's'}.
            </span>
          )}
        </div>
        <div className="flex items-center justify-end gap-2 shrink-0">
          <Button href={href(['requests'])} variant="outline">
            Cancel
          </Button>
          <Button
            type="submit"
            variant="default"
            disabled={!canSubmit}
            className="disabled:pointer-events-none disabled:opacity-40"
          >
            {submitting
              ? 'Queuing…'
              : `Queue ${enabledMarketplaces.length} submission${enabledMarketplaces.length === 1 ? '' : 's'} →`}
          </Button>
        </div>
      </div>
    </form>
  )
}
