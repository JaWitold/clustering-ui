// Explain view: a program as plain-language rules, with the decision of one offer laid over it.
import React, { createContext, useContext } from 'react'
import { ArrowRight, Check, CircleStop, CornerDownRight, X } from 'lucide-react'
import type { Action, Block, Expr, If, Program, ProgramCall } from '../strategyLanguage/ast'
import type { Trace } from '../api/strategyPrograms'
import type { Run } from '../strategyLanguage/programs'
import type { SystemFunction } from '../strategyLanguage/catalog'
import {
  PRECEDENCE,
  actionText,
  formatValue,
  humanize,
  operatorText,
  reasonText,
  strategyText,
  unitOf,
  unitOfExpr,
  type Unit,
} from '../strategyLanguage/describe'
import { money } from '../utils/featureFormat'

// system functions of the program's language version, for tooltips and deprecation marks
const Functions = createContext<SystemFunction[]>([])

// ---------------------------------------------------------------------------- expressions

const TONES = {
  fact: 'bg-slate-800 text-slate-100',
  setting: 'bg-slate-800/60 text-slate-300 italic',
  deprecated: 'bg-amber-500/10 text-amber-200 ring-1 ring-amber-500/40',
  missing: 'bg-rose-500/10 text-rose-200 ring-1 ring-rose-500/40',
}

