import React, { useEffect, useRef, useState } from 'react'
import { Search, X } from 'lucide-react'
import type { AuctionSegment, ClusterAssignment } from '../types/clustering'
import { api } from '../api/client'
import { href, navigate } from '../router'
import { shortUuid } from '../utils/featureFormat'
import { SegmentChip } from './ui'

// the API accepts only fixed page sizes
const LIMIT = 10

function highlightMatch(text: string, query: string): React.ReactNode {
  const q = query.trim()
  if (!q) return text
  const idx = text.toLowerCase().indexOf(q.toLowerCase())
  if (idx < 0) return text
  return (
    <>
      {text.slice(0, idx)}
      <mark className="bg-purple-500/25 text-foreground font-semibold rounded-xs px-0.5">{text.slice(idx, idx + q.length)}</mark>
      {text.slice(idx + q.length)}
    </>
  )
}

/** Header search: product name or offer id → the offer page. `/` focuses it from anywhere. */
export const OfferSearch: React.FC<{ segments: AuctionSegment[] }> = ({ segments }) => {
  const [text, setText] = useState('')
  const [results, setResults] = useState<ClusterAssignment[] | null>(null)
  const [active, setActive] = useState(0)
  const [open, setOpen] = useState(false)
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target instanceof Element ? event.target : null
      const typing = target?.closest('input, textarea, select, [contenteditable="true"]')
      if (event.key !== '/' || typing || event.ctrlKey || event.metaKey || event.altKey) return
      event.preventDefault()
      input.current?.focus()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const query = text.trim()
  useEffect(() => {
    if (!query) return
    let stale = false
    const timer = setTimeout(() => {
      api
        .listAssignments({ search: query, 'per-page': LIMIT })
        .then((res) => {
          if (stale) return
          setResults(res.assignments)
          setActive(0)
        })
        .catch(() => !stale && setResults([]))
    }, 250)
    return () => {
      stale = true
      clearTimeout(timer)
    }
  }, [query])

  const go = (offerId: string) => {
    navigate(href(['offers', offerId]))
    setText('')
    setResults(null)
    setOpen(false)
    input.current?.blur()
  }

  const shown = query ? results : null

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'Escape') {
      setOpen(false)
      input.current?.blur()
    } else if (event.key === 'ArrowDown' && shown?.length) {
      event.preventDefault()
      setActive((active + 1) % shown.length)
    } else if (event.key === 'ArrowUp' && shown?.length) {
      event.preventDefault()
      setActive((active - 1 + shown.length) % shown.length)
    } else if (event.key === 'Enter' && query) {
      // No match yet or at all: open the typed id, the offer page says whether it exists.
      go(shown?.[active]?.offerId ?? query)
    }
  }

  return (
    <div className="relative w-full md:w-64 lg:w-80">
      <Search className="w-4 h-4 text-muted-foreground absolute left-3 top-2 pointer-events-none" />
      <input
        ref={input}
        type="text"
        value={text}
        onChange={(e) => {
          setText(e.target.value)
          setOpen(true)
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={onKeyDown}
        placeholder="Jump to offer…"
        aria-label="Jump to offer"
        role="combobox"
        aria-expanded={open && !!shown}
        aria-controls="offer-search-results"
        className="w-full bg-background border border-border rounded-lg pl-9 pr-8 py-1.5 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary"
      />
      {text ? (
        <button
          type="button"
          onMouseDown={(e) => {
            e.preventDefault()
            setText('')
            setResults(null)
            input.current?.focus()
          }}
          aria-label="Clear search"
          title="Clear search"
          className="absolute right-2 top-1.5 p-0.5 rounded text-muted-foreground hover:text-foreground hover:bg-muted/70"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      ) : (
        <kbd className="hidden md:block absolute right-2.5 top-1.5 text-[11px] text-muted-foreground border border-border rounded px-1.5 pointer-events-none">/</kbd>
      )}

      {open && shown && (
        <ul
          id="offer-search-results"
          role="listbox"
          className="absolute left-0 right-0 md:left-0 md:right-auto z-50 mt-1.5 w-full md:w-[28rem] bg-popover text-popover-foreground border border-border rounded-xl shadow-2xl ring-1 ring-foreground/10 overflow-hidden divide-y divide-border/40"
        >
          {shown.length === 0 && <li className="px-3 py-3 text-xs text-muted-foreground">No offer matches “{query}”.</li>}
          {shown.map((row, index) => (
            <li key={row.id} role="option" aria-selected={index === active}>
              <button
                // mousedown, not click: the input's blur would close the list before a click lands
                onMouseDown={(e) => {
                  e.preventDefault()
                  go(row.offerId)
                }}
                onMouseEnter={() => setActive(index)}
                className={`w-full text-left px-3 py-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1.5 sm:gap-3 transition-colors ${
                  index === active ? 'bg-muted/90 border-l-2 border-primary' : 'hover:bg-muted/40 border-l-2 border-transparent'
                }`}
              >
                <span className="min-w-0 flex-1">
                  <span className="block text-xs font-medium text-foreground line-clamp-2 leading-snug" title={row.productName ?? undefined}>
                    {row.productName ? highlightMatch(row.productName, query) : 'Unnamed product'}
                  </span>
                  <span className="block text-[11px] font-mono text-muted-foreground mt-0.5" title={row.offerId}>
                    {shortUuid(row.offerId)}
                  </span>
                </span>
                <div className="shrink-0 sm:max-w-[12.5rem] [&>span]:max-w-full">
                  <SegmentChip id={row.segment.id} segments={segments} />
                </div>
              </button>
            </li>
          ))}
          {shown.length > 0 && (
            <li className="px-3 py-1.5 bg-background/60 text-[10px] text-muted-foreground flex items-center justify-between">
              <span>↑↓ navigate · Enter open · Esc close</span>
              <span>{shown.length} match{shown.length === 1 ? '' : 'es'}</span>
            </li>
          )}
        </ul>
      )}
    </div>
  )
}
