import React, { useEffect, useState } from 'react'
import { Check, ChevronRight, CopyPlus, Plus, X } from 'lucide-react'
import { ApiError } from '../api/client'
import { programsApi, type LanguageVersion, type ProgramCard, type ProgramCopy, type ProgramCopyReport } from '../api/strategyPrograms'
import { href } from '../router'
import { programErrorText } from '../utils/pricing'
import { orderCopies, problemText, summarizeCopies, uncopiedSlugs } from '../utils/programCopies'
import { ActionDialog } from './pricingShared'
import { Badge, Button, SelectField } from './ui'

const SHOWN = 5

const copyErrorText = (caught: unknown) =>
  caught instanceof ApiError && caught.status === 403
    ? 'Copying programs needs the StrategyProgram:copy-to-version permission. Check the token in Settings.'
    : caught instanceof ApiError && caught.status === 409
      ? 'Another program was being saved. Copies made so far are kept; copy again to finish.'
      : programErrorText(caught)

const programs = (count: number) => `${count} program${count === 1 ? '' : 's'}`

/**
 * Offer to copy an older version's programs into `version`: the whole empty state of a version without programs, or a strip above the
 * list while some are still missing. Hidden when nothing is left to copy.
 */
export const VersionCopy: React.FC<{
  variant: 'empty' | 'strip'
  version: number
  versions: LanguageVersion[]
  target: ProgramCard[]
  newHref: string
  onCopied: (report: ProgramCopyReport | null) => void
}> = ({ variant, version, versions, target, newHref, onCopied }) => {
  const older = versions.filter((candidate) => candidate.number < version).sort((a, b) => b.number - a.number)
  const [from, setFrom] = useState<number | null>(older[0]?.number ?? null)
  const [source, setSource] = useState<{ version: number; rows: ProgramCard[] } | null>(null)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const fromVersion = from !== null && from < version ? from : (older[0]?.number ?? null)
  useEffect(() => {
    if (fromVersion === null) return
    let stale = false
    programsApi
      .list({ languageVersion: fromVersion })
      .then((rows) => !stale && setSource({ version: fromVersion, rows }))
      .catch(() => !stale && setSource({ version: fromVersion, rows: [] }))
    return () => {
      stale = true
    }
  }, [fromVersion])

  const loaded = source && source.version === fromVersion ? source.rows : null
  const missing = loaded ? uncopiedSlugs(loaded, target) : []
  const current = versions.find((candidate) => candidate.current)?.number

  const copy = async () => {
    if (fromVersion === null) return
    setBusy(true)
    setError(null)
    try {
      const report = await programsApi.copyToVersion(version, fromVersion)
      setOpen(false)
      onCopied(report)
    } catch (caught) {
      setError(copyErrorText(caught))
      // a 409 keeps what was copied before it: refresh the list behind the dialog
      if (caught instanceof ApiError && caught.status === 409) onCopied(null)
    } finally {
      setBusy(false)
    }
  }

  const start = () => {
    setError(null)
    setOpen(true)
  }

  const dialog = fromVersion !== null && (
    <ActionDialog
      open={open}
      title={`Copy programs to v${version}`}
      description={`Each copy keeps its slug and is recompiled in v${version}; programs other programs call are copied first.`}
      confirm={`Copy ${programs(missing.length)}`}
      busy={busy}
      error={error}
      disabled={!loaded || missing.length === 0}
      onConfirm={copy}
      onClose={() => setOpen(false)}
    >
      <div className="flex flex-col gap-3 text-xs text-muted-foreground">
        {older.length > 1 && (
          <label className="flex items-center gap-2">
            <span className="shrink-0">From</span>
            <SelectField
              value={String(fromVersion)}
              onChange={(value) => setFrom(Number(value))}
              ariaLabel="Copy from language version"
              options={older.map((candidate) => ({ value: String(candidate.number), label: `v${candidate.number}${candidate.current ? ' · current' : ''}` }))}
            />
          </label>
        )}
        <ul className="flex flex-col gap-1.5 list-disc pl-4">
          <li>
            <span className="text-foreground font-medium">{programs(missing.length)}</span> from v{fromVersion} will be copied.
          </li>
          {loaded && loaded.length > missing.length && <li>{programs(loaded.length - missing.length)} already in v{version} stay as they are.</li>}
          <li>A copy that does not compile in v{version} is saved as Needs fix and cannot be pinned until fixed.</li>
          {current !== undefined && current !== version && <li>No prices change until v{version} becomes the current version.</li>}
        </ul>
      </div>
    </ActionDialog>
  )

  if (variant === 'strip') {
    if (!loaded || missing.length === 0) return null
    return (
      <>
        <div className="flex flex-col gap-2.5 rounded-xl border border-border bg-card/60 px-4 py-3 text-xs sm:flex-row sm:items-center sm:justify-between">
          <span className="flex items-start gap-2 text-foreground">
            <CopyPlus className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
            <span>
              {missing.length} of v{fromVersion}'s {programs(loaded.length)} {missing.length === 1 ? 'is' : 'are'} not in v{version} yet.
            </span>
          </span>
          <Button variant="outline" onClick={start} className="shrink-0 justify-center">
            <span className="whitespace-nowrap">
              Copy {missing.length} from v{fromVersion}
            </span>
          </Button>
        </div>
        {dialog}
      </>
    )
  }

  const offer = loaded && missing.length > 0
  return (
    <div className="rounded-xl border border-dashed border-border p-6 sm:p-10 text-center flex flex-col items-center gap-3">
      <p className="text-sm text-foreground">No programs in v{version} yet.</p>
      {offer && (
        <p className="max-w-md text-xs text-muted-foreground">
          Start from v{fromVersion}'s {programs(loaded.length)}: same slugs, each recompiled in v{version}. Ones that do not compile are saved as Needs fix.
        </p>
      )}
      <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
        {offer && (
          <Button onClick={start} className="justify-center">
            <CopyPlus className="size-4" />
            <span>
              Copy {programs(missing.length)} from v{fromVersion}
            </span>
          </Button>
        )}
        <Button href={newHref} variant={offer ? 'outline' : 'default'} className="justify-center">
          <Plus className="size-4" />
          <span>New program</span>
        </Button>
      </div>
      {dialog}
    </div>
  )
}

