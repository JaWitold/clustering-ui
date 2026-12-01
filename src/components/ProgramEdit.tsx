import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import {
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  Braces,
  Check,
  CheckCircle2,
  FileText,
  FlaskConical,
  ListChecks,
  Loader2,
  PanelLeft,
  Plus,
  RefreshCw,
  Search,
  XCircle,
} from 'lucide-react'
import { programsApi, type Diagnostic, type StrategyProgram, type Trace, type Validation } from '../api/strategyPrograms'
import type { Program } from '../strategyLanguage/ast'
import { FUNCTION_CATEGORIES, isValidName } from '../strategyLanguage/blocks'
import type { SystemFunction } from '../strategyLanguage/catalog'
import { humanize } from '../strategyLanguage/describe'
import type { Hole } from '../strategyLanguage/mapping'
import { href, navigate, setLeaveGuard, useRoute } from '../router'
import { SegmentedControl } from './ui'
import { StrategyProgramEditor, type BlockMark, type EditorChange, type EditorHandle } from './StrategyProgramEditor'
import { Verdict } from './ProgramOutline'
import {
  EMPTY_PROGRAM,
  holeText,
  kindOfFunction,
  pricingBtn,
  pricingInput,
  programErrorText,
  publishCallable,
  sameJson,
} from '../utils/pricing'
import { CopyButton, OfferTestForm, PricingBanner } from './pricingShared'

type Panel = 'problems' | 'test' | 'functions' | 'text' | 'ast'

const subscribeNarrowEditor = (cb: () => void) => {
  const mql = window.matchMedia('(max-width: 1023px)')
  mql.addEventListener('change', cb)
  return () => mql.removeEventListener('change', cb)
}
const getNarrowEditor = () => window.matchMedia('(max-width: 1023px)').matches

