import React, { useEffect, useState } from 'react'
import { AlertTriangle, Check, CircleDollarSign, Copy, FlaskConical, Loader2, OctagonX, Search, XCircle } from 'lucide-react'
import { ApiError } from '../api/client'
import { PAID_CHANGES_SLUG, programsApi, type ConfigParameter, type GraphOffer, type OfferSegment } from '../api/strategyPrograms'
import { offerSegmentState } from '../strategyLanguage/programs'
import { errorMessage } from '../utils/drift'
import { programErrorText } from '../utils/pricing'
import { PAID_LIMIT, paidChangesState } from '../utils/pricingSettings'
import { href } from '../router'
import { Button } from './ui/button'
import { Input } from './ui/input'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from './ui/command'
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from './ui/dialog'

const offerLine = (offer: GraphOffer) =>
  [offer.enebaProducts?.name ?? `Offer ${offer.id}`, offer.enebaSellers?.name, offer.price === null ? null : `€${offer.price.toFixed(2)}`].filter(Boolean).join(' · ')

/** Picks a Graph offer (evaluations price Graph offers, not clustering's parser offers) from Graph v1 by product name or id; the button runs.
 * With `program`, a line under it says whether the engine runs that program for the picked offer. */
export const OfferTestForm: React.FC<{ onSubmit: (offer: number) => void; busy: boolean; label: string; initial?: number | null; program?: SegmentLineProgram | null }> = ({
  onSubmit,
  busy,
  label,
  initial = null,
  program = null,
}) => {
  const [offer, setOffer] = useState<number | null>(initial)
  const [picked, setPicked] = useState<GraphOffer | null>(null)
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [items, setItems] = useState<GraphOffer[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (offer === null || picked?.id === offer) return
    const controller = new AbortController()
    programsApi.offer(offer, controller.signal).then(setPicked, () => undefined)
    return () => controller.abort()
  }, [offer, picked])

  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      setLoading(true)
      setError(null)
      programsApi
        .offers(query, controller.signal)
        .then(setItems)
        .catch((caught) => {
          if (controller.signal.aborted) return
          setItems([])
          setError(`Graph v1 offers could not be loaded: ${caught instanceof Error ? caught.message : 'unknown error'}`)
        })
        .finally(() => !controller.signal.aborted && setLoading(false))
    }, query.trim() ? 250 : 0)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [open, query])

  const typedId = /^\d+$/.test(query.trim()) ? Number(query.trim()) : null
  const choose = (next: GraphOffer | number) => {
    const id = typeof next === 'number' ? next : next.id
    setPicked(typeof next === 'number' ? null : next)
    setOffer(id)
    setOpen(false)
    setQuery('')
  }
  const productId = picked?.id === offer ? picked.enebaProducts?.uuid : undefined

  return (
    <div className="flex flex-col gap-2">
    <div className="flex gap-2">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button type="button" variant="outline" role="combobox" aria-expanded={open} aria-label="Offer" className="h-8 min-w-0 flex-1 justify-start gap-2 px-2.5 text-xs font-normal">
            <Search className="size-4 shrink-0 text-muted-foreground" />
            {offer === null ? (
              <span className="truncate text-muted-foreground">Search product or offer ID…</span>
            ) : (
              <>
                <span className="truncate text-foreground">{picked?.id === offer ? offerLine(picked) : `Offer ${offer}`}</span>
                <span className="ml-auto shrink-0 font-mono text-[11px] text-muted-foreground">#{offer}</span>
              </>
            )}
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-(--radix-popover-trigger-width) min-w-80 p-0">
          <Command shouldFilter={false}>
            <CommandInput value={query} onValueChange={setQuery} placeholder="Product name or offer ID (e.g. 276)" className="text-xs" />
            <CommandList>
              {typedId !== null && !items.some((item) => item.id === typedId) && (
                <CommandItem value={`id-${typedId}`} onSelect={() => choose(typedId)} className="text-xs">
                  Use offer <span className="font-mono">#{typedId}</span>
                </CommandItem>
              )}
              {loading && (
                <div className="flex items-center justify-center gap-2 py-4 text-xs text-muted-foreground">
                  <Loader2 className="size-3.5 animate-spin" /> Searching offers…
                </div>
              )}
              {!loading && error && <div className="p-3 text-xs text-destructive">{error}</div>}
              {!loading && !error && items.length === 0 && typedId === null && (
                <CommandEmpty className="py-4 text-center text-xs text-muted-foreground">{query.trim() ? `No offers match “${query.trim()}”.` : 'No offers found.'}</CommandEmpty>
              )}
              {!loading && items.length > 0 && (
                <CommandGroup>
                  {items.map((item) => (
                    <CommandItem key={item.id} value={String(item.id)} onSelect={() => choose(item)} className="gap-2 text-xs">
                      <span className="min-w-0 flex-1 truncate">{offerLine(item)}</span>
                      <span className="shrink-0 font-mono text-[11px] text-muted-foreground">#{item.id}</span>
                    </CommandItem>
                  ))}
                </CommandGroup>
              )}
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
      <Button type="button" size="sm" disabled={busy || offer === null} onClick={() => offer !== null && onSubmit(offer)} className="h-8 px-3 text-xs font-semibold">
        {busy ? <Loader2 className="size-4 animate-spin" /> : <FlaskConical className="size-4" />}
        <span>{label}</span>
      </Button>
    </div>
    {program && offer !== null && productId && <OfferSegmentLine key={`${productId}-${offer}`} productId={productId} offer={offer} program={program} />}
    </div>
  )
}

