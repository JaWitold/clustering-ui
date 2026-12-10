import React, { useCallback, useEffect, useState } from 'react'
import { AlertCircle, CheckCircle2, ChevronRight, Clock, Plus, RefreshCw, Search, SlidersHorizontal } from 'lucide-react'
import { ApiError } from '../api/client'
import { productRequestsApi } from '../api/productRequests'
import { getCatalogProduct, type CatalogProductOption } from '../api/products'
import { href, navigate, useRoute } from '../router'
import type { ProductRequest, ProductRequestSubmission } from '../types/productRequests'
import {
  formatPlatformLabel,
  formatRequestedByName,
  formatRequestTimestamp,
  submissionStatusBadgeVariant,
} from '../utils/productRequests'
import { ProductCombobox } from './ProductCombobox'
import { Button, EmptyRow, ErrorBox, PageHeader, SelectField, TableCard } from './ui'
import { Badge } from './ui/badge'
import { Input } from './ui/input'
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover'
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from './ui/table'

const PER_PAGE_OPTIONS = [
  { value: '10', label: '10 / pg' },
  { value: '20', label: '20 / pg' },
  { value: '100', label: '100 / pg' },
]

const SORT_OPTIONS = [
  { value: '-createdAt', label: 'Newest first' },
  { value: 'createdAt', label: 'Oldest first' },
]

const SubmissionPill: React.FC<{ submission: ProductRequestSubmission }> = ({ submission }) => {
  const variant = submissionStatusBadgeVariant(submission.status)
  const label = submission.status ?? 'Unknown'
  return (
    <Badge variant={variant} className="gap-1">
      {submission.status === 'Queued' && <Clock className="size-3 shrink-0" />}
      {submission.status === 'Sent' && <CheckCircle2 className="size-3 shrink-0" />}
      {submission.status === 'Failed' && <AlertCircle className="size-3 shrink-0" />}
      <span>
        {formatPlatformLabel(submission.platform)}: {label}
      </span>
    </Badge>
  )
}