/** Blockly editor for creating or editing a strategy program, with Problems, Test, Functions, and Text/AST. */
export const ProgramEdit: React.FC<{ programId: number | null }> = ({ programId }) => {
  const isNarrowEditor = useSyncExternalStore(subscribeNarrowEditor, getNarrowEditor, () => false)
  const { query } = useRoute()
  const initialOffer = query.offer?.trim() || null
  const requestedVersion = query.version && /^\d+$/.test(query.version) ? Number(query.version) : null

  const [selected, setSelected] = useState<StrategyProgram | null>(null)
  const [version, setVersion] = useState<number>(requestedVersion ?? 1)
  const [functions, setFunctions] = useState<SystemFunction[]>([])
  const [loading, setLoading] = useState(true)
  const [banner, setBanner] = useState<string | null>(null)

  const [loaded, setLoaded] = useState<Program>(EMPTY_PROGRAM)
  const [draft, setDraft] = useState<EditorChange | null>(null)
  const [name, setName] = useState('')
  const [slug, setSlug] = useState('')
  const [validation, setValidation] = useState<Validation | null>(null)
  const [validating, setValidating] = useState(false)
  const [busy, setBusy] = useState(false)
  const [panel, setPanel] = useState<Panel>(initialOffer ? 'test' : 'problems')
  const [mobilePane, setMobilePane] = useState<'blocks' | 'panel'>('blocks')
  const [mobileToolboxOpen, setMobileToolboxOpen] = useState(false)
  const [fnSearch, setFnSearch] = useState('')
  const [testOffer, setTestOffer] = useState<string | null>(initialOffer)
  const [test, setTest] = useState<{ saved: Trace | null; draft: Trace | null; error: string | null } | null>(null)
  const [paste, setPaste] = useState<string | null>(null)

  const editor = useRef<EditorHandle>(null)
  const bypassGuard = useRef(false)

  useEffect(() => {
    let stale = false
    Promise.resolve()
      .then(() => {
        if (!stale) {
          setLoading(true)
          setBanner(null)
        }
        return programsApi.versions()
      })
      .then(async (versions) => {
        const current = versions.find((v) => v.current)?.version ?? versions[0]?.version ?? 1
        const lists = await Promise.all(versions.map((v) => programsApi.list({ languageVersion: v.version })))
        const flat = lists.flat()
        if (stale) return

        const target = programId !== null ? (flat.find((p) => p.id === programId) ?? null) : null
        if (programId !== null && !target) {
          setBanner(`Program #${programId} was not found.`)
          setLoading(false)
          return
        }

        const activeVersion = target?.languageVersion ?? requestedVersion ?? current
        publishCallable(flat.filter((p) => p.languageVersion === activeVersion))
        const fns = await programsApi.systemFunctions(activeVersion)
        if (stale) return

        setVersion(activeVersion)
        setFunctions(fns)
        setSelected(target)
        setLoaded(structuredClone(target?.ast ?? { ...EMPTY_PROGRAM, version: activeVersion }))
        setName(target?.name ?? '')
        setSlug(target?.slug ?? '')
        setValidation(null)
        setTest(null)
        setPaste(null)
      })
      .catch((caught) => !stale && setBanner(programErrorText(caught)))
      .finally(() => !stale && setLoading(false))

    return () => {
      stale = true
    }
  }, [programId, requestedVersion])

  const baseAst = selected?.ast ?? { ...EMPTY_PROGRAM, version }
  const baseName = selected?.name ?? ''
  const dirty = !loading && ((draft?.ast != null && !sameJson(draft.ast, baseAst)) || name !== baseName || (programId === null && slug !== ''))

  useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!dirty) return
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    const release = setLeaveGuard(() => bypassGuard.current || !dirty || window.confirm('Discard unsaved changes to this program?'))
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload)
      release()
    }
  }, [dirty])

  const holes = draft?.holes ?? []
  const draftKey = draft?.ast && holes.length === 0 ? JSON.stringify(draft.ast) : null
  const fresh = validation && draftKey !== null && JSON.stringify(validation.ast) === draftKey
  const diagnostics: Diagnostic[] = fresh ? validation.diagnostics : []
  const errors = diagnostics.filter((d) => d.severity === 'error').length

  useEffect(() => {
    if (loading || draftKey === null) return
    let cancelled = false
    const timer = setTimeout(async () => {
      const ast = JSON.parse(draftKey) as Program
      setValidating(true)
      try {
        const result = await programsApi.validate({ ast, program: selected?.id ?? null, mode: 'live' })
        if (!cancelled) setValidation(result)
        if (testOffer && result.diagnostics.every((d) => d.severity !== 'error')) {
          const [saved, drafted] = await Promise.all([
            selected ? programsApi.evaluate({ offerId: testOffer, program: selected.id }) : Promise.resolve(null),
            programsApi.evaluate({ offerId: testOffer, program: selected?.id, ast }),
          ])
          if (!cancelled) setTest({ saved, draft: drafted, error: null })
        }
      } catch (caught) {
        if (!cancelled) setTest((current) => ({ saved: current?.saved ?? null, draft: null, error: programErrorText(caught) }))
      } finally {
        if (!cancelled) setValidating(false)
      }
    }, 600)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [loading, draftKey, testOffer, selected])

  const check = async () => {
    if (!draft?.ast || holes.length) return setPanel('problems')
    setValidating(true)
    try {
      setValidation(await programsApi.validate({ ast: draft.ast, program: selected?.id ?? null, mode: 'check' }))
      setPanel('problems')
    } catch (caught) {
      setBanner(programErrorText(caught))
    } finally {
      setValidating(false)
    }
  }

  const save = async () => {
    if (!draft?.ast) return
    if (selected && selected.segments.length > 0) {
      const segmentList = selected.segments.map((s) => s.name || `Segment #${s.id}`).join(', ')
      if (!window.confirm(`Save changes to "${name.trim()}"? It is currently used by: ${segmentList}.`)) return
    }
    setBusy(true)
    setBanner(null)
    try {
      const body = { name: name.trim(), description: selected?.description ?? null, ast: draft.ast }
      const saved = programId === null ? await programsApi.create({ ...body, slug }) : await programsApi.update(selected!.id, body)
      bypassGuard.current = true
      navigate(href(['pricing', saved.id]))
    } catch (caught) {
      setBanner(`Not saved: ${programErrorText(caught)}`)
    } finally {
      setBusy(false)
    }
  }

  const discard = () => {
    if (programId === null) {
      navigate(href(['pricing']))
      return
    }
    setLoaded(structuredClone(selected?.ast ?? { ...EMPTY_PROGRAM, version }))
    setName(selected?.name ?? '')
    setValidation(null)
    setTest(null)
    setPaste(null)
  }

  const applyPaste = () => {
    try {
      const parsed = JSON.parse(paste ?? '')
      if (parsed?.type !== 'program' || !Array.isArray(parsed.statements) || !parsed.result) {
        throw new Error('Expected a program AST: { "type": "program", "statements": [...], "result": {...} }')
      }
      setLoaded(parsed)
      setPaste(null)
    } catch (caught) {
      setBanner(`AST not loaded: ${programErrorText(caught)}`)
    }
  }

  const shownFunctions = useMemo(() => {
    const q = fnSearch.trim().toLowerCase()
    return functions.filter((fn) => !q || fn.name.includes(q) || humanize(fn.name).toLowerCase().includes(q) || fn.description.toLowerCase().includes(q))
  }, [functions, fnSearch])

  const marksKey = JSON.stringify([holes, diagnostics])
  const marks = useMemo<BlockMark[]>(() => {
    const [openSockets, found] = JSON.parse(marksKey) as [Hole[], Diagnostic[]]
    return [
      ...openSockets.map((hole) => ({ blockId: hole.blockId, text: holeText(hole) })),
      ...found.map((d) => ({ path: d.path, text: `${d.code}: ${d.message}${d.help.length ? `\n${d.help.join('\n')}` : ''}` })),
    ]
  }, [marksKey])

  const highlight = useMemo(() => {
    const result = test?.draft
    if (!result) return []
    const entry = result.programs[0]?.slug
    return [...result.conditions.filter((c) => c.program === entry && c.result).map((c) => c.path), ...(result.programs[0]?.exit ? [result.programs[0].exit] : [])]
  }, [test])

  const status = holes.length
    ? { tone: 'text-amber-300 bg-amber-500/10', icon: <AlertTriangle className="size-3.5" />, text: `${holes.length} empty socket${holes.length > 1 ? 's' : ''}` }
    : errors
      ? { tone: 'text-rose-300 bg-rose-500/10', icon: <XCircle className="size-3.5" />, text: `${errors} error${errors > 1 ? 's' : ''}` }
      : validating || !fresh
        ? { tone: 'text-slate-400 bg-slate-800', icon: <Loader2 className="size-3.5 animate-spin" />, text: 'Checking…' }
        : programId === null && (!name.trim() || !isValidName(slug))
          ? { tone: 'text-slate-300 bg-slate-800', icon: <FileText className="size-3.5" />, text: 'Draft · needs name & slug' }
          : programId === null
            ? { tone: 'text-emerald-300 bg-emerald-500/10', icon: <CheckCircle2 className="size-3.5" />, text: 'Ready · unsaved' }
            : { tone: 'text-emerald-300 bg-emerald-500/10', icon: <CheckCircle2 className="size-3.5" />, text: dirty ? 'Valid · unsaved' : 'Valid · saved' }

  const canSave = dirty && !busy && !holes.length && !errors && fresh && name.trim() !== '' && (programId !== null || isValidName(slug))
  const text = (fresh ? validation.text : null) ?? (!dirty ? (selected?.source ?? null) : null)

  if (loading) {
    return (
      <div className="flex items-center justify-center gap-2 py-24 text-sm text-slate-400">
        <RefreshCw className="size-4 animate-spin" />
        <span>Loading editor…</span>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <a href={programId !== null ? href(['pricing', programId]) : href(['pricing'])} className="inline-flex items-center gap-1.5 text-xs text-slate-400 hover:text-slate-200">
          <ArrowLeft className="size-3.5" />
          <span>{programId !== null ? selected?.name || 'Program' : 'Pricing'}</span>
        </a>
        <span className="text-xs text-slate-500">Language v{version}</span>
      </div>

      {banner && <PricingBanner text={banner} onClose={() => setBanner(null)} />}

      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-card p-2.5">
        <input value={name} onChange={(event) => setName(event.target.value)} placeholder="Program name" className={`${pricingInput} w-full sm:w-56`} aria-label="Program name" />
        {programId === null && (
          <input
            value={slug}
            onChange={(event) => setSlug(event.target.value)}
            placeholder="slug_for_fn_calls"
            className={`${pricingInput} w-full sm:w-48 font-mono ${slug && !isValidName(slug) ? 'border-rose-500/60' : ''}`}
            aria-label="Slug"
            title="Lowercase letters, digits and _; used in fn::slug() and cannot change later"
          />
        )}
        <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs ${status.tone}`}>
          {status.icon}
          {status.text}
        </span>
        <div className="ml-auto flex flex-wrap items-center gap-1">
          <button className={pricingBtn.ghost} onClick={check} disabled={validating}>
            <ListChecks className="size-4" /> Check
          </button>
          <button className={pricingBtn.ghost} onClick={discard} disabled={!dirty && programId !== null}>
            Discard
          </button>
          <button className={pricingBtn.primary} onClick={save} disabled={!canSave}>
            {busy ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />} Save
          </button>
        </div>
      </div>

      <div className="lg:hidden flex items-center justify-between gap-2">
        <SegmentedControl
          value={mobilePane}
          ariaLabel="Editor view"
          options={[
            { value: 'blocks', label: 'Blocks' },
            { value: 'panel', label: `Inspector${holes.length + diagnostics.length > 0 ? ` (${holes.length + diagnostics.length})` : ''}` },
          ]}
          onChange={setMobilePane}
        />
        {mobilePane === 'blocks' && (
          <button
            type="button"
            aria-pressed={mobileToolboxOpen}
            onClick={() => setMobileToolboxOpen((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
              mobileToolboxOpen ? 'border-primary/60 bg-primary/15 text-foreground' : 'border-border bg-card text-muted-foreground hover:text-foreground'
            }`}
          >
            <PanelLeft className="size-3.5" />
            <span>Toolbox</span>
          </button>
        )}
      </div>

      <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_23rem]">
        <div className={`${mobilePane === 'blocks' ? 'block' : 'hidden lg:block'} h-[65vh] lg:h-[70vh] min-h-[24rem] lg:min-h-[28rem] overflow-hidden rounded-xl border border-border`}>
          <StrategyProgramEditor
            ref={editor}
            program={loaded}
            functions={functions}
            onChange={setDraft}
            marks={marks}
            highlight={highlight}
            toolboxVisible={!isNarrowEditor || mobileToolboxOpen}
          />
        </div>

        <aside className={`${mobilePane === 'panel' ? 'flex' : 'hidden lg:flex'} h-[65vh] lg:h-[70vh] min-h-[24rem] lg:min-h-[28rem] flex-col overflow-hidden rounded-xl border border-border bg-card`}>
          <div className="flex items-center border-b border-border px-1 overflow-x-auto [scrollbar-width:none]" role="tablist">
            {(
              [
                ['problems', 'Problems', <ListChecks key="p" className="size-4" />, holes.length + diagnostics.length],
                ['test', 'Test', <FlaskConical key="t" className="size-4" />, 0],
                ['functions', 'Functions', <BookOpen key="f" className="size-4" />, 0],
                ['text', 'Text', <FileText key="x" className="size-4" />, 0],
              ] as const
            ).map(([id, label, icon, count]) => (
              <button
                key={id}
                role="tab"
                aria-selected={panel === id || (id === 'text' && panel === 'ast')}
                onClick={() => setPanel(id)}
                className={`flex items-center gap-1.5 border-b-2 px-2.5 py-2 text-xs font-medium whitespace-nowrap ${
                  panel === id || (id === 'text' && panel === 'ast')
                    ? 'border-primary text-foreground'
                    : 'border-transparent text-muted-foreground hover:text-foreground'
                }`}
              >
                {icon}
                <span>{label}</span>
                {count > 0 && <span className="rounded-full bg-muted px-1.5 text-[11px] text-muted-foreground">{count}</span>}
              </button>
            ))}
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto p-3 flex flex-col">
            {panel === 'problems' && (
              <ul className="flex flex-col gap-1.5">
                {holes.map((hole, index) => (
                  <li key={`h${index}`}>
                    <button onClick={() => editor.current?.select({ blockId: hole.blockId })} className="flex w-full items-start gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-slate-800">
                      <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-400" />
                      <span className="text-sm text-slate-200">
                        {holeText(hole)} <span className="text-slate-500">· fill it to check the program</span>
                      </span>
                    </button>
                  </li>
                ))}
                {diagnostics.map((d, index) => (
                  <li key={`d${index}`}>
                    <button onClick={() => editor.current?.select({ path: d.path })} className="flex w-full items-start gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-slate-800">
                      {d.severity === 'error' ? <XCircle className="mt-0.5 size-4 shrink-0 text-rose-400" /> : <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-400" />}
                      <span className="min-w-0 text-sm">
                        <span className="text-slate-100">{d.message}</span> <span className="font-mono text-xs text-slate-500">{d.code}</span>
                        {d.help.map((help) => (
                          <span key={help} className="block text-xs text-slate-400">
                            help: {help}
                          </span>
                        ))}
                      </span>
                    </button>
                  </li>
                ))}
                {!holes.length && !diagnostics.length && (
                  <li className="flex items-center gap-2 px-2 py-6 text-sm text-slate-400">
                    {fresh ? <CheckCircle2 className="size-4 text-emerald-400" /> : <Loader2 className="size-4 animate-spin" />}
                    {fresh ? 'No problems found.' : 'Checking…'}
                  </li>
                )}
              </ul>
            )}

            {panel === 'test' && (
              <div className="flex flex-col gap-3">
                <p className="text-xs text-slate-400">Run this draft on an offer. It reruns after every change; nothing is saved or sent.</p>
                <OfferTestForm key={testOffer ?? ''} onSubmit={(offerId) => setTestOffer(offerId)} busy={validating} label="Run test" initial={testOffer ?? ''} />
                {holes.length > 0 && testOffer && <p className="text-sm text-amber-300">Fill the empty sockets to run the test.</p>}
                {test?.error && <p className="text-sm text-rose-300">{test.error}</p>}
                {test?.draft && (
                  <>
                    <Verdict trace={test.draft} compact title="Draft decides" />
                    {test.saved && (
                      <div className={sameJson(test.saved.outcome, test.draft.outcome) ? 'opacity-60' : ''}>
                        <Verdict trace={test.saved} compact title={sameJson(test.saved.outcome, test.draft.outcome) ? 'Saved program · same result' : 'Saved program decided'} />
                      </div>
                    )}
                    <p className="text-xs text-slate-500">Glowing blocks: conditions that were true and the result this program returned.</p>
                  </>
                )}
              </div>
            )}

            {panel === 'functions' && (
              <div className="flex flex-col gap-3">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-slate-500" />
                  <input value={fnSearch} onChange={(e) => setFnSearch(e.target.value)} placeholder="Search functions" aria-label="Search functions" className={`${pricingInput} w-full pl-8`} />
                </div>
                <div className="flex flex-col gap-3">
                  {FUNCTION_CATEGORIES.map(([category, label]) => {
                    const inCategory = shownFunctions.filter((fn) => fn.category === category)
                    if (!inCategory.length) return null
                    return (
                      <section key={category}>
                        <h3 className="px-2 pb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</h3>
                        {inCategory.map((fn) => (
                          <div key={fn.name} className="rounded-lg px-2 py-2 hover:bg-slate-800/60">
                            <div className="flex items-center gap-2">
                              <span className="text-sm text-slate-200">{humanize(fn.name)}</span>
                              {fn.deprecation && <span className="rounded bg-amber-500/15 px-1.5 text-[10px] text-amber-300">deprecated</span>}
                              <span className="ml-auto shrink-0 text-[11px] text-slate-500">{kindOfFunction(fn)}</span>
                              <button
                                type="button"
                                onClick={() => {
                                  editor.current?.insertFunction(fn.name)
                                  if (isNarrowEditor) setMobilePane('blocks')
                                }}
                                title={`Insert ${fn.name}() block`}
                                className="inline-flex items-center gap-0.5 rounded border border-border bg-background/70 px-1.5 py-0.5 text-[10px] font-medium text-slate-200 hover:border-purple-400/60 hover:text-purple-200"
                              >
                                <Plus className="size-3" />
                                <span>Insert</span>
                              </button>
                            </div>
                            <div className="font-mono text-xs text-slate-500">{fn.name}()</div>
                            <p className="mt-0.5 text-xs text-slate-400">{fn.description}</p>
                            {fn.deprecation && (
                              <p className="mt-0.5 text-xs text-amber-300">
                                {fn.deprecation.note}
                                {fn.deprecation.replacement && (
                                  <>
                                    {' '}
                                    · use <span className="font-mono">{fn.deprecation.replacement}()</span>
                                  </>
                                )}
                              </p>
                            )}
                          </div>
                        ))}
                      </section>
                    )
                  })}
                  {shownFunctions.length === 0 && <p className="py-4 text-center text-xs text-slate-500">No functions match.</p>}
                </div>
              </div>
            )}

            {panel === 'text' && (
              <div className="flex min-h-0 flex-1 flex-col gap-2">
                <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
                  <p className="text-xs text-slate-400">Canonical text</p>
                  <div className="flex items-center gap-1">
                    {text && <CopyButton text={text} />}
                    <button className={pricingBtn.ghost} onClick={() => setPanel('ast')}>
                      <Braces className="size-3.5" /> AST
                    </button>
                  </div>
                </div>
                {text ? (
                  <pre className="min-h-0 flex-1 overflow-y-auto whitespace-pre-wrap break-words rounded-lg bg-slate-950 p-3 font-mono text-xs leading-5 text-slate-200">{text}</pre>
                ) : (
                  <p className="rounded-lg bg-slate-950 p-3 text-sm text-slate-500">
                    {holes.length ? 'Fill the empty sockets first.' : 'No text for this version yet: the fixture backend only prints known programs.'}
                  </p>
                )}
              </div>
            )}

            {panel === 'ast' && (
              <div className="flex min-h-0 flex-1 flex-col gap-2">
                <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
                  <p className="text-xs text-slate-400">AST JSON</p>
                  <div className="flex items-center gap-1">
                    <button className={pricingBtn.ghost} onClick={() => setPanel('text')}>
                      <FileText className="size-3.5" /> Text
                    </button>
                    {draft?.ast && <CopyButton text={JSON.stringify(draft.ast, null, 2)} />}
                    <button className={pricingBtn.ghost} onClick={() => setPaste(paste === null ? '' : null)}>
                      {paste === null ? 'Paste' : 'Cancel'}
                    </button>
                  </div>
                </div>
                {paste !== null ? (
                  <div className="flex flex-col gap-2">
                    <textarea
                      value={paste}
                      onChange={(event) => setPaste(event.target.value)}
                      placeholder='{ "type": "program", ... }'
                      className={`${pricingInput} h-64 w-full font-mono text-xs`}
                      autoFocus
                    />
                    <button className={pricingBtn.primary} onClick={applyPaste} disabled={!paste.trim()}>
                      Load into blocks
                    </button>
                  </div>
                ) : (
                  <pre className="min-h-0 flex-1 overflow-y-auto whitespace-pre-wrap break-words rounded-lg bg-slate-950 p-3 font-mono text-xs leading-5 text-slate-300">{JSON.stringify(draft?.ast, null, 2)}</pre>
                )}
              </div>
            )}
          </div>
        </aside>
      </div>
    </div>
  )
}
