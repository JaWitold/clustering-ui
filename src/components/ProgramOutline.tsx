// Explain view: a program as plain-language rules, with the decision of one offer laid over it.
import React, { createContext, useContext, useState } from 'react'
import { AlertTriangle, ArrowRight, Check, ChevronDown, ChevronRight, CircleStop, Sparkles, X, XCircle } from 'lucide-react'
import type { Action, Block, Expr, If, Program, ProgramCall } from '../strategyLanguage/ast'
import { languageName, type ProgramEvaluation, type Run } from '../strategyLanguage/programs'
import type { SystemFunction } from '../strategyLanguage/catalog'
import { PRECEDENCE, formatValue, humanize, operatorText, noChangeText, strategyText, unitOf, unitOfExpr, type Unit } from '../strategyLanguage/describe'
import { money } from '../utils/featureFormat'
import { clauseMarks, summaryText } from '../utils/trace'
import { SegmentedControl } from './ui'
import { Badge } from './ui/badge'
import { Card, CardContent, CardHeader } from './ui/card'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from './ui/collapsible'
import { Separator } from './ui/separator'
import { Tooltip, TooltipContent, TooltipTrigger } from './ui/tooltip'

// system functions of the program's language version, for tooltips and deprecation marks
const Functions = createContext<SystemFunction[]>([])

export type TraceView = 'taken' | 'all'

type TraceFilterCtx = {
  run: Run | null
  traceView: TraceView
  toggled: Record<string, boolean>
  toggleOpen: (key: string, currentOpen: boolean) => void
  applied: 'cut' | 'hike' | null
}

const TraceFilter = createContext<TraceFilterCtx>({
  run: null,
  traceView: 'taken',
  toggled: {},
  toggleOpen: () => {},
  applied: null,
})

// ---------------------------------------------------------------------------- trace path helpers

const pathMatches = (target: string | null | undefined, prefix: string): boolean => !!target && (target === prefix || target.startsWith(`${prefix}/`))

function isBlockOnActivePath(node: Block, blockPath: string, run: Run): boolean {
  if (pathMatches(run.exit, blockPath) || pathMatches(run.stoppedAt, blockPath)) return true
  return node.statements.some((stmt, index) => isIfOnActivePath(stmt, `${blockPath}/statements/${index}`, run))
}

function isBranchOnActivePath(ifPath: string, branchIndex: number, block: Block, run: Run): boolean {
  const condPath = `${ifPath}/branches/${branchIndex}/condition`
  const result = run.conditions.get(condPath)
  if (result === true || run.stoppedAt === condPath) return true
  return isBlockOnActivePath(block, `${ifPath}/branches/${branchIndex}/block`, run)
}

function isElseOnActivePath(node: If, ifPath: string, run: Run): boolean {
  if (!node.else) return false
  const last = run.conditions.get(`${ifPath}/branches/${node.branches.length - 1}/condition`)
  if (last === false) return true
  return isBlockOnActivePath(node.else, `${ifPath}/else`, run)
}

function isIfOnActivePath(node: If, ifPath: string, run: Run): boolean {
  if (pathMatches(run.exit, ifPath) || pathMatches(run.stoppedAt, ifPath)) return true
  if (node.branches.some((branch, index) => isBranchOnActivePath(ifPath, index, branch.block, run))) return true
  return isElseOnActivePath(node, ifPath, run)
}

// ---------------------------------------------------------------------------- expressions & metric pills

const CHIP_TONES = {
  fact: 'rounded-md bg-secondary text-secondary-foreground border-border/60',
  setting: 'rounded-md bg-muted/70 text-muted-foreground border-border/50 italic',
  deprecated: 'rounded-md border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-200',
  missing: 'rounded-md border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-200',
}