/** Whether the engine runs `program` for the offer: neutral when it does, a warning when the result is only a test. */
type SegmentLineProgram = { id: number; name: string; callers?: { slug: string }[] }

export const OfferSegmentLine: React.FC<{ productId: string; offer: number; program: SegmentLineProgram }> = ({ productId, offer, program }) => {
  const [rows, setRows] = useState<OfferSegment[] | string | undefined>()

  useEffect(() => {
    const controller = new AbortController()
    programsApi.offerSegments(productId, undefined, controller.signal).then(setRows, (caught) => !controller.signal.aborted && setRows(errorMessage(caught)))
    return () => controller.abort()
  }, [productId])

  if (rows === undefined) return <p className="text-xs text-muted-foreground">Checking the offer's segment…</p>
  if (typeof rows === 'string') return <p className="text-xs text-muted-foreground">Segment unknown: {rows}</p>

  const state = offerSegmentState(rows, offer, program.id, program.callers?.map((caller) => caller.slug))
  if (state.kind === 'in' || state.kind === 'called') {
    return (
      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Check className="size-3.5 shrink-0" />
        <span>
          In segment <span className="font-medium text-foreground">{state.row.segment.name}</span>
          {state.kind === 'called' ? (
            <>
              , whose program <span className="font-medium text-foreground">{state.row.strategyProgram!.name}</span> calls this one.
            </>
          ) : state.row.programSource === 'Default' ? (
            ', which runs this program by default (none pinned).'
          ) : (
            ', which runs this program.'
          )}
        </span>
      </p>
    )
  }
  return (
    <div role="status" className="flex items-start gap-1.5 text-xs text-amber-800 dark:text-amber-300">
      <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warning" />
      <p>
        {state.kind === 'unassigned' ? (
          <>
            <span className="font-semibold">Not in the live grouping:</span> the engine does not segment this offer, so it runs no program.
          </>
        ) : (
          <>
            <span className="font-semibold">Outside this program:</span> the offer is in segment <span className="font-medium">{state.row.segment.name}</span>,{' '}
            {state.row.strategyProgram ? (
              <>
                which runs <span className="font-medium">{state.row.strategyProgram.name}</span> ({state.row.programSource === 'Pinned' ? 'pinned' : 'default'}).
              </>
            ) : (
              'which no program decides.'
            )}
          </>
        )}{' '}
        The result shows what {program.name} would decide; the engine won't run it.
      </p>
    </div>
  )
}

export const CopyButton: React.FC<{ text: string }> = ({ text }) => {
  const [copied, setCopied] = useState(false)
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="h-7 px-2.5 text-xs font-medium text-muted-foreground"
      onClick={() =>
        navigator.clipboard.writeText(text).then(() => {
          setCopied(true)
          setTimeout(() => setCopied(false), 1500)
        })
      }
    >
      {copied ? <Check className="size-4 text-success" /> : <Copy className="size-4" />}
      {copied ? 'Copied' : 'Copy'}
    </Button>
  )
}

