// Small pieces shared by the views: inputs, tiles, segment chips, paged tables.
import React from 'react'
import { AlertCircle, ChevronLeft, ChevronRight, RefreshCw, Search } from 'lucide-react'
import type { AuctionSegment } from '../types/clustering'
import { segmentColor, segmentName } from '../utils/drift'

export const INPUT = 'bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-purple-500'

export const TONES = {
  rose: 'border-rose-900/70 bg-rose-950/20 text-rose-200',
  amber: 'border-amber-900/60 bg-amber-950/20 text-amber-200',
  sky: 'border-sky-900/60 bg-sky-950/20 text-sky-200',
  slate: 'border-slate-800 bg-slate-900 text-slate-100',
}

export const Tile: React.FC<{ label: string; value: number; hint: string; tone: keyof typeof TONES; capped?: boolean }> = ({ label, value, hint, tone, capped }) => (
  <div className={`rounded-2xl border p-4 shadow-xl ${TONES[tone]}`}>
    <div className="text-[11px] uppercase tracking-wider text-slate-400">{label}</div>
    <div className="text-3xl font-bold font-mono mt-1">
      {value}
      {capped && <span className="text-base text-slate-500">+</span>}
    </div>
    <div className="text-[11px] text-slate-500 mt-1">{capped ? 'among the 100 soonest' : hint}</div>
  </div>
)

export const SegmentChip: React.FC<{ id: number; segments: AuctionSegment[] }> = ({ id, segments }) => (
  <span className="inline-flex items-center gap-1.5 text-xs text-slate-200 whitespace-nowrap max-w-[11rem]">
    <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: segmentColor(id, segments) }} />
    <span className="truncate">{segmentName(id, segments)}</span>
  </span>
)

export const OfferCell: React.FC<{ productName: string | null; offerId: string }> = ({ productName, offerId }) => (
  <td className="px-4 py-3 max-w-xs">
    <div className="text-slate-200 truncate" title={productName ?? undefined}>
      {productName ?? <span className="text-slate-600">Unnamed product</span>}
    </div>
    <div className="text-[11px] font-mono text-slate-500 truncate">{offerId}</div>
  </td>
)

export const SegmentSelect: React.FC<{ value: string; segments: AuctionSegment[]; label: string; onChange: (value: string) => void }> = ({ value, segments, label, onChange }) => (
  <select value={value} onChange={(e) => onChange(e.target.value)} aria-label={label} className={INPUT}>
    <option value="">{label}</option>
    {segments.map((segment) => (
      <option key={segment.id} value={segment.id}>
        {segment.name || `Segment #${segment.id}`}
      </option>
    ))}
  </select>
)

export const Toolbar: React.FC<{
  search: string
  placeholder: string
  onSearch: (value: string) => void
  onSubmit: () => void
  loading: boolean
  onRefresh: () => void
  children: React.ReactNode
}> = ({ search, placeholder, onSearch, onSubmit, loading, onRefresh, children }) => (
  <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 shadow-xl">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <form
        onSubmit={(e) => {
          e.preventDefault()
          onSubmit()
        }}
        className="flex items-center gap-2 w-full sm:w-auto flex-1 max-w-md"
      >
        <div className="relative w-full">
          <Search className="w-4 h-4 text-slate-500 absolute left-3 top-2" />
          <input type="text" value={search} onChange={(e) => onSearch(e.target.value)} placeholder={placeholder} aria-label="Search" className={`${INPUT} w-full pl-9`} />
        </div>
        <button type="submit" className="px-3 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-500 text-white text-xs font-medium shrink-0">
          Search
        </button>
      </form>
      <div className="flex flex-wrap items-center gap-3">
        {children}
        <button onClick={onRefresh} disabled={loading} title="Refresh" className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300">
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>
    </div>
  </div>
)

