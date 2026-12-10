// Small pieces shared by the views: inputs, surfaces, tabs, segment chips, paged tables, buttons & badges.
import React, { useEffect, useRef, useState } from 'react'
import { AlertCircle, ArrowLeft, Calendar, Check, ChevronLeft, ChevronRight, Copy, RefreshCw, Search } from 'lucide-react'
import { cn } from 'cn'
import type { AuctionSegment } from '../types/clustering'
import { addDays, segmentColor, segmentName } from '../utils/drift'
import { shortUuid } from '../utils/featureFormat'
import { Badge as ShadcnBadge } from './ui/badge'
import { Button as ShadcnButton } from './ui/button'
import { Input } from './ui/input'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from './ui/select'
import { Table, TableCell, TableRow } from './ui/table'
import { Tabs, TabsList, TabsTrigger } from './ui/tabs'
import { Tooltip, TooltipContent, TooltipTrigger } from './ui/tooltip'

export const TONES = {
  rose: 'border-rose-500/35 bg-rose-500/10 text-rose-700 dark:bg-rose-950/20 dark:text-rose-200',
  amber: 'border-amber-500/35 bg-amber-500/10 text-amber-800 dark:bg-amber-950/20 dark:text-amber-200',
  sky: 'border-sky-500/35 bg-sky-500/10 text-sky-800 dark:bg-sky-950/20 dark:text-sky-200',
  slate: 'border-border bg-card text-foreground',
}

export const Tile: React.FC<{ label: string; value: number; hint: string; tone: keyof typeof TONES; capped?: boolean }> = ({
  label,
  value,
  hint,
  tone,
  capped,
}) => (
  <div className={`rounded-xl border p-4 ${TONES[tone]}`}>
    <div className="text-[11px] uppercase tracking-wider text-muted-foreground">{label}</div>
    <div className="text-2xl font-bold font-mono mt-1 tabular-nums">
      {value}
      {capped && <span className="text-base text-muted-foreground">+</span>}
    </div>
    <div className="text-[11px] text-muted-foreground mt-1">{capped ? 'among the 100 soonest' : hint}</div>
  </div>
)

/** Standard page header with optional back link, subtitle, and right-aligned actions. */
export const PageHeader: React.FC<{
  title: React.ReactNode
  subtitle?: React.ReactNode
  backHref?: string
  backLabel?: string
  meta?: React.ReactNode
  actions?: React.ReactNode
}> = ({ title, subtitle, backHref, backLabel, meta, actions }) => (
  <header className="flex flex-col gap-2">
    {backHref && (
      <a href={backHref} className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground self-start">
        <ArrowLeft className="size-3.5" />
        <span>{backLabel ?? 'Back'}</span>
      </a>
    )}
    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2.5">{typeof title === 'string' ? <h1 className="text-xl font-bold text-foreground">{title}</h1> : title}</div>
        {subtitle && <p className="text-xs text-muted-foreground mt-1">{subtitle}</p>}
        {meta && <div className="mt-2">{meta}</div>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>}
    </div>
  </header>
)

