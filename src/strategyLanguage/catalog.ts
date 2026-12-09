// Editor catalogue: the shapes of the strategy-language API (system functions, strategies) and the programs a program may call.
import type { ProgramConstant } from './programs.ts'

export type SystemFunction = {
  id: number
  number: number
  name: string
  label: string
  description: string
  category: string
  resultType: 'int' | 'decimal' | 'bool'
  parameterTypes: string[]
  sinceVersion: number
  deprecatedSinceVersion: number | null
  deprecationNote: string | null
  replacement: string | null
}
export type Strategy = { direction: 'cut' | 'hike'; number: number; name: string; worksWithoutFreeChanges: boolean }
export type CallableProgram = { slug: string; name: string; languageVersion: number; constants: ProgramConstant[] }
export type Catalog = { systemFunctions: SystemFunction[]; strategies: Strategy[]; programs: CallableProgram[] }

/** Read by the Blockly blocks when they render; filled from the API by `loadEditorCatalog()` before an editor opens. */
export const editorCatalog: Catalog = { systemFunctions: [], strategies: [], programs: [] }