export const PricingBanner: React.FC<{ text: string; onClose?: () => void }> = ({ text, onClose }) => (
  <div className="flex items-start gap-2 rounded-xl border border-rose-500/35 bg-rose-500/10 dark:bg-rose-950/35 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-200">
    <XCircle className="mt-0.5 size-4 shrink-0 text-destructive" />
    <span className="flex-1">{text}</span>
    {onClose && (
      <button onClick={onClose} className="text-rose-700 hover:text-foreground dark:text-rose-200 dark:hover:text-white" aria-label="Dismiss">
        ×
      </button>
    )}
  </div>
)

/** Confirmation for a risky action: names the consequence, keeps the server's refusal (409, 422) inside the dialog. */
export const ActionDialog: React.FC<{
  open: boolean
  title: string
  description: React.ReactNode
  confirm: string
  destructive?: boolean
  busy: boolean
  error: string | null
  disabled?: boolean
  onConfirm: () => void
  onClose: () => void
  children?: React.ReactNode
}> = ({ open, title, description, confirm, destructive, busy, error, disabled, onConfirm, onClose, children }) => (
  <Dialog open={open} onOpenChange={(next) => !next && !busy && onClose()}>
    <DialogContent className="sm:max-w-md">
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault()
          onConfirm()
        }}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {children}
        {error && <PricingBanner text={error} />}
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" variant={destructive ? 'destructive' : 'default'} disabled={busy || disabled}>
            {busy && <Loader2 className="size-4 animate-spin" />}
            {confirm}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
)

/** The engine's emergency stop for paid price changes: normal state neutral, stopped state destructive, one confirmed action each way. */
export const PaidChangesStrip: React.FC = () => {
  const [parameter, setParameter] = useState<ConfigParameter | null | undefined>()
  const [limit, setLimit] = useState<number | null>(null)
  const [open, setOpen] = useState(false)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    programsApi
      .config(PAID_CHANGES_SLUG)
      .then(setParameter)
      .catch(() => setParameter(null))
    programsApi
      .config(PAID_LIMIT)
      .then((row) => setLimit(row ? Number(row.value) : null))
      .catch(() => setLimit(null))
  }, [])

  if (!parameter) return null
  const on = parameter.value === true
  const apply = async () => {
    setBusy(true)
    try {
      setParameter(await programsApi.setConfig(parameter.id, !on, note.trim() || null))
      setOpen(false)
      setNote('')
    } catch (caught) {
      setError(caught instanceof ApiError && caught.status === 403 ? "You can't change this: it needs the Config:manage permission." : programErrorText(caught))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div
      className={`flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border px-4 py-2.5 text-xs ${
        on ? 'border-border bg-card/60 text-muted-foreground' : 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-200'
      }`}
    >
      {on ? <CircleDollarSign className="size-4 shrink-0" /> : <OctagonX className="size-4 shrink-0" />}
      <span className="flex-1 min-w-48">
        {on && limit !== null ? (
          <>
            {paidChangesState(true, limit).text}{' '}
            <a href={href(['pricing'], { tab: 'settings' })} className="font-medium text-foreground underline-offset-2 hover:underline">
              Daily limit
            </a>
          </>
        ) : on ? (
          <>
            Paid price changes: <span className="font-medium text-foreground">on</span>. Programs that allow them may change offers without free changes left.
          </>
        ) : (
          <>
            <span className="font-semibold">Paid changes stopped.</span> Every offer without free price changes stays at its price.
            {parameter.note && <span> Note: {parameter.note}</span>}
          </>
        )}
      </span>
      <Button type="button" size="sm" variant={on ? 'destructive' : 'default'} onClick={() => setOpen(true)} className="h-7 px-3 text-xs font-semibold">
        {on ? 'Stop paid changes' : 'Resume paid changes'}
      </Button>
      <ActionDialog
        open={open}
        title={on ? 'Stop paid price changes?' : 'Resume paid price changes?'}
        description={
          on
            ? 'Every offer without free price changes stays at its price until you turn it back on. Programs keep deciding offers that still have free changes.'
            : 'Programs that allow paid changes may change offers without free changes left again.'
        }
        confirm={on ? 'Stop paid changes' : 'Resume'}
        destructive={on}
        busy={busy}
        error={error}
        onConfirm={apply}
        onClose={() => {
          setOpen(false)
          setError(null)
        }}
      >
        <Input value={note} onChange={(event) => setNote(event.target.value)} placeholder="Note for the team (optional)" aria-label="Note" maxLength={255} />
      </ActionDialog>
    </div>
  )
}