const MetricPill: React.FC<{
  label: string
  value?: string
  tone: keyof typeof CHIP_TONES
  tooltip: React.ReactNode
}> = ({ label, value, tone, tooltip }) => (
  <Tooltip>
    <TooltipTrigger asChild>
      <button
        type="button"
        className="inline-flex items-center rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 cursor-help"
      >
        <Badge variant="secondary" className={`h-auto py-0.5 px-2 text-xs font-medium whitespace-normal text-left ${CHIP_TONES[tone]}`}>
          {tone === 'deprecated' && <AlertTriangle className="size-3 shrink-0" />}
          {tone === 'missing' && <XCircle className="size-3 shrink-0" />}
          <span>{label}</span>
          {value !== undefined && (
            <span className="ml-0.5 rounded bg-background/85 px-1 font-mono text-[11px] not-italic font-semibold text-foreground">{value}</span>
          )}
        </Badge>
      </button>
    </TooltipTrigger>
    <TooltipContent sideOffset={6} className="flex-col items-start gap-1 py-2 text-left leading-snug">
      {tooltip}
    </TooltipContent>
  </Tooltip>
)

type ExpressionProps = { expr: Expr; run: Run | null; constants: Program['constants']; unit?: Unit; parent?: number }

/** Pass/fail per clause of the condition being rendered; empty outside a trace. */
const ClauseMarks = createContext<Map<Expr, boolean>>(new Map())

const marksOf = (condition: Expr, run: Run | null, constants: Program['constants'], result: boolean | undefined): Map<Expr, boolean> =>
  run ? clauseMarks(condition, { functions: run.functions, constants: run.constants, declared: constants }, result) : new Map()

const ClauseMark: React.FC<{ holds: boolean }> = ({ holds }) =>
  holds ? (
    <Check role="img" aria-label="holds" className="ml-1 inline size-3.5 shrink-0 align-[-2px] text-emerald-600 dark:text-emerald-400" />
  ) : (
    <X role="img" aria-label="does not hold" className="ml-1 inline size-3.5 shrink-0 align-[-2px] text-muted-foreground" />
  )

const Expression: React.FC<ExpressionProps> = (props) => {
  const holds = useContext(ClauseMarks).get(props.expr)
  return (
    <>
      <ExpressionBody {...props} />
      {holds !== undefined && <ClauseMark holds={holds} />}
    </>
  )
}

const ExpressionBody: React.FC<ExpressionProps> = ({
  expr,
  run,
  constants,
  unit = null,
  parent = 0,
}) => {
  switch (expr.type) {
    case 'literal':
      return <span className="font-mono text-xs font-medium text-foreground">{formatValue(expr.value, unit)}</span>
    case 'sys_call':
      return <FunctionChip name={expr.name} run={run} />
    case 'const_ref': {
      const known = run?.constants && expr.name in run.constants ? run.constants[expr.name] : undefined
      const declared = constants.find((constant) => constant.name === expr.name)?.value
      const value =
        known !== undefined ? formatValue(known, unitOf(expr.name)) : declared?.type === 'literal' ? formatValue(declared.value, unitOf(expr.name)) : undefined
      const unitLabel = unitOf(expr.name)
      return (
        <MetricPill
          tone="setting"
          label={humanize(expr.name)}
          value={value}
          tooltip={
            <>
              <span className="font-mono text-[11px] font-semibold">const {expr.name}</span>
              <span>Program setting{unitLabel ? ` · unit: ${unitLabel}` : ''}</span>
              {value !== undefined && <span className="font-mono text-[11px] opacity-85">Value: {value}</span>}
            </>
          }
        />
      )
    }
    case 'unary':
      return (
        <span>
          <span className="mr-1 font-semibold text-xs uppercase tracking-wide text-muted-foreground">{expr.op === 'not' ? 'not' : '−'}</span>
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
          <span
            className={`mx-1.5 ${own <= 2 ? 'font-semibold uppercase text-[11px] tracking-wide text-muted-foreground' : 'text-xs font-medium text-foreground/80'}`}
          >
            {operatorText(expr.op)}
          </span>
          <Expression expr={expr.right} run={run} constants={constants} unit={hint} parent={own === 1 ? 2.5 : own + (own >= 4 ? 1 : 0)} />
        </>
      )
      return own < parent ? <span className="text-muted-foreground">({body})</span> : body
    }
  }
}

