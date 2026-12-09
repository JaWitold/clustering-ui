import React, { useEffect, useState } from 'react'
import { ArrowLeft, Copy, MoreHorizontal, Pencil, RefreshCw, Trash2 } from 'lucide-react'
import type { AuctionSegment } from '../types/clustering'
import { api } from '../api/client'
import { programsApi, type ProgramCard, type ProgramEvaluation, type StrategyProgram } from '../api/strategyPrograms'
import type { Program } from '../strategyLanguage/ast'
import { isValidName } from '../strategyLanguage/blocks'
import type { SystemFunction } from '../strategyLanguage/catalog'
import { runOf } from '../strategyLanguage/programs'
import { href, navigate, useRoute } from '../router'
import { ProgramOutline, Verdict } from './ProgramOutline'
import { programAst, programErrorText } from '../utils/pricing'
import { ActionDialog, OfferTestForm, PricingBanner } from './pricingShared'
import { Badge, Button, PageHeader, SegmentChip } from './ui'
import { Button as ShadcnButton } from './ui/button'
import { Input } from './ui/input'
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuTrigger } from './ui/dropdown-menu'

type Loaded = { program: StrategyProgram; ast: Program | null }
type Callee = { card: { id: number; slug: string; name: string }; ast: Program | null }

const ProgramLinks: React.FC<{ label: string; programs: ProgramCard[] }> = ({ label, programs }) =>
  programs.length > 0 && (
    <div className="flex items-start gap-2">
      <span className="shrink-0 py-0.5">{label}</span>
      <div className="flex flex-wrap items-center gap-1.5 min-w-0">
        {programs.map((target) => (
          <a key={target.id} href={href(['pricing', target.id])} className="rounded-md border border-border bg-card px-2 py-0.5 font-mono text-foreground hover:bg-muted/60 transition-colors">
            {target.slug}
          </a>
        ))}
      </div>
    </div>
  )

