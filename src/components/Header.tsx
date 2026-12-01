import React, { useEffect, useState } from 'react'
import { Clock, Network, RefreshCw, Sliders, XCircle } from 'lucide-react'
import type { AuctionSegment } from '../types/clustering'
import { api } from '../api/client'
import { href } from '../router'
import { yesterday } from '../utils/drift'
import { OfferSearch } from './OfferSearch'

const PLACES = [
  { id: 'segments', label: 'Segments' },
  { id: 'movement', label: 'Movement' },
  { id: 'pricing', label: 'Pricing' },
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
  const [dataDay, setDataDay] = useState<string | null>(null)

  useEffect(() => {
    if (!isConnected) return
    api.listAllSegments().then(setSegments).catch(console.error)
    api
      .listRuns({ type: 'DailyAssignment', marking: 'Completed', sort: '-day', 'per-page': 10 })
      .then((res) => setDataDay(res.runs[0]?.day ?? null))
      .catch(console.error)
  }, [isConnected])

  return (
    <header className="border-b border-slate-800 bg-slate-900/90 backdrop-blur sticky top-0 z-40">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-3 flex flex-wrap items-center gap-x-4 gap-y-2">
        <a href={href(['segments'])} className="flex items-center gap-2.5 shrink-0" aria-label="Price engine, segments">
          <span className="w-8 h-8 rounded-lg bg-gradient-to-tr from-purple-600 to-indigo-500 flex items-center justify-center shadow-lg shadow-purple-500/20 shrink-0">
            <Network className="w-4 h-4 text-white" />
          </span>
          <span className="hidden lg:block font-bold text-sm bg-gradient-to-r from-purple-400 via-indigo-300 to-white bg-clip-text text-transparent whitespace-nowrap">
            Price engine
          </span>
        </a>

        <nav className="flex items-center gap-1" aria-label="Main">
          {PLACES.map((item) => (
            <a
              key={item.id}
              href={href([item.id])}
              aria-current={place === item.id ? 'page' : undefined}
              className={`px-2.5 py-1.5 rounded-lg text-sm font-medium whitespace-nowrap border transition-colors ${
                place === item.id
                  ? 'bg-purple-600/20 text-purple-200 border-purple-500/30'
                  : 'border-transparent text-slate-400 hover:text-slate-200 hover:bg-slate-800/60'
              }`}
            >
              {item.label}
            </a>
          ))}
        </nav>

        <div className="flex items-center gap-2 ml-auto md:order-last">
          {isConnected === false && (
            <span className="flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border bg-rose-950/60 text-rose-300 border-rose-800">
              <XCircle className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden sm:inline whitespace-nowrap">API offline</span>
              <button onClick={onRefreshStatus} disabled={isChecking} title="Try again" aria-label="Try the connection again" className="hover:text-white p-0.5">
                <RefreshCw className={`w-3 h-3 ${isChecking ? 'animate-spin' : ''}`} />
              </button>
            </span>
          )}
          {dataDay && dataDay < yesterday() && (
            <a
              href={href(['system'])}
              title="The last finished daily assignment is older than yesterday. Open System to see why."
              className="flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border bg-amber-950/50 text-amber-200 border-amber-800 whitespace-nowrap"
            >
              <Clock className="w-3.5 h-3.5 shrink-0" />
              <span>Data as of {dataDay}</span>
            </a>
          )}
          <button onClick={onOpenSettings} title="Connection settings" aria-label="Connection settings" className="p-2 rounded-lg text-slate-400 hover:text-slate-200 hover:bg-slate-800">
            <Sliders className="w-4 h-4" />
          </button>
        </div>

        <div className="w-full md:w-auto md:ml-auto">
          <OfferSearch segments={segments} />
        </div>
      </div>
    </header>
  )
}