const FunctionChip: React.FC<{ name: string; run: Run | null }> = ({ name, run }) => {
  const functions = useContext(Functions)
  const fn = functions.find((candidate) => candidate.name === name)
  const value = run && name in run.functions ? formatValue(run.functions[name], unitOf(name)) : undefined
  const unitLabel = unitOf(name)

  if (!fn) {
    return (
      <MetricPill
        tone="missing"
        label={humanize(name)}
        value={value}
        tooltip={
          <>
            <span className="font-mono text-[11px] font-semibold">{name}()</span>
            <span>Not a function in this language version.</span>
          </>
        }
      />
    )
  }

  if (fn.deprecatedSinceVersion !== null) {
    return (
      <MetricPill
        tone="deprecated"
        label={humanize(name)}
        value={value}
        tooltip={
          <>
            <span className="font-mono text-[11px] font-semibold">{name}()</span>
            <span>{fn.description}</span>
            <span className="opacity-90">
              Deprecated since v{fn.deprecatedSinceVersion}: {fn.deprecationNote}
              {fn.replacement ? ` Use ${fn.replacement}() instead.` : ''}
            </span>
            {value !== undefined && <span className="font-mono text-[11px] opacity-85">Live value: {value}</span>}
          </>
        }
      />
    )
  }

  return (
    <MetricPill
      tone="fact"
      label={humanize(name)}
      value={value}
      tooltip={
        <>
          <span className="font-mono text-[11px] font-semibold">
            {name}(){unitLabel ? ` · ${unitLabel}` : ''}
          </span>
          <span>{fn.description}</span>
          {value !== undefined && <span className="font-mono text-[11px] opacity-85">Live value: {value}</span>}
        </>
      }
    />
  )
}

// ---------------------------------------------------------------------------- outcomes & trace badges

const KeywordBadge: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <Badge variant="outline" className="h-5 rounded-md px-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground shrink-0">
    {children}
  </Badge>
)

const StatusBadge: React.FC<{ result: boolean | undefined; stopped?: boolean }> = ({ result, stopped }) => {
  if (stopped) {
    return (
      <Badge variant="outline" className="h-5 rounded-full border-amber-500/40 bg-amber-500/10 px-2 text-[11px] text-amber-800 dark:text-amber-300 shrink-0">
        <CircleStop className="size-3" />
        <span>Stopped here</span>
      </Badge>
    )
  }
  if (result === undefined) return null
  return result ? (
    <Badge
      variant="outline"
      className="h-5 rounded-full border-emerald-500/40 bg-emerald-500/10 px-2 text-[11px] text-emerald-700 dark:text-emerald-300 shrink-0"
    >
      <Check className="size-3" />
      <span>true</span>
    </Badge>
  ) : (
    <Badge variant="outline" className="h-5 rounded-full border-border bg-muted px-2 text-[11px] text-muted-foreground shrink-0">
      <X className="size-3" />
      <span>false</span>
    </Badge>
  )
}