const CopyRow: React.FC<{ copy: ProgramCopy; name: string | undefined; toVersion: number }> = ({ copy, name, toVersion }) => {
  const [output, setOutput] = useState(false)
  const problems = problemText(copy)
  const title = (
    <span className="inline-flex min-w-0 flex-wrap items-baseline gap-x-1.5">
      {name && <span className="font-semibold text-foreground">{name}</span>}
      <span className={`truncate whitespace-nowrap font-mono text-[11px] ${name ? 'text-muted-foreground' : 'text-foreground'}`}>{copy.slug}</span>
    </span>
  )
  const muted = copy.status !== 'Created'
  return (
    <li className={`grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-4 py-3 text-xs md:grid-cols-[minmax(0,1fr)_10rem_16rem] ${muted ? 'text-muted-foreground' : ''}`}>
      {copy.copyId !== null ? (
        <a href={href(['pricing', copy.copyId])} className="min-w-0 rounded-sm focus-visible:outline-2 focus-visible:outline-ring">
          {title}
        </a>
      ) : (
        <span className="min-w-0">{title}</span>
      )}
      <span className="flex justify-end md:justify-start">
        {copy.status === 'Created' ? (
          copy.fixRequired ? (
            <Badge variant="destructive">Needs fix</Badge>
          ) : (
            <span className="inline-flex items-center gap-1 text-foreground">
              <Check className="size-3.5 text-muted-foreground" />
              Copied
            </span>
          )
        ) : copy.status === 'Exists' ? (
          <span className="inline-flex flex-wrap items-center justify-end gap-1.5">
            <span className="whitespace-nowrap">Already in v{toVersion}</span>
            {copy.fixRequired && <Badge variant="destructive">Needs fix</Badge>}
          </span>
        ) : (
          <span className="whitespace-nowrap">Skipped</span>
        )}
      </span>
      <span className="col-span-2 flex flex-wrap items-center gap-x-3 gap-y-1 md:col-span-1">
        {copy.status === 'Missing' ? (
          <span>Original deleted during the copy</span>
        ) : copy.status === 'Exists' ? (
          <span>Left as it is</span>
        ) : (
          <span>{problems ?? 'No problems'}</span>
        )}
        {copy.rendering && (
          <button
            type="button"
            aria-expanded={output}
            onClick={() => setOutput((shown) => !shown)}
            className="inline-flex items-center gap-1 rounded-sm font-medium text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
          >
            <ChevronRight className={`size-3.5 transition-transform ${output ? 'rotate-90' : ''}`} />
            Compiler output
          </button>
        )}
      </span>
      {output && (
        <pre className="col-span-full min-w-0 overflow-x-auto rounded-lg bg-muted/60 p-2.5 font-mono text-[11px] leading-4 text-foreground">{copy.rendering}</pre>
      )}
    </li>
  )
}

