import React, { useState } from 'react'
import { ArrowRight, Check, Loader2, X } from 'lucide-react'
import { CUT_STRATEGY_NAMES, HIKE_STRATEGY_NAMES, type AuctionSegment, type SegmentStrategy } from '../types/clustering'
import { api } from '../api/client'
import { programsApi, type ProgramCard } from '../api/strategyPrograms'
import { href } from '../router'
import { errorMessage } from '../utils/drift'
import { formatStrategyPair } from '../utils/featureFormat'
import { Badge, Button, ErrorBox, SelectField } from './ui'
import { Checkbox } from './ui/checkbox'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle } from './ui/dialog'
import { Input } from './ui/input'

interface SegmentPricingProps {
  segment: AuctionSegment
  strategy: SegmentStrategy | null
  /** `null` when the backend does not expose strategy programs yet. */
  programs: ProgramCard[] | null
  currentVersion: number | null
  onChanged: () => Promise<void>
}

interface StrategyForm {
  cutStrategy: string
  hikeStrategy: string
  lastFreeChangeCutStrategy: string
  lastFreeChangeHikeStrategy: string
  enabled: boolean
  note?: string
}

const segmentLabel = (segment: AuctionSegment) => segment.name || `Segment #${segment.id}`

/** Segment pricing card: assigned strategy program, else cut/hike fallback mapping, else Global default. */
export const SegmentPricing: React.FC<SegmentPricingProps> = ({ segment, strategy, programs, currentVersion, onChanged }) => {
  const pinned = strategy?.strategyProgram ?? null
  const assigned = pinned && { ...pinned, fixRequired: programs?.find((p) => p.id === pinned.id)?.fixRequired ?? false }

  const [pickingProgram, setPickingProgram] = useState(false)
  const [selectedProgramId, setSelectedProgramId] = useState<string>('')
  const [editingStrategy, setEditingStrategy] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const openProgramPicker = () => {
    setError(null)
    setNotice(null)
    setSelectedProgramId(assigned ? String(assigned.id) : '')
    setPickingProgram(true)
  }

  const saveProgram = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const nextId = selectedProgramId === '' ? null : Number(selectedProgramId)
      await programsApi.pin(strategy!.id, nextId)
      await onChanged()
      setPickingProgram(false)
      setNotice(nextId === null ? 'Program unpinned. The cut/hike mapping applies.' : 'Program pinned: it decides this segment from now on.')
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const saveStrategy = async (form: StrategyForm) => {
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      if (strategy) {
        await api.updateSegmentStrategy(strategy.id, { ...form, strategyProgram: strategy.strategyProgram?.id })
      } else {
        await api.createSegmentStrategy({ ...form, segment: segment.id })
      }
      await onChanged()
      setEditingStrategy(false)
      setNotice('Cut/hike rules saved.')
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const removeStrategy = async () => {
    if (!strategy) return
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      await api.deleteSegmentStrategy(strategy.id)
      await onChanged()
      setEditingStrategy(false)
      setNotice('Cut/hike rules removed. Global default applies.')
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const needsProgram = !assigned

  const fallbackTitle = strategy ? `Fallback if unassigned: ${formatStrategyPair(strategy.cutStrategy, strategy.hikeStrategy)}` : undefined

  return (
    <section className="bg-card/70 border border-border rounded-xl px-4 py-2.5 flex flex-col gap-2.5" aria-label="Pricing">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-xs">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 min-w-0">
          <span className="text-muted-foreground font-medium shrink-0">Pricing:</span>
          {assigned ? (
            <>
              <a
                href={href(['pricing', assigned.id])}
                title={fallbackTitle}
                className="group font-semibold text-foreground hover:text-foreground/80 transition-colors inline-flex items-center gap-1"
              >
                <span>{assigned.name}</span>
                <ArrowRight className="size-3.5 text-muted-foreground group-hover:text-foreground group-hover:translate-x-0.5 transition-all" />
              </a>
              {assigned.fixRequired && <Badge variant="destructive">Needs fix</Badge>}
            </>
          ) : strategy ? (
            <>
              <span
                className="font-semibold text-foreground"
                title={strategy.note ?? `Last free change: ${formatStrategyPair(strategy.lastFreeChangeCutStrategy, strategy.lastFreeChangeHikeStrategy)}`}
              >
                {formatStrategyPair(strategy.cutStrategy, strategy.hikeStrategy)}
              </span>
              {!strategy.enabled && <Badge variant="warning">Paused · global default</Badge>}
            </>
          ) : (
            <span className="font-semibold text-foreground">Global default</span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {programs !== null && strategy && !pickingProgram && (
            <Button onClick={openProgramPicker} variant={needsProgram ? 'default' : 'outline'} className="px-3 py-1.5">
              {assigned ? 'Change' : 'Pin program'}
            </Button>
          )}
          {!assigned && !pickingProgram && (
            <Button
              onClick={() => {
                setError(null)
                setNotice(null)
                setEditingStrategy(true)
              }}
              variant="outline"
              className="px-3 py-1.5"
            >
              {strategy ? 'Edit cut/hike' : 'Set cut/hike'}
            </Button>
          )}
        </div>
      </div>

      {error && <ErrorBox message={error} />}
      {notice && <div className="px-3 py-2 rounded-lg bg-background/60 border border-border text-xs text-foreground">{notice}</div>}

      {pickingProgram && programs !== null && (() => {
        const currentAssignedId = assigned ? String(assigned.id) : ''
        const pickerDirty = selectedProgramId !== currentAssignedId
        const nameCounts = new Map<string, number>()
        for (const p of programs) nameCounts.set(p.name, (nameCounts.get(p.name) ?? 0) + 1)
        return (
        <form onSubmit={saveProgram} className="rounded-lg border border-border bg-background/60 p-3.5 flex flex-col gap-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label htmlFor="segment-program-select" className="text-xs font-medium text-foreground">
              Strategy program {currentVersion !== null ? `(v${currentVersion})` : ''}
            </label>
            {strategy && (
              <span className="text-[11px] text-muted-foreground">
                Fallback if unassigned: {formatStrategyPair(strategy.cutStrategy, strategy.hikeStrategy)}
              </span>
            )}
          </div>
          <div className="flex flex-col sm:flex-row gap-2">
            <SelectField
              id="segment-program-select"
              value={selectedProgramId}
              onChange={setSelectedProgramId}
              ariaLabel="Pricing program"
              className="sm:flex-1"
              options={[
                { value: '', label: 'None (fall back to cut/hike or global default)' },
                ...programs.map((p) => ({
                  value: String(p.id),
                  label: `${p.name}${(nameCounts.get(p.name) ?? 0) > 1 ? ` (${p.slug})` : ''}${p.fixRequired ? ' · needs fix, cannot be pinned' : ''}`,
                })),
              ]}
            />
            <div className="flex items-center justify-end gap-2">
              <Button type="button" onClick={() => setPickingProgram(false)} disabled={busy} variant="outline">
                Cancel
              </Button>
              <Button type="submit" disabled={busy || !pickerDirty} variant="default">
                {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Check className="size-3.5" />}
                <span>Save</span>
              </Button>
            </div>
          </div>
        </form>
        )
      })()}

      {editingStrategy && (
        <StrategyModal
          segment={segment}
          strategy={strategy}
          busy={busy}
          error={error}
          onClose={() => setEditingStrategy(false)}
          onSave={saveStrategy}
          onRemove={strategy ? removeStrategy : undefined}
        />
      )}
    </section>
  )
}

const StrategyModal: React.FC<{
  segment: AuctionSegment
  strategy: SegmentStrategy | null
  busy: boolean
  error: string | null
  onClose: () => void
  onSave: (form: StrategyForm) => void
  onRemove?: () => void
}> = ({ segment, strategy, busy, error, onClose, onSave, onRemove }) => {
  const [form, setForm] = useState<StrategyForm>({
    cutStrategy: strategy?.cutStrategy ?? CUT_STRATEGY_NAMES[0],
    hikeStrategy: strategy?.hikeStrategy ?? HIKE_STRATEGY_NAMES[0],
    lastFreeChangeCutStrategy: strategy?.lastFreeChangeCutStrategy ?? CUT_STRATEGY_NAMES[0],
    lastFreeChangeHikeStrategy: strategy?.lastFreeChangeHikeStrategy ?? HIKE_STRATEGY_NAMES[0],
    enabled: strategy?.enabled ?? true,
    note: strategy?.note ?? '',
  })

  const select = (key: 'cutStrategy' | 'hikeStrategy' | 'lastFreeChangeCutStrategy' | 'lastFreeChangeHikeStrategy', label: string, options: string[]) => (
    <label className="block">
      <span className="block text-foreground/90 mb-1">{label}</span>
      <SelectField
        value={form[key]}
        onChange={(next) => setForm({ ...form, [key]: next })}
        ariaLabel={label}
        className="w-full sm:w-full"
        options={options.map((name) => ({ value: name, label: name }))}
      />
    </label>
  )

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent
        showCloseButton={false}
        className="flex flex-col gap-0 p-0 bg-card border border-border ring-0 sm:max-w-lg max-h-[85vh] overflow-hidden shadow-2xl"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault()
            onSave({ ...form, note: form.note?.trim() || undefined })
          }}
          className="p-6 flex flex-col gap-4 text-xs overflow-y-auto"
        >
          <DialogHeader className="flex-row items-center justify-between gap-2">
            <DialogTitle className="text-base font-bold text-foreground">Cut/hike rules for {segmentLabel(segment)}</DialogTitle>
            <DialogDescription className="sr-only">Configure cut and hike strategies for this segment.</DialogDescription>
            <DialogClose asChild>
              <button type="button" aria-label="Close" className="text-muted-foreground hover:text-foreground">
                <X className="size-5" />
              </button>
            </DialogClose>
          </DialogHeader>

          {error && <ErrorBox message={error} />}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {select('cutStrategy', 'Cut', CUT_STRATEGY_NAMES)}
            {select('hikeStrategy', 'Raise', HIKE_STRATEGY_NAMES)}
            {select('lastFreeChangeCutStrategy', 'Last free change: cut', CUT_STRATEGY_NAMES)}
            {select('lastFreeChangeHikeStrategy', 'Last free change: raise', HIKE_STRATEGY_NAMES)}
          </div>

          <label className="flex items-center gap-2 text-foreground/90 cursor-pointer select-none">
            <Checkbox
              checked={form.enabled}
              onCheckedChange={(checked) => setForm({ ...form, enabled: checked === true })}
            />
            <span>Active (unticked = segment uses the global default)</span>
          </label>

          <Input
            value={form.note ?? ''}
            onChange={(e) => setForm({ ...form, note: e.target.value })}
            placeholder="Note, e.g. why these rules"
            aria-label="Note"
            className="h-9 text-xs"
          />

          <div className="flex justify-between pt-3 border-t border-border">
            {onRemove ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => window.confirm('Remove the cut/hike rules? The segment falls back to the global default.') && onRemove()}
                className="text-destructive hover:underline disabled:opacity-50 disabled:pointer-events-none"
              >
                Remove
              </button>
            ) : (
              <span />
            )}
            <div className="flex gap-2">
              <Button type="button" onClick={onClose} disabled={busy} variant="ghost">
                Cancel
              </Button>
              <Button type="submit" disabled={busy} variant="default">
                {busy ? 'Saving…' : 'Save'}
              </Button>
            </div>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