const Comment: React.FC<{ text: string | null }> = ({ text }) => (text ? <p className="mb-1.5 text-xs italic text-muted-foreground"># {text}</p> : null)

const ActionPills: React.FC<{ value: Action; applied?: 'cut' | 'hike' | null }> = ({ value, applied = null }) => {
  if (!value.cut && !value.hike) {
    return (
      <Badge variant="outline" className="rounded-md border-border bg-muted/70 px-2 py-0.5 text-xs font-medium text-muted-foreground">
        stay (no change)
      </Badge>
    )
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      {value.cut && (
        <Badge
          variant="outline"
          className={`rounded-md border-sky-500/35 bg-sky-500/10 px-2 py-0.5 text-xs font-medium text-sky-800 dark:text-sky-200 ${applied === 'hike' ? 'opacity-45' : ''}`}
        >
          cut: {strategyText(value.cut)}
        </Badge>
      )}
      {value.cut && value.hike && <span className="text-muted-foreground text-xs">·</span>}
      {value.hike && (
        <Badge
          variant="outline"
          className={`rounded-md border-amber-500/35 bg-amber-500/10 px-2 py-0.5 text-xs font-medium text-amber-800 dark:text-amber-200 ${applied === 'cut' ? 'opacity-45' : ''}`}
        >
          hike: {strategyText(value.hike)}
        </Badge>
      )}
    </span>
  )
}

const Result: React.FC<{
  value: Action | ProgramCall
  path: string
  run: Run | null
  constants: Program['constants']
  comment: string | null
  /** The block's own outcome after inner rules: it runs only when none of them decided. */
  otherwise?: boolean
}> = ({ value, path, run, constants, comment, otherwise }) => {
  const { applied } = useContext(TraceFilter)
  const taken = run?.exit === path
  const decided = taken && run.decided
  const dim = run && !taken
  return (
    <div id={decided ? 'decision' : undefined} className={dim ? 'opacity-60' : ''}>
      <Comment text={comment} />
      <div
        className={`flex flex-wrap items-center justify-between gap-2 rounded-lg px-2.5 py-2 ${
          taken ? 'bg-purple-500/10 ring-1 ring-purple-500/50' : 'bg-muted/35'
        }`}
      >
        <div className="flex flex-wrap items-center gap-2 min-w-0 flex-1">
          {otherwise && (
            <Tooltip>
              <TooltipTrigger asChild>
                <span tabIndex={0} className="inline-flex cursor-help rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60">
                  <KeywordBadge>OTHERWISE</KeywordBadge>
                </span>
              </TooltipTrigger>
              <TooltipContent sideOffset={6}>Runs when no rule above in this block decided.</TooltipContent>
            </Tooltip>
          )}
          <ArrowRight className={`size-3.5 shrink-0 ${taken ? 'text-primary' : 'text-muted-foreground'}`} />
          {value.type === 'action' ? (
            <ActionPills value={value} applied={taken ? applied : null} />
          ) : (
            <span className="inline-flex flex-wrap items-center gap-1.5 text-xs text-foreground">
              <Badge
                variant="outline"
                className="rounded-md border-purple-500/35 bg-purple-500/10 px-2 py-0.5 text-xs font-medium text-purple-700 dark:text-purple-200"
              >
                run program <span className="font-mono font-semibold">{value.slug}</span>
              </Badge>
              {value.overrides.map((override) => (
                <span key={override.name} className="inline-flex flex-wrap items-center gap-1 text-muted-foreground">
                  <span>with {humanize(override.name).toLowerCase()} =</span>
                  <Expression expr={override.value} run={run} constants={constants} unit={unitOf(override.name)} />
                </span>
              ))}
            </span>
          )}
        </div>
        {decided && (
          <Badge
            variant="outline"
            className="h-5 rounded-full border-purple-500/45 bg-purple-500/15 px-2.5 text-[11px] font-semibold text-purple-700 dark:text-purple-200 shrink-0"
          >
            <Sparkles className="size-3" />
            <span>Decision</span>
          </Badge>
        )}
        {taken && !decided && (
          <Badge variant="outline" className="h-5 rounded-full border-purple-500/50 px-2 text-[11px] text-purple-700 dark:text-purple-200 shrink-0">
            Handed over ↓
          </Badge>
        )}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------- tree-rail rules

const Statements: React.FC<{ node: Block; path: string; run: Run | null; constants: Program['constants']; activeRail: boolean }> = ({
  node,
  path,
  run,
  constants,
  activeRail,
}) => (
  <div className={`mt-2 flex flex-col gap-2.5 border-l-2 pl-2.5 sm:pl-4 ${activeRail ? 'border-emerald-500/60' : 'border-border'}`}>
    {node.statements.map((statement, index) => (
      <RuleTree key={index} node={statement} path={`${path}/statements/${index}`} run={run} constants={constants} />
    ))}
    {node.result && (
      <Result
        value={node.result.value}
        path={`${path}/result`}
        run={run}
        constants={constants}
        comment={node.result.comment}
        otherwise={node.statements.length > 0}
      />
    )}
  </div>
)

const RuleBranch: React.FC<{
  keyword: 'IF' | 'ELSE IF'
  ruleNumber?: number
  condition: Expr
  block: Block
  ifPath: string
  branchIndex: number
  constants: Program['constants']
  hasBorderTop?: boolean
}> = ({ keyword, ruleNumber, condition, block, ifPath, branchIndex, constants, hasBorderTop }) => {
  const { run, traceView, toggled, toggleOpen } = useContext(TraceFilter)
  const conditionPath = `${ifPath}/branches/${branchIndex}/condition`
  const blockPath = `${ifPath}/branches/${branchIndex}/block`
  const result = run?.conditions.get(conditionPath)
  const stopped = run?.stoppedAt === conditionPath
  const active = !!run && isBranchOnActivePath(ifPath, branchIndex, block, run)
  const dimmed = !!run && !active && !stopped
  const collapsible = !!run && dimmed

  const overrideKey = `${traceView}:${conditionPath}`
  const defaultOpen = !collapsible || traceView === 'all'
  const isOpen = overrideKey in toggled ? toggled[overrideKey] : defaultOpen

  const headerRow = (
    <div className={`flex items-start justify-between gap-2 ${dimmed ? 'opacity-60' : ''}`}>
      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1.5 min-w-0 flex-1 leading-6">
        {ruleNumber !== undefined && (
          <Badge variant="outline" className="h-5 rounded-md px-1.5 font-mono text-[11px] font-semibold tabular-nums text-foreground shrink-0">
            {ruleNumber}
          </Badge>
        )}
        <KeywordBadge>{keyword}</KeywordBadge>
        <ClauseMarks.Provider value={marksOf(condition, run, constants, result)}>
          <Expression expr={condition} run={run} constants={constants} />
        </ClauseMarks.Provider>
      </div>
      <div className="flex items-center gap-1.5 shrink-0 pt-0.5">
        <StatusBadge result={result} stopped={stopped} />
        {collapsible && (
          <CollapsibleTrigger asChild>
            <button
              type="button"
              aria-label={isOpen ? 'Collapse skipped branch' : 'Expand skipped branch'}
              className="inline-flex size-5 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
            >
              {isOpen ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
            </button>
          </CollapsibleTrigger>
        )}
      </div>
    </div>
  )

  return (
    <div>
      {hasBorderTop && <Separator className="mb-2.5" />}
      {collapsible ? (
        <Collapsible open={isOpen} onOpenChange={() => toggleOpen(overrideKey, isOpen)}>
          {headerRow}
          <CollapsibleContent>
            <Statements node={block} path={blockPath} run={run} constants={constants} activeRail={active} />
          </CollapsibleContent>
        </Collapsible>
      ) : (
        <>
          {headerRow}
          <Statements node={block} path={blockPath} run={run} constants={constants} activeRail={active} />
        </>
      )}
    </div>
  )
}

const RuleElse: React.FC<{
  node: If
  ifPath: string
  constants: Program['constants']
}> = ({ node, ifPath, constants }) => {
  const { run, traceView, toggled, toggleOpen } = useContext(TraceFilter)
  if (!node.else) return null

  const elsePath = `${ifPath}/else`
  const active = !!run && isElseOnActivePath(node, ifPath, run)
  const dimmed = !!run && !active
  const collapsible = !!run && dimmed

  const overrideKey = `${traceView}:${elsePath}`
  const defaultOpen = !collapsible || traceView === 'all'
  const isOpen = overrideKey in toggled ? toggled[overrideKey] : defaultOpen

  const headerRow = (
    <div className={`flex items-center justify-between gap-2 ${dimmed ? 'opacity-60' : ''}`}>
      <KeywordBadge>OTHERWISE</KeywordBadge>
      {collapsible && (
        <CollapsibleTrigger asChild>
          <button
            type="button"
            aria-label={isOpen ? 'Collapse skipped branch' : 'Expand skipped branch'}
            className="inline-flex size-5 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
          >
            {isOpen ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
          </button>
        </CollapsibleTrigger>
      )}
    </div>
  )

  return (
    <div>
      <Separator className="mb-2.5" />
      {collapsible ? (
        <Collapsible open={isOpen} onOpenChange={() => toggleOpen(overrideKey, isOpen)}>
          {headerRow}
          <CollapsibleContent>
            <Statements node={node.else} path={elsePath} run={run} constants={constants} activeRail={active} />
          </CollapsibleContent>
        </Collapsible>
      ) : (
        <>
          {headerRow}
          <Statements node={node.else} path={elsePath} run={run} constants={constants} activeRail={active} />
        </>
      )}
    </div>
  )
}

const RuleTree: React.FC<{ node: If; path: string; run: Run | null; constants: Program['constants']; ruleNumber?: number }> = ({
  node,
  path,
  constants,
  ruleNumber,
}) => (
  <div className="flex flex-col gap-2.5">
    <Comment text={node.comment} />
    {node.branches.map((branch, index) => (
      <RuleBranch
        key={index}
        keyword={index === 0 ? 'IF' : 'ELSE IF'}
        ruleNumber={index === 0 ? ruleNumber : undefined}
        condition={branch.condition}
        block={branch.block}
        ifPath={path}
        branchIndex={index}
        constants={constants}
        hasBorderTop={index > 0}
      />
    ))}
    <RuleElse node={node} ifPath={path} constants={constants} />
  </div>
)

const TopLevelRuleCard: React.FC<{ node: If; index: number; constants: Program['constants'] }> = ({ node, index, constants }) => {
  const { run, traceView, toggled, toggleOpen } = useContext(TraceFilter)
  const ifPath = `/statements/${index}`
  const active = !!run && isIfOnActivePath(node, ifPath, run)
  const firstBranch = node.branches[0]
  const firstCondPath = `${ifPath}/branches/0/condition`
  const firstResult = run?.conditions.get(firstCondPath)
  const firstStopped = run?.stoppedAt === firstCondPath
  const collapsible = !!run && !active

  const overrideKey = `${traceView}:${ifPath}`
  const defaultOpen = !collapsible || traceView === 'all'
  const isOpen = overrideKey in toggled ? toggled[overrideKey] : defaultOpen

  if (collapsible && !isOpen) {
    return (
      <Card size="sm" className="transition-colors hover:border-border">
        <Collapsible open={false} onOpenChange={() => toggleOpen(overrideKey, false)}>
          <CardContent>
            <div className="opacity-65">
              <Comment text={node.comment} />
              <div className="flex items-start justify-between gap-2">
                <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1.5 min-w-0 flex-1 leading-6">
                  <Badge variant="outline" className="h-5 rounded-md px-1.5 font-mono text-[11px] font-semibold tabular-nums text-foreground shrink-0">
                    {index + 1}
                  </Badge>
                  <KeywordBadge>IF</KeywordBadge>
                  <ClauseMarks.Provider value={marksOf(firstBranch.condition, run, constants, firstResult)}>
                    <Expression expr={firstBranch.condition} run={run} constants={constants} />
                  </ClauseMarks.Provider>
                </div>
                <div className="flex items-center gap-1.5 shrink-0 pt-0.5">
                  <StatusBadge result={firstResult} stopped={firstStopped} />
                  <CollapsibleTrigger asChild>
                    <button
                      type="button"
                      aria-label="Expand rule"
                      className="inline-flex size-5 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
                    >
                      <ChevronRight className="size-3.5" />
                    </button>
                  </CollapsibleTrigger>
                </div>
              </div>
            </div>
          </CardContent>
        </Collapsible>
      </Card>
    )
  }

  return (
    <Card size="sm" className={active ? 'ring-emerald-500/35' : undefined}>
      <CardContent>
        {collapsible ? (
          <Collapsible open={true} onOpenChange={() => toggleOpen(overrideKey, true)}>
            <div className="mb-1 flex items-center justify-end">
              <CollapsibleTrigger asChild>
                <button type="button" className="inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground transition-colors">
                  <ChevronDown className="size-3" />
                  <span>Collapse rule #{index + 1}</span>
                </button>
              </CollapsibleTrigger>
            </div>
            <RuleTree node={node} path={ifPath} run={run} constants={constants} ruleNumber={index + 1} />
          </Collapsible>
        ) : (
          <RuleTree node={node} path={ifPath} run={run} constants={constants} ruleNumber={index + 1} />
        )}
      </CardContent>
    </Card>
  )
}

type TraceItem = number | 'fallback'
type TraceGroup = { kind: 'shown' | 'skipped' | 'unreached'; items: TraceItem[] }

/** Top-level rules and the fallback in order; under Taken path, runs of skipped or unreached ones fold into one group. */
function traceGroups(ast: Program, run: Run | null, traceView: TraceView): TraceGroup[] {
  const folding = run !== null && traceView === 'taken'
  const kindOf = (item: TraceItem): TraceGroup['kind'] => {
    if (!folding) return 'shown'
    if (item === 'fallback') return pathMatches(run.exit, '/result') || pathMatches(run.stoppedAt, '/result') ? 'shown' : 'unreached'
    const path = `/statements/${item}`
    if (isIfOnActivePath(ast.statements[item], path, run)) return 'shown'
    return run.conditions.has(`${path}/branches/0/condition`) ? 'skipped' : 'unreached'
  }
  const groups: TraceGroup[] = []
  for (const item of [...ast.statements.keys(), 'fallback' as const]) {
    const kind = kindOf(item)
    const last = groups[groups.length - 1]
    if (last && last.kind === kind) last.items.push(item)
    else groups.push({ kind, items: [item] })
  }
  return groups
}

export const ProgramOutline: React.FC<{
  ast: Program
  run: Run | null
  functions: SystemFunction[]
  traceView?: TraceView
  applied?: 'cut' | 'hike' | null
}> = ({ ast, run, functions, traceView: controlledView, applied = null }) => {
  const [ownView, setTraceView] = useState<TraceView>('taken')
  const traceView = controlledView ?? ownView
  const [toggled, setToggled] = useState<Record<string, boolean>>({})

  const toggleOpen = (key: string, currentOpen: boolean) => {
    setToggled((prev) => ({ ...prev, [key]: !currentOpen }))
  }

  return (
    <Functions.Provider value={functions}>
      <TraceFilter.Provider value={{ run, traceView, toggled, toggleOpen, applied }}>
        <div className="flex flex-col gap-3">
          {ast.constants.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
              <span>Settings</span>
              {ast.constants.map((constant) => {
                const value = run?.constants?.[constant.name]
                return (
                  <span
                    key={constant.name}
                    title={constant.comment ?? `const ${constant.name}`}
                    className="inline-flex items-center gap-1 rounded-md border border-border bg-muted/40 px-2 py-0.5"
                  >
                    <span>{humanize(constant.name).toLowerCase()} =</span>
                    <span className="font-mono text-foreground">
                      {value !== undefined ? (
                        formatValue(value, unitOf(constant.name))
                      ) : (
                        <Expression expr={constant.value} run={null} constants={ast.constants} unit={unitOf(constant.name)} />
                      )}
                    </span>
                  </span>
                )
              })}
            </div>
          )}

          {ast.statements.length === 0 ? (
            <div className="flex flex-col gap-1.5">
              <span className="text-xs text-muted-foreground">No rules, always:</span>
              <Result
                value={ast.result.value}
                path="/result"
                run={run && run.exit === null ? { ...run, exit: '/result' } : run}
                constants={ast.constants}
                comment={ast.result.comment}
              />
            </div>
          ) : (
            <section className="flex flex-col gap-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Rules · first match wins</h4>
                {run && controlledView === undefined && (
                  <SegmentedControl
                    value={traceView}
                    ariaLabel="Rules trace filter"
                    options={[
                      { value: 'taken', label: 'Taken path' },
                      { value: 'all', label: 'All rules' },
                    ]}
                    onChange={setTraceView}
                  />
                )}
              </div>

              <div className="flex flex-col gap-2.5">
                {traceGroups(ast, run, traceView).map((group) => {
                  const render = (item: TraceItem) =>
                    item === 'fallback' ? (
                      <Card key="fallback" size="sm">
                        <CardHeader className="pb-0">
                          <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Fallback · when no rule decided</span>
                        </CardHeader>
                        <CardContent>
                          <Result value={ast.result.value} path="/result" run={run} constants={ast.constants} comment={ast.result.comment} />
                        </CardContent>
                      </Card>
                    ) : (
                      <TopLevelRuleCard key={item} node={ast.statements[item]} index={item} constants={ast.constants} />
                    )
                  if (group.kind === 'shown') return group.items.map(render)
                  const key = `${traceView}:group:${group.items[0]}`
                  const isOpen = toggled[key] ?? false
                  const rules = group.items.filter((item) => item !== 'fallback').length
                  return (
                    <div key={key} className="flex flex-col gap-2.5">
                      <button
                        type="button"
                        aria-expanded={isOpen}
                        onClick={() => toggleOpen(key, isOpen)}
                        className="flex w-full items-center gap-1.5 rounded-lg border border-dashed border-border px-3 py-2 text-left text-xs text-muted-foreground transition-colors hover:bg-muted/40 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
                      >
                        {isOpen ? <ChevronDown className="size-3.5 shrink-0" /> : <ChevronRight className="size-3.5 shrink-0" />}
                        <span>{summaryText(group.kind, rules, group.items.includes('fallback'))}</span>
                      </button>
                      {isOpen && group.items.map(render)}
                    </div>
                  )
                })}
              </div>
            </section>
          )}
        </div>
      </TraceFilter.Provider>
    </Functions.Provider>
  )
}

// ---------------------------------------------------------------------------- verdict

const DIRECTIONS: Record<ProgramEvaluation['action'], string> = {
  Cut: 'Cut · above cheapest rival',
  Hike: 'Hike · at or below cheapest rival',
  RecoverToFloor: 'Recover to floor',
  ProbeFloor: 'Probe the floor',
  ReturnFromProbe: 'Return from a floor probe',
  None: 'None',
}

export const Verdict: React.FC<{ evaluation: ProgramEvaluation; compact?: boolean; embedded?: boolean; title?: string }> = ({
  evaluation,
  compact,
  embedded,
  title,
}) => {
  const { currentPrice, targetPrice, competitorPrice, lowerPrice, upperPrice, strategy } = evaluation
  const reason = noChangeText(evaluation)
  const size = compact ? 'text-lg sm:text-xl' : 'text-xl'
  const delta = targetPrice === null ? 0 : targetPrice - currentPrice
  return (
    <div className={embedded ? '' : 'rounded-xl border border-border bg-card p-4'}>
      {title && <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</p>}
      {reason === null ? (
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <span className={`${size} font-semibold text-foreground`}>
            {evaluation.action === 'Hike' ? 'Hike' : 'Cut'}
            {strategy && ` · ${strategyText(languageName(strategy))}`}
          </span>
          <span className="inline-flex flex-wrap items-baseline gap-2">
            <span className="font-mono text-sm text-muted-foreground">
              {money(currentPrice)} → <span className="text-foreground font-semibold">{money(targetPrice!)}</span>
            </span>
            {!compact && delta !== 0 && (
              <span className="font-mono text-xs text-muted-foreground">
                ({delta < 0 ? '−' : '+'}
                {money(Math.abs(delta))})
              </span>
            )}
            {evaluation.paid && (
              <span className="rounded-md border border-amber-500/35 bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-800 dark:text-amber-200">
                paid change
              </span>
            )}
          </span>
        </div>
      ) : (
        <div>
          <span className={`${size} font-semibold text-foreground`}>No price change</span>
          <p className="mt-1 text-xs text-muted-foreground">{reason}</p>
        </div>
      )}
      {!compact && (
        <dl className="mt-3 grid grid-cols-1 gap-3 border-t border-border/70 pt-3 text-xs sm:grid-cols-3">
          <div>
            <dt className="text-muted-foreground">Cheapest rival</dt>
            <dd className="mt-0.5 font-mono text-sm text-foreground">{competitorPrice === null ? 'none' : money(competitorPrice)}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Allowed range</dt>
            <dd className="mt-0.5 font-mono text-sm text-foreground">
              {lowerPrice === null || upperPrice === null ? '—' : `${money(lowerPrice)} – ${money(upperPrice)}`}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Engine direction</dt>
            <dd className="mt-0.5 text-sm text-foreground">{DIRECTIONS[evaluation.action]}</dd>
          </div>
        </dl>
      )}
    </div>
  )
}
