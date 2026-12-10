import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import {
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  Check,
  CheckCircle2,
  FileText,
  FlaskConical,
  ListChecks,
  Loader2,
  PanelLeft,
  Plus,
  PanelRightClose,
  PanelRightOpen,
  RefreshCw,
  Search,
  XCircle,
} from 'lucide-react'
import { programsApi, type Diagnostic, type ProgramEvaluation, type StrategyProgram, type Validation } from '../api/strategyPrograms'
import type { Program } from '../strategyLanguage/ast'
import { FUNCTION_CATEGORIES, isValidName } from '../strategyLanguage/blocks'
import type { SystemFunction } from '../strategyLanguage/catalog'
import { humanize } from '../strategyLanguage/describe'
import { diagnosticMark, takenPaths } from '../strategyLanguage/programs'
import type { Hole } from '../strategyLanguage/mapping'
import { href, navigate, setLeaveGuard, useRoute } from '../router'
import { Badge, ErrorBox, SegmentedControl } from './ui'
import { Button } from './ui/button'
import { Input } from './ui/input'
import { Textarea } from './ui/textarea'
import {
  CodeBlock,
  CodeBlockActions,
  CodeBlockCopyButton,
  CodeBlockHeader,
  HighlightedCodeContent,
} from './ui/code-block'
import { StrategyProgramEditor, type BlockMark, type EditorChange, type EditorHandle } from './StrategyProgramEditor'
import { Verdict } from './ProgramOutline'
import {
  EMPTY_PROGRAM,
  holeText,
  kindOfFunction,
  loadEditorCatalog,
  programAst,
  programErrorText,
  sameJson,
} from '../utils/pricing'
import { OfferTestForm, PricingBanner } from './pricingShared'

type Panel = 'problems' | 'test' | 'functions' | 'text'
const PANEL_KEY = 'program-editor-panel'
type TextMode = 'canonical' | 'ast'