/** Program detail: flags, segments, callers/callees, readable rules and the taken path for a Graph offer (`?offer=`). */
export const ProgramPage: React.FC<{ programId: number }> = ({ programId }) => {
  const { query } = useRoute()
  const offer = query.offer && /^\d+$/.test(query.offer) ? Number(query.offer) : null

  const [loaded, setLoaded] = useState<Loaded | null | undefined>()
  const [functions, setFunctions] = useState<SystemFunction[]>([])
  const [segments, setSegments] = useState<AuctionSegment[]>([])
  const [evaluation, setEvaluation] = useState<ProgramEvaluation | null>(null)
  const [callees, setCallees] = useState<Callee[]>([])
  const [evaluating, setEvaluating] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [dialog, setDialog] = useState<'copy' | 'delete' | null>(null)
  const [dialogError, setDialogError] = useState<string | null>(null)
  const [copy, setCopy] = useState({ slug: '', name: '' })
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let stale = false
    api.listAllSegments().then((list) => !stale && setSegments(list)).catch(console.error)
    programsApi
      .get(programId)
      .then(async (program) => {
        const [ast, fns] = await Promise.all([programAst(program), programsApi.systemFunctions(program.languageVersion)])
        if (stale) return
        setLoaded({ program, ast })
        setFunctions(fns)
      })
      .catch((caught) => {
        if (stale) return
        setLoaded(null)
        setError(programErrorText(caught))
      })
    return () => {
      stale = true
    }
  }, [programId])

  const program = loaded?.program
  useEffect(() => {
    if (offer === null || !program) {
      Promise.resolve().then(() => {
        setEvaluation(null)
        setCallees([])
      })
      return
    }
    let stale = false
    Promise.resolve()
      .then(() => {
        if (stale) return null
        setEvaluating(true)
        setError(null)
        return programsApi.evaluate(program.id, offer)
      })
      .then(async (result) => {
        if (stale || !result) return
        setEvaluation(result)
        const ran = result.trace?.programs.slice(1).map((entry) => entry.program) ?? []
        const details = await Promise.all(ran.map((entry) => (entry.id === null ? null : programsApi.get(entry.id))))
        const ranDetails = await Promise.all(details.filter((detail): detail is StrategyProgram => detail !== null).map(async (detail) => ({ card: detail, ast: await programAst(detail) })))
        if (!stale) setCallees(ranDetails)
      })
      .catch((caught) => {
        if (stale) return
        setEvaluation(null)
        setError(programErrorText(caught))
      })
      .finally(() => !stale && setEvaluating(false))
    return () => {
      stale = true
    }
  }, [offer, program])

  const closeDialog = () => {
    setDialog(null)
    setDialogError(null)
  }

  const duplicate = async () => {
    if (!program) return
    setBusy(true)
    try {
      const created = await programsApi.copy(program.id, { slug: copy.slug.trim(), name: copy.name.trim() })
      navigate(href(['pricing', created.id, 'edit']))
    } catch (caught) {
      setDialogError(programErrorText(caught))
    } finally {
      setBusy(false)
    }
  }

  const remove = async () => {
    if (!program) return
    setBusy(true)
    try {
      await programsApi.remove(program.id)
      navigate(href(['pricing']))
    } catch (caught) {
      setDialogError(programErrorText(caught))
    } finally {
      setBusy(false)
    }
  }

  if (loaded === undefined) {
    return (
      <div className="flex items-center justify-center gap-2 py-24 text-sm text-muted-foreground">
        <RefreshCw className="size-4 animate-spin" />
        <span>Loading program…</span>
      </div>
    )
  }

  if (loaded === null || !program) {
    return (
      <div className="py-24 text-center flex flex-col items-center gap-3">
        <h1 className="text-lg font-semibold text-foreground">Program #{programId} could not be loaded</h1>
        {error && <div className="max-w-md"><PricingBanner text={error} /></div>}
        <a href={href(['pricing'])} className="text-sm text-primary hover:underline inline-flex items-center gap-1">
          <ArrowLeft className="size-3.5" /> Back to Pricing
        </a>
      </div>
    )
  }

  const pinned = program.segmentStrategies.map((mapping) => mapping.segment)
  const blockers = [
    pinned.length > 0 && `pinned to ${pinned.length} segment${pinned.length > 1 ? 's' : ''}`,
    program.callers.length > 0 && `called by ${program.callers.map((caller) => caller.slug).join(', ')}`,
  ].filter(Boolean)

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
            {program.fixRequired && <Badge variant="destructive">Needs fix</Badge>}
            {program.paidChangesAllowed && <Badge variant="warning">Paid changes</Badge>}
          </>
        }
        subtitle={program.description ?? undefined}
        meta={
          <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-x-5 gap-y-2 text-xs text-muted-foreground">
            <div className="flex items-start gap-2">
              <span className="shrink-0 py-0.5">Used by segments:</span>
              {pinned.length > 0 ? (
                <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                  {pinned.map((segment) => (
                    <a key={segment.id} href={href(['segments', segment.id])} className="rounded-md border border-border bg-card px-2 py-0.5 hover:bg-muted/60">
                      <SegmentChip id={segment.id} segments={segments.length ? segments : (pinned as AuctionSegment[])} />
                    </a>
                  ))}
                </div>
              ) : (
                <span className="py-0.5">none</span>
              )}
            </div>
            <ProgramLinks label="Calls:" programs={program.callees} />
            <ProgramLinks label="Called by:" programs={program.callers} />
            {program.duplicatedFrom && <ProgramLinks label="Copy of:" programs={[program.duplicatedFrom]} />}
          </div>
        }
        actions={
          <>
            <Button href={href(['pricing', program.id, 'edit'], { offer: offer ?? undefined })} variant="default">
              <Pencil className="size-3.5" />
              <span>Edit</span>
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <ShadcnButton variant="outline" aria-label="More actions" className="h-auto px-3.5 py-2 text-xs font-semibold rounded-lg">
                  <MoreHorizontal className="size-4" />
                  <span>More</span>
                </ShadcnButton>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-44">
                <DropdownMenuGroup>
                  <DropdownMenuItem
                    onSelect={() => {
                      setCopy({ slug: `${program.slug}_copy`.slice(0, 64), name: `${program.name} (copy)` })
                      setDialog('copy')
                    }}
                    className="text-xs gap-2 py-2"
                  >
                    <Copy className="size-3.5 text-muted-foreground" />
                    <span>Duplicate</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem variant="destructive" onSelect={() => setDialog('delete')} className="text-xs gap-2 py-2">
                    <Trash2 className="size-3.5" />
                    <span>Delete</span>
                  </DropdownMenuItem>
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        }
      />

      <ActionDialog
        open={dialog === 'copy'}
        title={`Duplicate "${program.name}"`}
        description="The copy starts unpinned; you edit it next. The slug is how other programs call it and cannot change later."
        confirm="Duplicate"
        busy={busy}
        error={dialogError}
        disabled={!copy.name.trim() || !isValidName(copy.slug.trim())}
        onConfirm={duplicate}
        onClose={closeDialog}
      >
        <div className="flex flex-col gap-2">
          <Input value={copy.name} onChange={(event) => setCopy({ ...copy, name: event.target.value })} placeholder="Name" aria-label="Name" />
          <Input
            value={copy.slug}
            onChange={(event) => setCopy({ ...copy, slug: event.target.value })}
            placeholder="slug"
            aria-label="Slug"
            aria-invalid={copy.slug && !isValidName(copy.slug.trim()) ? true : undefined}
            className="font-mono"
          />
        </div>
      </ActionDialog>

      <ActionDialog
        open={dialog === 'delete'}
        title={`Delete "${program.name}"?`}
        description={blockers.length ? `It cannot be deleted while it is ${blockers.join(' and ')}.` : 'The program and its text are removed for good. Diagnostics recorded for it stay in the log.'}
        confirm="Delete"
        destructive
        busy={busy}
        error={dialogError}
        disabled={blockers.length > 0}
        onConfirm={remove}
        onClose={closeDialog}
      />

      {error && <PricingBanner text={error} onClose={() => setError(null)} />}
      {!loaded.ast && <PricingBanner text="The saved text no longer parses in its language version, so its rules cannot be shown. Open the editor to fix it." />}

      <div className="rounded-xl border border-border bg-card/70 p-4 flex flex-col gap-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <p className="text-xs text-muted-foreground">See what this program decides for an offer right now and highlight the rules it takes. Nothing is saved or sent.</p>
          {evaluation && (
            <Button variant="ghost" onClick={() => navigate(href(['pricing', program.id]), true)}>
              Clear trace
            </Button>
          )}
        </div>
        <div className="max-w-md">
          <OfferTestForm key={offer ?? ''} initial={offer} busy={evaluating} label="Run test" program={program} onSubmit={(id) => navigate(href(['pricing', program.id], { offer: id }), true)} />
        </div>
        {evaluation && <Verdict evaluation={evaluation} />}
      </div>

      {loaded.ast && <ProgramOutline ast={loaded.ast} run={runOf(evaluation?.trace, program.slug)} functions={functions} />}

      {callees.map((callee) => (
        <section key={callee.card.id} className="flex flex-col gap-3 border-t border-border pt-4">
          <h2 className="text-sm text-muted-foreground">
            Then program{' '}
            <a href={href(['pricing', callee.card.id], { offer: offer ?? undefined })} className="font-mono text-primary hover:underline">
              {callee.card.slug}
            </a>{' '}
            ran <span>({callee.card.name})</span>
          </h2>
          {callee.ast && <ProgramOutline ast={callee.ast} run={runOf(evaluation?.trace, callee.card.slug)} functions={functions} />}
        </section>
      ))}
    </div>
  )
}
