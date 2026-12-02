import React, { useEffect, useRef, useState } from 'react'
import { ArrowLeft, Copy, MoreHorizontal, Pencil, RefreshCw, Trash2 } from 'lucide-react'
import type { AuctionSegment } from '../types/clustering'
import { api } from '../api/client'
import { programsApi, type StrategyProgram, type Trace } from '../api/strategyPrograms'
import type { SystemFunction } from '../strategyLanguage/catalog'
import { runOf } from '../strategyLanguage/programs'
import { href, navigate, useRoute } from '../router'
import { ProgramOutline, Verdict } from './ProgramOutline'
import { programErrorText } from '../utils/pricing'
import { OfferTestForm, PricingBanner } from './pricingShared'
import { Badge, Button, PageHeader, SegmentChip } from './ui'

/** Program detail page: readable rules, assigned segments, callers/callees, and live offer path highlight (`?offer=`). */
export const ProgramPage: React.FC<{ programId: number }> = ({ programId }) => {
  const { query } = useRoute()
  const offerQuery = query.offer?.trim() || ''

  const [program, setProgram] = useState<StrategyProgram | null | undefined>()
  const [allPrograms, setAllPrograms] = useState<StrategyProgram[]>([])
  const [functions, setFunctions] = useState<SystemFunction[]>([])
  const [segments, setSegments] = useState<AuctionSegment[]>([])
  const [trace, setTrace] = useState<Trace | null>(null)
  const [evaluating, setEvaluating] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const onDown = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) setMenuOpen(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false)
    }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [])

  useEffect(() => {
    let stale = false
    api.listAllSegments().then((list) => !stale && setSegments(list)).catch(console.error)

    Promise.resolve()
      .then(() => {
        if (!stale) {
          setProgram(undefined)
          setError(null)
        }
        return programsApi.versions()
      })
      .then(async (versions) => {
        const lists = await Promise.all(versions.map((v) => programsApi.list({ languageVersion: v.version })))
        const flat = lists.flat()
        const found = flat.find((p) => p.id === programId) ?? null
        if (stale) return
        setProgram(found)
        if (!found) return
        const sameVersion = flat.filter((p) => p.languageVersion === found.languageVersion)
        setAllPrograms(sameVersion)
        const fns = await programsApi.systemFunctions(found.languageVersion)
        if (!stale) setFunctions(fns)
      })
      .catch((caught) => {
        if (stale) return
        setProgram(null)
        setError(programErrorText(caught))
      })

    return () => {
      stale = true
    }
  }, [programId])

  useEffect(() => {
    if (!offerQuery || !program) {
      Promise.resolve().then(() => setTrace(null))
      return
    }
    let stale = false
    Promise.resolve()
      .then(() => {
        if (!stale) {
          setEvaluating(true)
          setError(null)
        }
        return programsApi.evaluate({ offerId: offerQuery, program: program.id })
      })
      .then((result) => !stale && setTrace(result))
      .catch((caught) => {
        if (stale) return
        setTrace(null)
        setError(programErrorText(caught))
      })
      .finally(() => !stale && setEvaluating(false))

    return () => {
      stale = true
    }
  }, [offerQuery, program])

  const duplicate = async () => {
    if (!program) return
    setBusy(true)
    setMenuOpen(false)
    setError(null)
    try {
      const copy = await programsApi.copy(program.id)
      navigate(href(['pricing', copy.id, 'edit']))
    } catch (caught) {
      setError(programErrorText(caught))
    } finally {
      setBusy(false)
    }
  }

  const remove = async () => {
    if (!program) return
    setMenuOpen(false)
    const msg = program.segments.length
      ? `Delete "${program.name}"? It is assigned to ${program.segments.length} segment(s).`
      : `Delete "${program.name}"? This cannot be undone.`
    if (!window.confirm(msg)) return
    setBusy(true)
    setError(null)
    try {
      await programsApi.remove(program.id)
      navigate(href(['pricing']))
    } catch (caught) {
      setError(`Not deleted: ${programErrorText(caught)}`)
    } finally {
      setBusy(false)
    }
  }

  if (program === undefined) {
    return (
      <div className="flex items-center justify-center gap-2 py-24 text-sm text-muted-foreground">
        <RefreshCw className="size-4 animate-spin" />
        <span>Loading program…</span>
      </div>
    )
  }

  if (program === null) {
    return (
      <div className="py-24 text-center flex flex-col items-center gap-3">
        <h1 className="text-lg font-semibold text-foreground">Program #{programId} not found</h1>
        {error && <div className="max-w-md"><PricingBanner text={error} /></div>}
        <a href={href(['pricing'])} className="text-sm text-primary hover:underline inline-flex items-center gap-1">
          <ArrowLeft className="size-3.5" /> Back to Pricing
        </a>
      </div>
    )
  }

  const bySlug = new Map(allPrograms.map((p) => [p.slug, p]))
  const callees = trace
    ? trace.programs.slice(1).map((entry) => bySlug.get(entry.slug)).filter((p): p is StrategyProgram => !!p)
    : []

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        backHref={href(['pricing'])}
        backLabel="Pricing"
        title={
          <>
            <h1 className="text-xl font-bold text-foreground">{program.name}</h1>
            <span className="font-mono text-xs text-muted-foreground">{program.slug}</span>
            <Badge variant="neutral">v{program.languageVersion}</Badge>
            {program.needsFix && <Badge variant="warning">Needs fix</Badge>}
          </>
        }
        subtitle={program.description ?? undefined}
        meta={
          <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-x-5 gap-y-2 text-xs text-muted-foreground">
            <div className="flex items-start gap-2">
              <span className="shrink-0 py-0.5">Used by segments:</span>
              {program.segments.length > 0 ? (
                <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                  {program.segments.map((s) => (
                    <a
                      key={s.id}
                      href={href(['segments', s.id])}
                      className="rounded-md border border-border bg-card px-2 py-0.5 hover:bg-muted/60"
                    >
                      <SegmentChip id={s.id} segments={segments.length ? segments : program.segments} />
                    </a>
                  ))}
                </div>
              ) : (
                <span className="py-0.5">none</span>
              )}
            </div>

            {program.calls.length > 0 && (
              <div className="flex items-start gap-2">
                <span className="shrink-0 py-0.5">Calls:</span>
                <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                  {program.calls.map((slug) => {
                    const target = bySlug.get(slug)
                    return target ? (
                      <a
                        key={slug}
                        href={href(['pricing', target.id])}
                        className="rounded-md border border-border bg-card px-2 py-0.5 font-mono text-foreground hover:border-primary/60 hover:text-primary transition-colors"
                      >
                        {slug}
                      </a>
                    ) : (
                      <span key={slug} className="rounded-md border border-border bg-card px-2 py-0.5 font-mono text-foreground">
                        {slug}
                      </span>
                    )
                  })}
                </div>
              </div>
            )}

            {program.calledBy.length > 0 && (
              <div className="flex items-start gap-2">
                <span className="shrink-0 py-0.5">Called by:</span>
                <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                  {program.calledBy.map((slug) => {
                    const caller = bySlug.get(slug)
                    return caller ? (
                      <a
                        key={slug}
                        href={href(['pricing', caller.id])}
                        className="rounded-md border border-border bg-card px-2 py-0.5 font-mono text-foreground hover:border-primary/60 hover:text-primary transition-colors"
                      >
                        {slug}
                      </a>
                    ) : (
                      <span key={slug} className="rounded-md border border-border bg-card px-2 py-0.5 font-mono text-foreground">
                        {slug}
                      </span>
                    )
                  })}
                </div>
              </div>
            )}
          </div>
        }
        actions={
          <>
            <Button href={href(['pricing', program.id, 'edit'], { offer: offerQuery || undefined })} variant="default">
              <Pencil className="size-3.5" />
              <span>Edit</span>
            </Button>

            <div className="relative" ref={menuRef}>
              <Button
                variant="outline"
                onClick={() => setMenuOpen((o) => !o)}
                disabled={busy}
                aria-label="More actions"
              >
                <MoreHorizontal className="size-4" />
                <span>More</span>
              </Button>
              {menuOpen && (
                <div role="menu" className="absolute right-0 mt-1 w-44 rounded-xl border border-border bg-card shadow-2xl p-1 z-30 flex flex-col">
                  <button
                    type="button"
                    role="menuitem"
                    onClick={duplicate}
                    className="flex items-center gap-2 px-3 py-2 rounded-lg text-xs text-foreground hover:bg-muted text-left"
                  >
                    <Copy className="size-3.5 text-muted-foreground" />
                    <span>Duplicate</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={remove}
                    className="flex items-center gap-2 px-3 py-2 rounded-lg text-xs text-destructive hover:bg-rose-500/10 dark:hover:bg-rose-950/40 text-left"
                  >
                    <Trash2 className="size-3.5" />
                    <span>Delete</span>
                  </button>
                </div>
              )}
            </div>
          </>
        }
      />

      {error && <PricingBanner text={error} onClose={() => setError(null)} />}

      <div className="rounded-xl border border-border bg-card/70 p-4 flex flex-col gap-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <p className="text-xs text-muted-foreground">See what this program decides for an offer right now and highlight the rules it takes.</p>
          {trace && (
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <Button href={href(['offers', trace.offer.id])} variant="outline">
                Open offer page
              </Button>
              <Button variant="ghost" onClick={() => navigate(href(['pricing', program.id]), true)}>
                Clear trace
              </Button>
            </div>
          )}
        </div>
        <div className="max-w-md">
          <OfferTestForm
            key={offerQuery}
            initial={offerQuery}
            busy={evaluating}
            label="Run test"
            onSubmit={(id) => navigate(href(['pricing', program.id], { offer: id }), true)}
          />
        </div>
        {trace && <Verdict trace={trace} />}
      </div>

      <ProgramOutline ast={program.ast} run={runOf(trace, program.slug)} functions={functions} />

      {callees.map((callee) => (
        <section key={callee.id} className="flex flex-col gap-3 border-t border-border pt-4">
          <h2 className="text-sm text-muted-foreground">
            Then program{' '}
            <a href={href(['pricing', callee.id], { offer: offerQuery || undefined })} className="font-mono text-primary hover:underline">
              {callee.slug}
            </a>{' '}
            ran <span>({callee.name})</span>
          </h2>
          <ProgramOutline ast={callee.ast} run={runOf(trace, callee.slug)} functions={functions} />
        </section>
      ))}
    </div>
  )
}
