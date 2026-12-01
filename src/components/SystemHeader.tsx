import React from 'react'
import { RefreshCw } from 'lucide-react'
import { href } from '../router'

export type SystemTab = 'overview' | 'logs' | 'capacity'

/** Shared header & sub-navigation bar for System views (Pipeline & models, Run logs, Capacity). */
export const SystemHeader: React.FC<{
  tab: SystemTab
  runCount?: number
  onRefresh?: () => void
  refreshing?: boolean
}> = ({ tab, runCount, onRefresh, refreshing }) => {
  const tabs: { id: SystemTab; label: string; to: string; badge?: number }[] = [
    { id: 'overview', label: 'Pipeline & models', to: href(['system']) },
    { id: 'logs', label: 'Run logs', to: href(['system', 'logs']), badge: runCount },
    { id: 'capacity', label: 'Capacity', to: href(['system', 'capacity']) },
  ]

  return (
    <div className="flex flex-col gap-3">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-100">System</h1>
          <p className="text-xs text-slate-400 mt-1">
            Pipeline health, post-training k-sweep review &amp; promotion, stage execution, and run logs.
          </p>
        </div>
        {onRefresh && (
          <button
            onClick={onRefresh}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 disabled:opacity-50"
          >
            <RefreshCw className={`size-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        )}
      </header>

      <nav aria-label="System sections" className="flex items-center gap-1 border-b border-slate-800">
        {tabs.map((item) => {
          const active = item.id === tab
          return (
            <a
              key={item.id}
              href={item.to}
              aria-current={active ? 'page' : undefined}
              className={`px-3 py-2 text-xs font-semibold border-b-2 transition-colors inline-flex items-center gap-2 ${
                active
                  ? 'border-purple-400 text-slate-100'
                  : 'border-transparent text-slate-400 hover:text-slate-200 hover:border-slate-700'
              }`}
            >
              <span>{item.label}</span>
              {item.badge !== undefined && (
                <span className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 font-mono text-[11px]">{item.badge}</span>
              )}
            </a>
          )
        })}
      </nav>
    </div>
  )
}
