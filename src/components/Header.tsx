import React, { useEffect, useState } from 'react'
import { Clock, Menu, Network, RefreshCw, Settings, XCircle } from 'lucide-react'
import type { AuctionSegment } from '../types/clustering'
import { api } from '../api/client'
import { href } from '../router'
import { yesterday } from '../utils/drift'
import { useDataDay } from '../hooks/useDataDay'
import { ModeToggle } from './mode-toggle'
import { OfferSearch } from './OfferSearch'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from './ui/sheet'

const PLACES = [
  { id: 'segments', label: 'Segments' },
  { id: 'movement', label: 'Movement' },
  { id: 'pricing', label: 'Pricing' },
  { id: 'requests', label: 'Requests' },
  { id: 'system', label: 'System' },
]

interface HeaderProps {
  /** First part of the route; an offer page highlights no place. */
  place: string
  onOpenSettings: () => void
  isConnected: boolean | null
  isChecking: boolean
  onRefreshStatus: () => void
}

export const Header: React.FC<HeaderProps> = ({ place, onOpenSettings, isConnected, isChecking, onRefreshStatus }) => {
  const [segments, setSegments] = useState<AuctionSegment[]>([])
  const dataDay = useDataDay(isConnected)
  const [menuOpen, setMenuOpen] = useState(false)

  useEffect(() => {
    if (!isConnected) return
    api.listAllSegments().then(setSegments).catch(console.error)
  }, [isConnected])

  const activePlaceLabel = PLACES.find((p) => p.id === place)?.label ?? (place === 'offers' ? 'Offer' : 'Segments')

  return (
    <header className="border-b border-border bg-card/95 backdrop-blur sticky top-0 z-40">
      <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 py-2 sm:py-2.5 flex flex-wrap items-center gap-x-1.5 sm:gap-x-4 md:gap-x-2 lg:gap-x-4 gap-y-2">
        <a href={href(['segments'])} className="flex items-center gap-2 shrink-0" aria-label="Price engine, segments">
          <span className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg bg-muted border border-border flex items-center justify-center shrink-0">
            <Network className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-foreground" />
          </span>
          <span className="hidden lg:block font-semibold text-sm text-foreground whitespace-nowrap tracking-tight">Price engine</span>
        </a>

        <Sheet open={menuOpen} onOpenChange={setMenuOpen}>
          <SheetTrigger asChild>
            <button
              type="button"
              aria-label="Open navigation menu"
              className="md:hidden inline-flex items-center gap-1.5 px-2 sm:px-2.5 py-1.5 rounded-lg border border-border bg-muted/40 hover:bg-muted text-xs font-medium text-foreground shrink-0 max-w-[132px]"
            >
              <Menu className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{activePlaceLabel}</span>
            </button>
          </SheetTrigger>
          <SheetContent side="left" className="w-72 p-4 bg-card border-r border-border flex flex-col gap-3">
            <SheetHeader className="p-0 pb-3 border-b border-border text-left">
              <SheetTitle className="text-sm font-semibold text-foreground">Price engine</SheetTitle>
              <SheetDescription className="sr-only">Switch between Price engine views.</SheetDescription>
            </SheetHeader>
            <nav id="mobile-main-nav" aria-label="Mobile navigation" className="flex flex-col gap-1">
              {PLACES.map((item) => (
                <a
                  key={item.id}
                  href={href([item.id])}
                  onClick={() => setMenuOpen(false)}
                  aria-current={place === item.id ? 'page' : undefined}
                  className={`px-3 py-2 rounded-lg text-xs font-medium flex items-center justify-between transition-colors ${
                    place === item.id ? 'bg-muted text-foreground' : 'text-muted-foreground hover:text-foreground hover:bg-muted/50'
                  }`}
                >
                  <span>{item.label}</span>
                  {place === item.id && <span className="text-[11px] text-primary">Current</span>}
                </a>
              ))}
            </nav>
          </SheetContent>
        </Sheet>

        <nav className="hidden md:flex items-center gap-1 shrink-0" aria-label="Main">
          {PLACES.map((item) => (
            <a
              key={item.id}
              href={href([item.id])}
              aria-current={place === item.id ? 'page' : undefined}
              className={`px-2.5 py-1.5 rounded-lg text-sm font-medium whitespace-nowrap transition-colors ${
                place === item.id ? 'bg-muted text-foreground' : 'text-muted-foreground hover:text-foreground hover:bg-muted/50'
              }`}
            >
              {item.label}
            </a>
          ))}
        </nav>

        <div className="flex items-center gap-1 sm:gap-2 ml-auto md:order-last shrink-0">
          {isConnected === false && (
            <span className="flex items-center gap-1 px-1.5 sm:px-2 py-1 rounded-md text-[11px] font-medium border bg-rose-500/10 text-rose-700 dark:bg-rose-950/40 dark:text-rose-200 border-rose-500/35">
              <XCircle className="w-3.5 h-3.5 shrink-0 text-destructive" />
              <span className="hidden sm:inline whitespace-nowrap">API offline</span>
              <button type="button" onClick={onRefreshStatus} disabled={isChecking} title="Try again" aria-label="Try the connection again" className="hover:text-foreground disabled:opacity-50 disabled:pointer-events-none p-0.5">
                <RefreshCw className={`w-3 h-3 ${isChecking ? 'animate-spin' : ''}`} />
              </button>
            </span>
          )}
          {dataDay && dataDay < yesterday() && (
            <a
              href={href(['system'])}
              title={`Latest completed daily assignment run: ${dataDay} (data is behind). Click to open System.`}
              aria-label={`Data as of ${dataDay} (stale). Open System to inspect runs.`}
              className="flex items-center gap-1 px-1.5 sm:px-2 py-1 rounded-md text-[11px] sm:text-xs font-medium border bg-amber-500/10 text-amber-800 dark:text-amber-200 border-amber-500/35 whitespace-nowrap hover:bg-amber-500/15"
            >
              <Clock className="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0 text-warning" />
              {/* md–lg: icon only (title and aria-label carry the day), so the nav, search and badge share one row */}
              <span className="md:hidden lg:inline xl:hidden">{dataDay.slice(5)} (stale)</span>
              <span className="hidden xl:inline">Data: {dataDay} (stale)</span>
            </a>
          )}
          <ModeToggle />
          <button
            type="button"
            onClick={onOpenSettings}
            title="API connection settings"
            aria-label="API connection settings"
            className="p-1.5 sm:p-2 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted/60 transition-colors"
          >
            <Settings className="w-4 h-4" />
          </button>
        </div>

        {/* between md and xl the search shrinks so the bar stays one row */}
        <div className="w-full md:w-auto md:min-w-28 md:max-w-80 md:flex-1 md:ml-auto">
          <OfferSearch segments={segments} />
        </div>
      </div>
    </header>
  )
}
