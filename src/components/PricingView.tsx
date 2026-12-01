import React, { useEffect, useMemo, useState } from 'react'
import { ArrowRight, Plus, RefreshCw, Search } from 'lucide-react'
import type { AuctionSegment } from '../types/clustering'
import { api } from '../api/client'
import { programsApi, type LanguageVersion, type StrategyProgram } from '../api/strategyPrograms'
import { href, navigate, useRoute } from '../router'
import { pricingBtn, pricingInput, programErrorText, publishCallable } from '../utils/pricing'
import { PricingBanner } from './pricingShared'
import { SegmentChip } from './ui'

/** Pricing programs list: search, needs-fix filter, segments using each program, and optional language-version switch. */
export const PricingView: React.FC = () => {
  const { query } = useRoute()
  const [versions, setVersions] = useState<LanguageVersion[]>([])
  const [selectedVersion, setSelectedVersion] = useState<number | null>(null)
  const [programs, setPrograms] = useState<StrategyProgram[]>([])
  const [segments, setSegments] = useState<AuctionSegment[]>([])
  const [search, setSearch] = useState('')
  const [needsFix, setNeedsFix] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const requestedVersion = query.version && /^\d+$/.test(query.version) ? Number(query.version) : null
  const activeVersion = requestedVersion ?? selectedVersion

  useEffect(() => {
    let stale = false
    api.listAllSegments().then((list) => !stale && setSegments(list)).catch(console.error)
    programsApi
      .versions()
      .then((all) => {
        if (stale) return
        setVersions(all)
        setSelectedVersion(all.find((candidate) => candidate.current)?.version ?? all[0]?.version ?? 1)
      })
      .catch((caught) => {
        if (stale) return
        setError(`Pricing programs could not be loaded: ${programErrorText(caught)}`)
        setLoading(false)
      })
    return () => {
      stale = true
    }
  }, [])

  useEffect(() => {
    if (activeVersion === null) return
    let stale = false
    Promise.resolve()
      .then(() => {
        if (!stale) {
          setLoading(true)
          setError(null)
        }
        return Promise.all([programsApi.list({ languageVersion: activeVersion }), programsApi.versions()])
      })
      .then(([rows, all]) => {
        if (stale) return
        publishCallable(rows)
        setPrograms(rows)
        setVersions(all)
      })
      .catch((caught) => !stale && setError(`Programs could not be loaded: ${programErrorText(caught)}`))
      .finally(() => !stale && setLoading(false))
    return () => {
      stale = true
    }
  }, [activeVersion])

  const currentVersion = versions.find((candidate) => candidate.current)?.version ?? null

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase()
    return programs.filter(
      (program) =>
        (!needsFix || program.needsFix) &&
        (!q || program.name.toLowerCase().includes(q) || program.slug.toLowerCase().includes(q) || program.segments.some((s) => (s.name ?? '').toLowerCase().includes(q))),
    )
  }, [programs, search, needsFix])

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-100">Pricing</h1>
          <p className="text-xs text-slate-400 mt-1">Strategy programs that decide whether and how the price engine changes an offer's price.</p>
        </div>
        <a
          href={href(['pricing', 'new'], { version: activeVersion && activeVersion !== currentVersion ? activeVersion : undefined })}
          className={`${pricingBtn.primary} self-start sm:self-auto`}
        >
          <Plus className="size-4" />
          <span>New program</span>
        </a>
      </div>

      {error && <PricingBanner text={error} />}

      {activeVersion !== null && currentVersion !== null && activeVersion !== currentVersion && (
        <div className="rounded-xl border border-amber-900/60 bg-amber-950/30 px-4 py-3 text-xs text-amber-200">
          Not running: the engine currently runs v{currentVersion}. Programs in v{activeVersion} start deciding prices when v{activeVersion} becomes the current version.
        </div>
      )}

      <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-56 max-w-md">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-500" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search programs or segments…"
            aria-label="Search programs"
            className={`${pricingInput} w-full pl-9`}
          />
        </div>

        <button
          aria-pressed={needsFix}
          onClick={() => setNeedsFix((v) => !v)}
          className={`rounded-full border px-3 py-1.5 text-xs font-medium ${
            needsFix ? 'border-amber-500/60 bg-amber-500/15 text-amber-200' : 'border-slate-700 text-slate-400 hover:text-slate-200'
          }`}
        >
          Needs fix
        </button>

        {versions.length > 1 && (
          <label className="flex items-center gap-2 text-xs text-slate-400 ml-auto">
            <span>Language version</span>
            <select
              value={activeVersion ?? ''}
              onChange={(e) => {
                const next = Number(e.target.value)
                navigate(href(['pricing'], { version: next === currentVersion ? undefined : next }), true)
              }}
              aria-label="Language version"
              className={`${pricingInput} py-1 text-xs`}
            >
              {versions.map((candidate) => (
                <option key={candidate.version} value={candidate.version}>
                  v{candidate.version}
                  {candidate.current ? ' · current' : ''}
                  {candidate.needsFix ? ` · ${candidate.needsFix} to fix` : ''}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      {loading ? (
        <div className="flex items-center justify-center gap-2 py-20 text-sm text-slate-400">
          <RefreshCw className="size-4 animate-spin" />
          <span>Loading programs…</span>
        </div>
      ) : programs.length === 0 && !error ? (
        <div className="rounded-xl border border-dashed border-slate-800 p-10 text-center flex flex-col items-center gap-3">
          <p className="text-sm text-slate-300">No pricing programs yet in v{activeVersion}.</p>
          <a href={href(['pricing', 'new'], { version: activeVersion && activeVersion !== currentVersion ? activeVersion : undefined })} className={pricingBtn.primary}>
            <Plus className="size-4" /> Create first program
          </a>
        </div>
      ) : shown.length === 0 && !error ? (
        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-8 text-center flex flex-col items-center gap-3">
          <p className="text-sm text-slate-400">No programs match the current filters.</p>
          <button
            onClick={() => {
              setSearch('')
              setNeedsFix(false)
            }}
            className={pricingBtn.secondary}
          >
            Reset filters
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {shown.map((program) => (
            <div
              key={program.id}
              onClick={(e) => {
                if ((e.target as HTMLElement).closest('a')) return
                navigate(href(['pricing', program.id]))
              }}
              className="rounded-xl border border-slate-800 bg-slate-900 hover:border-slate-700 p-4 flex flex-col gap-3 cursor-pointer transition-colors"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <a href={href(['pricing', program.id])} className="text-base font-semibold text-slate-100 hover:text-purple-200 hover:underline inline-flex items-center gap-1.5">
                    <span className="truncate">{program.name}</span>
                    <ArrowRight className="size-3.5 text-slate-500 shrink-0" />
                  </a>
                  <div className="text-xs font-mono text-slate-500 mt-0.5 truncate">{program.slug}</div>
                </div>
                {program.needsFix && <span className="shrink-0 rounded bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-300">needs fix</span>}
              </div>

              {program.description && <p className="text-xs text-slate-400 line-clamp-2">{program.description}</p>}

              <div className="mt-auto pt-2 border-t border-slate-800/80 flex flex-wrap items-center gap-2 text-xs">
                {program.segments.length > 0 ? (
                  program.segments.map((s) => (
                    <a
                      key={s.id}
                      href={href(['segments', s.id])}
                      className="rounded-lg border border-slate-800 bg-slate-950/70 px-2 py-1 hover:border-slate-600"
                    >
                      <SegmentChip id={s.id} segments={segments.length ? segments : program.segments} />
                    </a>
                  ))
                ) : (
                  <span className="text-slate-500">Unassigned</span>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
