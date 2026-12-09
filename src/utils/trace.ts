// Execution-trace helpers for the rules outline: per-clause results and the Taken path summary rows.
// The backend trace records whole conditions only, so clause results are worked out here from the traced
// function values and settings, and shown only when they agree with the traced condition.

import type { Expr, Program } from '../strategyLanguage/ast'
import type { Value } from '../strategyLanguage/describe'

export type EvalContext = {
  /** Traced values of argument-free functions, by language name; null = no data. */
  functions: Record<string, Value>
  /** Traced settings, when the trace has them. */
  constants: Record<string, Value> | null
  /** Declared settings, used when the trace does not carry a value. */
  declared: Program['constants']
}

const num = (value: Value | undefined): number | undefined => {
  if (typeof value === 'number') return value
  if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) return Number(value)
  return undefined
}

/** The node itself when it is an AND/OR, else null. */
const logicOf = (expr: Expr) => (expr.type === 'binary' && (expr.op === 'and' || expr.op === 'or') ? expr : null)

/** Value of `expr`, or undefined when it cannot be known from the trace. Short-circuits like the engine. */
export function evaluate(expr: Expr, ctx: EvalContext): Value | undefined {
  switch (expr.type) {
    case 'literal':
      return expr.kind === 'bool' ? expr.value : num(expr.value)
    case 'const_ref': {
      if (ctx.constants && expr.name in ctx.constants) return ctx.constants[expr.name] ?? undefined
      const declared = ctx.declared.find((constant) => constant.name === expr.name)
      return declared ? evaluate(declared.value, { ...ctx, constants: null, declared: ctx.declared.filter((constant) => constant !== declared) }) : undefined
    }
    case 'sys_call':
      // Functions with arguments are not keyed by their arguments in the trace.
      return expr.args.length === 0 && expr.name in ctx.functions ? (ctx.functions[expr.name] ?? undefined) : undefined
    case 'unary': {
      const operand = evaluate(expr.operand, ctx)
      if (expr.op === 'not') return typeof operand === 'boolean' ? !operand : undefined
      const n = num(operand)
      return n === undefined ? undefined : -n
    }
    case 'binary': {
      if (logicOf(expr)) {
        const left = evaluate(expr.left, ctx)
        if (typeof left !== 'boolean') return undefined
        if (expr.op === 'and' ? !left : left) return left
        const right = evaluate(expr.right, ctx)
        return typeof right === 'boolean' ? right : undefined
      }
      const left = evaluate(expr.left, ctx)
      const right = evaluate(expr.right, ctx)
      if ((expr.op === '==' || expr.op === '!=') && typeof left === 'boolean' && typeof right === 'boolean') {
        return expr.op === '==' ? left === right : left !== right
      }
      const a = num(left)
      const b = num(right)
      if (a === undefined || b === undefined) return undefined
      // shortcut: plain float maths; decimals right at a boundary could round the other way. Exact decimals if marks ever disagree with the engine.
      switch (expr.op) {
        case '==': return a === b
        case '!=': return a !== b
        case '<': return a < b
        case '<=': return a <= b
        case '>': return a > b
        case '>=': return a >= b
        case '+': return a + b
        case '-': return a - b
        case '*': return a * b
        // Integer vs decimal division rules are the engine's; do not guess them.
        default: return undefined
      }
    }
  }
}

/**
 * Pass/fail per clause of an AND/OR condition, keyed by the clause's AST node. Clauses the engine skipped
 * (short-circuit) or whose value is unknown get no entry. Empty when the condition is not compound, was not
 * traced, or the worked-out result disagrees with the traced one.
 */
export function clauseMarks(condition: Expr, ctx: EvalContext, traced: boolean | undefined): Map<Expr, boolean> {
  const marks = new Map<Expr, boolean>()
  if (traced === undefined || !logicOf(condition) || evaluate(condition, ctx) !== traced) return marks
  const walk = (expr: Expr): Value | undefined => {
    const logic = logicOf(expr)
    if (!logic) {
      const value = evaluate(expr, ctx)
      if (typeof value === 'boolean') marks.set(expr, value)
      return value
    }
    const left = walk(logic.left)
    if (typeof left !== 'boolean') return undefined
    if (logic.op === 'and' ? !left : left) return left
    return walk(logic.right)
  }
  walk(condition)
  return marks
}

/** Taken path summary row: `1 rule skipped · condition false`, `2 rules and fallback not reached`, `Fallback not reached`. */
export function summaryText(kind: 'skipped' | 'unreached', rules: number, withFallback = false): string {
  const counted = `${rules} ${rules === 1 ? 'rule' : 'rules'}`
  if (kind === 'skipped') return `${counted} skipped · condition false`
  if (!withFallback) return `${counted} not reached`
  return rules === 0 ? 'Fallback not reached' : `${counted} and fallback not reached`
}
