import React, { useEffect, useRef, useState } from 'react'
import { Search } from 'lucide-react'
import type { AuctionSegment, ClusterAssignment } from '../types/clustering'
import { api } from '../api/client'
import { href, navigate } from '../router'
import { SegmentChip } from './ui'

// the API accepts only fixed page sizes
const LIMIT = 10

/** Header search: product name or offer id → the offer page. `/` focuses it from anywhere. */
export const OfferSearch: React.FC<{ segments: AuctionSegment[] }> = ({ segments }) => {
  const [text, setText] = useState('')
  const [results, setResults] = useState<ClusterAssignment[] | null>(null)
  const [active, setActive] = useState(0)
  const [open, setOpen] = useState(false)
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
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
    <div className="relative w-full md:w-56 lg:w-72">
      <Search className="w-4 h-4 text-slate-500 absolute left-3 top-2.5 pointer-events-none" />
      <input
        ref={input}
        type="search"
        value={text}
        onChange={(e) => {
          setText(e.target.value)
          setOpen(true)
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={onKeyDown}
        placeholder="Find an offer: product or offer id"
        aria-label="Find an offer"
        role="combobox"
        aria-expanded={open && !!shown}
        aria-controls="offer-search-results"
        className="w-full bg-slate-950 border border-slate-800 rounded-lg pl-9 pr-8 py-2 text-sm text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-purple-500"
      />
      <kbd className="hidden md:block absolute right-2.5 top-2 text-[11px] text-slate-500 border border-slate-700 rounded px-1.5 pointer-events-none">/</kbd>

      {open && shown && (
        <ul id="offer-search-results" role="listbox" className="absolute z-50 mt-1 w-full md:w-96 bg-slate-900 border border-slate-700 rounded-xl shadow-2xl overflow-hidden">
          {shown.length === 0 && <li className="px-3 py-3 text-xs text-slate-400">No offer matches “{query}”.</li>}
          {shown.map((row, index) => (
            <li key={row.id} role="option" aria-selected={index === active}>
              <button
                // mousedown, not click: the input's blur would close the list before a click lands
                onMouseDown={(e) => {
                  e.preventDefault()
                  go(row.offerId)
                }}
                onMouseEnter={() => setActive(index)}
                className={`w-full text-left px-3 py-2 flex items-center justify-between gap-3 ${index === active ? 'bg-slate-800' : ''}`}
              >
                <span className="min-w-0">
                  <span className="block text-sm text-slate-200 truncate">{row.productName ?? 'Unnamed product'}</span>
                  <span className="block text-[11px] font-mono text-slate-500 truncate">{row.offerId}</span>
                </span>
                <SegmentChip id={row.segment.id} segments={segments} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