/** Neutral segmented switch backed by shadcn Tabs (`pill` variant). */
export function SegmentedControl<T extends string>({
  value,
  options,
  onChange,
  ariaLabel,
}: {
  value: T
  options: { value: T; label: string }[]
  onChange: (next: T) => void
  ariaLabel: string
}) {
  return (
    <Tabs value={value} onValueChange={(next) => onChange(next as T)} className="w-fit max-w-full">
      <TabsList variant="pill" aria-label={ariaLabel}>
        {options.map((opt) => (
          <TabsTrigger key={opt.value} value={opt.value}>
            {opt.label}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  )
}

/** Calm horizontal underline tab navigation backed by shadcn Tabs (`underline` variant). */
export function UnderlineTabs<T extends string>({
  value,
  tabs,
  onChange,
  ariaLabel,
}: {
  value: T
  tabs: { id: T; label: string; count?: number; href?: string }[]
  onChange?: (next: T) => void
  ariaLabel: string
}) {
  return (
    <Tabs
      value={value}
      onValueChange={(next) => {
        const target = tabs.find((t) => t.id === next)
        if (!target?.href) onChange?.(next as T)
      }}
      className="w-full"
    >
      <TabsList variant="underline" aria-label={ariaLabel}>
        {tabs.map((tab) => {
          const inner = (
            <>
              <span>{tab.label}</span>
              {tab.count !== undefined && <span className="px-1.5 py-0.5 rounded bg-muted text-muted-foreground font-mono text-[11px]">{tab.count}</span>}
            </>
          )
          if (tab.href) {
            return (
              // preventDefault skips Radix's mousedown focus(), which Chrome paints as a keyboard focus ring on links
              <TabsTrigger key={tab.id} value={tab.id} asChild onMouseDown={(event) => event.button === 0 && event.preventDefault()}>
                <a href={tab.href}>{inner}</a>
              </TabsTrigger>
            )
          }
          return (
            <TabsTrigger key={tab.id} value={tab.id}>
              {inner}
            </TabsTrigger>
          )
        })}
      </TabsList>
    </Tabs>
  )
}

/** Compact calm inline summary strip separating metrics cleanly with hairline dividers instead of heavy nested boxes. */
export const SummaryStrip: React.FC<{ items: { label: string; value: React.ReactNode; tone?: 'neutral' | 'warning' | 'destructive' }[]; right?: React.ReactNode }> = ({
  items,
  right,
}) => (
  <div className="border-y border-border/60 py-2 flex flex-wrap items-center justify-between gap-x-5 gap-y-1.5 text-xs">
    <div className="flex flex-wrap items-center gap-x-4 sm:gap-x-5 gap-y-1">
      {items.map((item) => (
        <div key={item.label} className="flex items-baseline gap-1.5">
          <span className="text-muted-foreground">{item.label}</span>
          <span
            className={`font-mono font-semibold tabular-nums ${
              item.tone === 'destructive' ? 'text-destructive' : item.tone === 'warning' ? 'text-warning' : 'text-foreground'
            }`}
          >
            {item.value}
          </span>
        </div>
      ))}
    </div>
    {right && <div className="flex items-center gap-2">{right}</div>}
  </div>
)

export const SegmentChip: React.FC<{ id: number; segments: AuctionSegment[]; full?: boolean }> = ({ id, segments, full = false }) => (
  <span className={`inline-flex items-center gap-1.5 text-xs text-foreground ${full ? 'min-w-0 leading-snug' : 'whitespace-nowrap max-w-[12rem]'}`}>
    <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: segmentColor(id, segments) }} />
    <span className={full ? 'break-words' : 'truncate'}>{segmentName(id, segments)}</span>
  </span>
)

/** Truncated UUID with click-to-copy button so raw 36-char IDs never clutter rows. */
export const CopyUuid: React.FC<{ id: string; prefix?: string; className?: string }> = ({ id, prefix, className = '' }) => (
  <CopyIdButton value={id} displayValue={shortUuid(id)} prefix={prefix} className={className} />
)

/** Inline monospace ID with click-to-copy feedback tooltip. */
export const CopyIdButton: React.FC<{
  value: string
  displayValue?: string
  prefix?: string
  ariaLabel?: string
  className?: string
}> = ({ value, displayValue, prefix, ariaLabel, className = '' }) => {
  const [copied, setCopied] = useState(false)
  const [hovered, setHovered] = useState(false)
  const timer = useRef<number | null>(null)
  useEffect(() => () => { if (timer.current) window.clearTimeout(timer.current) }, [])

  const copy = (event: React.MouseEvent) => {
    event.preventDefault()
    event.stopPropagation()
    navigator.clipboard?.writeText(value).catch(() => {})
    setCopied(true)
    if (timer.current) window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setCopied(false), 1500)
  }

  return (
    <span className={cn('inline-flex items-center gap-1 font-mono text-[11px] text-muted-foreground', className)}>
      {prefix && <span>{prefix}</span>}
      <span title={value}>{displayValue ?? value}</span>
      <Tooltip open={copied || hovered} onOpenChange={setHovered}>
        <TooltipTrigger asChild>
          <button
            type="button"
            onClick={copy}
            data-copied={copied || undefined}
            aria-label={copied ? 'Copied' : (ariaLabel ?? `Copy ID ${value}`)}
            className="relative inline-flex items-center justify-center w-5 h-5 rounded hover:bg-muted text-muted-foreground hover:text-foreground transition-colors active:scale-95 motion-reduce:active:scale-100"
          >
            {copied ? (
              <Check className="w-3 h-3 text-emerald-600 dark:text-emerald-400 animate-micro-pop" />
            ) : (
              <Copy className="w-3 h-3" />
            )}
          </button>
        </TooltipTrigger>
        <TooltipContent side="top" sideOffset={6} className="px-2 py-1 text-[11px] font-sans">
          {copied ? 'Copied' : 'Copy ID'}
        </TooltipContent>
      </Tooltip>
    </span>
  )
}

