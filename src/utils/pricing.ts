import { ApiError } from '../api/client'
import { programsApi, type StrategyProgram } from '../api/strategyPrograms'
import type { Program } from '../strategyLanguage/ast'
import { editorCatalog, type Catalog, type SystemFunction } from '../strategyLanguage/catalog'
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
  KINDS[unitOf(fn.name) ?? ''] ?? (fn.resultType === 'bool' ? 'yes / no' : fn.resultType === 'decimal' ? 'decimal' : 'number')

/** Fills the editor palette for one language version: functions, strategies and the programs it may call, with their constants. */
export async function loadEditorCatalog(languageVersion: number, functions?: SystemFunction[]): Promise<Catalog> {
  const [systemFunctions, strategies, cards] = await Promise.all([
    functions ?? programsApi.systemFunctions(languageVersion),
    programsApi.strategies(),
    programsApi.list({ languageVersion }),
  ])
  // shortcut: one detail request per program for its constants; fine for tens of programs, add a constants view to the list if it grows
  const programs = await Promise.all(cards.map((card) => programsApi.get(card.id)))
  Object.assign(editorCatalog, {
    systemFunctions,
    strategies,
    programs: programs.map(({ slug, name, languageVersion: version, constants }) => ({ slug, name, languageVersion: version, constants })),
  })
  return editorCatalog
}

/** API trees carry source spans; the blocks do not. */
export const withoutSpans = <T,>(node: T): T =>
  JSON.parse(JSON.stringify(node, (key, value) => (key === 'span' ? undefined : value)))

/** The saved program as a tree: the detail carries only its text. Null when the text no longer parses. */
export async function programAst(program: StrategyProgram): Promise<Program | null> {
  const { ast } = await programsApi.validate({ source: program.source, program: program.id, mode: 'Live' })
  return ast && withoutSpans(ast)
}
