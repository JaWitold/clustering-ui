// Programs area: find why an offer got its decision, read the program behind it, fix it in blocks and test the fix on the same offer.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  Braces,
  Check,
  CheckCircle2,
  Copy,
  FileText,
  FlaskConical,
  ListChecks,
  Loader2,
  Plus,
  Search,
  Trash2,
  XCircle,
} from 'lucide-react'
import { ApiError } from '../api/client'
import { programsApi, type Diagnostic, type LanguageVersion, type StrategyProgram, type Trace, type Validation } from '../api/strategyPrograms'
import type { Program } from '../strategyLanguage/ast'
import { FUNCTION_CATEGORIES, isValidName } from '../strategyLanguage/blocks'
import { fixtureCatalog, type SystemFunction } from '../strategyLanguage/catalog'
import { humanize, unitOf } from '../strategyLanguage/describe'
import type { Hole } from '../strategyLanguage/mapping'
import { runOf } from '../strategyLanguage/programs'
import { ProgramOutline, Verdict } from './ProgramOutline'
import { StrategyProgramEditor, type BlockMark, type EditorChange, type EditorHandle } from './StrategyProgramEditor'

const EMPTY: Program = {
  type: 'program',
  version: 1,
  constants: [],
  statements: [],
  result: { type: 'return', value: { type: 'action', cut: null, hike: null }, comment: null },
}
const RECENT_KEY = 'strategy_programs_recent_offers'
const SOCKETS: Record<string, string> = { RESULT: 'result', VALUE: 'value', NAME: 'name', A: 'value', B: 'value', ELSE: '"otherwise" branch' }

const holeText = (hole: Hole) => {
  const socket = SOCKETS[hole.input] ?? (hole.input.startsWith('IF') ? 'condition' : hole.input.startsWith('DO') ? '"then" branch' : hole.input.toLowerCase())
  return `Empty ${socket}`
}
const errorText = (caught: unknown) =>
  caught instanceof ApiError && Array.isArray(caught.data) ? caught.data.map((d: { message: string }) => d.message).join(' · ') : caught instanceof Error ? caught.message : String(caught)
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const KINDS: Record<string, string> = { money: '€', duration: 'seconds', ratio: 'ratio', utc: 'UTC' }
const kindOf = (fn: SystemFunction) => KINDS[unitOf(fn.name) ?? ''] ?? (fn.returnType === 'bool' ? 'yes / no' : fn.returnType === 'decimal' ? 'decimal' : 'number')

function readRecent(): string[] {
  try {
    return JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]')
  } catch {
    return []
  }
}

// shortcut: the editor palette reads callable programs from this list until the catalogue API exists (graph-v2 task 26)
function publishCallable(programs: StrategyProgram[]) {
  fixtureCatalog.programs = programs.map((program) => ({
    slug: program.slug,
    name: program.name,
    languageVersion: program.languageVersion,
    constants: program.ast.constants.map((constant) => ({
      name: constant.name,
      type: constant.value.type === 'literal' ? (constant.value.kind === 'bool' ? 'bool' : constant.value.kind) : 'int',
      value: constant.value.type === 'literal' ? constant.value.value : '',
    })),
  }))
}

// ---------------------------------------------------------------------------- small parts

const button = {
  primary: 'inline-flex items-center gap-1.5 rounded-lg bg-purple-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-purple-500 disabled:cursor-not-allowed disabled:opacity-40',
  secondary: 'inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-3 py-1.5 text-sm text-slate-200 hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40',
  ghost: 'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm text-slate-400 hover:bg-slate-800 hover:text-slate-100 disabled:opacity-40',
}
const input = 'rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-purple-500 focus:outline-none'

const OfferForm: React.FC<{ onSubmit: (offerId: string) => void; busy: boolean; label: string; initial?: string; size?: 'lg' }> = ({ onSubmit, busy, label, initial = '', size }) => {
  const [value, setValue] = useState(initial)
  return (
    <form
      className="flex gap-2"
      onSubmit={(event) => {
        event.preventDefault()
        if (value.trim()) onSubmit(value.trim())
      }}
    >
      <div className="relative min-w-0 flex-1">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
        <input value={value} onChange={(event) => setValue(event.target.value)} placeholder="Offer ID, e.g. 1001" className={`${input} w-full pl-8 ${size === 'lg' ? 'py-2' : ''}`} aria-label="Offer ID" />
      </div>
      <button className={button.primary} disabled={busy || !value.trim()}>
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <FlaskConical className="h-4 w-4" />}
        {label}
      </button>
    </form>
  )
}

