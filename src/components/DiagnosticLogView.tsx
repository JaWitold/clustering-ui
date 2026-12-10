import React, { useEffect, useState } from 'react'
import { AlertTriangle, XCircle } from 'lucide-react'
import { programsApi, type DiagnosticFilter, type DiagnosticLogEntry, type Page, type ProgramCard } from '../api/strategyPrograms'
import { href, navigate, useRoute } from '../router'
import type { DiagnosticCategory } from '../strategyLanguage/programs'
import { programErrorText } from '../utils/pricing'
import { PricingBanner } from './pricingShared'
import { EmptyRow, IsoDateInput, SelectField, TableCard, Toolbar } from './ui'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from './ui/dialog'
import { Input } from './ui/input'
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from './ui/table'

const PAGE_SIZE = 20
const CATEGORIES: DiagnosticCategory[] = ['Lexical', 'Syntax', 'Type', 'Reference', 'Constant', 'Limit', 'Dependency', 'Ast', 'Flow', 'Deprecation']
const FIELDS = ['program', 'severity', 'category', 'code', 'createdAtFrom', 'createdAtTo', 'search'] as const

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' })

const Severity: React.FC<{ entry: DiagnosticLogEntry }> = ({ entry }) =>
  entry.severity === 'Error' ? <XCircle className="size-4 shrink-0 text-destructive" aria-label="error" /> : <AlertTriangle className="size-4 shrink-0 text-warning" aria-label="warning" />

