import React, { useEffect, useRef, useState } from 'react'
import { ChevronsUpDown, Loader2, Search, X } from 'lucide-react'
import { cn } from 'cn'
import { searchCatalogProducts, type CatalogProductOption } from '../api/products'
import { Button } from './ui/button'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from './ui/command'
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover'

export interface ProductComboboxProps {
  id?: string
  value: CatalogProductOption | null
  onChange: (next: CatalogProductOption | null) => void
  placeholder?: string
  ariaLabel?: string
  compact?: boolean
  invalid?: boolean
  disabled?: boolean
  className?: string
}

export const ProductCombobox: React.FC<ProductComboboxProps> = ({
  id,
  value,
  onChange,
  placeholder = 'Search by product name or ID…',
  ariaLabel = 'Catalog product',
  compact = false,
  invalid = false,
  disabled = false,
  className,
}) => {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [items, setItems] = useState<CatalogProductOption[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const abortRef = useRef<AbortController | null>(null)

  const runSearch = (q: string) => {
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    setLoading(true)
    setError(null)
    searchCatalogProducts(q, controller.signal)
      .then((rows) => {
        if (!controller.signal.aborted) {
          setItems(rows)
          setLoading(false)
        }
      })
      .catch((caught) => {
        if (controller.signal.aborted || (caught instanceof DOMException && caught.name === 'AbortError')) return
        setError(caught instanceof Error ? caught.message : 'Could not search catalog products.')
        setItems([])
        setLoading(false)
      })
  }

  useEffect(() => {
    if (!open) return
    const timer = window.setTimeout(() => {
      runSearch(query)
    }, query.trim() ? 250 : 0)
    return () => {
      window.clearTimeout(timer)
      abortRef.current?.abort()
    }
  }, [open, query])

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) {
          setQuery('')
          setError(null)
        }
      }}
    >
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          aria-label={ariaLabel}
          aria-invalid={invalid || undefined}
          disabled={disabled}
          className={cn(
            'w-full justify-between font-normal text-xs px-3 rounded-lg bg-background/60 dark:bg-input/30 border-input hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50',
            compact ? 'h-8 px-2.5' : 'h-9',
            !value && 'text-muted-foreground',
            invalid && 'border-destructive focus-visible:ring-destructive/30',
            className,
          )}
        >
          {value ? (
            <span className="flex items-center gap-2 min-w-0 flex-1 text-left">
              <span className="truncate text-foreground">{value.name}</span>
              <span className="font-mono text-[11px] text-muted-foreground shrink-0">#{value.id}</span>
            </span>
          ) : (
            <span className="flex items-center gap-1.5 min-w-0 truncate text-left">
              <Search className="size-3.5 shrink-0 opacity-60" />
              <span className="truncate">{placeholder}</span>
            </span>
          )}

          <span className="flex items-center gap-1 shrink-0 ml-2">
            {value && !disabled && (
              <span
                role="button"
                tabIndex={0}
                aria-label="Clear selected product"
                onClick={(e) => {
                  e.preventDefault()
                  e.stopPropagation()
                  onChange(null)
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    e.stopPropagation()
                    onChange(null)
                  }
                }}
                className="rounded p-0.5 text-muted-foreground hover:text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              >
                <X className="size-3" />
              </span>
            )}
            <ChevronsUpDown className="size-3.5 text-muted-foreground" />
          </span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-(--radix-popover-trigger-width) min-w-72 p-0">
        <Command shouldFilter={false}>
          <CommandInput
            value={query}
            onValueChange={setQuery}
            placeholder="Type product name or ID (e.g. 18420)…"
            className="text-xs"
          />
          <CommandList>
            {loading && (
              <div className="flex items-center justify-center gap-2 py-5 text-xs text-muted-foreground">
                <Loader2 className="size-3.5 animate-spin" />
                <span>Searching catalog…</span>
              </div>
            )}

            {!loading && error && (
              <div className="p-3 text-xs text-destructive flex flex-col items-start gap-2">
                <span>{error}</span>
                <button
                  type="button"
                  onClick={() => runSearch(query)}
                  className="underline underline-offset-2 text-foreground hover:text-primary text-[11px]"
                >
                  Retry search
                </button>
              </div>
            )}

            {!loading && !error && items.length === 0 && (
              <CommandEmpty className="py-5 px-3 text-xs text-muted-foreground">
                {query.trim() ? `No catalog product matching “${query.trim()}”.` : 'No catalog products found.'}
              </CommandEmpty>
            )}

            {!loading && !error && items.length > 0 && (
              <CommandGroup>
                {items.map((item) => (
                  <CommandItem
                    key={item.id}
                    value={String(item.id)}
                    data-checked={value?.id === item.id}
                    onSelect={() => {
                      onChange(item)
                      setOpen(false)
                      setQuery('')
                    }}
                    className="text-xs cursor-pointer gap-2"
                  >
                    <span className="truncate flex-1">{item.name}</span>
                    {!compact && item.isPreorder && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-700 dark:text-amber-300 shrink-0">
                        Preorder
                      </span>
                    )}
                    {!compact && item.isDlc && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-muted text-muted-foreground shrink-0">
                        DLC
                      </span>
                    )}
                    <span className="font-mono text-[11px] text-muted-foreground shrink-0 mr-1">#{item.id}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