const sameOutcome = (a: ProgramEvaluation, b: ProgramEvaluation) => a.targetPrice === b.targetPrice && a.strategy === b.strategy && a.paid === b.paid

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
  const [savedAst, setSavedAst] = useState<Program | null>(null)
  const [draft, setDraft] = useState<EditorChange | null>(null)
  const [name, setName] = useState('')
  const [slug, setSlug] = useState('')
  const [description, setDescription] = useState('')
  const [validation, setValidation] = useState<{ key: string; result: Validation } | null>(null)
  const [rendering, setRendering] = useState(false)
  const [validating, setValidating] = useState(false)
  const [busy, setBusy] = useState(false)
  const [panel, setPanel] = useState<Panel>(initialOffer ? 'test' : 'problems')
  const [mobilePane, setMobilePane] = useState<'blocks' | 'panel'>('blocks')
  // desktop only: hiding the inspector gives the canvas its width; remembered across visits.
  // Hidden until first opened (the status chip counts problems, Check opens it), except for a test link.
  const [panelHidden, setPanelHidden] = useState(() => (initialOffer ? localStorage.getItem(PANEL_KEY) === 'hidden' : localStorage.getItem(PANEL_KEY) !== 'shown'))
  const togglePanel = (hidden: boolean) => {
    setPanelHidden(hidden)
    localStorage.setItem(PANEL_KEY, hidden ? 'hidden' : 'shown')
  }
  const [mobileToolboxOpen, setMobileToolboxOpen] = useState(false)
  const [fnSearch, setFnSearch] = useState('')
  const [testOffer, setTestOffer] = useState<number | null>(initialOffer && /^\d+$/.test(initialOffer) ? Number(initialOffer) : null)
  const [test, setTest] = useState<{ saved: ProgramEvaluation | null; draft: ProgramEvaluation | null; error: string | null } | null>(null)
  const [textMode, setTextMode] = useState<TextMode>('canonical')
  const [paste, setPaste] = useState<string | null>(null)
  const [pasteError, setPasteError] = useState<string | null>(null)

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
        return Promise.all([programsApi.versions(), programId !== null ? programsApi.get(programId) : null])
      })
      .then(async ([versions, target]) => {
        const current = versions.find((v) => v.current)?.number ?? versions[0]?.number ?? 1
        const activeVersion = target?.languageVersion ?? requestedVersion ?? current
        const [catalog, ast] = await Promise.all([loadEditorCatalog(activeVersion), target ? programAst(target) : null])
        if (stale) return
        if (target && !ast) setBanner('The saved text no longer parses, so the blocks start empty. Fix it from the Text tab of a copy, or rebuild it here.')

        const base = ast ?? { ...EMPTY_PROGRAM, version: activeVersion }
        setVersion(activeVersion)
        setFunctions(catalog.systemFunctions)
        setSelected(target)
        setSavedAst(base)
        setLoaded(structuredClone(base))
        setName(target?.name ?? '')
        setSlug(target?.slug ?? '')
        setDescription(target?.description ?? '')
        setValidation(null)
        setTest(null)
        setPaste(null)
        setPasteError(null)
      })
      .catch((caught) => !stale && setBanner(programErrorText(caught)))
      .finally(() => !stale && setLoading(false))

    return () => {
      stale = true
    }
  }, [programId, requestedVersion])

  const baseAst = savedAst ?? { ...EMPTY_PROGRAM, version }
  const baseName = selected?.name ?? ''
  const dirty = !loading && ((draft?.ast != null && !sameJson(draft.ast, baseAst)) || name !== baseName || description !== (selected?.description ?? '') || (programId === null && slug !== ''))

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
  const fresh = validation !== null && validation.key === draftKey
  const diagnostics: Diagnostic[] = fresh ? validation.result.diagnostics : []
  const errors = diagnostics.filter((d) => d.severity === 'Error').length

  useEffect(() => {
    if (loading || draftKey === null) return
    let cancelled = false
    const timer = setTimeout(async () => {
      const ast = JSON.parse(draftKey) as Program
      setValidating(true)
      try {
        const result = await programsApi.validate({ ast, program: selected?.id ?? null, mode: 'Live' })
        if (!cancelled) setValidation({ key: draftKey, result })
        if (testOffer && result.valid) {
          const [saved, drafted] = await Promise.all([
            selected ? programsApi.evaluate(selected.id, testOffer) : Promise.resolve(null),
            programsApi.evaluateDraft(testOffer, { ast }),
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
    // Check asks to see the problems, so the hidden panel comes back
    setPanelHidden(false)
    if (!draft?.ast || holes.length) return setPanel('problems')
    setValidating(true)
    try {
      setValidation({ key: JSON.stringify(draft.ast), result: await programsApi.validate({ ast: draft.ast, program: selected?.id ?? null, mode: 'Check' }) })
      setPanel('problems')
    } catch (caught) {
      setBanner(programErrorText(caught))
    } finally {
      setValidating(false)
    }
  }

  const save = async () => {
    if (!draft?.ast) return
    if (selected && selected.segmentStrategies.length > 0) {
      const segmentList = selected.segmentStrategies.map((s) => s.segment.name || `Segment #${s.segment.id}`).join(', ')
      if (!window.confirm(`Save changes to "${name.trim()}"? It is currently used by: ${segmentList}.`)) return
    }
    setBusy(true)
    setBanner(null)
    try {
      const body = { name: name.trim(), description: description.trim() || null, ast: draft.ast }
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
    setLoaded(structuredClone(baseAst))
    setName(selected?.name ?? '')
    setDescription(selected?.description ?? '')
    setValidation(null)
    setTest(null)
    setPaste(null)
    setPasteError(null)
  }

  const applyPaste = () => {
    try {
      const parsed = JSON.parse(paste ?? '')
      if (parsed?.type !== 'program' || !Array.isArray(parsed.statements) || !parsed.result) {
        throw new Error('Expected a program AST: { "type": "program", "statements": [...], "result": {...} }')
      }
      setLoaded(parsed)
      setPaste(null)
      setPasteError(null)
    } catch (caught) {
      setPasteError(`AST not loaded: ${programErrorText(caught)}`)
    }
  }

  const shownFunctions = useMemo(() => {
    const q = fnSearch.trim().toLowerCase()
    return functions.filter((fn) => !q || fn.name.includes(q) || humanize(fn.name).toLowerCase().includes(q) || fn.label.toLowerCase().includes(q) || fn.description.toLowerCase().includes(q))
  }, [functions, fnSearch])

  const marksKey = JSON.stringify([holes, diagnostics])
  const marks = useMemo<BlockMark[]>(() => {
    const [openSockets, found] = JSON.parse(marksKey) as [Hole[], Diagnostic[]]
    return [
      ...openSockets.map((hole) => ({ blockId: hole.blockId, text: holeText(hole) })),
      ...found.map((d) => ({ path: d.path, text: diagnosticMark(d) })),
    ]
  }, [marksKey])

  const highlight = useMemo(() => {
    const trace = test?.draft?.trace
    return takenPaths(trace, trace?.programs[0]?.program.slug ?? '')
  }, [test])

  const status = holes.length
    ? { tone: 'text-amber-800 dark:text-amber-300 bg-amber-500/10', icon: <AlertTriangle className="size-3.5" />, text: `${holes.length} empty socket${holes.length > 1 ? 's' : ''}` }
    : errors
      ? { tone: 'text-rose-700 dark:text-rose-300 bg-rose-500/10', icon: <XCircle className="size-3.5" />, text: `${errors} error${errors > 1 ? 's' : ''}` }
      : validating || !fresh
        ? { tone: 'text-muted-foreground bg-muted', icon: <Loader2 className="size-3.5 animate-spin" />, text: 'Checking…' }
        : programId === null && (!name.trim() || !isValidName(slug))
          ? { tone: 'text-foreground bg-muted', icon: <FileText className="size-3.5" />, text: 'Draft · needs name & slug' }
          : programId === null
            ? { tone: 'text-emerald-700 dark:text-emerald-300 bg-emerald-500/10', icon: <CheckCircle2 className="size-3.5" />, text: 'Ready · unsaved' }
            : { tone: 'text-emerald-700 dark:text-emerald-300 bg-emerald-500/10', icon: <CheckCircle2 className="size-3.5" />, text: dirty ? 'Valid · unsaved' : 'Valid · saved' }

  const canSave = dirty && !busy && !holes.length && !errors && fresh && name.trim() !== '' && (programId !== null || isValidName(slug))
  const text = (fresh ? validation.result.canonical : null) ?? (!dirty ? (selected?.source ?? null) : null)

  if (loading) {
    return (
      <div className="flex items-center justify-center gap-2 py-24 text-sm text-muted-foreground">
        <RefreshCw className="size-4 animate-spin" />
        <span>Loading editor…</span>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <a href={programId !== null ? href(['pricing', programId]) : href(['pricing'])} className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground">
          <ArrowLeft className="size-3.5" />
          <span>{programId !== null ? selected?.name || 'Program' : 'Pricing'}</span>
        </a>
        <span className="flex items-center gap-2 text-xs text-muted-foreground">
          {selected?.paidChangesAllowed && (
            <span title="Worked out on save: a reachable return picks a strategy that works without free changes. Saved version only.">
              <Badge variant="neutral">Paid changes</Badge>
            </span>
          )}
          Language v{version}
        </span>
      </div>

      {banner && <PricingBanner text={banner} onClose={() => setBanner(null)} />}

      <div className="flex flex-wrap items-end gap-2 rounded-xl border border-border bg-card p-2.5">
        <label className="flex w-full flex-col gap-1 sm:w-56">
          <span className="text-[11px] text-muted-foreground">Name</span>
          <Input value={name} onChange={(event) => setName(event.target.value)} placeholder="Program name" className="h-8 text-xs" />
        </label>
        {programId === null && (
          <label className="flex w-full flex-col gap-1 sm:w-48">
            <span className="text-[11px] text-muted-foreground whitespace-nowrap" title="Used in fn::slug() calls">Slug · cannot change later</span>
            <Input
              value={slug}
              onChange={(event) => setSlug(event.target.value)}
              placeholder="slug_for_fn_calls"
              aria-invalid={slug && !isValidName(slug) ? true : undefined}
              className="h-8 font-mono text-xs"
              title="Lowercase letters, digits and _; used in fn::slug() and cannot change later"
            />
          </label>
        )}
        <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs ${status.tone}`}>
          {status.icon}
          {status.text}
        </span>
        <div className="ml-auto flex flex-wrap items-center gap-1">
          <Button type="button" variant="ghost" size="sm" onClick={check} disabled={validating} className="h-7 px-2.5 text-xs font-medium text-muted-foreground">
            <ListChecks className="size-4" />
            <span>Check</span>
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={discard} disabled={!dirty && programId !== null} className="h-7 px-2.5 text-xs font-medium text-muted-foreground">
            Discard
          </Button>
          <Button type="button" size="sm" onClick={save} disabled={!canSave} className="h-7 px-3 text-xs font-semibold">
            {busy ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />}
            <span>Save</span>
          </Button>
        </div>
        <label className="flex basis-full flex-col gap-1">
          <span className="text-[11px] text-muted-foreground">Description · shown under the program name</span>
          <Input value={description} onChange={(event) => setDescription(event.target.value)} placeholder="What this program does (optional)" className="h-8 text-xs" />
        </label>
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

      <div className={`grid gap-3 ${panelHidden ? 'lg:grid-cols-[minmax(0,1fr)_auto]' : 'lg:grid-cols-[minmax(0,1fr)_23rem]'}`}>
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

        {panelHidden && (
          <button
            type="button"
            onClick={() => togglePanel(false)}
            title="Show panel"
            className="hidden lg:flex h-[70vh] min-h-[28rem] w-10 flex-col items-center gap-2 rounded-xl border border-border bg-card py-3 text-xs font-medium text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          >
            <PanelRightOpen className="size-4" />
            <span className="[writing-mode:vertical-rl]">Show panel</span>
            {holes.length + diagnostics.length > 0 && (
              <span className={`rounded-full px-1.5 text-[11px] ${errors > 0 ? 'bg-rose-500/10 text-rose-700 dark:text-rose-300' : 'bg-muted text-muted-foreground'}`}>
                {holes.length + diagnostics.length}
                <span className="sr-only"> problems</span>
              </span>
            )}
          </button>
        )}

        <aside className={`${mobilePane === 'panel' ? 'flex' : 'hidden'} ${panelHidden ? 'lg:hidden' : 'lg:flex'} h-[65vh] lg:h-[70vh] min-h-[24rem] lg:min-h-[28rem] flex-col overflow-hidden rounded-xl border border-border bg-card`}>
          <div className="flex items-center border-b border-border">
            <div className="flex min-w-0 flex-1 items-center px-1 overflow-x-auto [scrollbar-width:none]" role="tablist">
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
                  aria-selected={panel === id}
                  onClick={() => setPanel(id)}
                  className={`flex items-center gap-1.5 border-b-2 px-2.5 py-2 text-xs font-medium whitespace-nowrap ${
                    panel === id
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
            <button
              type="button"
              onClick={() => togglePanel(true)}
              title="Hide panel"
              aria-label="Hide panel"
              className="hidden lg:inline-flex mr-1 size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            >
              <PanelRightClose className="size-4" />
            </button>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto p-3 flex flex-col">
            {panel === 'problems' && (
              <ul className="flex flex-col gap-1.5">
                {holes.map((hole, index) => (
                  <li key={`h${index}`}>
                    <button onClick={() => editor.current?.select({ blockId: hole.blockId })} className="flex w-full items-start gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-muted">
                      <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" />
                      <span className="text-sm text-foreground">
                        {holeText(hole)} <span className="text-muted-foreground">· fill it to check the program</span>
                      </span>
                    </button>
                  </li>
                ))}
                {diagnostics.map((d, index) => (
                  <li key={`d${index}`}>
                    <button onClick={() => editor.current?.select({ path: d.path })} className="flex w-full items-start gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-muted">
                      {d.severity === 'Error' ? <XCircle className="mt-0.5 size-4 shrink-0 text-destructive" /> : <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" />}
                      <span className="min-w-0 text-sm">
                        <span className="text-foreground">{d.message}</span> <span className="font-mono text-xs text-muted-foreground">{d.code}</span>
                        {d.help.map((help) => (
                          <span key={help} className="block text-xs text-muted-foreground">
                            help: {help}
                          </span>
                        ))}
                      </span>
                    </button>
                  </li>
                ))}
                {!holes.length && !diagnostics.length && (
                  <li className="flex items-center gap-2 px-2 py-6 text-sm text-muted-foreground">
                    {fresh ? <CheckCircle2 className="size-4 text-success" /> : <Loader2 className="size-4 animate-spin" />}
                    {fresh ? 'No problems found.' : 'Checking…'}
                  </li>
                )}
                {fresh && validation.result.rendering && (
                  <li className="mt-2 border-t border-border pt-2">
                    <button type="button" aria-expanded={rendering} onClick={() => setRendering((open) => !open)} className="px-2 text-xs font-medium text-muted-foreground hover:text-foreground">
                      {rendering ? 'Hide compiler output' : 'Compiler output'}
                    </button>
                    {rendering && <pre className="mt-1.5 overflow-x-auto rounded-lg bg-muted/60 p-2.5 font-mono text-[11px] leading-4 text-foreground">{validation.result.rendering}</pre>}
                  </li>
                )}
              </ul>
            )}

            {panel === 'test' && (
              <div className="flex flex-col gap-3">
                <p className="text-xs text-muted-foreground">Run this draft on an offer. It reruns after every change; nothing is saved or sent.</p>
                <OfferTestForm key={testOffer ?? ''} onSubmit={setTestOffer} busy={validating} label="Dry run" initial={testOffer} program={selected} />
                {holes.length > 0 && testOffer && <p className="text-sm text-amber-800 dark:text-amber-300">Fill the empty sockets to run the test.</p>}
                {test?.error && <p className="text-sm text-destructive">{test.error}</p>}
                {test?.draft && (
                  <>
                    <Verdict evaluation={test.draft} compact title={dirty ? 'Draft (not saved) decides' : 'Program decides'} />
                    {test.saved && dirty && (
                      <div className={sameOutcome(test.saved, test.draft) ? 'opacity-60' : ''}>
                        <Verdict evaluation={test.saved} compact title={sameOutcome(test.saved, test.draft) ? 'Saved program · same result' : 'Saved program decided'} />
                      </div>
                    )}
                    <p className="text-xs text-muted-foreground">Glowing blocks: conditions that were true and the result this program returned.</p>
                  </>
                )}
              </div>
            )}

            {panel === 'functions' && (
              <div className="flex flex-col gap-3">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                  <Input value={fnSearch} onChange={(e) => setFnSearch(e.target.value)} placeholder="Search functions" aria-label="Search functions" className="h-8 w-full pl-8 text-xs" />
                </div>
                <div className="flex flex-col gap-3">
                  {FUNCTION_CATEGORIES.map(([category, label]) => {
                    const inCategory = shownFunctions.filter((fn) => fn.category === category)
                    if (!inCategory.length) return null
                    return (
                      <section key={category}>
                        <h3 className="px-2 pb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{label}</h3>
                        {inCategory.map((fn) => (
                          <div key={fn.name} className="rounded-lg px-2 py-2 hover:bg-muted/60">
                            <div className="flex items-center gap-2">
                              <span className="text-sm text-foreground">{humanize(fn.name)}</span>
                              {fn.deprecatedSinceVersion !== null && <span className="rounded bg-amber-500/15 px-1.5 text-[10px] text-amber-800 dark:text-amber-300">deprecated</span>}
                              <span className="ml-auto shrink-0 text-[11px] text-muted-foreground">{kindOfFunction(fn)}</span>
                              <button
                                type="button"
                                onClick={() => {
                                  editor.current?.insertFunction(fn.name)
                                  if (isNarrowEditor) setMobilePane('blocks')
                                }}
                                title={`Insert ${fn.name}() block`}
                                className="inline-flex items-center gap-0.5 rounded border border-border bg-background/70 px-1.5 py-0.5 text-[10px] font-medium text-foreground hover:border-primary/60 hover:text-primary"
                              >
                                <Plus className="size-3" />
                                <span>Insert</span>
                              </button>
                            </div>
                            <div className="font-mono text-xs text-muted-foreground">{fn.name}()</div>
                            <p className="mt-0.5 text-xs text-muted-foreground">{fn.label}: {fn.description}</p>
                            {fn.deprecatedSinceVersion !== null && (
                              <p className="mt-0.5 text-xs text-amber-800 dark:text-amber-300">
                                {fn.deprecationNote}
                                {fn.replacement && (
                                  <>
                                    {' '}
                                    · use <span className="font-mono">{fn.replacement}()</span>
                                  </>
                                )}
                              </p>
                            )}
                          </div>
                        ))}
                      </section>
                    )
                  })}
                  {shownFunctions.length === 0 && <p className="py-4 text-center text-xs text-muted-foreground">No functions match.</p>}
                </div>
              </div>
            )}

            {panel === 'text' && (() => {
              const astJson = draft?.ast ? JSON.stringify(draft.ast, null, 2) : ''
              const activeCode = textMode === 'canonical' ? text : astJson
              return (
                <CodeBlock size="sm" className="min-h-0 flex-1 bg-background/60 dark:bg-background/70">
                  <CodeBlockHeader className="min-h-10 border-b border-border/70 bg-muted/40 px-2.5 py-1.5 pt-1.5">
                    <SegmentedControl
                      value={textMode}
                      ariaLabel="Program text format"
                      options={[
                        { value: 'canonical', label: 'Canonical' },
                        { value: 'ast', label: 'AST' },
                      ]}
                      onChange={(next) => {
                        setTextMode(next)
                        setPaste(null)
                        setPasteError(null)
                      }}
                    />
                    <CodeBlockActions className="m-0 ms-auto">
                      {textMode === 'canonical' ? (
                        <>
                          {text && <Badge variant="neutral" className="hidden sm:inline-flex">Read-only</Badge>}
                          {text && <CodeBlockCopyButton value={text} showLabel />}
                        </>
                      ) : (
                        <>
                          <Button
                            type="button"
                            variant="ghost"
                            size="xs"
                            onClick={() => {
                              setPasteError(null)
                              setPaste(paste === null ? '' : null)
                            }}
                          >
                            {paste === null ? 'Paste' : 'Cancel'}
                          </Button>
                          {paste === null && astJson && <CodeBlockCopyButton value={astJson} showLabel />}
                        </>
                      )}
                    </CodeBlockActions>
                  </CodeBlockHeader>

                  {textMode === 'ast' && paste !== null ? (
                    <div className="flex min-h-0 flex-1 flex-col gap-2 p-2.5">
                      {pasteError && <ErrorBox message={pasteError} />}
                      <Textarea
                        value={paste}
                        onChange={(event) => {
                          setPaste(event.target.value)
                          if (pasteError) setPasteError(null)
                        }}
                        placeholder='{ "type": "program", ... }'
                        className="min-h-0 flex-1 w-full font-mono text-xs resize-none"
                        autoFocus
                      />
                      <Button type="button" size="sm" onClick={applyPaste} disabled={!paste.trim()}>
                        Load into blocks
                      </Button>
                    </div>
                  ) : activeCode ? (
                    <HighlightedCodeContent
                      value={activeCode}
                      language={textMode === 'canonical' ? 'strategy' : 'json'}
                      lineNumbers
                      className="min-h-0 flex-1 text-xs leading-5"
                    />
                  ) : (
                    <p className="p-3 text-xs text-muted-foreground">
                      {textMode === 'canonical'
                        ? holes.length
                          ? 'Fill the empty sockets first.'
                          : 'Checking…'
                        : 'No AST available yet.'}
                    </p>
                  )}
                </CodeBlock>
              )
            })()}
          </div>
        </aside>
      </div>
    </div>
  )
}
