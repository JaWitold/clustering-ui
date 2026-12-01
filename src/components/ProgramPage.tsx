import React, { useEffect, useRef, useState } from 'react'
import { ArrowLeft, Copy, MoreHorizontal, Pencil, RefreshCw, Trash2 } from 'lucide-react'
import type { AuctionSegment } from '../types/clustering'
import { api } from '../api/client'
import { programsApi, type StrategyProgram, type Trace } from '../api/strategyPrograms'
import type { SystemFunction } from '../strategyLanguage/catalog'
import { runOf } from '../strategyLanguage/programs'
import { href, navigate, useRoute } from '../router'
import { ProgramOutline, Verdict } from './ProgramOutline'
import { pricingBtn, programErrorText } from '../utils/pricing'
import { OfferTestForm, PricingBanner } from './pricingShared'
import { SegmentChip } from './ui'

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
      <div className="flex items-center justify-center gap-2 py-24 text-sm text-slate-400">
        <RefreshCw className="size-4 animate-spin" />
        <span>Loading program…</span>
      </div>
    )
  }

  if (program === null) {
    return (
      <div className="py-24 text-center flex flex-col items-center gap-3">
        <h1 className="text-lg font-semibold text-slate-100">Program #{programId} not found</h1>
        {error && <div className="max-w-md"><PricingBanner text={error} /></div>}
        <a href={href(['pricing'])} className="text-sm text-purple-300 hover:underline inline-flex items-center gap-1">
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
      <div className="flex flex-col gap-3">
        <a href={href(['pricing'])} className="inline-flex items-center gap-1.5 text-xs text-slate-400 hover:text-slate-200 self-start">
          <ArrowLeft className="size-3.5" /> Pricing
        </a>

        <header className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 flex flex-col gap-1.5">
            <div className="flex flex-wrap items-baseline gap-2.5">
              <h1 className="text-xl font-bold text-slate-100">{program.name}</h1>
              <span className="font-mono text-xs text-slate-500">{program.slug}</span>
              <span className="rounded bg-slate-800 px-1.5 py-0.5 text-xs text-slate-400">v{program.languageVersion}</span>
              {program.needsFix && <span className="rounded bg-amber-500/15 px-2 py-0.5 text-xs text-amber-300">needs fix</span>}
            </div>

            {program.description && <p className="text-xs text-slate-400">{program.description}</p>}

            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-slate-400 pt-1">
              <div className="flex flex-wrap items-center gap-2">
                <span>Used by segments:</span>
                {program.segments.length > 0 ? (
                  program.segments.map((s) => (
                    <a
                      key={s.id}
                      href={href(['segments', s.id])}
                      className="rounded-md border border-slate-800 bg-slate-900 px-2 py-0.5 hover:border-slate-600"
                    >
                      <SegmentChip id={s.id} segments={segments.length ? segments : program.segments} />
                    </a>
                  ))
                ) : (
                  <span className="text-slate-500">none</span>
                )}
              </div>

              {program.calls.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span>Calls:</span>
                  {program.calls.map((slug) => {
                    const target = bySlug.get(slug)
                    return target ? (
                      <a key={slug} href={href(['pricing', target.id])} className="font-mono text-purple-300 hover:underline">
                        {slug}
                      </a>
                    ) : (
                      <span key={slug} className="font-mono text-slate-300">{slug}</span>
                    )
                  })}
                </div>
              )}

              {program.calledBy.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span>Called by:</span>
                  {program.calledBy.map((slug) => {
                    const caller = bySlug.get(slug)
                    return caller ? (
                      <a key={slug} href={href(['pricing', caller.id])} className="font-mono text-purple-300 hover:underline">
                        {slug}
                      </a>
                    ) : (
                      <span key={slug} className="font-mono text-slate-300">{slug}</span>
                    )
                  })}
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <a href={href(['pricing', program.id, 'edit'], { offer: offerQuery || undefined })} className={pricingBtn.primary}>
              <Pencil className="size-4" />
              <span>Edit</span>
            </a>

            <div className="relative" ref={menuRef}>
              <button
                onClick={() => setMenuOpen((o) => !o)}
                disabled={busy}
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                aria-label="More actions"
                className={pricingBtn.secondary}
              >
                <MoreHorizontal className="size-4" />
                <span>More</span>
              </button>
              {menuOpen && (
                <div role="menu" className="absolute right-0 mt-1 w-44 rounded-xl border border-slate-700 bg-slate-900 shadow-2xl p-1 z-30 flex flex-col">
                  <button
                    role="menuitem"
                    onClick={duplicate}
                    className="flex items-center gap-2 px-3 py-2 rounded-lg text-xs text-slate-200 hover:bg-slate-800 text-left"
                  >
                    <Copy className="size-3.5 text-slate-400" />
                    <span>Duplicate</span>
                  </button>
                  <button
                    role="menuitem"
                    onClick={remove}
                    className="flex items-center gap-2 px-3 py-2 rounded-lg text-xs text-rose-300 hover:bg-rose-950/50 text-left"
                  >
                    <Trash2 className="size-3.5" />
                    <span>Delete</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>
      </div>

      {error && <PricingBanner text={error} onClose={() => setError(null)} />}

      {trace ? (
        <div className="flex flex-col gap-3">
          <Verdict trace={trace} />
          <div className="flex flex-wrap items-center gap-2">
            <a href={href(['pricing', program.id, 'edit'], { offer: trace.offer.id })} className={pricingBtn.secondary}>
              Fix in editor and retest offer {trace.offer.id}
            </a>
            <a href={href(['offers', trace.offer.id])} className={pricingBtn.ghost}>
              Open offer page
            </a>
            <button onClick={() => navigate(href(['pricing', program.id]), true)} className={pricingBtn.ghost}>
              Clear offer trace
            </button>
          </div>
        </div>
      ) : (
        <div className="rounded-xl border border-slate-800 bg-slate-900 p-4 flex flex-col gap-2">
          <p className="text-xs text-slate-300">See what this program decides for an offer right now and highlight the rules it takes.</p>
          <div className="max-w-md">
            <OfferTestForm
              key={offerQuery}
              initial={offerQuery}
              busy={evaluating}
              label="Test"
              onSubmit={(id) => navigate(href(['pricing', program.id], { offer: id }), true)}
            />
          </div>
        </div>
      )}

      <ProgramOutline ast={program.ast} run={runOf(trace, program.slug)} functions={functions} />

      {callees.map((callee) => (
        <section key={callee.id} className="flex flex-col gap-3 border-t border-slate-800 pt-4">
          <h2 className="text-sm text-slate-300">
            Then program{' '}
            <a href={href(['pricing', callee.id], { offer: offerQuery || undefined })} className="font-mono text-purple-200 hover:underline">
              {callee.slug}
            </a>{' '}
            ran <span className="text-slate-500">({callee.name})</span>
          </h2>
          <ProgramOutline ast={callee.ast} run={runOf(trace, callee.slug)} functions={functions} />
        </section>
      ))}
    </div>
  )
}
