import React, { useEffect, useMemo, useState } from 'react'
import { ArrowRight, Plus } from 'lucide-react'
import type { AuctionSegment, SegmentStrategy } from '../types/clustering'
import { api } from '../api/client'
import { programsApi, type LanguageVersion, type ProgramCard, type ProgramCopyReport } from '../api/strategyPrograms'
import { href, navigate, useRoute } from '../router'
import { segmentColor, segmentName } from '../utils/drift'
import { programErrorText } from '../utils/pricing'
import { DiagnosticLogView } from './DiagnosticLogView'
import { PaidChangesStrip, PricingBanner } from './pricingShared'
import { PricingSettings } from './PricingSettings'
import { CopyReportCard, VersionCopy } from './ProgramCopies'
import { Badge, Button, PageHeader, SelectField, Toolbar, UnderlineTabs } from './ui'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './ui/table'

type Flag = 'fix' | 'paid' | 'deprecated'
const FLAGS: [Flag, string][] = [
  ['fix', 'Needs fix'],
  ['paid', 'Paid changes'],
  ['deprecated', 'Deprecated function'],
]

const Flags: React.FC<{ program: ProgramCard; deprecated: boolean }> = ({ program, deprecated }) =>
  program.fixRequired || program.paidChangesAllowed || deprecated ? (
    <div className="flex flex-wrap gap-1">
      {program.fixRequired && <Badge variant="destructive">Needs fix</Badge>}
      {deprecated && <Badge variant="warning">Deprecated function</Badge>}
      {program.paidChangesAllowed && <Badge variant="warning">Paid changes</Badge>}
    </div>
  ) : (
    <span className="text-muted-foreground">—</span>
  )

const UsedBy: React.FC<{ pinned: AuctionSegment[]; segments: AuctionSegment[] }> = ({ pinned, segments }) =>
  pinned.length > 0 ? (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      {pinned.map((segment) => (
        <a key={segment.id} href={href(['segments', segment.id])} className="inline-flex items-center gap-1.5 text-foreground/85 hover:text-foreground transition-colors max-w-[14rem]">
          <span className="size-2 rounded-full shrink-0" style={{ backgroundColor: segmentColor(segment.id, segments.length ? segments : pinned) }} />
          <span className="truncate">{segmentName(segment.id, segments.length ? segments : pinned)}</span>
        </a>
      ))}
    </div>
  ) : (
    <span className="text-muted-foreground">—</span>
  )

