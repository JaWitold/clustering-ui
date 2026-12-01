// Plain-language view of program parts for operators: names without snake_case, values with their units.
import type { Action, Expr, ProgramCall } from './ast.ts'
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

export type NoChangeReason =
  | 'stay'
  | 'direction_not_in_action'
  | 'strategy_declined'
  | 'not_without_free_changes'
  | 'paid_limit'
  | 'no_data'
  | 'arithmetic_error'
  | 'function_failure'
  | 'invalid_program'

// spec §10.9: every reason the price does not change, in the operator's words
const REASONS: Record<NoChangeReason, string> = {
  stay: 'The program returned "stay".',
  direction_not_in_action: 'The program chose no strategy for this direction.',
  strategy_declined: 'The strategy declined: its own guards, or the target equals the current price.',
  not_without_free_changes: 'No free price changes left and this strategy does not work without them.',
  paid_limit: 'No free price changes left and the daily limit of paid changes is reached.',
  no_data: 'A function had no data for this auction, so the program stopped safely.',
  arithmetic_error: 'A calculation failed (e.g. division by zero), so the program stopped safely.',
  function_failure: 'A function failed, so the program stopped safely.',
  invalid_program: 'The program does not compile in its language version.',
}
export const reasonText = (reason: NoChangeReason): string => REASONS[reason] ?? reason
