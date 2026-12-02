import React, { useEffect, useMemo, useState } from 'react'
import { ArrowRight, Plus } from 'lucide-react'
import type { AuctionSegment } from '../types/clustering'
import { api } from '../api/client'
import { programsApi, type LanguageVersion, type StrategyProgram } from '../api/strategyPrograms'
import { href, navigate, useRoute } from '../router'
import { segmentColor, segmentName } from '../utils/drift'
import { pricingInput, programErrorText, publishCallable } from '../utils/pricing'
import { PricingBanner } from './pricingShared'
import { Badge, Button, PageHeader, Toolbar } from './ui'

/** Pricing programs index: Stripe-style 4-column table, segment usage links, Needs fix filter, and version switch. */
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
  const needsFixCount = useMemo(() => programs.filter((p) => p.needsFix).length, [programs])

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase()
    return [...programs]
      .filter(
        (program) =>
          (!needsFix || program.needsFix) &&
          (!q || program.name.toLowerCase().includes(q) || program.slug.toLowerCase().includes(q) || program.segments.some((s) => (s.name ?? '').toLowerCase().includes(q))),
      )
      .sort((a, b) => {
        const aUsed = a.segments.length > 0 ? 0 : 1
        const bUsed = b.segments.length > 0 ? 0 : 1
        return aUsed - bUsed || a.name.localeCompare(b.name)
      })
  }, [programs, search, needsFix])

  const newHref = href(['pricing', 'new'], { version: activeVersion && activeVersion !== currentVersion ? activeVersion : undefined })

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="Pricing"
        subtitle="Strategy programs that decide whether and how the engine adjusts offer prices."
        actions={
          <Button href={newHref} variant="default">
            <Plus className="size-4" />
            <span>New program</span>
          </Button>
        }
      />

      {error && <PricingBanner text={error} />}

      {activeVersion !== null && currentVersion !== null && activeVersion !== currentVersion && (
        <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-xs text-amber-800 dark:text-amber-200">
          Not running: the engine currently runs v{currentVersion}. Programs in v{activeVersion} start deciding prices when v{activeVersion} becomes the current version.
        </div>
      )}

      <Toolbar
        search={search}
        placeholder="Search programs or segments…"
        onSearch={setSearch}
      >
        <button
          type="button"
          aria-pressed={needsFix}
          onClick={() => setNeedsFix((v) => !v)}
          className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors inline-flex items-center gap-1.5 ${
            needsFix ? 'border-amber-500/50 bg-amber-500/15 text-amber-800 dark:text-amber-200' : 'border-border bg-card/60 text-muted-foreground hover:text-foreground'
          }`}
        >
          <span>Needs fix</span>
          <span className="font-mono text-[11px] opacity-80">({needsFixCount})</span>
        </button>

        {versions.length > 1 && (
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            <span>Version</span>
            <select
              value={activeVersion ?? ''}
              onChange={(e) => {
                const next = Number(e.target.value)
                navigate(href(['pricing'], { version: next === currentVersion ? undefined : next }), true)
              }}
              aria-label="Language version"
              className={`${pricingInput} py-1.5 text-xs`}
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
      </Toolbar>

      {loading && programs.length === 0 ? (
        <div className="rounded-xl border border-border bg-card/60 p-4 space-y-2.5" aria-label="Loading programs">
          {[1, 2, 3, 4, 5].map((n) => (
            <div key={n} className="h-10 rounded-lg bg-muted/40 animate-pulse" />
          ))}
        </div>
      ) : programs.length === 0 && !error ? (
        <div className="rounded-xl border border-dashed border-border p-10 text-center flex flex-col items-center gap-3">
          <p className="text-sm text-foreground">No pricing programs yet in v{activeVersion}.</p>
          <Button href={newHref} variant="default">
            <Plus className="size-4" />
            <span>Create first program</span>
          </Button>
        </div>
      ) : shown.length === 0 && !error ? (
        <div className="rounded-xl border border-border bg-card/60 p-8 text-center flex flex-col items-center gap-3">
          <p className="text-sm text-muted-foreground">No programs match the current filters.</p>
          <Button
            variant="outline"
            onClick={() => {
              setSearch('')
              setNeedsFix(false)
            }}
          >
            Reset filters
          </Button>
        </div>
      ) : (
        <div className={`rounded-xl border border-border bg-card/60 overflow-hidden transition-opacity ${loading ? 'opacity-60' : ''}`}>
          <div className="md:hidden divide-y divide-border/60">
            {shown.map((program) => {
              const destination = href(['pricing', program.id])
              return (
                <div
                  key={program.id}
                  onClick={(e) => {
                    if ((e.target as HTMLElement).closest('a')) return
                    navigate(destination)
                  }}
                  className="group p-3.5 hover:bg-muted/50 transition-colors cursor-pointer flex flex-col gap-2 text-xs"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <a href={destination} className="font-semibold text-foreground leading-snug inline-flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
                        <span>{program.name}</span>
                        <span className="inline-flex items-center gap-1 whitespace-nowrap font-mono font-normal text-[11px] text-muted-foreground">
                          <span>({program.slug})</span>
                          <ArrowRight className="size-3.5 text-muted-foreground group-hover:text-foreground group-hover:translate-x-0.5 transition-all shrink-0" />
                        </span>
                      </a>
                    </div>
                    {program.needsFix && (
                      <div className="shrink-0">
                        <Badge variant="warning">Needs fix</Badge>
                      </div>
                    )}
                  </div>
                  {program.description && (
                    <p className="text-[11px] text-muted-foreground line-clamp-2">{program.description}</p>
                  )}
                  <div className="text-[11px]">
                    {program.segments.length > 0 ? (
                      <div className="flex items-start gap-2">
                        <span className="text-muted-foreground shrink-0 pt-0.5">Used by:</span>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 min-w-0">
                          {program.segments.map((s) => (
                            <a
                              key={s.id}
                              href={href(['segments', s.id])}
                              className="inline-flex items-center gap-1.5 text-foreground/85 hover:text-foreground transition-colors max-w-full"
                            >
                              <span
                                className="size-2 rounded-full shrink-0"
                                style={{ backgroundColor: segmentColor(s.id, segments.length ? segments : program.segments) }}
                              />
                              <span className="truncate">{segmentName(s.id, segments.length ? segments : program.segments)}</span>
                            </a>
                          ))}
                        </div>
                      </div>
                    ) : (
                      <span className="text-muted-foreground">Unassigned</span>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="border-b border-border bg-background/60 text-muted-foreground">
                <tr>
                  <th className="py-3 pl-4 pr-3 font-medium">Program</th>
                  <th className="px-3 py-3 font-medium whitespace-nowrap">Status</th>
                  <th className="py-3 pl-3 pr-4 font-medium">Used by</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {shown.map((program) => {
                  const destination = href(['pricing', program.id])
                  return (
                    <tr
                      key={program.id}
                      onClick={(e) => {
                        if ((e.target as HTMLElement).closest('a')) return
                        navigate(destination)
                      }}
                      className="group hover:bg-muted/50 transition-colors cursor-pointer align-middle"
                    >
                      <td className="py-3 pl-4 pr-3 max-w-[26rem]">
                        <a href={destination} className="font-semibold text-foreground inline-flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
                          <span>{program.name}</span>
                          <span className="inline-flex items-center gap-1.5 whitespace-nowrap font-mono font-normal text-[11px] text-muted-foreground">
                            <span>({program.slug})</span>
                            <ArrowRight className="size-3.5 text-muted-foreground group-hover:text-foreground group-hover:translate-x-0.5 transition-all shrink-0" />
                          </span>
                        </a>
                        {program.description && (
                          <div className="text-[11px] text-muted-foreground truncate mt-0.5" title={program.description}>
                            {program.description}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap">
                        {program.needsFix ? (
                          <Badge variant="warning">Needs fix</Badge>
                        ) : program.segments.length > 0 ? (
                          <Badge variant="neutral">Active</Badge>
                        ) : (
                          <span className="text-muted-foreground">Unassigned</span>
                        )}
                      </td>
                      <td className="py-3 pl-3 pr-4 max-w-[24rem]">
                        {program.segments.length > 0 ? (
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                            {program.segments.map((s) => (
                              <a
                                key={s.id}
                                href={href(['segments', s.id])}
                                className="inline-flex items-center gap-1.5 text-foreground/85 hover:text-foreground transition-colors max-w-[14rem]"
                              >
                                <span
                                  className="size-2 rounded-full shrink-0"
                                  style={{ backgroundColor: segmentColor(s.id, segments.length ? segments : program.segments) }}
                                />
                                <span className="truncate">{segmentName(s.id, segments.length ? segments : program.segments)}</span>
                              </a>
                            ))}
                          </div>
                        ) : (
                          <span className="text-muted-foreground">Unassigned</span>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  )
}
