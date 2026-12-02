import { ApiError } from '../api/client'
import type { StrategyProgram } from '../api/strategyPrograms'
import type { Program } from '../strategyLanguage/ast'
import { fixtureCatalog, type SystemFunction } from '../strategyLanguage/catalog'
import { unitOf } from '../strategyLanguage/describe'
import type { Hole } from '../strategyLanguage/mapping'

export const EMPTY_PROGRAM: Program = {
  type: 'program',
  version: 1,
  constants: [],
  statements: [],
  result: { type: 'return', value: { type: 'action', cut: null, hike: null }, comment: null },
}

const SOCKETS: Record<string, string> = { RESULT: 'result', VALUE: 'value', NAME: 'name', A: 'value', B: 'value', ELSE: '"otherwise" branch' }

export const holeText = (hole: Hole) => {
  const socket = SOCKETS[hole.input] ?? (hole.input.startsWith('IF') ? 'condition' : hole.input.startsWith('DO') ? '"then" branch' : hole.input.toLowerCase())
  return `Empty ${socket}`
}

export const programErrorText = (caught: unknown) =>
  caught instanceof ApiError && Array.isArray(caught.data)
    ? caught.data.map((d: { message: string }) => d.message).join(' · ')
    : caught instanceof Error
      ? caught.message
      : String(caught)

export const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

const KINDS: Record<string, string> = { money: '€', duration: 'seconds', ratio: 'ratio', utc: 'UTC' }
export const kindOfFunction = (fn: SystemFunction) =>
  KINDS[unitOf(fn.name) ?? ''] ?? (fn.returnType === 'bool' ? 'yes / no' : fn.returnType === 'decimal' ? 'decimal' : 'number')

/** Syncs callable programs into the Blockly editor palette until the catalogue API exists (graph-v2 task 26). */
export function publishCallable(programs: StrategyProgram[]) {
  fixtureCatalog.programs = programs.map((program) => ({
    slug: program.slug,
    name: program.name,
    languageVersion: program.languageVersion,
    constants: program.ast.constants.map((constant) => ({
      name: constant.name,
      type: constant.value.type === 'literal' ? (constant.value.kind === 'bool' ? 'bool' : constant.value.kind) : 'int',
      value: constant.value.type === 'literal' ? constant.value.value : '',
    })),
  }))
}

export const pricingBtn = {
  primary:
    'inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground hover:bg-primary/90 disabled:cursor-not-allowed disabled:pointer-events-none disabled:opacity-40',
  secondary:
    'inline-flex items-center gap-1.5 rounded-lg border border-border bg-transparent px-3 py-1.5 text-xs font-semibold text-foreground hover:bg-muted/60 disabled:cursor-not-allowed disabled:pointer-events-none disabled:opacity-40',
  ghost:
    'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-muted-foreground hover:bg-muted/50 hover:text-foreground disabled:pointer-events-none disabled:opacity-40',
}

export const pricingInput =
  'rounded-lg border border-border bg-background px-3 py-1.5 text-xs text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none'