/** Pricing: programs of one language version (flags, segments that pin them) and the diagnostic log; the paid-changes stop above both. */
export const PricingView: React.FC = () => {
  const { query } = useRoute()
  const tab = query.tab === 'log' || query.tab === 'settings' ? query.tab : 'programs'
  const flags = useMemo(() => new Set((query.flags ?? '').split(',').filter((flag): flag is Flag => FLAGS.some(([id]) => id === flag))), [query.flags])
  const [versions, setVersions] = useState<LanguageVersion[]>([])
  const [programs, setPrograms] = useState<ProgramCard[]>([])
  const [deprecatedIds, setDeprecatedIds] = useState<Set<number>>(new Set())
  const [mappings, setMappings] = useState<SegmentStrategy[]>([])
  const [segments, setSegments] = useState<AuctionSegment[]>([])
  const [search, setSearch] = useState(query.search ?? '')
  const [loading, setLoading] = useState(true)
  const [reload, setReload] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [copyReport, setCopyReport] = useState<ProgramCopyReport | null>(null)

  const currentVersion = versions.find((candidate) => candidate.current)?.number ?? null
  const requestedVersion = query.version && /^\d+$/.test(query.version) ? Number(query.version) : null
  const activeVersion = requestedVersion ?? currentVersion
  const setQuery = (next: Record<string, string | number | undefined>) =>
    navigate(href(['pricing'], { tab: tab === 'programs' ? undefined : tab, version: requestedVersion ?? undefined, flags: [...flags].join(','), search: search.trim(), ...next }), true)

  useEffect(() => {
    let stale = false
    api.listAllSegments().then((list) => !stale && setSegments(list)).catch(console.error)
    programsApi
      .versions()
      .then((all) => !stale && setVersions(all))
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
    if (activeVersion === null || tab !== 'programs') return
    let stale = false
    Promise.resolve()
      .then(() => {
        if (stale) return null
        setLoading(true)
        setError(null)
        return Promise.all([
          programsApi.list({ languageVersion: activeVersion }),
          programsApi.list({ languageVersion: activeVersion, usesDeprecatedFunction: true }),
          api.listSegmentStrategies(),
        ])
      })
      .then((loaded) => {
        if (stale || !loaded) return
        const [rows, deprecated, strategies] = loaded
        setPrograms(rows)
        setDeprecatedIds(new Set(deprecated.map((program) => program.id)))
        setMappings(strategies)
      })
      .catch((caught) => !stale && setError(`Programs could not be loaded: ${programErrorText(caught)}`))
      .finally(() => !stale && setLoading(false))
    return () => {
      stale = true
    }
  }, [activeVersion, tab, reload])

  const pinnedBy = useMemo(() => {
    const map = new Map<number, AuctionSegment[]>()
    for (const mapping of mappings) if (mapping.strategyProgram) map.set(mapping.strategyProgram.id, [...(map.get(mapping.strategyProgram.id) ?? []), mapping.segment])
    return map
  }, [mappings])

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase()
    return programs
      .filter(
        (program) =>
          (!flags.has('fix') || program.fixRequired) &&
          (!flags.has('paid') || program.paidChangesAllowed) &&
          (!flags.has('deprecated') || deprecatedIds.has(program.id)) &&
          (!q || program.name.toLowerCase().includes(q) || program.slug.includes(q) || (pinnedBy.get(program.id) ?? []).some((segment) => (segment.name ?? '').toLowerCase().includes(q))),
      )
      .sort((a, b) => Number(pinnedBy.has(b.id)) - Number(pinnedBy.has(a.id)) || a.name.localeCompare(b.name))
  }, [programs, search, flags, deprecatedIds, pinnedBy])

  const toggleFlag = (flag: Flag) => {
    const next = new Set(flags)
    if (!next.delete(flag)) next.add(flag)
    setQuery({ flags: [...next].join(',') })
  }
  const flagCount = (flag: Flag) =>
    programs.filter((program) => (flag === 'fix' ? program.fixRequired : flag === 'paid' ? program.paidChangesAllowed : deprecatedIds.has(program.id))).length

  const newHref = href(['pricing', 'new'], { version: activeVersion !== currentVersion ? (activeVersion ?? undefined) : undefined })
  const names = useMemo(() => new Map(programs.map((program) => [program.id, program.name])), [programs])
  const onCopied = (report: ProgramCopyReport | null) => {
    if (report) setCopyReport(report)
    setReload((n) => n + 1)
  }

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="Pricing programs"
        subtitle="Strategy programs decide whether and how the engine changes an offer's price."
        actions={
          tab === 'programs' && (
            <Button href={newHref} variant="default">
              <Plus className="size-4" />
              <span>New program</span>
            </Button>
          )
        }
      />

      {/* the settings tab holds the same switch: one home per action */}
      {tab !== 'settings' && <PaidChangesStrip />}

      <UnderlineTabs
        value={tab}
        ariaLabel="Pricing"
        tabs={[
          { id: 'programs', label: 'Programs', href: href(['pricing'], { version: requestedVersion ?? undefined }) },
          { id: 'log', label: 'Diagnostic log', href: href(['pricing'], { tab: 'log' }) },
          { id: 'settings', label: 'Settings', href: href(['pricing'], { tab: 'settings' }) },
        ]}
      />

      {tab === 'settings' ? (
        <PricingSettings />
      ) : tab === 'log' ? (
        <DiagnosticLogView />
      ) : (
        <>
          {error && <PricingBanner text={error} />}

          {activeVersion !== null && currentVersion !== null && activeVersion !== currentVersion && (
            <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-xs text-amber-800 dark:text-amber-200">
              Not running: the engine runs v{currentVersion}. Programs in v{activeVersion} start deciding prices when v{activeVersion} becomes the current version.
            </div>
          )}

          <Toolbar search={search} placeholder="Search programs or segments…" onSearch={setSearch} onSubmit={() => setQuery({})} loading={loading} onRefresh={() => setReload((n) => n + 1)}>
            {FLAGS.map(([flag, label]) => (
              <button
                key={flag}
                type="button"
                aria-pressed={flags.has(flag)}
                onClick={() => toggleFlag(flag)}
                className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors inline-flex items-center gap-1.5 ${
                  flags.has(flag) ? 'border-primary/60 bg-primary/15 text-foreground' : 'border-border bg-card/60 text-muted-foreground hover:text-foreground'
                }`}
              >
                <span>{label}</span>
                <span className="font-mono text-[11px] opacity-80">({flagCount(flag)})</span>
              </button>
            ))}
            {versions.length > 1 && (
              <label className="flex items-center gap-2 text-xs text-muted-foreground">
                <span>Version</span>
                <SelectField
                  value={activeVersion !== null ? String(activeVersion) : ''}
                  onChange={(value) => setQuery({ version: Number(value) === currentVersion ? undefined : Number(value) })}
                  ariaLabel="Language version"
                  options={versions.map((candidate) => ({ value: String(candidate.number), label: `v${candidate.number}${candidate.current ? ' · current' : ''}` }))}
                />
              </label>
            )}
          </Toolbar>

          {/* the list of the previous version lingers for a render after switching: compare only against this version's programs */}
          {activeVersion !== null && !loading && programs[0]?.languageVersion === activeVersion && (
            <VersionCopy key={activeVersion} variant="strip" version={activeVersion} versions={versions} target={programs} newHref={newHref} onCopied={onCopied} />
          )}

          {copyReport && copyReport.toVersion === activeVersion && (
            <CopyReportCard report={copyReport} names={names} onShowNeedsFix={() => !flags.has('fix') && toggleFlag('fix')} onDismiss={() => setCopyReport(null)} />
          )}

          {loading && programs.length === 0 ? (
            <div className="rounded-xl border border-border bg-card/60 p-4 space-y-2.5" aria-label="Loading programs">
              {[1, 2, 3, 4, 5].map((n) => (
                <div key={n} className="h-10 rounded-lg bg-muted/40 animate-pulse" />
              ))}
            </div>
          ) : programs.length === 0 && !error && activeVersion !== null ? (
            <VersionCopy key={activeVersion} variant="empty" version={activeVersion} versions={versions} target={programs} newHref={newHref} onCopied={onCopied} />
          ) : shown.length === 0 && !error ? (
            <div className="rounded-xl border border-border bg-card/60 p-8 text-center flex flex-col items-center gap-3">
              <p className="text-sm text-muted-foreground">No programs match.</p>
              <Button
                variant="outline"
                onClick={() => {
                  setSearch('')
                  setQuery({ flags: undefined, search: undefined })
                }}
              >
                Reset filters
              </Button>
            </div>
          ) : (
            <div className={`rounded-xl border border-border bg-card/60 overflow-hidden transition-opacity ${loading ? 'opacity-60' : ''}`}>
              <div className="md:hidden divide-y divide-border/60">
                {shown.map((program) => (
                  <a key={program.id} href={href(['pricing', program.id])} className="block p-3.5 hover:bg-muted/50 transition-colors text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <span className="font-semibold text-foreground">{program.name}</span>
                      <Flags program={program} deprecated={deprecatedIds.has(program.id)} />
                    </div>
                    <div className="mt-1 text-[11px] text-muted-foreground">
                      <span className="font-mono">{program.slug}</span>
                      {pinnedBy.has(program.id) && ` · ${pinnedBy.get(program.id)!.map((segment) => segment.name ?? `#${segment.id}`).join(', ')}`}
                    </div>
                  </a>
                ))}
              </div>
              <div className="hidden md:block">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="py-3 pl-4 pr-3">Program</TableHead>
                      <TableHead className="px-3 py-3">Status</TableHead>
                      <TableHead className="py-3 pl-3 pr-4">Used by</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {shown.map((program) => {
                      const destination = href(['pricing', program.id])
                      return (
                        <TableRow
                          key={program.id}
                          onClick={(event) => !(event.target as HTMLElement).closest('a') && navigate(destination)}
                          className="group cursor-pointer align-middle"
                        >
                          <TableCell className="py-3 pl-4 pr-3 max-w-[26rem]">
                            <a href={destination} className="font-semibold text-foreground inline-flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
                              <span>{program.name}</span>
                              <span className="inline-flex items-center gap-1.5 whitespace-nowrap font-mono font-normal text-[11px] text-muted-foreground">
                                <span>{program.slug}</span>
                                <ArrowRight className="size-3.5 text-muted-foreground group-hover:text-foreground group-hover:translate-x-0.5 transition-all shrink-0" />
                              </span>
                            </a>
                          </TableCell>
                          <TableCell className="px-3 py-3">
                            <Flags program={program} deprecated={deprecatedIds.has(program.id)} />
                          </TableCell>
                          <TableCell className="py-3 pl-3 pr-4 max-w-[24rem]">
                            <UsedBy pinned={pinnedBy.get(program.id) ?? []} segments={segments} />
                          </TableCell>
                        </TableRow>
                      )
                    })}
                  </TableBody>
                </Table>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  )
}