export const ProductRequestsView: React.FC = () => {
  const { query } = useRoute()
  const search = query.search ?? ''
  const productIdRaw = query.productId ?? ''
  const sort = query.sort === 'createdAt' ? 'createdAt' : '-createdAt'
  const perPage = query['per-page'] === '10' || query['per-page'] === '100' ? Number(query['per-page']) : 20
  const page = query.page && /^\d+$/.test(query.page) ? Number(query.page) : 0

  const [requests, setRequests] = useState<ProductRequest[]>([])
  const [totalCount, setTotalCount] = useState<number | undefined>()
  const [totalPages, setTotalPages] = useState<number | undefined>()
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [forbidden, setForbidden] = useState(false)

  const [searchDraft, setSearchDraft] = useState(search)
  const [lastSearch, setLastSearch] = useState(search)
  if (search !== lastSearch) {
    setLastSearch(search)
    setSearchDraft(search)
  }

  const [selectedProduct, setSelectedProduct] = useState<CatalogProductOption | null>(() =>
    /^\d+$/.test(productIdRaw) ? { id: Number(productIdRaw), name: `Product #${productIdRaw}` } : null,
  )

  useEffect(() => {
    if (!/^\d+$/.test(productIdRaw)) {
      const t = window.setTimeout(() => setSelectedProduct(null), 0)
      return () => window.clearTimeout(t)
    }
    const id = Number(productIdRaw)
    const controller = new AbortController()
    getCatalogProduct(id, controller.signal)
      .then((found) => {
        if (!controller.signal.aborted) {
          setSelectedProduct(found ?? { id, name: `Product #${id}` })
        }
      })
      .catch(() => {})
    return () => controller.abort()
  }, [productIdRaw])

  const updateQuery = useCallback(
    (patch: Record<string, string | number | null | undefined>) => {
      navigate(
        href(['requests'], {
          search: patch.search !== undefined ? patch.search : search || undefined,
          productId: patch.productId !== undefined ? patch.productId : productIdRaw || undefined,
          sort: patch.sort !== undefined ? patch.sort : sort === '-createdAt' ? undefined : sort,
          'per-page': patch['per-page'] !== undefined ? patch['per-page'] : perPage === 20 ? undefined : perPage,
          page: patch.page !== undefined ? patch.page : page === 0 ? undefined : page,
        }),
        true,
      )
    },
    [search, productIdRaw, sort, perPage, page],
  )

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    setForbidden(false)
    try {
      const parsedPid = /^\d+$/.test(productIdRaw.trim()) ? Number(productIdRaw.trim()) : undefined
      const res = await productRequestsApi.list({
        search: search || undefined,
        productId: parsedPid,
        sort,
        page,
        perPage,
      })
      setRequests(res.requests)
      setTotalCount(res.totalCount)
      setTotalPages(res.totalPages)
    } catch (caught) {
      if (caught instanceof ApiError && caught.status === 403) {
        setForbidden(true)
      } else {
        setError(caught instanceof Error ? caught.message : 'Failed to load product requests.')
      }
    } finally {
      setLoading(false)
    }
  }, [search, productIdRaw, sort, page, perPage])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void load()
    }, 0)
    return () => window.clearTimeout(timer)
  }, [load])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (searchDraft !== search) updateQuery({ search: searchDraft || null, page: null })
    }, 250)
    return () => window.clearTimeout(timer)
  }, [searchDraft, search, updateQuery])

  const handleProductFilterChange = (next: CatalogProductOption | null) => {
    setSelectedProduct(next)
    updateQuery({ productId: next ? String(next.id) : null, page: null })
  }

  const hasFilters = Boolean(search.trim() || productIdRaw.trim())
  const secondaryFilterCount = (productIdRaw.trim() ? 1 : 0) + (sort !== '-createdAt' ? 1 : 0) + (perPage !== 20 ? 1 : 0)
  const isEmptyInitial = !loading && !error && !forbidden && requests.length === 0 && !hasFilters

  const clearFilters = () => {
    setSearchDraft('')
    setSelectedProduct(null)
    navigate(href(['requests']), true)
  }

  return (
    <div className="flex flex-col gap-4 sm:gap-5">
      <PageHeader
        title="Product requests"
        subtitle="Track product creation submissions across Eneba, G2A, and Kinguin."
        actions={
          !forbidden && !isEmptyInitial ? (
            <Button href={href(['requests', 'new'])} variant="default">
              <Plus className="size-4" />
              <span>New request</span>
            </Button>
          ) : undefined
        }
      />

      {forbidden && (
        <ErrorBox message="You do not have permission to view product requests (requires ProductRequests:list)." />
      )}

      {error && <ErrorBox message={error} />}

      {!forbidden && (
        <div className="flex flex-row items-center gap-2">
          {/* Search + Refresh row */}
          <div className="flex items-center gap-2 flex-1 min-w-0">
            <div className="relative flex-1 min-w-0">
              <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <Input
                type="text"
                value={searchDraft}
                onChange={(e) => setSearchDraft(e.target.value)}
                placeholder="Search name or request ID…"
                aria-label="Search requests"
                className="w-full h-8 pl-8 text-xs"
              />
            </div>
            <button
              type="button"
              onClick={() => load()}
              disabled={loading}
              aria-label="Refresh product requests"
              title="Refresh"
              className="md:hidden inline-flex items-center justify-center h-8 w-8 rounded-lg border border-border bg-card hover:bg-muted disabled:opacity-50 shrink-0 text-muted-foreground hover:text-foreground"
            >
              <RefreshCw className={`size-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>

          {/* Mobile: one search box; the product filter, sort and page size wait in the Filters popover */}
          <div className="flex shrink-0 items-center gap-2 md:hidden">
            <Popover>
              <PopoverTrigger asChild>
                <Button
                  type="button"
                  variant="outline"
                  className="h-8 px-2.5 text-xs shrink-0 gap-1.5"
                >
                  <SlidersHorizontal className="size-3.5" />
                  <span>Filters</span>
                  {secondaryFilterCount > 0 && (
                    <Badge variant="accent" className="px-1.5 py-0 text-[10px]">
                      {secondaryFilterCount}
                    </Badge>
                  )}
                </Button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-72 p-3 flex flex-col gap-3">
                <div>
                  <div className="text-[11px] font-medium text-muted-foreground mb-1">Product</div>
                  <ProductCombobox
                    compact
                    value={selectedProduct}
                    onChange={handleProductFilterChange}
                    placeholder="Any product"
                    ariaLabel="Filter by catalog product"
                  />
                </div>
                <div>
                  <div className="text-[11px] font-medium text-muted-foreground mb-1">Sort</div>
                  <SelectField
                    value={sort}
                    options={SORT_OPTIONS}
                    ariaLabel="Sort order"
                    onChange={(next) => updateQuery({ sort: next === '-createdAt' ? null : next, page: null })}
                    className="w-full"
                  />
                </div>
                <div>
                  <div className="text-[11px] font-medium text-muted-foreground mb-1">Rows per page</div>
                  <SelectField
                    value={String(perPage)}
                    options={PER_PAGE_OPTIONS}
                    ariaLabel="Rows per page"
                    onChange={(next) => updateQuery({ 'per-page': next === '20' ? null : next, page: null })}
                    className="w-full"
                  />
                </div>
              </PopoverContent>
            </Popover>
          </div>

          {/* Desktop controls */}
          <div className="hidden md:flex items-center gap-2 shrink-0">
            <div className="w-60">
              <ProductCombobox
                compact
                value={selectedProduct}
                onChange={handleProductFilterChange}
                placeholder="Filter by product…"
                ariaLabel="Filter by catalog product"
              />
            </div>
            <SelectField
              value={sort}
              options={SORT_OPTIONS}
              ariaLabel="Sort order"
              onChange={(next) => updateQuery({ sort: next === '-createdAt' ? null : next, page: null })}
            />
            <SelectField
              value={String(perPage)}
              options={PER_PAGE_OPTIONS}
              ariaLabel="Rows per page"
              onChange={(next) => updateQuery({ 'per-page': next === '20' ? null : next, page: null })}
            />
            <button
              type="button"
              onClick={() => load()}
              disabled={loading}
              aria-label="Refresh product requests"
              title="Refresh"
              className="inline-flex items-center justify-center h-8 w-8 rounded-lg border border-border bg-card hover:bg-muted disabled:opacity-50 shrink-0 text-muted-foreground hover:text-foreground"
            >
              <RefreshCw className={`size-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>
      )}

      {!forbidden && isEmptyInitial ? (
        <div className="rounded-xl border border-border bg-card p-8 text-center flex flex-col items-center gap-3">
          <p className="text-sm font-medium text-foreground">No product requests yet</p>
          <p className="text-xs text-muted-foreground max-w-md">
            Queue a catalog product to Eneba, G2A, or Kinguin in one submission instead of filling each partner panel separately.
          </p>
          <Button href={href(['requests', 'new'])} variant="default" className="mt-1">
            <Plus className="size-4" />
            <span>New request</span>
          </Button>
        </div>
      ) : (
        !forbidden && (
          <TableCard
            page={page}
            totalPages={totalPages}
            totalCount={totalCount}
            pageSize={perPage}
            loading={loading}
            onPage={(nextPage) => updateQuery({ page: nextPage === 0 ? null : nextPage })}
            cards={
              requests.length === 0 ? (
                <div className="p-6 text-center text-xs text-muted-foreground">
                  {loading ? (
                    'Loading requests…'
                  ) : (
                    <div className="flex flex-col items-center gap-2">
                      <span>No product requests match the current filters.</span>
                      {hasFilters && (
                        <Button variant="outline" onClick={clearFilters}>
                          Clear filters
                        </Button>
                      )}
                    </div>
                  )}
                </div>
              ) : (
                requests.map((req) => {
                  const { date, time } = formatRequestTimestamp(req.createdAt)
                  const authorName = formatRequestedByName(req.requestedBy)
                  const productTitle =
                    req.product?.name || (req.product?.id ? `Product #${req.product.id}` : `Request #${req.id}`)
                  return (
                    <a
                      key={req.id}
                      href={href(['requests', req.id])}
                      className="flex flex-col gap-2 p-3.5 hover:bg-muted/40 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-sm font-medium text-foreground truncate">{productTitle}</div>
                          <div className="flex flex-wrap items-center gap-x-2 text-[11px] font-mono text-muted-foreground mt-0.5">
                            <span>#{req.id}</span>
                            {req.product && <span>Product #{req.product.id}</span>}
                            {authorName && <span className="font-sans">· {authorName}</span>}
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0 text-[11px] font-mono text-muted-foreground">
                          <span className="whitespace-nowrap">{date}</span>
                          <ChevronRight className="size-3.5" />
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {req.submissions.map((sub) => (
                          <SubmissionPill key={sub.id} submission={sub} />
                        ))}
                      </div>
                      {time && <span className="sr-only">{time}</span>}
                    </a>
                  )
                })
              )
            }
          >
            <TableHeader>
              <TableRow>
                <TableHead className="w-24">Request</TableHead>
                <TableHead>Product</TableHead>
                <TableHead>Marketplaces</TableHead>
                <TableHead className="hidden lg:table-cell">Requested by</TableHead>
                <TableHead className="w-36 text-right">Created</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {requests.length === 0 ? (
                <EmptyRow columns={5}>
                  {loading ? (
                    'Loading requests…'
                  ) : (
                    <div className="flex flex-col items-center gap-2">
                      <span>No product requests match the current filters.</span>
                      {hasFilters && (
                        <Button variant="outline" onClick={clearFilters}>
                          Clear filters
                        </Button>
                      )}
                    </div>
                  )}
                </EmptyRow>
              ) : (
                requests.map((req) => {
                  const { date, time } = formatRequestTimestamp(req.createdAt)
                  const authorName = formatRequestedByName(req.requestedBy)
                  return (
                    <TableRow
                      key={req.id}
                      onClick={() => navigate(href(['requests', req.id]))}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault()
                          navigate(href(['requests', req.id]))
                        }
                      }}
                      tabIndex={0}
                      className="cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                    >
                      <TableCell className="font-mono font-semibold text-foreground whitespace-nowrap">#{req.id}</TableCell>
                      <TableCell className="min-w-0 max-w-sm">
                        {req.product?.name ? (
                          <div className="min-w-0">
                            <div className="font-medium text-foreground truncate" title={req.product.name}>
                              {req.product.name}
                            </div>
                            <div className="font-mono text-[11px] text-muted-foreground mt-0.5">Product #{req.product.id}</div>
                          </div>
                        ) : (
                          <span className="font-mono text-foreground">{req.product ? `Product #${req.product.id}` : '—'}</span>
                        )}
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-wrap gap-1.5">
                          {req.submissions.map((sub) => (
                            <SubmissionPill key={sub.id} submission={sub} />
                          ))}
                        </div>
                      </TableCell>
                      <TableCell className="hidden lg:table-cell text-xs text-muted-foreground whitespace-nowrap">
                        {authorName ?? '—'}
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="inline-flex items-center justify-end gap-2">
                          <div className="font-mono text-right">
                            <div className="text-foreground whitespace-nowrap">{date}</div>
                            {time && <div className="text-[11px] text-muted-foreground">{time}</div>}
                          </div>
                          <ChevronRight className="size-4 text-muted-foreground shrink-0" />
                        </div>
                      </TableCell>
                    </TableRow>
                  )
                })
              )}
            </TableBody>
          </TableCard>
        )
      )}
    </div>
  )
}