export const TableCard: React.FC<{ page: number; totalPages?: number; loading: boolean; onPage: (page: number) => void; children: React.ReactNode }> = ({
  page,
  totalPages,
  loading,
  onPage,
  children,
}) => (
  <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden shadow-xl">
    <div className={`overflow-x-auto transition-opacity ${loading ? 'opacity-60' : ''}`}>
      <table className="min-w-full divide-y divide-slate-800 text-left text-xs">{children}</table>
    </div>
    <div className="flex flex-col sm:flex-row items-center justify-between gap-3 px-6 py-3 border-t border-slate-800 bg-slate-950/60 text-xs">
      <div className="text-slate-400">
        Page <span className="font-semibold text-slate-200">{page + 1}</span>
        {totalPages !== undefined && <span> of {Math.max(totalPages, 1)}</span>}
      </div>
      <div className="flex items-center gap-2">
        <button
          onClick={() => onPage(Math.max(0, page - 1))}
          disabled={page <= 0 || loading}
          className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-200"
        >
          <ChevronLeft className="w-3.5 h-3.5" />
          <span>Previous</span>
        </button>
        <button
          onClick={() => onPage(page + 1)}
          disabled={(totalPages !== undefined && page + 1 >= totalPages) || loading}
          className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-200"
        >
          <span>Next</span>
          <ChevronRight className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  </div>
)

export const EmptyRow: React.FC<{ columns: number; children: React.ReactNode }> = ({ columns, children }) => (
  <tr>
    <td colSpan={columns} className="px-4 py-10 text-center text-slate-500">
      {children}
    </td>
  </tr>
)

export const ErrorBox: React.FC<{ message: string }> = ({ message }) => (
  <div className="p-4 rounded-xl bg-rose-950/40 border border-rose-800 text-rose-300 flex items-start gap-3 text-xs">
    <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
    <span>{message}</span>
  </div>
)

type ButtonVariant = 'default' | 'secondary' | 'outline' | 'ghost'

const BUTTON_VARIANTS: Record<ButtonVariant, string> = {
  default: 'bg-primary text-primary-foreground hover:bg-purple-500 shadow-sm focus-visible:ring-2 focus-visible:ring-purple-400/70',
  secondary: 'bg-muted text-foreground hover:bg-slate-700/80',
  outline: 'border border-border bg-transparent text-foreground hover:bg-muted/60',
  ghost: 'text-muted-foreground hover:text-foreground hover:bg-muted/50',
}

/** Domain-free button/link primitive for primary and supporting actions. */
export const Button: React.FC<{
  href?: string
  type?: 'button' | 'submit'
  onClick?: () => void
  disabled?: boolean
  variant?: ButtonVariant
  className?: string
  children: React.ReactNode
}> = ({ href, type = 'button', onClick, disabled, variant = 'default', className = '', children }) => {
  const cls = `inline-flex items-center justify-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors focus:outline-none disabled:opacity-50 disabled:pointer-events-none ${BUTTON_VARIANTS[variant]} ${className}`
  if (href) {
    return (
      <a href={href} className={cls}>
        {children}
      </a>
    )
  }
  return (
    <button type={type} onClick={onClick} disabled={disabled} className={cls}>
      {children}
    </button>
  )
}

type BadgeVariant = 'neutral' | 'accent' | 'warning' | 'destructive'

const BADGE_VARIANTS: Record<BadgeVariant, string> = {
  neutral: 'border-border bg-muted/60 text-muted-foreground',
  accent: 'border-purple-500/35 bg-purple-500/10 text-purple-200',
  warning: 'border-amber-500/35 bg-amber-500/10 text-amber-200',
  destructive: 'border-rose-500/35 bg-rose-500/10 text-rose-200',
}

/** Domain-free subtle status pill backed by semantic color roles. */
export const Badge: React.FC<{ variant?: BadgeVariant; className?: string; children: React.ReactNode }> = ({ variant = 'neutral', className = '', children }) => (
  <span className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium ${BADGE_VARIANTS[variant]} ${className}`}>
    {children}
  </span>
)
