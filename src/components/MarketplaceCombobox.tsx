import React, { useMemo, useState } from 'react'
import { ChevronsUpDown, Plus, X } from 'lucide-react'
import { cn } from 'cn'
import { Badge } from './ui/badge'
import { Button } from './ui/button'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from './ui/command'
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover'

export interface ComboboxOption {
  value: string
  label: string
  hint?: string
}

interface BaseComboboxProps {
  id?: string
  options: ComboboxOption[]
  placeholder?: string
  searchPlaceholder?: string
  emptyText?: string
  disabled?: boolean
  invalid?: boolean
  className?: string
  ariaLabel?: string
}

export const SearchableCombobox: React.FC<
  BaseComboboxProps & {
    value: string
    onChange: (next: string) => void
    allowClear?: boolean
  }
> = ({
  id,
  options,
  value,
  onChange,
  placeholder = 'Select option…',
  searchPlaceholder = 'Search…',
  emptyText = 'No matching options.',
  allowClear = false,
  disabled = false,
  invalid = false,
  className,
  ariaLabel,
}) => {
  const [open, setOpen] = useState(false)
  const selected = useMemo(() => options.find((o) => o.value === value), [options, value])
  const display = selected ? selected.label : value || placeholder

  return (
    <Popover open={open} onOpenChange={setOpen}>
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
            'w-full justify-between font-normal text-xs h-9 px-3 rounded-lg bg-background/60 dark:bg-input/30 border-input hover:bg-muted/40',
            !value && 'text-muted-foreground',
            invalid && 'border-destructive focus-visible:ring-destructive/30',
            className,
          )}
        >
          <span className="truncate text-left">{display}</span>
          <span className="flex items-center gap-1 shrink-0 ml-2">
            {allowClear && value && !disabled && (
              <span
                role="button"
                tabIndex={-1}
                aria-label="Clear selection"
                onClick={(e) => {
                  e.preventDefault()
                  e.stopPropagation()
                  onChange('')
                }}
                className="rounded p-0.5 text-muted-foreground hover:text-foreground hover:bg-muted"
              >
                <X className="size-3" />
              </span>
            )}
            <ChevronsUpDown className="size-3.5 text-muted-foreground" />
          </span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-(--radix-popover-trigger-width) min-w-60 p-0">
        <Command>
          <CommandInput placeholder={searchPlaceholder} className="text-xs" />
          <CommandList>
            <CommandEmpty className="py-4 text-xs text-muted-foreground">{emptyText}</CommandEmpty>
            <CommandGroup>
              {options.map((opt) => (
                <CommandItem
                  key={opt.value}
                  value={`${opt.label} ${opt.value} ${opt.hint ?? ''}`}
                  data-checked={value === opt.value}
                  onSelect={() => {
                    onChange(opt.value)
                    setOpen(false)
                  }}
                  className="text-xs cursor-pointer"
                >
                  <span className="truncate">{opt.label}</span>
                  {opt.hint && <span className="ml-auto mr-2 font-mono text-[10px] text-muted-foreground">{opt.hint}</span>}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}

export const CreatableCombobox: React.FC<
  BaseComboboxProps & {
    value: string
    onChange: (next: string) => void
  }
> = ({
  id,
  options,
  value,
  onChange,
  placeholder = 'Pick or type custom…',
  searchPlaceholder = 'Search or type custom value…',
  disabled = false,
  invalid = false,
  className,
  ariaLabel,
}) => {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')

  const trimmed = query.trim()
  const exactMatch = useMemo(
    () => options.some((o) => o.value.toLowerCase() === trimmed.toLowerCase() || o.label.toLowerCase() === trimmed.toLowerCase()),
    [options, trimmed],
  )
  const selected = useMemo(() => options.find((o) => o.value === value), [options, value])

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) setQuery('')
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
            'w-full justify-between font-normal text-xs h-9 px-3 rounded-lg bg-background/60 dark:bg-input/30 border-input hover:bg-muted/40',
            !value && 'text-muted-foreground',
            invalid && 'border-destructive focus-visible:ring-destructive/30',
            className,
          )}
        >
          <span className="truncate text-left">{selected ? selected.label : value || placeholder}</span>
          <span className="flex items-center gap-1 shrink-0 ml-2">
            {value && !disabled && (
              <span
                role="button"
                tabIndex={-1}
                aria-label="Clear value"
                onClick={(e) => {
                  e.preventDefault()
                  e.stopPropagation()
                  onChange('')
                }}
                className="rounded p-0.5 text-muted-foreground hover:text-foreground hover:bg-muted"
              >
                <X className="size-3" />
              </span>
            )}
            <ChevronsUpDown className="size-3.5 text-muted-foreground" />
          </span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-(--radix-popover-trigger-width) min-w-60 p-0">
        <Command>
          <CommandInput value={query} onValueChange={setQuery} placeholder={searchPlaceholder} className="text-xs" />
          <CommandList>
            <CommandEmpty className="py-3 text-xs text-muted-foreground">Type any custom value to add it.</CommandEmpty>
            {trimmed && !exactMatch && (
              <CommandGroup heading="Custom value">
                <CommandItem
                  value={`__create__ ${trimmed}`}
                  onSelect={() => {
                    onChange(trimmed)
                    setQuery('')
                    setOpen(false)
                  }}
                  className="text-xs cursor-pointer"
                >
                  <Plus className="size-3.5 text-primary" />
                  <span>Use “{trimmed}”</span>
                </CommandItem>
              </CommandGroup>
            )}
            <CommandGroup>
              {options.map((opt) => (
                <CommandItem
                  key={opt.value}
                  value={`${opt.label} ${opt.value}`}
                  data-checked={value === opt.value}
                  onSelect={() => {
                    onChange(opt.value)
                    setQuery('')
                    setOpen(false)
                  }}
                  className="text-xs cursor-pointer"
                >
                  <span className="truncate">{opt.label}</span>
                  {opt.hint && <span className="ml-auto mr-2 font-mono text-[10px] text-muted-foreground">{opt.hint}</span>}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}

export const CreatableMultiSelect: React.FC<
  BaseComboboxProps & {
    values: string[]
    onChange: (next: string[]) => void
    validateValue?: (val: string) => string | null
    maxItems?: number
  }
> = ({
  id,
  options,
  values,
  onChange,
  validateValue,
  maxItems = 50,
  placeholder = 'Select one or more…',
  searchPlaceholder = 'Search or type ID/code…',
  disabled = false,
  invalid = false,
  className,
  ariaLabel,
}) => {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [customError, setCustomError] = useState<string | null>(null)

  const optionMap = useMemo(() => new Map(options.map((o) => [o.value, o])), [options])
  const trimmed = query.trim()
  const exactOption = useMemo(
    () => options.some((o) => o.value.toLowerCase() === trimmed.toLowerCase() || o.label.toLowerCase() === trimmed.toLowerCase()),
    [options, trimmed],
  )

  const toggleValue = (val: string) => {
    setCustomError(null)
    if (values.includes(val)) {
      onChange(values.filter((v) => v !== val))
      return
    }
    if (values.length >= maxItems) {
      setCustomError(`Maximum ${maxItems} items allowed.`)
      return
    }
    onChange([...values, val])
  }

  const addCustom = (raw: string) => {
    const val = raw.trim()
    if (!val) return
    const err = validateValue?.(val) ?? null
    if (err) {
      setCustomError(err)
      return
    }
    if (!values.includes(val)) {
      if (values.length >= maxItems) {
        setCustomError(`Maximum ${maxItems} items allowed.`)
        return
      }
      onChange([...values, val])
    }
    setCustomError(null)
    setQuery('')
  }

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) {
          setQuery('')
          setCustomError(null)
        }
      }}
    >
      <PopoverTrigger asChild>
        <button
          id={id}
          type="button"
          role="combobox"
          aria-expanded={open}
          aria-label={ariaLabel}
          aria-invalid={invalid || undefined}
          disabled={disabled}
          className={cn(
            'min-h-9 w-full flex items-center justify-between gap-2 rounded-lg border border-input bg-background/60 dark:bg-input/30 px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50',
            invalid && 'border-destructive focus-visible:ring-destructive/30',
            className,
          )}
        >
          <span className="flex flex-wrap items-center gap-1 min-w-0">
            {values.length === 0 ? (
              <span className="text-muted-foreground px-0.5">{placeholder}</span>
            ) : (
              values.map((val) => {
                const match = optionMap.get(val)
                return (
                  <Badge key={val} variant="neutral" className="gap-1 pr-1 font-normal">
                    <span className="truncate max-w-44">{match ? match.label : val}</span>
                    {!disabled && (
                      <span
                        role="button"
                        tabIndex={-1}
                        aria-label={`Remove ${match ? match.label : val}`}
                        onClick={(e) => {
                          e.preventDefault()
                          e.stopPropagation()
                          toggleValue(val)
                        }}
                        className="rounded hover:bg-background/80 p-0.5 text-muted-foreground hover:text-foreground"
                      >
                        <X className="size-2.5" />
                      </span>
                    )}
                  </Badge>
                )
              })
            )}
          </span>
          <ChevronsUpDown className="size-3.5 shrink-0 text-muted-foreground" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-(--radix-popover-trigger-width) min-w-64 p-0">
        <Command>
          <CommandInput
            value={query}
            onValueChange={(next) => {
              setQuery(next)
              setCustomError(null)
            }}
            placeholder={searchPlaceholder}
            className="text-xs"
          />
          {customError && <p className="px-3 py-1.5 text-[11px] text-destructive border-b border-border">{customError}</p>}
          <CommandList>
            <CommandEmpty className="py-3 text-xs text-muted-foreground">Type a custom ID/code to add.</CommandEmpty>
            {trimmed && !exactOption && !values.includes(trimmed) && (
              <CommandGroup heading="Custom entry">
                <CommandItem value={`__add__ ${trimmed}`} onSelect={() => addCustom(trimmed)} className="text-xs cursor-pointer">
                  <Plus className="size-3.5 text-primary" />
                  <span>Add “{trimmed}”</span>
                </CommandItem>
              </CommandGroup>
            )}
            <CommandGroup>
              {options.map((opt) => {
                const selected = values.includes(opt.value)
                return (
                  <CommandItem
                    key={opt.value}
                    value={`${opt.label} ${opt.value}`}
                    data-checked={selected}
                    onSelect={() => toggleValue(opt.value)}
                    className="text-xs cursor-pointer"
                  >
                    <span className="truncate">{opt.label}</span>
                    <span className="ml-auto mr-2 font-mono text-[10px] text-muted-foreground">{opt.value}</span>
                  </CommandItem>
                )
              })}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
