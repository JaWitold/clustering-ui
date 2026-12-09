// Plain-language view of program parts for operators: names without snake_case, values with their units.
import type { Action, Expr, ProgramCall } from './ast.ts'
import { languageName, type InterruptionKind, type ProgramEvaluation } from './programs.ts'
import { money } from '../utils/featureFormat.ts'

export type Unit = 'money' | 'duration' | 'ratio' | 'utc' | null
export type Value = number | boolean | string | null

// the unit lives in the name of a function or constant (spec U2, U3)
const SUFFIXES: [string, Unit][] = [
  ['_in_cents', 'money'],
  ['_in_seconds', 'duration'],
  ['_ratio', 'ratio'],
]

export function unitOf(name: string): Unit {
  if (name === 'hour_of_day' || name === 'day_of_week') return 'utc'
  return SUFFIXES.find(([suffix]) => name.endsWith(suffix))?.[1] ?? null
}

/** `since_last_change_in_seconds` → `Since last change`. */
export function humanize(name: string): string {
  const suffix = SUFFIXES.find(([end]) => name.endsWith(end))?.[0]
  const words = (suffix ? name.slice(0, -suffix.length) : name).replaceAll('_', ' ').trim()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

export function formatDuration(seconds: number): string {
  if (seconds !== Math.trunc(seconds) || Math.abs(seconds) < 60) return `${seconds}s`
  const parts: string[] = []
  let rest = Math.abs(seconds)
  for (const [size, label] of [[86400, 'd'], [3600, 'h'], [60, 'm'], [1, 's']] as const) {
    if (rest >= size) parts.push(`${Math.floor(rest / size)}${label}`)
    rest %= size
  }
  return (seconds < 0 ? '−' : '') + parts.join(' ')
}

export function formatValue(value: Value, unit: Unit = null): string {
  if (value === null) return 'no data'
  if (typeof value === 'boolean') return value ? 'yes' : 'no'
  const number = Number(value)
  if (unit === 'money') return money(number)
  if (unit === 'duration') return formatDuration(number)
  if (unit === 'ratio') return `${+(number * 100).toFixed(2)}%`
  if (unit === 'utc') return `${number} UTC`
  return String(value)
}

/** Unit of an expression, from the functions and constants in it: `my_price_in_cents() - floor_in_cents()` is money. */
export function unitOfExpr(expr: Expr): Unit {
  if (expr.type === 'sys_call' || expr.type === 'const_ref') return unitOf(expr.name)
  if (expr.type === 'binary' && (expr.op === '+' || expr.op === '-')) return unitOfExpr(expr.left) ?? unitOfExpr(expr.right)
  if (expr.type === 'unary' && expr.op === 'neg') return unitOfExpr(expr.operand)
  return null
}

export const PRECEDENCE: Record<string, number> = { or: 1, and: 2, '==': 3, '!=': 3, '<': 3, '<=': 3, '>': 3, '>=': 3, '+': 4, '-': 4, '*': 5, '/': 5 }

const OPERATORS: Record<string, string> = { '==': 'is', '!=': 'is not', '<=': '≤', '>=': '≥', '-': '−', '*': '×', '/': '÷' }
export const operatorText = (op: string): string => OPERATORS[op] ?? op

export const strategyText = (name: string): string => humanize(name).toLowerCase()

export function actionText(value: Action | ProgramCall): string {
  if (value.type === 'program_call') return `Run program ${value.slug}`
  const parts = [value.cut && `cut: ${strategyText(value.cut)}`, value.hike && `hike: ${strategyText(value.hike)}`].filter(Boolean)
  return parts.length ? parts.join(' · ') : 'stay (no change)'
}

const INTERRUPTIONS: Record<InterruptionKind, string> = {
  NoData: 'A function had no data for this auction, so the program stopped safely.',
  ArithmeticError: 'A calculation failed (e.g. division by zero), so the program stopped safely.',
  FunctionFailure: 'A function failed, so the program stopped safely.',
  InvalidProgram: 'The program does not compile in its language version.',
  MissingProgram: 'A program it calls does not exist in this language version.',
}

/** Why an evaluation leaves the price as it is, in the operator's words; null when the price changes. */
export function noChangeText(evaluation: ProgramEvaluation): string | null {
  if (evaluation.targetPrice !== null) return null
  const { action, strategy, trace } = evaluation
  if (trace?.interruption) {
    const fn = trace.interruption.function ? ` (${languageName(trace.interruption.function)})` : ''
    return INTERRUPTIONS[trace.interruption.kind] + fn
  }
  if (action === 'None') return 'The engine needs no change now: the offer is placed as well as it can be, waits for a cooldown, or has no free changes left.'
  if (!trace) return 'The engine handled the offer without running a program.'
  if (trace.action && !trace.action.cut && !trace.action.hike) return 'The program returned "stay".'
  if (!strategy) return 'The program chose no strategy for this direction.'
  return 'The strategy declined: its own guards, or the target equals the current price.'
}