/** What one copy run did, until dismissed: the copies needing a fix first, each linked to its program. */
export const CopyReportCard: React.FC<{ report: ProgramCopyReport; names: Map<number, string>; onShowNeedsFix: () => void; onDismiss: () => void }> = ({
  report,
  names,
  onShowNeedsFix,
  onDismiss,
}) => {
  const [all, setAll] = useState(false)
  const summary = summarizeCopies(report.copies)
  const rows = orderCopies(report.copies)
  const needingFix = report.copies.some((copy) => copy.status !== 'Missing' && copy.fixRequired)
  const shown = all ? rows : rows.slice(0, SHOWN)
  const parts = [
    `${summary.created} copied${summary.needsFix ? ` (${summary.needsFix} need${summary.needsFix === 1 ? 's' : ''} fix)` : ''}`,
    ...(summary.exists ? [`${summary.exists} already in v${report.toVersion}`] : []),
    ...(summary.missing ? [`${summary.missing} skipped`] : []),
  ]
  return (
    <section aria-label="Copy result" className="overflow-hidden rounded-xl border border-border bg-card/60">
      {/* mobile: title + ✕ on one row, the fix button full width below; sm+: title, button, ✕ */}
      <header className="flex flex-wrap items-start gap-x-3 gap-y-2.5 border-b border-border/60 px-4 py-3 sm:items-center">
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold text-foreground whitespace-nowrap">
            Copied v{report.fromVersion} → v{report.toVersion}
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {programs(summary.total)}: {parts.join(' · ')}
          </p>
        </div>
        {needingFix && (
          <Button variant="outline" onClick={onShowNeedsFix} className="order-3 w-full shrink-0 justify-center sm:order-2 sm:w-auto">
            Show programs needing fix
          </Button>
        )}
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss copy result"
          className="order-2 shrink-0 rounded-md p-1 text-muted-foreground hover:text-foreground hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-ring sm:order-3"
        >
          <X className="size-4" />
        </button>
      </header>
      <ul className="divide-y divide-border/60">
        {shown.map((copy) => (
          <CopyRow key={`${copy.slug}-${copy.originalId}`} copy={copy} name={copy.copyId !== null ? names.get(copy.copyId) : undefined} toVersion={report.toVersion} />
        ))}
      </ul>
      {rows.length > SHOWN && (
        <div className="border-t border-border/60 px-4 py-2 text-center">
          <button type="button" onClick={() => setAll((open) => !open)} className="rounded-sm text-xs font-medium text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring">
            {all ? 'Show fewer' : `Show all ${programs(rows.length)}`}
          </button>
        </div>
      )}
      {summary.created > 0 && (
        <p className="border-t border-border/60 px-4 py-2 text-[11px] text-muted-foreground">
          The copies' diagnostics are also in the{' '}
          <a href={href(['pricing'], { tab: 'log' })} className="text-foreground underline-offset-2 hover:underline">
            Diagnostic log
          </a>
          .
        </p>
      )}
    </section>
  )
}