/** Diagnostics recorded by Check, Save and Copy: who hit which problem in which program, filters in the URL. */
export const DiagnosticLogView: React.FC = () => {
  const { query } = useRoute()
  const filter: DiagnosticFilter = {
    program: query.program && /^\d+$/.test(query.program) ? Number(query.program) : undefined,
    severity: query.severity,
    category: query.category,
    code: query.code,
    createdAtFrom: query.createdAtFrom,
    createdAtTo: query.createdAtTo,
    search: query.search,
  }
  const page = query.page && /^\d+$/.test(query.page) ? Number(query.page) : 0
  const filterKey = JSON.stringify([filter, page])
  const [result, setResult] = useState<Page<DiagnosticLogEntry> | null>(null)
  const [programs, setPrograms] = useState<ProgramCard[]>([])
  const [search, setSearch] = useState(query.search ?? '')
  const [code, setCode] = useState(query.code ?? '')
  const [loading, setLoading] = useState(true)
  const [reload, setReload] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [selected, setSelected] = useState<DiagnosticLogEntry | null>(null)

  const setQuery = (next: Partial<Record<(typeof FIELDS)[number] | 'page', string | number | undefined>>) =>
    navigate(href(['pricing'], { tab: 'log', ...Object.fromEntries(FIELDS.map((field) => [field, query[field]])), ...next }), true)

  useEffect(() => {
    programsApi.list().then(setPrograms).catch(console.error)
  }, [])

  useEffect(() => {
    let stale = false
    const [current, currentPage] = JSON.parse(filterKey) as [DiagnosticFilter, number]
    Promise.resolve()
      .then(() => {
        if (stale) return null
        setLoading(true)
        setError(null)
        return programsApi.diagnostics(current, currentPage, PAGE_SIZE)
      })
      .then((loaded) => !stale && loaded && setResult(loaded))
      .catch((caught) => !stale && setError(`Diagnostics could not be loaded: ${programErrorText(caught)}`))
      .finally(() => !stale && setLoading(false))
    return () => {
      stale = true
    }
  }, [filterKey, reload])

  const filtered = FIELDS.some((field) => query[field])

  return (
    <div className="flex flex-col gap-4">
      <Toolbar
        search={search}
        placeholder="Search message or program…"
        onSearch={setSearch}
        onSubmit={() => setQuery({ search: search.trim(), page: undefined })}
        loading={loading}
        onRefresh={() => setReload((n) => n + 1)}
      >
        <SelectField
          value={query.program ?? ''}
          ariaLabel="Program"
          onChange={(value) => setQuery({ program: value, page: undefined })}
          options={[{ value: '', label: 'All programs' }, ...programs.map((program) => ({ value: String(program.id), label: `${program.name} · v${program.languageVersion}` }))]}
        />
        <SelectField
          value={query.severity ?? ''}
          ariaLabel="Severity"
          onChange={(value) => setQuery({ severity: value, page: undefined })}
          options={[
            { value: '', label: 'Any severity' },
            { value: 'Error', label: 'Errors' },
            { value: 'Warning', label: 'Warnings' },
          ]}
        />
        <SelectField
          value={query.category ?? ''}
          ariaLabel="Category"
          onChange={(value) => setQuery({ category: value, page: undefined })}
          options={[{ value: '', label: 'Any category' }, ...CATEGORIES.map((category) => ({ value: category, label: category }))]}
        />
        <form
          onSubmit={(event) => {
            event.preventDefault()
            setQuery({ code: code.trim(), page: undefined })
          }}
        >
          <Input value={code} onChange={(event) => setCode(event.target.value)} placeholder="Code, e.g. UnknownProgram" aria-label="Code" className="h-8 w-52 font-mono text-xs" />
        </form>
        <IsoDateInput value={query.createdAtFrom ?? ''} onChange={(value) => setQuery({ createdAtFrom: value, page: undefined })} max={query.createdAtTo || undefined} placeholder="From" ariaLabel="From" className="w-36" />
        <IsoDateInput value={query.createdAtTo ?? ''} onChange={(value) => setQuery({ createdAtTo: value, page: undefined })} min={query.createdAtFrom || undefined} placeholder="To" ariaLabel="To" className="w-36" />
      </Toolbar>

      {error && <PricingBanner text={error} />}

      <TableCard
        page={page}
        totalPages={result?.pageCount}
        totalCount={result?.totalCount}
        pageSize={PAGE_SIZE}
        loading={loading}
        onPage={(next) => setQuery({ page: next || undefined })}
        cards={result?.rows.map((entry) => (
          <button key={entry.id} type="button" onClick={() => setSelected(entry)} className="flex w-full items-start gap-2 p-3.5 text-left text-xs hover:bg-muted/50">
            <Severity entry={entry} />
            <span className="min-w-0 flex-1">
              <span className="block text-foreground">{entry.message}</span>
              <span className="text-[11px] text-muted-foreground">
                <span className="font-mono">{entry.code}</span> · {entry.program?.name ?? 'unsaved text'} · {when(entry.createdAt)}
              </span>
            </span>
          </button>
        ))}
      >
        <TableHeader>
          <TableRow>
            <TableHead className="py-3 pl-4 pr-3">When</TableHead>
            <TableHead className="px-3 py-3">Program</TableHead>
            <TableHead className="px-3 py-3">Code</TableHead>
            <TableHead className="px-3 py-3">Message</TableHead>
            <TableHead className="py-3 pl-3 pr-4">User</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {result?.rows.length === 0 && (
            <EmptyRow columns={5}>
              {filtered ? (
                <>
                  No diagnostics match.{' '}
                  <button type="button" className="text-primary hover:underline" onClick={() => navigate(href(['pricing'], { tab: 'log' }), true)}>
                    Reset filters
                  </button>
                </>
              ) : (
                'No diagnostics recorded.'
              )}
            </EmptyRow>
          )}
          {result?.rows.map((entry) => (
            <TableRow key={entry.id} onClick={() => setSelected(entry)} className="cursor-pointer">
              <TableCell className="py-2.5 pl-4 pr-3 whitespace-nowrap text-muted-foreground">{when(entry.createdAt)}</TableCell>
              <TableCell className="px-3 py-2.5">{entry.program ? <a href={href(['pricing', entry.program.id])} onClick={(event) => event.stopPropagation()} className="text-foreground hover:underline">{entry.program.name}</a> : <span className="text-muted-foreground">unsaved text</span>}</TableCell>
              <TableCell className="px-3 py-2.5">
                <span className="inline-flex items-center gap-1.5 font-mono">
                  <Severity entry={entry} />
                  {entry.code}
                </span>
              </TableCell>
              <TableCell className="px-3 py-2.5 max-w-[28rem] truncate" title={entry.message}>
                {entry.message}
                {entry.total > 1 && <span className="text-muted-foreground"> · 1 of {entry.total}</span>}
              </TableCell>
              <TableCell className="py-2.5 pl-3 pr-4 text-muted-foreground">{entry.user?.email ?? '—'}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </TableCard>

      <Dialog open={selected !== null} onOpenChange={(open) => !open && setSelected(null)}>
        {selected && (
          <DialogContent className="sm:max-w-lg">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <Severity entry={selected} />
                <span className="font-mono">{selected.code}</span>
                <span className="text-sm font-normal text-muted-foreground">{selected.category}</span>
              </DialogTitle>
              <DialogDescription className="text-foreground">{selected.message}</DialogDescription>
            </DialogHeader>
            <dl className="grid grid-cols-[8rem_1fr] gap-x-3 gap-y-1.5 text-xs">
              <dt className="text-muted-foreground">Program</dt>
              <dd>{selected.program ? <a href={href(['pricing', selected.program.id])} className="text-primary hover:underline">{selected.program.name} ({selected.program.slug})</a> : 'unsaved text'}</dd>
              <dt className="text-muted-foreground">Where</dt>
              <dd>{selected.line !== null ? `line ${selected.line}, column ${selected.column}` : 'no position'}{selected.path && <span className="font-mono text-muted-foreground"> · {selected.path}</span>}</dd>
              <dt className="text-muted-foreground">Event</dt>
              <dd>{selected.event} · {when(selected.createdAt)} · {selected.user?.email ?? 'unknown user'}</dd>
              <dt className="text-muted-foreground">Problems in run</dt>
              <dd>{selected.total}</dd>
              <dt className="text-muted-foreground">Source</dt>
              <dd className="font-mono break-all text-muted-foreground">{selected.sourceLength} chars · {selected.sourceHash.slice(0, 16)}…</dd>
            </dl>
          </DialogContent>
        )}
      </Dialog>
    </div>
  )
}