const CopyButton: React.FC<{ text: string }> = ({ text }) => {
  const [copied, setCopied] = useState(false)
  return (
    <button
      className={button.ghost}
      onClick={() => navigator.clipboard.writeText(text).then(() => {
        setCopied(true)
        setTimeout(() => setCopied(false), 1500)
      })}
    >
      {copied ? <Check className="h-4 w-4 text-emerald-400" /> : <Copy className="h-4 w-4" />}
      {copied ? 'Copied' : 'Copy'}
    </button>
  )
}

const Banner: React.FC<{ text: string; onClose: () => void }> = ({ text, onClose }) => (
  <div className="flex items-start gap-2 rounded-lg border border-rose-900/70 bg-rose-950/40 px-3 py-2 text-sm text-rose-200">
    <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
    <span className="flex-1">{text}</span>
    <button onClick={onClose} className="text-rose-300 hover:text-rose-100" aria-label="Dismiss">
      ×
    </button>
  </div>
)

// ---------------------------------------------------------------------------- page

type Mode = 'explain' | 'edit'
type Panel = 'problems' | 'test' | 'text' | 'ast'

export const StrategyPrograms: React.FC = () => {
  const [programs, setPrograms] = useState<StrategyProgram[]>([])
  const [search, setSearch] = useState('')
  const [needsFix, setNeedsFix] = useState(false)
  const [selectedId, setSelectedId] = useState<number | 'new' | null>(null)
  const [mode, setMode] = useState<Mode>('explain')
  const [banner, setBanner] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [recent, setRecent] = useState<string[]>(readRecent)
  const [versions, setVersions] = useState<LanguageVersion[]>([])
  const [version, setVersion] = useState<number | null>(null)
  const [functions, setFunctions] = useState<SystemFunction[]>([])
  const [listTab, setListTab] = useState<'programs' | 'functions'>('programs')

  const [trace, setTrace] = useState<Trace | null>(null)

  const [loaded, setLoaded] = useState<Program>(EMPTY)
  const [draft, setDraft] = useState<EditorChange | null>(null)
  const [name, setName] = useState('')
  const [slug, setSlug] = useState('')
  const [validation, setValidation] = useState<Validation | null>(null)
  const [validating, setValidating] = useState(false)
  const [panel, setPanel] = useState<Panel>('problems')
  const [testOffer, setTestOffer] = useState<string | null>(null)
  const [test, setTest] = useState<{ saved: Trace | null; draft: Trace | null; error: string | null } | null>(null)
  const [paste, setPaste] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const editor = useRef<EditorHandle>(null)

  const selected = typeof selectedId === 'number' ? (programs.find((program) => program.id === selectedId) ?? null) : null

  const current = versions.find((candidate) => candidate.current)?.version ?? null

  /** Programs and functions of one language version (the version counts change with every save). */
  const reload = useCallback(async (languageVersion: number) => {
    const [rows, available, all] = await Promise.all([programsApi.list({ languageVersion }), programsApi.systemFunctions(languageVersion), programsApi.versions()])
    publishCallable(rows)
    setPrograms(rows)
    setFunctions(available)
    setVersions(all)
    return rows
  }, [])

  // by default the version the engine runs
  useEffect(() => {
    programsApi
      .versions()
      .then((all) => {
        setVersions(all)
        setVersion(all.find((candidate) => candidate.current)?.version ?? all[0]?.version ?? 1)
      })
      .catch((caught) => setBanner(`Language versions could not be loaded: ${errorText(caught)}`))
  }, [])

  useEffect(() => {
    if (version === null) return
    reload(version)
      .then((rows) => setSelectedId((id) => (rows.some((row) => row.id === id) ? id : (rows[0]?.id ?? null))))
      .catch((caught) => setBanner(`Programs could not be loaded: ${errorText(caught)}`))
  }, [version, reload])

  const shown = useMemo(() => {
    const query = search.trim().toLowerCase()
    return programs.filter((program) => (!needsFix || program.needsFix) && (!query || program.name.toLowerCase().includes(query) || program.slug.includes(query)))
  }, [programs, search, needsFix])

  const shownFunctions = useMemo(() => {
    const query = search.trim().toLowerCase()
    return functions.filter((fn) => !query || fn.name.includes(query) || humanize(fn.name).toLowerCase().includes(query) || fn.description.toLowerCase().includes(query))
  }, [functions, search])

  // -------------------------------------------------------------------- edit state
  const baseAst = selected?.ast ?? EMPTY
  const baseName = selected?.name ?? ''
  const dirty = mode === 'edit' && ((draft?.ast != null && !same(draft.ast, baseAst)) || name !== baseName || selectedId === 'new')
  const holes = draft?.holes ?? []
  const draftKey = draft?.ast && holes.length === 0 ? JSON.stringify(draft.ast) : null
  const fresh = validation && draftKey !== null && JSON.stringify(validation.ast) === draftKey
  const diagnostics: Diagnostic[] = fresh ? validation.diagnostics : []
  const errors = diagnostics.filter((d) => d.severity === 'error').length

  const openEditor = (program: StrategyProgram | null) => {
    setLoaded(structuredClone(program?.ast ?? { ...EMPTY, version: version ?? 1 }))
    setName(program?.name ?? '')
    setValidation(null)
    setTest(null)
    setPaste(null)
    setMode('edit')
  }

  const leave = () => !dirty || window.confirm('Discard unsaved changes to this program?')

  const changeVersion = (next: number) => {
    if (next === version || !leave()) return
    setTrace(null)
    setMode('explain')
    setSelectedId(null)
    setVersion(next)
  }

  const select = (id: number | 'new', nextMode: Mode = 'explain') => {
    if (!leave()) return false
    setSelectedId(id)
    setConfirmDelete(false)
    setTrace(null)
    setMode(nextMode)
    if (id === 'new') {
      setSlug('')
      openEditor(null)
    } else if (nextMode === 'edit') {
      openEditor(programs.find((program) => program.id === id) ?? null)
    }
    return true
  }

  const remember = (offerId: string) => {
    const next = [offerId, ...recent.filter((id) => id !== offerId)].slice(0, 5)
    setRecent(next)
    try {
      localStorage.setItem(RECENT_KEY, JSON.stringify(next))
    } catch {
      // private mode: recents are a convenience only
    }
  }

  // -------------------------------------------------------------------- investigate
  const investigate = async (offerId: string, program?: number) => {
    setBusy(true)
    setBanner(null)
    try {
      const result = await programsApi.evaluate({ offerId, program })
      remember(offerId)
      const entry = result.programs[0]
      if (entry && entry.id !== selectedId) {
        if (entry.languageVersion !== version) setVersion(entry.languageVersion)
        const rows = programs.some((p) => p.id === entry.id) ? programs : await reload(entry.languageVersion)
        if (!rows.some((p) => p.id === entry.id) || !select(entry.id)) return
      } else if (!leave()) return
      setMode('explain')
      setTrace(result)
      setTestOffer(offerId)
      requestAnimationFrame(() => document.getElementById('decision')?.scrollIntoView({ block: 'center', behavior: 'smooth' }))
    } catch (caught) {
      setBanner(errorText(caught))
    } finally {
      setBusy(false)
    }
  }

  // -------------------------------------------------------------------- live validation + test of the draft
  useEffect(() => {
    if (mode !== 'edit' || draftKey === null) return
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
        if (!cancelled) setTest((current) => ({ saved: current?.saved ?? null, draft: null, error: errorText(caught) }))
      } finally {
        if (!cancelled) setValidating(false)
      }
    }, 600)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [mode, draftKey, testOffer, selected])

  const check = async () => {
    if (!draft?.ast || holes.length) return setPanel('problems')
    setValidating(true)
    try {
      setValidation(await programsApi.validate({ ast: draft.ast, program: selected?.id ?? null, mode: 'check' }))
      setPanel('problems')
    } catch (caught) {
      setBanner(errorText(caught))
    } finally {
      setValidating(false)
    }
  }

  const save = async () => {
    if (!draft?.ast) return
    setBusy(true)
    setBanner(null)
    try {
      const body = { name: name.trim(), description: selected?.description ?? null, ast: draft.ast }
      const saved = selectedId === 'new' ? await programsApi.create({ ...body, slug }) : await programsApi.update(selected!.id, body)
      await reload(version!)
      setSelectedId(saved.id)
      setName(saved.name)
    } catch (caught) {
      setBanner(`Not saved: ${errorText(caught)}`)
    } finally {
      setBusy(false)
    }
  }

  const discard = () => {
    if (selectedId === 'new') {
      setSelectedId(programs[0]?.id ?? null)
      setMode('explain')
      return
    }
    openEditor(selected)
  }

  const duplicate = async () => {
    if (!selected || !leave()) return
    try {
      const copy = await programsApi.copy(selected.id)
      const rows = await reload(version!)
      setSelectedId(copy.id)
      setTrace(null)
      openEditor(rows.find((row) => row.id === copy.id) ?? copy)
    } catch (caught) {
      setBanner(errorText(caught))
    }
  }

  const remove = async () => {
    if (!selected) return
    if (!confirmDelete) return setConfirmDelete(true)
    try {
      await programsApi.remove(selected.id)
      const rows = await reload(version!)
      setSelectedId(rows[0]?.id ?? null)
      setMode('explain')
    } catch (caught) {
      setBanner(`Not deleted: ${errorText(caught)}`)
    } finally {
      setConfirmDelete(false)
    }
  }

  const applyPaste = () => {
    try {
      const parsed = JSON.parse(paste ?? '')
      if (parsed?.type !== 'program' || !Array.isArray(parsed.statements) || !parsed.result) throw new Error('Expected a program AST: { "type": "program", "statements": [...], "result": {...} }')
      setLoaded(parsed)
      setPaste(null)
    } catch (caught) {
      setBanner(`AST not loaded: ${errorText(caught)}`)
    }
  }

  const marksKey = JSON.stringify([holes, diagnostics])
  // keyed by content: a new array on every render would rewrite every block warning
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
    ? { tone: 'text-amber-300 bg-amber-500/10', icon: <AlertTriangle className="h-3.5 w-3.5" />, text: `${holes.length} empty socket${holes.length > 1 ? 's' : ''}` }
    : errors
      ? { tone: 'text-rose-300 bg-rose-500/10', icon: <XCircle className="h-3.5 w-3.5" />, text: `${errors} error${errors > 1 ? 's' : ''}` }
      : validating || !fresh
        ? { tone: 'text-slate-400 bg-slate-800', icon: <Loader2 className="h-3.5 w-3.5 animate-spin" />, text: 'Checking…' }
        : { tone: 'text-emerald-300 bg-emerald-500/10', icon: <CheckCircle2 className="h-3.5 w-3.5" />, text: dirty ? 'Valid · unsaved' : 'Valid · saved' }
  const canSave = dirty && !busy && !holes.length && !errors && fresh && name.trim() !== '' && (selectedId !== 'new' || isValidName(slug))

  const callees = trace ? trace.programs.slice(1).map((entry) => programs.find((program) => program.slug === entry.slug)).filter((p): p is StrategyProgram => !!p) : []
  const text = (fresh ? validation.text : null) ?? (!dirty ? (selected?.source ?? null) : null)

  // -------------------------------------------------------------------- render
  return (
    <div className="space-y-4">
      <section className="flex flex-wrap items-center gap-4 rounded-xl border border-slate-800 bg-slate-900 px-5 py-4">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold text-slate-50">Strategy programs</h2>
          <p className="text-sm text-slate-400">Rules that decide whether and how the price engine changes an offer's price.</p>
        </div>
        <div className="ml-auto w-full max-w-xl">
          <p className="mb-1.5 text-xs font-medium text-slate-300">Why did an offer get its decision?</p>
          <OfferForm onSubmit={(offerId) => investigate(offerId)} busy={busy} label="Explain" size="lg" />
          {recent.length > 0 && (
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
              Recent
              {recent.map((offerId) => (
                <button key={offerId} onClick={() => investigate(offerId)} className="rounded-md bg-slate-800 px-1.5 py-0.5 font-mono text-slate-300 hover:bg-slate-700">
                  {offerId}
                </button>
              ))}
            </div>
          )}
        </div>
      </section>

      {banner && <Banner text={banner} onClose={() => setBanner(null)} />}

      {/* editing is a focus mode: the list steps aside so the canvas gets the width */}
      <div className={`grid gap-4 ${mode === 'edit' ? '' : 'lg:grid-cols-[17rem_minmax(0,1fr)]'}`}>
        {/* ------------------------------------------------------------ list */}
        <aside className={`${mode === 'edit' ? 'hidden' : 'flex'} flex-col gap-3 self-start rounded-xl border border-slate-800 bg-slate-900 p-3`}>
          <label className="flex items-center gap-2 text-xs text-slate-400">
            Language version
            <select value={version ?? ''} onChange={(event) => changeVersion(Number(event.target.value))} className={`${input} ml-auto py-1`}>
              {versions.map((candidate) => (
                <option key={candidate.version} value={candidate.version}>
                  v{candidate.version}
                  {candidate.current ? ' · current' : ''}
                  {candidate.needsFix ? ` · ${candidate.needsFix} to fix` : ''}
                </option>
              ))}
            </select>
          </label>
          {version !== null && current !== null && version !== current && (
            <p className="rounded-lg border border-amber-900/60 bg-amber-950/30 px-2.5 py-2 text-xs text-amber-200">
              Not running: the engine runs v{current}. These programs start deciding prices when v{version} becomes the current version.
            </p>
          )}
          <div className="flex border-b border-slate-800" role="tablist">
            {(
              [
                ['programs', 'Programs', programs.length],
                ['functions', 'Functions', functions.length],
              ] as const
            ).map(([id, label, count]) => (
              <button
                key={id}
                role="tab"
                aria-selected={listTab === id}
                onClick={() => setListTab(id)}
                className={`flex flex-1 items-center justify-center gap-1.5 border-b-2 px-2 py-1.5 text-sm ${listTab === id ? 'border-purple-500 text-slate-50' : 'border-transparent text-slate-400 hover:text-slate-200'}`}
              >
                {label}
                <span className="rounded-full bg-slate-800 px-1.5 text-xs text-slate-400">{count}</span>
              </button>
            ))}
          </div>
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
            <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={listTab === 'programs' ? 'Search programs' : 'Search functions'} className={`${input} w-full pl-8`} />
          </div>
          {listTab === 'programs' ? (
            <>
            <div className="flex items-center gap-2">
              <button
                aria-pressed={needsFix}
                onClick={() => setNeedsFix(!needsFix)}
                className={`rounded-full border px-2.5 py-0.5 text-xs ${needsFix ? 'border-purple-500/60 bg-purple-500/10 text-purple-200' : 'border-slate-700 text-slate-400 hover:text-slate-200'}`}
              >
                Needs fix
              </button>
              <button onClick={() => select('new', 'edit')} className={`${button.secondary} ml-auto py-1 text-xs`}>
                <Plus className="h-3.5 w-3.5" /> New
              </button>
            </div>
            <nav className="-mx-1 flex flex-col gap-0.5">
              {selectedId === 'new' && (
                <div className="rounded-lg border-l-2 border-purple-500 bg-slate-800 px-3 py-2 text-sm text-slate-100">{name || 'New program'}</div>
              )}
              {shown.map((program) => {
                const active = program.id === selectedId
                return (
                  <button
                    key={program.id}
                    onClick={() => select(program.id)}
                    className={`rounded-lg border-l-2 px-3 py-2 text-left transition-colors ${active ? 'border-purple-500 bg-slate-800' : 'border-transparent hover:bg-slate-800/60'}`}
                  >
                    <div className="flex items-center gap-2">
                      <span className={`truncate text-sm ${active ? 'text-slate-50' : 'text-slate-200'}`}>{program.name}</span>
                      {program.needsFix && <span className="ml-auto shrink-0 whitespace-nowrap rounded bg-amber-500/15 px-1.5 text-[10px] text-amber-300">needs fix</span>}
                    </div>
                    <div className="mt-0.5 flex items-center gap-2 text-xs text-slate-500">
                      <span className="truncate font-mono">{program.slug}</span>
                      <span className="ml-auto shrink-0">{program.segments.length ? `${program.segments.length} segment${program.segments.length > 1 ? 's' : ''}` : 'unassigned'}</span>
                    </div>
                  </button>
                )
              })}
              {shown.length === 0 && <p className="px-3 py-4 text-center text-sm text-slate-500">No programs match.</p>}
            </nav>
            </>
          ) : (
            <div className="-mx-1 max-h-[70vh] space-y-3 overflow-auto">
              {FUNCTION_CATEGORIES.map(([category, label]) => {
                const inCategory = shownFunctions.filter((fn) => fn.category === category)
                if (!inCategory.length) return null
                return (
                  <section key={category}>
                    <h4 className="px-3 pb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</h4>
                    {inCategory.map((fn) => (
                      <div key={fn.name} className="rounded-lg px-3 py-2 hover:bg-slate-800/60">
                        <div className="flex items-baseline gap-2">
                          <span className="text-sm text-slate-200">{humanize(fn.name)}</span>
                          {fn.deprecation && <span className="rounded bg-amber-500/15 px-1.5 text-[10px] text-amber-300">deprecated</span>}
                          <span className="ml-auto shrink-0 text-[11px] text-slate-500">{kindOf(fn)}</span>
                        </div>
                        <div className="font-mono text-xs text-slate-500">{fn.name}()</div>
                        <p className="mt-0.5 text-xs text-slate-400">{fn.description}</p>
                        {fn.deprecation && (
                          <p className="mt-0.5 text-xs text-amber-300">
                            {fn.deprecation.note}
                            {fn.deprecation.replacement && <> · use <span className="font-mono">{fn.deprecation.replacement}()</span></>}
                          </p>
                        )}
                      </div>
                    ))}
                  </section>
                )
              })}
              {shownFunctions.length === 0 && <p className="px-3 py-4 text-center text-sm text-slate-500">No functions match.</p>}
            </div>
          )}
        </aside>

        {/* ------------------------------------------------------------ workspace */}
        <main className="min-w-0 space-y-4">
          {selectedId === null ? (
            <div className="rounded-xl border border-dashed border-slate-800 p-10 text-center text-slate-500">Pick a program, or explain an offer's decision above.</div>
          ) : (
            <>
              <header className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-baseline gap-2">
                    <h3 className="text-lg font-semibold text-slate-50">{selectedId === 'new' ? 'New program' : selected?.name}</h3>
                    {selected && <span className="font-mono text-xs text-slate-500">{selected.slug}</span>}
                    <span className="rounded bg-slate-800 px-1.5 text-xs text-slate-400">v{selected?.languageVersion ?? version}</span>
                    {selected?.needsFix && <span className="rounded bg-amber-500/15 px-1.5 text-xs text-amber-300">needs fix</span>}
                  </div>
                  {selected && (
                    <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-400">
                      <span>
                        Segments:{' '}
                        <span className="text-slate-300">{selected.segments.length ? selected.segments.map((s) => s.name ?? `#${s.id}`).join(', ') : 'none'}</span>
                      </span>
                      {selected.calls.length > 0 && <span>Uses: <span className="font-mono text-slate-300">{selected.calls.join(', ')}</span></span>}
                      {selected.calledBy.length > 0 && <span>Used by: <span className="font-mono text-slate-300">{selected.calledBy.join(', ')}</span></span>}
                    </div>
                  )}
                </div>
                <div className="ml-auto flex items-center gap-1">
                  {selected && (
                    <>
                      <button className={button.ghost} onClick={duplicate} title="Copy this program to experiment without touching its segments">
                        <Copy className="h-4 w-4" /> Duplicate
                      </button>
                      <button className={`${button.ghost} ${confirmDelete ? 'bg-rose-950/60 text-rose-300 hover:bg-rose-900/60 hover:text-rose-100' : ''}`} onClick={remove} onBlur={() => setConfirmDelete(false)}>
                        <Trash2 className="h-4 w-4" /> {confirmDelete ? 'Click to delete' : 'Delete'}
                      </button>
                    </>
                  )}
                  <div className="ml-2 flex rounded-lg border border-slate-700 p-0.5" role="tablist">
                    {(['explain', 'edit'] as const).map((id) => (
                      <button
                        key={id}
                        role="tab"
                        aria-selected={mode === id}
                        disabled={selectedId === 'new' && id === 'explain'}
                        onClick={() => {
                          if (id === mode) return
                          if (id === 'edit') openEditor(selected)
                          else if (leave()) setMode('explain')
                        }}
                        className={`rounded-md px-3 py-1 text-sm capitalize disabled:opacity-40 ${mode === id ? 'bg-purple-600 text-white' : 'text-slate-400 hover:text-slate-100'}`}
                      >
                        {id}
                      </button>
                    ))}
                  </div>
                </div>
              </header>

              {mode === 'explain' && selected && (
                <div className="space-y-4">
                  {trace ? (
                    <>
                      <Verdict trace={trace} />
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          className={button.secondary}
                          onClick={() => {
                            openEditor(selected)
                            setPanel('test')
                          }}
                        >
                          Fix in editor and retest offer {trace.offer.id}
                        </button>
                        <button className={button.ghost} onClick={() => setTrace(null)}>
                          Clear
                        </button>
                      </div>
                    </>
                  ) : (
                    <div className="rounded-xl border border-slate-800 bg-slate-900 p-4">
                      <p className="mb-2 text-sm text-slate-300">See what this program decides for an offer right now.</p>
                      <div className="max-w-md">
                        <OfferForm onSubmit={(offerId) => investigate(offerId, selected.id)} busy={busy} label="Test" initial={testOffer ?? ''} />
                      </div>
                    </div>
                  )}
                  <ProgramOutline ast={selected.ast} run={runOf(trace, selected.slug)} functions={functions} />
                  {callees.map((callee) => (
                    <section key={callee.id} className="space-y-3 border-t border-slate-800 pt-4">
                      <h4 className="text-sm text-slate-300">
                        Then program <span className="font-mono text-purple-200">{callee.slug}</span> ran
                        <span className="text-slate-500"> ({callee.name})</span>
                      </h4>
                      <ProgramOutline ast={callee.ast} run={runOf(trace, callee.slug)} functions={functions} />
                    </section>
                  ))}
                </div>
              )}

              {mode === 'edit' && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-800 bg-slate-900 p-2">
                    <input value={name} onChange={(event) => setName(event.target.value)} placeholder="Program name" className={`${input} w-56`} aria-label="Program name" />
                    {selectedId === 'new' && (
                      <input
                        value={slug}
                        onChange={(event) => setSlug(event.target.value)}
                        placeholder="slug_for_fn_calls"
                        className={`${input} w-48 font-mono ${slug && !isValidName(slug) ? 'border-rose-700' : ''}`}
                        aria-label="Slug"
                        title="Lowercase letters, digits and _; used in fn::slug() and cannot change later"
                      />
                    )}
                    <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs ${status.tone}`}>
                      {status.icon}
                      {status.text}
                    </span>
                    <div className="ml-auto flex items-center gap-1">
                      <button className={button.ghost} onClick={check} disabled={validating}>
                        <ListChecks className="h-4 w-4" /> Check
                      </button>
                      <button className={button.ghost} onClick={discard} disabled={!dirty && selectedId !== 'new'}>
                        Discard
                      </button>
                      <button className={button.primary} onClick={save} disabled={!canSave}>
                        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />} Save
                      </button>
                    </div>
                  </div>

                  <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_22rem]">
                    <div className="h-[70vh] min-h-[28rem] overflow-hidden rounded-xl border border-slate-800">
                      <StrategyProgramEditor ref={editor} program={loaded} functions={functions} onChange={setDraft} marks={marks} highlight={highlight} />
                    </div>

                    <aside className="flex h-[70vh] min-h-[28rem] flex-col overflow-hidden rounded-xl border border-slate-800 bg-slate-900">
                      <div className="flex border-b border-slate-800 px-1" role="tablist">
                        {(
                          [
                            ['problems', 'Problems', <ListChecks key="p" className="h-4 w-4" />, holes.length + diagnostics.length],
                            ['test', 'Test', <FlaskConical key="t" className="h-4 w-4" />, 0],
                            ['text', 'Text', <FileText key="x" className="h-4 w-4" />, 0],
                            ['ast', 'AST', <Braces key="a" className="h-4 w-4" />, 0],
                          ] as const
                        ).map(([id, label, icon, count]) => (
                          <button
                            key={id}
                            role="tab"
                            aria-selected={panel === id}
                            onClick={() => setPanel(id)}
                            className={`flex items-center gap-1.5 border-b-2 px-3 py-2 text-sm ${panel === id ? 'border-purple-500 text-slate-50' : 'border-transparent text-slate-400 hover:text-slate-200'}`}
                          >
                            {icon}
                            {label}
                            {count > 0 && <span className="rounded-full bg-slate-800 px-1.5 text-xs text-slate-300">{count}</span>}
                          </button>
                        ))}
                      </div>

                      <div className="min-h-0 flex-1 overflow-auto p-3">
                        {panel === 'problems' && (
                          <ul className="space-y-1.5">
                            {holes.map((hole, index) => (
                              <li key={`h${index}`}>
                                <button onClick={() => editor.current?.select({ blockId: hole.blockId })} className="flex w-full items-start gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-slate-800">
                                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                                  <span className="text-sm text-slate-200">{holeText(hole)} <span className="text-slate-500">· fill it to check the program</span></span>
                                </button>
                              </li>
                            ))}
                            {diagnostics.map((d, index) => (
                              <li key={`d${index}`}>
                                <button onClick={() => editor.current?.select({ path: d.path })} className="flex w-full items-start gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-slate-800">
                                  {d.severity === 'error' ? <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" /> : <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />}
                                  <span className="min-w-0 text-sm">
                                    <span className="text-slate-100">{d.message}</span> <span className="font-mono text-xs text-slate-500">{d.code}</span>
                                    {d.help.map((help) => (
                                      <span key={help} className="block text-xs text-slate-400">help: {help}</span>
                                    ))}
                                  </span>
                                </button>
                              </li>
                            ))}
                            {!holes.length && !diagnostics.length && (
                              <li className="flex items-center gap-2 px-2 py-6 text-sm text-slate-400">
                                {fresh ? <CheckCircle2 className="h-4 w-4 text-emerald-400" /> : <Loader2 className="h-4 w-4 animate-spin" />}
                                {fresh ? 'No problems found.' : 'Checking…'}
                              </li>
                            )}
                          </ul>
                        )}

                        {panel === 'test' && (
                          <div className="space-y-3">
                            <p className="text-sm text-slate-400">Run this draft on an offer. It reruns after every change; nothing is saved or sent.</p>
                            <OfferForm key={testOffer ?? ''} onSubmit={(offerId) => setTestOffer(offerId)} busy={validating} label="Run" initial={testOffer ?? ''} />
                            {holes.length > 0 && testOffer && <p className="text-sm text-amber-300">Fill the empty sockets to run the test.</p>}
                            {test?.error && <p className="text-sm text-rose-300">{test.error}</p>}
                            {test?.draft && (
                              <>
                                <Verdict trace={test.draft} compact title="Draft decides" />
                                {test.saved && (
                                  <div className={same(test.saved.outcome, test.draft.outcome) ? 'opacity-60' : ''}>
                                    <Verdict trace={test.saved} compact title={same(test.saved.outcome, test.draft.outcome) ? 'Saved program · same result' : 'Saved program decided'} />
                                  </div>
                                )}
                                <p className="text-xs text-slate-500">Glowing blocks: conditions that were true and the result this program returned.</p>
                              </>
                            )}
                          </div>
                        )}

                        {panel === 'text' && (
                          <div className="space-y-2">
                            <div className="flex items-center justify-between">
                              <p className="text-xs text-slate-400">Canonical text, printed by the backend</p>
                              {text && <CopyButton text={text} />}
                            </div>
                            {text ? (
                              <pre className="overflow-auto rounded-lg bg-slate-950 p-3 font-mono text-xs leading-5 text-slate-200">{text}</pre>
                            ) : (
                              <p className="rounded-lg bg-slate-950 p-3 text-sm text-slate-500">{holes.length ? 'Fill the empty sockets first.' : 'No text for this version yet: the fixture backend only prints known programs.'}</p>
                            )}
                          </div>
                        )}

                        {panel === 'ast' && (
                          <div className="space-y-2">
                            <div className="flex items-center justify-between gap-2">
                              <p className="text-xs text-slate-400">AST JSON: paste it to an assistant, paste one back</p>
                              <div className="flex">
                                {draft?.ast && <CopyButton text={JSON.stringify(draft.ast, null, 2)} />}
                                <button className={button.ghost} onClick={() => setPaste(paste === null ? '' : null)}>
                                  {paste === null ? 'Paste' : 'Cancel'}
                                </button>
                              </div>
                            </div>
                            {paste !== null ? (
                              <div className="space-y-2">
                                <textarea
                                  value={paste}
                                  onChange={(event) => setPaste(event.target.value)}
                                  placeholder='{ "type": "program", ... }'
                                  className={`${input} h-64 w-full font-mono text-xs`}
                                  autoFocus
                                />
                                <button className={button.primary} onClick={applyPaste} disabled={!paste.trim()}>
                                  Load into blocks
                                </button>
                              </div>
                            ) : (
                              <pre className="overflow-auto rounded-lg bg-slate-950 p-3 font-mono text-xs leading-5 text-slate-300">{JSON.stringify(draft?.ast, null, 2)}</pre>
                            )}
                          </div>
                        )}
                      </div>
                    </aside>
                  </div>
                </div>
              )}
            </>
          )}
        </main>
      </div>
    </div>
  )
}