const Chip: React.FC<{ label: string; value?: string; title?: string; tone: keyof typeof TONES }> = ({ label, value, title, tone }) => (
  <span title={title} className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[13px] leading-5 ${TONES[tone]}`}>
    {label}
    {value !== undefined && <span className="rounded bg-slate-950/70 px-1 font-mono text-xs not-italic text-slate-200">{value}</span>}
  </span>
)

const Expression: React.FC<{ expr: Expr; run: Run | null; constants: Program['constants']; unit?: Unit; parent?: number }> = ({ expr, run, constants, unit = null, parent = 0 }) => {
  switch (expr.type) {
    case 'literal':
      return <span className="font-mono text-[13px] text-slate-200">{formatValue(expr.value, unit)}</span>
    case 'sys_call':
      return <FunctionChip name={expr.name} run={run} />
    case 'const_ref': {
      const known = run?.constants && expr.name in run.constants ? run.constants[expr.name] : undefined
      const declared = constants.find((constant) => constant.name === expr.name)?.value
      const value = known !== undefined ? formatValue(known, unitOf(expr.name)) : declared?.type === 'literal' ? formatValue(declared.value, unitOf(expr.name)) : undefined
      return <Chip tone="setting" label={humanize(expr.name)} value={value} title={`constant ${expr.name}`} />
    }
    case 'unary':
      return (
        <span>
          <span className="text-slate-400">{expr.op === 'not' ? 'not ' : '−'}</span>
          <Expression expr={expr.operand} run={run} constants={constants} unit={unit} parent={6} />
        </span>
      )
    case 'binary': {
      const own = PRECEDENCE[expr.op] ?? 0
      const comparison = own === 3
      // a unit carries through + and − only: in `hours * 60 * 60` the 60s are plain numbers
      const hint = comparison ? (unitOfExpr(expr.left) ?? unitOfExpr(expr.right)) : own === 4 ? unit : null
      const body = (
        <>
          <Expression expr={expr.left} run={run} constants={constants} unit={hint} parent={own === 1 ? 2.5 : own} />
          <span className={`mx-1.5 ${own <= 2 ? 'font-semibold uppercase text-[11px] tracking-wide text-slate-400' : 'text-slate-300'}`}>{operatorText(expr.op)}</span>
          <Expression expr={expr.right} run={run} constants={constants} unit={hint} parent={own === 1 ? 2.5 : own + (own >= 4 ? 1 : 0)} />
        </>
      )
      return own < parent ? <span className="text-slate-500">({body}<span className="text-slate-500">)</span></span> : body
    }
  }
}

const FunctionChip: React.FC<{ name: string; run: Run | null }> = ({ name, run }) => {
  const functions = useContext(Functions)
  const fn = functions.find((candidate) => candidate.name === name)
  const value = run && name in run.functions ? formatValue(run.functions[name], unitOf(name)) : undefined
  if (!fn) return <Chip tone="missing" label={`${humanize(name)} ✕`} value={value} title={`${name}() is not a function of this language version`} />
  if (fn.deprecation) {
    const instead = fn.deprecation.replacement ? ` Use ${fn.deprecation.replacement}() instead.` : ''
    return <Chip tone="deprecated" label={`${humanize(name)} ⚠`} value={value} title={`${name}() is deprecated since v${fn.deprecation.since}: ${fn.deprecation.note}.${instead}`} />
  }
  return <Chip tone="fact" label={humanize(name)} value={value} title={`${name}() — ${fn.description}`} />
}

// ---------------------------------------------------------------------------- statements

const Status: React.FC<{ result: boolean | undefined }> = ({ result }) => {
  if (result === undefined) return null
  return result ? (
    <span className="ml-auto inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-xs text-emerald-300">
      <Check className="h-3.5 w-3.5" /> true
    </span>
  ) : (
    <span className="ml-auto inline-flex shrink-0 items-center gap-1 rounded-full bg-slate-800 px-2 py-0.5 text-xs text-slate-400">
      <X className="h-3.5 w-3.5" /> false
    </span>
  )
}

const Comment: React.FC<{ text: string | null }> = ({ text }) => (text ? <p className="mb-1 text-xs italic text-slate-500"># {text}</p> : null)

const Result: React.FC<{ value: Action | ProgramCall; path: string; run: Run | null; constants: Program['constants']; comment: string | null; label?: string }> = ({ value, path, run, constants, comment, label }) => {
  const taken = run?.exit === path
  const decided = taken && run.decided
  const dim = run && !taken
  return (
    <div id={decided ? 'decision' : undefined} className={dim ? 'opacity-40' : ''}>
      <Comment text={comment} />
      <div className={`flex flex-wrap items-center gap-2 rounded-lg px-3 py-2 ${taken ? 'bg-purple-500/10 ring-1 ring-purple-500/60' : 'bg-slate-950/60'}`}>
        {label && <span className="text-xs font-semibold uppercase tracking-wide text-slate-400">{label}</span>}
        <ArrowRight className={`h-4 w-4 ${taken ? 'text-purple-300' : 'text-slate-500'}`} />
        {value.type === 'action' ? (
          <span className="text-sm text-slate-100">{actionText(value)}</span>
        ) : (
          <span className="text-sm text-slate-100">
            run program <span className="font-mono text-purple-200">{value.slug}</span>
            {value.overrides.map((override) => (
              <span key={override.name} className="ml-2 text-slate-300">
                with {humanize(override.name).toLowerCase()} ={' '}
                <Expression expr={override.value} run={run} constants={constants} unit={unitOf(override.name)} />
              </span>
            ))}
          </span>
        )}
        {decided && <span className="ml-auto rounded-full bg-purple-600 px-2 py-0.5 text-xs font-medium text-white">Decision</span>}
        {taken && !decided && <span className="ml-auto rounded-full border border-purple-500/60 px-2 py-0.5 text-xs text-purple-200">Handed over ↓</span>}
      </div>
    </div>
  )
}

const Rule: React.FC<{ node: If; path: string; run: Run | null; constants: Program['constants'] }> = ({ node, path, run, constants }) => {
  const last = run?.conditions.get(`${path}/branches/${node.branches.length - 1}/condition`)
  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900 p-3">
      <Comment text={node.comment} />
      {node.branches.map((branch, index) => {
        const conditionPath = `${path}/branches/${index}/condition`
        const result = run?.conditions.get(conditionPath)
        const stopped = run?.stoppedAt === conditionPath
        return (
          <div key={index} className={index ? 'mt-3' : ''}>
            <div className={`flex flex-wrap items-center gap-x-1 gap-y-1.5 ${run && result === undefined && !stopped ? 'opacity-40' : ''}`}>
              <span className="mr-1 text-xs font-semibold uppercase tracking-wide text-slate-400">{index ? 'Else if' : 'If'}</span>
              <Expression expr={branch.condition} run={run} constants={constants} />
              <Status result={result} />
              {stopped && (
                <span id="decision" className="ml-auto inline-flex shrink-0 items-center gap-1 rounded-full bg-amber-500/10 px-2 py-0.5 text-xs text-amber-300">
                  <CircleStop className="h-3.5 w-3.5" /> stopped here
                </span>
              )}
            </div>
            <Statements node={branch.block} path={`${path}/branches/${index}/block`} run={run} constants={constants} />
          </div>
        )
      })}
      {node.else && (
        <div className="mt-3">
          <div className={`text-xs font-semibold uppercase tracking-wide text-slate-400 ${run && last !== false ? 'opacity-40' : ''}`}>Otherwise</div>
          <Statements node={node.else} path={`${path}/else`} run={run} constants={constants} />
        </div>
      )}
    </div>
  )
}

const Statements: React.FC<{ node: Block; path: string; run: Run | null; constants: Program['constants'] }> = ({ node, path, run, constants }) => (
  <div className="mt-2 space-y-2 border-l border-slate-800 pl-3">
    {node.statements.map((statement, index) => (
      <Rule key={index} node={statement} path={`${path}/statements/${index}`} run={run} constants={constants} />
    ))}
    {node.result && <Result value={node.result.value} path={`${path}/result`} run={run} constants={constants} comment={node.result.comment} />}
  </div>
)

export const ProgramOutline: React.FC<{ ast: Program; run: Run | null; functions: SystemFunction[] }> = ({ ast, run, functions }) => (
  <Functions.Provider value={functions}>
  <div className="space-y-4">
    {ast.constants.length > 0 && (
      <section>
        <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-400">Settings</h4>
        <div className="grid gap-2 sm:grid-cols-2">
          {ast.constants.map((constant) => {
            const overridden = run?.overridden.includes(constant.name)
            const value = run?.constants?.[constant.name]
            return (
              <div key={constant.name} className="rounded-lg border border-slate-800 bg-slate-900 px-3 py-2" title={`const ${constant.name}`}>
                <Comment text={constant.comment} />
                <div className="flex items-center gap-2">
                  <span className="text-sm text-slate-300">{humanize(constant.name)}</span>
                  <span className="ml-auto font-mono text-sm text-slate-100">
                    {value !== undefined ? formatValue(value, unitOf(constant.name)) : <Expression expr={constant.value} run={null} constants={ast.constants} unit={unitOf(constant.name)} />}
                  </span>
                </div>
                {overridden && <p className="mt-1 text-xs text-purple-300">set by the calling program</p>}
              </div>
            )
          })}
        </div>
      </section>
    )}
    <section>
      <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-400">Rules · checked top to bottom, the first result wins</h4>
      <div className="space-y-2">
        {ast.statements.map((statement, index) => (
          <Rule key={index} node={statement} path={`/statements/${index}`} run={run} constants={ast.constants} />
        ))}
        {ast.statements.length === 0 && <p className="text-sm text-slate-500">No rules: every auction gets the result below.</p>}
        <div className="rounded-xl border border-slate-800 bg-slate-900 p-3">
          <Result value={ast.result.value} path="/result" run={run} constants={ast.constants} comment={ast.result.comment} label="When no rule decided" />
        </div>
      </div>
    </section>
  </div>
  </Functions.Provider>
)

// ---------------------------------------------------------------------------- verdict

export const Verdict: React.FC<{ trace: Trace; compact?: boolean; title?: string }> = ({ trace, compact, title }) => {
  const { offer, outcome } = trace
  const chain = trace.programs.map((program) => program.slug)
  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900 p-4">
      {title && <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-400">{title}</p>}
      {!compact && (
        <div className="mb-3 flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <span className="font-medium text-slate-100">{offer.name}</span>
          <span className="font-mono text-xs text-slate-500">#{offer.id}</span>
          <span className="text-xs text-slate-400">{offer.segment}</span>
          <span className="ml-auto text-xs text-slate-400">
            our price <span className="text-slate-200">{money(offer.priceInCents)}</span> · cheapest rival{' '}
            <span className="text-slate-200">{offer.cheapestCompetitorInCents === null ? 'none' : money(offer.cheapestCompetitorInCents)}</span>
          </span>
        </div>
      )}
      {outcome.strategy !== undefined ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className={`${compact ? 'text-base' : 'text-xl'} font-semibold text-slate-50`}>
            {trace.direction === 'cut' ? 'Cut' : 'Hike'} · {strategyText(outcome.strategy)}
          </span>
          <span className="font-mono text-sm text-slate-300">
            {money(offer.priceInCents)} → <span className="text-slate-50">{money(outcome.targetPriceInCents)}</span>
          </span>
          {outcome.paid && <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-xs text-amber-300">paid change</span>}
        </div>
      ) : (
        <div>
          <span className={`${compact ? 'text-base' : 'text-xl'} font-semibold text-slate-50`}>No price change</span>
          <p className="mt-0.5 text-sm text-slate-300">{reasonText(outcome.reason)}</p>
        </div>
      )}
      {!compact && (
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-400">
          <span>
            Engine direction: <span className="text-slate-200">{trace.direction}</span>{' '}
            {trace.direction === 'cut' ? '(we are above the cheapest rival)' : offer.cheapestCompetitorInCents === null ? '(no rival in reach)' : '(we are at or below the cheapest rival)'}
          </span>
          {trace.decision && <span>Program said: <span className="text-slate-200">{actionText(trace.decision.action)}</span></span>}
          {chain.length > 1 && (
            <span className="inline-flex items-center gap-1">
              <CornerDownRight className="h-3.5 w-3.5" /> {chain.join(' → ')}
            </span>
          )}
        </div>
      )}
    </div>
  )
}