const ISO_DAY_RE = /^\d{4}-\d{2}-\d{2}$/
const CAL_WEEKDAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su']
const CAL_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

const isValidIsoDay = (v: string): boolean => {
  if (!ISO_DAY_RE.test(v)) return false
  const [y, m, d] = v.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d))
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d
}

/** ISO YYYY-MM-DD date input with a lightweight popover calendar (independent of browser locale). */
export const IsoDateInput: React.FC<{
  id?: string
  value: string
  onChange: (next: string) => void
  min?: string
  max?: string
  placeholder?: string
  ariaLabel?: string
  className?: string
}> = ({ id, value, onChange, min, max, placeholder = 'YYYY-MM-DD', ariaLabel, className = '' }) => {
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState(value)
  const [lastProp, setLastProp] = useState(value)
  if (value !== lastProp) {
    setLastProp(value)
    setDraft(value)
  }
  const [viewMonth, setViewMonth] = useState(() => {
    const initialRef = isValidIsoDay(value) ? value : max && isValidIsoDay(max) ? max : new Date().toISOString().slice(0, 10)
    return initialRef.slice(0, 7)
  })
  const rootRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])

  const commit = (next: string) => {
    const trimmed = next.trim()
    if (trimmed === '') {
      onChange('')
      return
    }
    if (!isValidIsoDay(trimmed)) return
    if (min && trimmed < min) onChange(min)
    else if (max && trimmed > max) onChange(max)
    else onChange(trimmed)
  }

  const [vy, vm] = viewMonth.split('-').map(Number)
  const firstDay = new Date(Date.UTC(vy, vm - 1, 1))
  const startOffset = (firstDay.getUTCDay() + 6) % 7 // Monday = 0
  const daysInMonth = new Date(Date.UTC(vy, vm, 0)).getUTCDate()
  const cells: (string | null)[] = Array.from({ length: startOffset }, () => null)
  for (let d = 1; d <= daysInMonth; d++) {
    cells.push(`${vy}-${String(vm).padStart(2, '0')}-${String(d).padStart(2, '0')}`)
  }

  const stepMonth = (delta: number) => {
    const d = new Date(Date.UTC(vy, vm - 1 + delta, 1))
    setViewMonth(d.toISOString().slice(0, 7))
  }

  return (
    <div ref={rootRef} className={`relative inline-flex items-center ${className}`}>
      <Input
        id={id}
        type="text"
        inputMode="numeric"
        value={draft}
        onChange={(e) => {
          const v = e.target.value
          setDraft(v)
          if (v === '' || isValidIsoDay(v)) commit(v)
        }}
        onBlur={() => {
          if (draft !== value) {
            if (isValidIsoDay(draft) || draft === '') commit(draft)
            else setDraft(value)
          }
        }}
        placeholder={placeholder}
        aria-label={ariaLabel}
        maxLength={10}
        className="w-full pr-8 text-xs font-mono tabular-nums"
      />
      <button
        type="button"
        onClick={() => {
          const anchor = isValidIsoDay(value) ? value : max && isValidIsoDay(max) ? max : addDays(new Date().toISOString().slice(0, 10), -1)
          setViewMonth(anchor.slice(0, 7))
          setOpen((v) => !v)
        }}
        aria-label="Open calendar"
        className="absolute right-1.5 p-1 rounded text-muted-foreground hover:text-foreground hover:bg-muted/60"
      >
        <Calendar className="w-3.5 h-3.5" />
      </button>

      {open && (
        <div className="absolute left-0 sm:left-auto sm:right-0 top-full mt-1.5 z-50 w-64 rounded-xl border border-border bg-card shadow-2xl p-3">
          <div className="flex items-center justify-between mb-2">
            <button type="button" onClick={() => stepMonth(-1)} aria-label="Previous month" className="p-1 rounded hover:bg-muted text-muted-foreground hover:text-foreground">
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <span className="text-xs font-semibold text-foreground">{CAL_MONTHS[vm - 1]} {vy}</span>
            <button type="button" onClick={() => stepMonth(1)} aria-label="Next month" className="p-1 rounded hover:bg-muted text-muted-foreground hover:text-foreground">
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="grid grid-cols-7 gap-0.5 text-center text-[10px] text-muted-foreground mb-1">
            {CAL_WEEKDAYS.map((w) => <span key={w} className="py-1">{w}</span>)}
          </div>
          <div className="grid grid-cols-7 gap-0.5 text-center text-xs">
            {cells.map((day, idx) => {
              if (!day) return <span key={`e-${idx}`} />
              const disabled = (!!min && day < min) || (!!max && day > max)
              const selected = day === value
              return (
                <button
                  key={day}
                  type="button"
                  disabled={disabled}
                  onClick={() => {
                    onChange(day)
                    setDraft(day)
                    setOpen(false)
                  }}
                  className={`py-1 rounded-md font-mono tabular-nums transition-colors ${
                    selected
                      ? 'bg-primary text-primary-foreground font-semibold'
                      : disabled
                        ? 'text-muted-foreground/30 cursor-not-allowed'
                        : 'text-foreground hover:bg-muted'
                  }`}
                >
                  {Number(day.slice(8))}
                </button>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}

export const OfferCell: React.FC<{ productName: string | null; offerId: string }> = ({ productName, offerId }) => (
  <TableCell className="px-4 py-3 max-w-xs">
    <div className="text-foreground font-medium truncate" title={productName ?? undefined}>
      {productName ?? <span className="text-muted-foreground">Unnamed product</span>}
    </div>
    <CopyUuid id={offerId} className="mt-0.5" />
  </TableCell>
)

const EMPTY_SELECT_VALUE = '__all__'

export interface SelectOption {
  value: string
  label: string
}

/** Compact themed dropdown backed by shadcn Select; maps empty-string option values safely for Radix. */
export const SelectField: React.FC<{
  id?: string
  value: string
  options: SelectOption[]
  onChange: (value: string) => void
  ariaLabel?: string
  placeholder?: string
  className?: string
}> = ({ id, value, options, onChange, ariaLabel, placeholder, className }) => {
  const mappedValue = value === '' ? EMPTY_SELECT_VALUE : value
  return (
    <Select value={mappedValue} onValueChange={(next) => onChange(next === EMPTY_SELECT_VALUE ? '' : next)}>
      <SelectTrigger id={id} aria-label={ariaLabel} size="sm" className={cn('w-full sm:w-auto max-w-full min-w-0', className)}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        <SelectGroup>
          {options.map((opt) => {
            const optVal = opt.value === '' ? EMPTY_SELECT_VALUE : opt.value
            return (
              <SelectItem key={optVal} value={optVal} className="text-xs">
                {opt.label}
              </SelectItem>
            )
          })}
        </SelectGroup>
      </SelectContent>
    </Select>
  )
}

export const SegmentSelect: React.FC<{ value: string; segments: AuctionSegment[]; label: string; onChange: (value: string) => void }> = ({
  value,
  segments,
  label,
  onChange,
}) => (
  <SelectField
    value={value}
    ariaLabel={label}
    onChange={onChange}
    options={[
      { value: '', label },
      ...segments.map((segment) => ({
        value: String(segment.id),
        label: segment.name || `Segment #${segment.id}`,
      })),
    ]}
  />
)

export const Toolbar: React.FC<{
  search: string
  placeholder: string
  onSearch: (value: string) => void
  onSubmit?: () => void
  loading?: boolean
  onRefresh?: () => void
  children?: React.ReactNode
}> = ({ search, placeholder, onSearch, onSubmit, loading, onRefresh, children }) => {
  const renderRefresh = (visibilityClass: string) =>
    onRefresh ? (
      <button
        type="button"
        onClick={onRefresh}
        disabled={loading}
        title="Refresh"
        aria-label="Refresh"
        className={`${visibilityClass} p-1.5 rounded-lg border border-border bg-card hover:bg-muted text-muted-foreground hover:text-foreground disabled:opacity-50 disabled:pointer-events-none shrink-0`}
      >
        <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
      </button>
    ) : null

  return (
    <div className="flex flex-col md:flex-row md:items-center justify-between gap-2">
      <div className="flex items-center gap-2 w-full md:flex-1 md:max-w-sm">
        <form
          onSubmit={(e) => {
            e.preventDefault()
            onSubmit?.()
          }}
          className="flex items-center gap-2 flex-1 min-w-0"
        >
          <div className="relative w-full">
            <Search className="w-4 h-4 text-muted-foreground absolute left-3 top-2 pointer-events-none" />
            <Input
              type="search"
              value={search}
              onChange={(e) => onSearch(e.target.value)}
              placeholder={placeholder}
              aria-label="Search"
              className="w-full pl-9 text-xs"
            />
          </div>
        </form>
        {renderRefresh('md:hidden inline-flex')}
      </div>
      <div className="flex flex-wrap items-center gap-2 min-w-0">
        {children}
        {renderRefresh('hidden md:inline-flex')}
      </div>
    </div>
  )
}

export const TableCard: React.FC<{
  page: number
  totalPages?: number
  totalCount?: number
  pageSize?: number
  loading: boolean
  onPage: (page: number) => void
  cards?: React.ReactNode
  breakpoint?: 'md' | 'lg'
  children: React.ReactNode
}> = ({ page, totalPages, totalCount, pageSize, loading, onPage, cards, breakpoint = 'md', children }) => {
  const hideCards = breakpoint === 'lg' ? 'lg:hidden' : 'md:hidden'
  const showTable = breakpoint === 'lg' ? 'hidden lg:block' : 'hidden md:block'
  return (
    <div className="bg-card/80 border border-border rounded-xl overflow-hidden shadow-xs dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.05)]">
      {cards && <div className={`${hideCards} divide-y divide-border/60 transition-opacity ${loading ? 'opacity-60' : ''}`}>{cards}</div>}
      <div className={`${cards ? showTable : ''} transition-opacity ${loading ? 'opacity-60' : ''}`}>
        <Table className="min-w-full divide-y divide-border/70 text-left text-xs">{children}</Table>
      </div>
      <div className="flex items-center justify-between gap-3 px-4 py-2.5 border-t border-border bg-background/50 text-xs">
        <div className="text-muted-foreground">
          {totalCount !== undefined && pageSize !== undefined ? (
            totalCount === 0 ? (
              'Showing 0'
            ) : (
              <>
                Showing{' '}
                <span className="font-semibold text-foreground font-mono">
                  {page * pageSize + 1}–{Math.min((page + 1) * pageSize, totalCount)}
                </span>{' '}
                of <span className="font-semibold text-foreground font-mono">{totalCount}</span>
              </>
            )
          ) : (
            <>
              Page <span className="font-semibold text-foreground">{page + 1}</span>
              {totalPages !== undefined && <span> of {Math.max(totalPages, 1)}</span>}
            </>
          )}
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onPage(Math.max(0, page - 1))}
            disabled={page <= 0 || loading}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-border bg-card hover:bg-muted disabled:opacity-40 disabled:pointer-events-none text-foreground"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
            <span>Previous</span>
          </button>
          <button
            type="button"
            onClick={() => onPage(page + 1)}
            disabled={(totalPages !== undefined && page + 1 >= totalPages) || loading}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-border bg-card hover:bg-muted disabled:opacity-40 disabled:pointer-events-none text-foreground"
          >
            <span>Next</span>
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  )
}

export const EmptyRow: React.FC<{ columns: number; children: React.ReactNode }> = ({ columns, children }) => (
  <TableRow className="hover:bg-transparent">
    <TableCell colSpan={columns} className="px-4 py-10 text-center text-muted-foreground">
      {children}
    </TableCell>
  </TableRow>
)

export const ErrorBox: React.FC<{ message: string }> = ({ message }) => (
  <div className="p-3.5 rounded-xl bg-rose-500/10 dark:bg-rose-950/35 border border-rose-500/35 text-rose-700 dark:text-rose-200 flex items-start gap-2.5 text-xs">
    <AlertCircle className="w-4 h-4 text-destructive shrink-0 mt-0.5" />
    <span>{message}</span>
  </div>
)

type ButtonVariant = 'default' | 'secondary' | 'outline' | 'ghost' | 'destructive'

const BUTTON_VARIANTS: Record<ButtonVariant, string> = {
  default: 'bg-primary text-primary-foreground hover:bg-primary/90 shadow-sm',
  secondary: 'bg-muted text-foreground hover:bg-muted/80',
  outline: 'border border-border bg-transparent text-foreground hover:bg-muted/60',
  ghost: 'text-muted-foreground hover:text-foreground hover:bg-muted/50',
  destructive: 'border border-rose-500/40 bg-rose-500/10 text-rose-700 hover:bg-rose-500/20 dark:bg-rose-950/40 dark:text-rose-200 dark:hover:bg-rose-950/70',
}

/** Domain-free button/link primitive backed by shadcn Button. */
export const Button: React.FC<{
  href?: string
  type?: 'button' | 'submit'
  onClick?: () => void
  disabled?: boolean
  title?: string
  variant?: ButtonVariant
  className?: string
  children: React.ReactNode
}> = ({ href, type = 'button', onClick, disabled, title, variant = 'default', className = '', children }) => {
  const cls = cn('h-auto px-3.5 py-2 text-xs font-semibold rounded-lg', BUTTON_VARIANTS[variant], className)
  if (href) {
    return (
      <ShadcnButton asChild variant={variant} className={cls}>
        <a href={href} title={title}>
          {children}
        </a>
      </ShadcnButton>
    )
  }
  return (
    <ShadcnButton type={type} onClick={onClick} disabled={disabled} title={title} variant={variant} className={cls}>
      {children}
    </ShadcnButton>
  )
}

type BadgeVariant = 'neutral' | 'accent' | 'warning' | 'destructive' | 'success'

/** Domain-free subtle status pill backed by shadcn Badge semantic variants. */
export const Badge: React.FC<{ variant?: BadgeVariant; className?: string; children: React.ReactNode }> = ({
  variant = 'neutral',
  className = '',
  children,
}) => (
  <ShadcnBadge
    variant={variant === 'destructive' ? 'danger' : variant === 'success' ? 'emerald' : variant}
    className={cn('h-auto rounded-md px-2 py-0.5 text-[11px] font-medium', className)}
  >
    {children}
  </ShadcnBadge>
)
