import React, { useState } from 'react'
import { ArrowRight, Check, Loader2, X } from 'lucide-react'
import { CUT_STRATEGY_NAMES, HIKE_STRATEGY_NAMES, type AuctionSegment, type SegmentStrategy } from '../types/clustering'
import { api } from '../api/client'
import { programsApi, type StrategyProgram } from '../api/strategyPrograms'
import { href } from '../router'
import { errorMessage } from '../utils/drift'
import { ErrorBox, INPUT } from './ui'

interface SegmentPricingProps {
  segment: AuctionSegment
  strategy: SegmentStrategy | null
  /** `null` when the backend does not expose strategy programs yet. */
  programs: StrategyProgram[] | null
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
  const assigned = programs?.find((p) => p.segments.some((s) => s.id === segment.id)) ?? null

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
      await programsApi.assign(segment.id, nextId)
      await onChanged()
      setPickingProgram(false)
      setNotice(nextId === null ? 'Program unassigned. Fallback rules apply.' : 'Pricing program assigned.')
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
        await api.updateSegmentStrategy(strategy.id, form)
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

  return (
    <section className="bg-slate-900 border border-slate-800 rounded-xl p-5 flex flex-col gap-4" aria-label="Pricing">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="text-[11px] uppercase tracking-wider text-slate-500">Pricing</div>
          {assigned ? (
            <div className="mt-1.5 flex flex-wrap items-center gap-2">
              <a href={href(['pricing', assigned.id])} className="text-base font-semibold text-slate-100 hover:text-purple-200 hover:underline inline-flex items-center gap-1.5">
                <span>{assigned.name}</span>
                <ArrowRight className="size-3.5 text-purple-300" />
              </a>
              <span className="font-mono text-xs text-slate-500">{assigned.slug}</span>
              {assigned.needsFix && <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-300">needs fix</span>}
            </div>
          ) : strategy ? (
            <div className="mt-1.5 flex flex-col gap-1 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-base font-semibold text-slate-100">
                  {strategy.cutStrategy} / {strategy.hikeStrategy}
                </span>
                {!strategy.enabled && (
                  <span className="rounded border border-amber-800 bg-amber-950/50 px-2 py-0.5 text-[11px] text-amber-200">Paused — global default applies</span>
                )}
              </div>
              <div className="text-slate-400">
                Last free change: <span className="text-slate-200">{strategy.lastFreeChangeCutStrategy}</span> /{' '}
                <span className="text-slate-200">{strategy.lastFreeChangeHikeStrategy}</span>
              </div>
              {strategy.note && <div className="text-slate-500 italic">{strategy.note}</div>}
            </div>
          ) : (
            <div className="mt-1.5">
              <p className="text-base font-semibold text-slate-100">Global default</p>
              <p className="text-xs text-slate-400 mt-0.5">No program or cut/hike override is assigned to this segment.</p>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {programs !== null && !pickingProgram && (
            <button
              onClick={openProgramPicker}
              className="px-3 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-500 text-white text-xs font-semibold"
            >
              {assigned ? 'Change' : 'Assign program'}
            </button>
          )}
          {!assigned && !pickingProgram && (
            <button
              onClick={() => {
                setError(null)
                setNotice(null)
                setEditingStrategy(true)
              }}
              className="px-3 py-1.5 rounded-lg border border-slate-700 bg-slate-950/60 hover:bg-slate-800 text-slate-200 text-xs font-medium"
            >
              {strategy ? 'Edit cut/hike rules' : 'Set cut/hike rules'}
            </button>
          )}
        </div>
      </div>

      {assigned && strategy && (
        <p className="text-[11px] text-slate-500">
          Fallback cut/hike mapping ({strategy.cutStrategy} / {strategy.hikeStrategy}) is kept underneath if you unassign the program.
        </p>
      )}

      {error && <ErrorBox message={error} />}
      {notice && <div className="px-3 py-2 rounded-lg bg-slate-950/60 border border-slate-700 text-xs text-slate-200">{notice}</div>}

      {pickingProgram && programs !== null && (
        <form onSubmit={saveProgram} className="rounded-xl border border-slate-800 bg-slate-950/60 p-4 flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="segment-program-select" className="text-xs font-medium text-slate-200">
              Strategy program {currentVersion !== null ? `(v${currentVersion})` : ''}
            </label>
            <button type="button" onClick={() => setPickingProgram(false)} aria-label="Cancel program change" className="text-slate-400 hover:text-white">
              <X className="size-4" />
            </button>
          </div>
          <div className="flex flex-col sm:flex-row gap-2">
            <select
              id="segment-program-select"
              value={selectedProgramId}
              onChange={(e) => setSelectedProgramId(e.target.value)}
              className={`${INPUT} flex-1 py-2 text-xs`}
            >
              <option value="">None (fall back to cut/hike or global default)</option>
              {programs.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.slug}){p.needsFix ? ' · needs fix' : ''}
                </option>
              ))}
            </select>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setPickingProgram(false)}
                disabled={busy}
                className="px-3 py-2 rounded-lg border border-slate-700 text-xs text-slate-300 hover:bg-slate-800 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-purple-600 hover:bg-purple-500 text-white text-xs font-semibold disabled:opacity-50"
              >
                {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Check className="size-3.5" />}
                <span>Save</span>
              </button>
            </div>
          </div>
        </form>
      )}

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
      <span className="block text-slate-300 mb-1">{label}</span>
      <select
        value={form[key]}
        onChange={(e) => setForm({ ...form, [key]: e.target.value })}
        className="w-full bg-slate-950 border border-slate-800 rounded-lg p-2 text-slate-200"
      >
        {options.map((name) => (
          <option key={name} value={name}>
            {name}
          </option>
        ))}
      </select>
    </label>
  )

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80" onClick={onClose}>
      <form
        role="dialog"
        aria-modal="true"
        aria-label={`Cut/hike rules for ${segmentLabel(segment)}`}
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault()
          onSave({ ...form, note: form.note?.trim() || undefined })
        }}
        className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-lg max-h-[90vh] overflow-y-auto p-6 flex flex-col gap-4 text-xs"
      >
        <div className="flex items-center justify-between">
          <h3 className="text-base font-bold text-slate-100">Cut/hike rules for {segmentLabel(segment)}</h3>
          <button type="button" onClick={onClose} aria-label="Close" className="text-slate-400 hover:text-white">
            <X className="size-5" />
          </button>
        </div>

        {error && <ErrorBox message={error} />}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {select('cutStrategy', 'Cut', CUT_STRATEGY_NAMES)}
          {select('hikeStrategy', 'Raise', HIKE_STRATEGY_NAMES)}
          {select('lastFreeChangeCutStrategy', 'Last free change: cut', CUT_STRATEGY_NAMES)}
          {select('lastFreeChangeHikeStrategy', 'Last free change: raise', HIKE_STRATEGY_NAMES)}
        </div>

        <label className="flex items-center gap-2 text-slate-300">
          <input type="checkbox" checked={form.enabled} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} />
          Active (unticked = segment uses the global default)
        </label>

        <input
          value={form.note ?? ''}
          onChange={(e) => setForm({ ...form, note: e.target.value })}
          placeholder="Note, e.g. why these rules"
          aria-label="Note"
          className="w-full bg-slate-950 border border-slate-800 rounded-lg p-2 text-slate-200"
        />

        <div className="flex justify-between pt-3 border-t border-slate-800">
          {onRemove ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => window.confirm('Remove the cut/hike rules? The segment falls back to the global default.') && onRemove()}
              className="text-rose-300 hover:text-rose-200 disabled:opacity-50"
            >
              Remove
            </button>
          ) : (
            <span />
          )}
          <div className="flex gap-2">
            <button type="button" onClick={onClose} disabled={busy} className="px-4 py-2 rounded-lg text-slate-400 hover:bg-slate-800 disabled:opacity-50">
              Cancel
            </button>
            <button type="submit" disabled={busy} className="px-5 py-2 rounded-lg bg-purple-600 hover:bg-purple-500 text-white font-semibold disabled:opacity-50">
              {busy ? 'Saving…' : 'Save'}
            </button>
          </div>
        </div>
      </form>
    </div>
  )
}
