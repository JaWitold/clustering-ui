// Blockly blocks of strategy language v1: one block per grammar production (spec §6).
import * as Blockly from 'blockly'
import type { Catalog, SystemFunction } from './catalog.ts'
import { FUNCTION_PREFIX, OVERRIDE_PREFIX, negateNumber, normalizeNumber } from './mapping.ts'

export const CONNECTION_CHECKER = 'strategy_language'

const KEYWORDS = new Set([
  'version', 'const', 'if', 'then', 'elseif', 'else', 'end', 'return', 'stay', 'cut', 'hike', 'fn', 'and', 'or', 'not', 'true', 'false',
  'let', 'use', 'import', 'default', 'null', 'paid', 'do', 'while', 'for', 'function',
])

const VALUE = ['Number', 'Boolean']
const NESTED = ['sl_if', 'sl_return']

export const BLOCK_THEME = {
  canvas: '#09090b',
  surface: '#18181b',
  programSurface: '#121215',
  border: '#27272a',
  programBorder: '#3f3f46',
  text: '#fafafa',
  accent: {
    program: '#a1a1aa',
    statement: '#71717a',
    action: '#a78bfa',
    logic: '#34d399',
    number: '#60a5fa',
    constant: '#fbbf24',
    function: '#2dd4bf',
    fnPrice: '#14b8a6',
    fnCompetitors: '#38bdf8',
    fnPriceChanges: '#f59e0b',
    fnMargin: '#10b981',
    fnTime: '#f472b6',
    missing: '#fb7185',
  },
} as const
export const FUNCTION_CATEGORIES: [string, string][] = [
  ['price', 'Price and corridor'],
  ['competitors', 'Competitors'],
  ['price_changes', 'Price changes'],
  ['margin', 'Margin'],
  ['time', 'Time'],
]

export function isValidName(name: string): boolean {
  return /^[a-z][a-z0-9_]{0,63}$/.test(name) && !KEYWORDS.has(name) && !/^v[0-9]+$/.test(name)
}

/** Dropdown that keeps a value missing from its options: an unknown program or constant is the backend's error to report. */
class LooseDropdown extends Blockly.FieldDropdown {
  protected override doClassValidation_(newValue?: string): string | null {
    return newValue ?? null
  }

  // Blockly picks the label from cached options, which may predate this value: regenerate them with it first.
  protected override doValueUpdate_(newValue: string): void {
    this.value_ = newValue
    this.getOptions(false)
    super.doValueUpdate_(newValue)
  }
}

function looseDropdown(options: (field: Blockly.FieldDropdown) => string[], empty: string): Blockly.FieldDropdown {
  return new LooseDropdown(function (this: Blockly.FieldDropdown) {
    const values = options(this)
    const current = this.getValue()
    if (current && !values.includes(current)) values.push(current)
    return values.length ? values.map((value) => [value, value]) : [[empty, '']]
  })
}

/** A `return` may end a nested block only: at the top level it would be code after `return` (spec §6). */
class StrategyConnectionChecker extends Blockly.ConnectionChecker {
  override doTypeChecks(a: Blockly.Connection, b: Blockly.Connection): boolean {
    if (!super.doTypeChecks(a, b)) return false
    const [parent, child] = a.type === Blockly.ConnectionType.PREVIOUS_STATEMENT ? [b, a] : [a, b]
    if (child.type !== Blockly.ConnectionType.PREVIOUS_STATEMENT) return true
    const owner = parent.getSourceBlock()
    const topLevel = owner.type === 'sl_program' || (parent === owner.nextConnection && owner.getSurroundParent()?.type === 'sl_program')
    if (!topLevel) return true
    let last = child.getSourceBlock()
    for (let next = last.getNextBlock(); next; next = next.getNextBlock()) last = next
    return last.type !== 'sl_return'
  }
}

/** Number block inside a negation block becomes a negative number at once (spec §3.2, §6). */
export function foldNegations(workspace: Blockly.Workspace): void {
  for (let folded = true; folded; ) {
    folded = false
    for (const negation of workspace.getBlocksByType('sl_negate')) {
      const number = negation.getInputTargetBlock('A')
      if (number?.type !== 'sl_number' || !number.outputConnection) continue
      const target = negation.outputConnection?.targetConnection
      number.setFieldValue(negateNumber(number.getFieldValue('NUM')), 'NUM')
      number.unplug()
      negation.unplug()
      target?.connect(number.outputConnection)
      negation.dispose()
      folded = true
    }
  }
}

function setStatementChecks(block: Blockly.Block): void {
  for (const input of block.inputList) {
    if (input.name === 'ELSE' || input.name.startsWith('DO')) input.setCheck(NESTED)
  }
}

let defined = false

export function defineBlocks(catalog: Catalog): void {
  if (defined) return
  defined = true

  Blockly.registry.register(Blockly.registry.Type.CONNECTION_CHECKER, CONNECTION_CHECKER, StrategyConnectionChecker)

  // the built-in `if` mutator adds these labels; the blocks read like the text of the language
  Blockly.Msg.CONTROLS_IF_MSG_THEN = 'then'
  Blockly.Msg.CONTROLS_IF_MSG_ELSEIF = 'elseif'
  Blockly.Msg.CONTROLS_IF_MSG_ELSE = 'else'

  Blockly.Extensions.register('sl_if_statement_checks', function (this: Blockly.Block) {
    const block = this as Blockly.Block & { updateShape_: () => void }
    const updateShape = block.updateShape_
    block.updateShape_ = function () {
      updateShape.call(this)
      setStatementChecks(this)
    }
    setStatementChecks(block)
  })

  const strategyOptions = (direction: string) => [
    ['no change', ''],
    ...catalog.strategies.filter((strategy) => strategy.direction === direction).map((strategy) => [strategy.name, strategy.name]),
  ]
  const binary = (type: string, ops: string[], inputCheck: string | string[], output: string, style: string) => ({
    type,
    message0: '%1 %2 %3',
    args0: [
      { type: 'input_value', name: 'A', check: inputCheck },
      { type: 'field_dropdown', name: 'OP', options: ops.map((op) => [op, op]) },
      { type: 'input_value', name: 'B', check: inputCheck },
    ],
    inputsInline: true,
    output,
    style,
  })

  Blockly.common.defineBlocksWithJsonArray([
    {
      type: 'sl_program',
      message0: 'version %1',
      args0: [{ type: 'field_label_serializable', name: 'VERSION', text: 'v1' }],
      message1: 'constants %1',
      args1: [{ type: 'input_statement', name: 'CONSTS', check: 'sl_const' }],
      message2: 'rules %1',
      args2: [{ type: 'input_statement', name: 'BODY', check: 'sl_if' }],
      message3: 'return %1',
      args3: [{ type: 'input_value', name: 'RESULT', check: 'Action' }],
      style: 'sl_program',
      tooltip: 'The program. The final `return` is this fixed socket: it cannot be left out or moved.',
    },
    {
      type: 'sl_if',
      message0: 'if %1',
      args0: [{ type: 'input_value', name: 'IF0', check: 'Boolean' }],
      message1: 'then %1',
      args1: [{ type: 'input_statement', name: 'DO0' }],
      previousStatement: 'sl_if',
      nextStatement: NESTED,
      style: 'sl_statement',
      mutator: 'controls_if_mutator',
      extensions: ['sl_if_statement_checks'],
    },
    {
      type: 'sl_return',
      message0: 'return %1',
      args0: [{ type: 'input_value', name: 'RESULT', check: 'Action' }],
      previousStatement: 'sl_return',
      style: 'sl_statement',
      tooltip: 'Ends the program. Only inside `then` / `else`: at the top level use the socket of the program block.',
    },
    {
      type: 'sl_action',
      message0: 'cut %1 hike %2',
      args0: [
        { type: 'field_dropdown', name: 'CUT', options: strategyOptions('cut') },
        { type: 'field_dropdown', name: 'HIKE', options: strategyOptions('hike') },
      ],
      output: 'Action',
      style: 'sl_action',
      tooltip: 'Strategy per direction. Both set to "no change" is `stay`.',
    },
    binary('sl_logic', ['and', 'or'], 'Boolean', 'Boolean', 'sl_logic'),
    binary('sl_compare', ['==', '!=', '<', '<=', '>', '>='], VALUE as unknown as string, 'Boolean', 'sl_logic'),
    binary('sl_arith', ['+', '-', '*', '/'], 'Number', 'Number', 'sl_number'),
    { type: 'sl_not', message0: 'not %1', args0: [{ type: 'input_value', name: 'A', check: 'Boolean' }], output: 'Boolean', style: 'sl_logic' },
    { type: 'sl_negate', message0: '- %1', args0: [{ type: 'input_value', name: 'A', check: 'Number' }], output: 'Number', style: 'sl_number' },
    {
      type: 'sl_boolean',
      message0: '%1',
      args0: [{ type: 'field_dropdown', name: 'BOOL', options: [['true', 'true'], ['false', 'false']] }],
      output: 'Boolean',
      style: 'sl_logic',
    },
  ])
  defineFunctionBlocks(catalog.systemFunctions)

  Blockly.Blocks.sl_number = {
    init(this: Blockly.Block) {
      this.appendDummyInput().appendField(new Blockly.FieldTextInput('0', (text: string) => normalizeNumber(text)), 'NUM')
      this.setOutput(true, 'Number')
      this.setStyle('sl_number')
    },
  }

  // ordering comparisons take numbers only; `==` and `!=` also take two bools (spec §9.3)
  const compareInit = Blockly.Blocks.sl_compare.init
  Blockly.Blocks.sl_compare.init = function (this: Blockly.Block) {
    compareInit.call(this)
    const setChecks = (op: string) => {
      const check = op === '==' || op === '!=' ? VALUE : 'Number'
      this.getInput('A')?.setCheck(check)
      this.getInput('B')?.setCheck(check)
    }
    this.getField('OP')?.setValidator((op: string) => {
      setChecks(op)
      return op
    })
    setChecks('==')
  }

  Blockly.Blocks.sl_const = {
    init(this: Blockly.Block) {
      const name = new Blockly.FieldTextInput('', function (this: Blockly.FieldTextInput, newName: string) {
        if (!isValidName(newName)) return null
        const block = this.getSourceBlock()
        const oldName = this.getValue()
        // renaming a constant renames every reference to it in this program (spec §6)
        if (block && oldName && oldName !== newName) {
          for (const reference of block.workspace.getBlocksByType('sl_const_ref')) {
            if (reference.getFieldValue('NAME') === oldName) reference.setFieldValue(newName, 'NAME')
          }
        }
        return newName
      })
      this.appendValueInput('VALUE').setCheck(VALUE).appendField('const').appendField(name, 'NAME').appendField('=')
      this.setPreviousStatement(true, 'sl_const')
      this.setNextStatement(true, 'sl_const')
      this.setStyle('sl_constant')
    },
  }

  Blockly.Blocks.sl_const_ref = {
    init(this: Blockly.Block) {
      const names = (field: Blockly.FieldDropdown) => {
        const workspace = field.getSourceBlock()?.workspace as (Blockly.Workspace & { targetWorkspace?: Blockly.Workspace }) | undefined
        const declared = (workspace?.targetWorkspace ?? workspace)?.getBlocksByType('sl_const') ?? []
        return declared.map((block) => block.getFieldValue('NAME') as string).filter(Boolean)
      }
      this.appendDummyInput().appendField(looseDropdown(names, 'no constants'), 'NAME')
      // shortcut: accepts both value types; the real type of a constant is checked by the backend (E0301/E0302)
      this.setOutput(true, VALUE)
      this.setStyle('sl_constant')
    },
  }

  Blockly.Blocks.sl_program_call = {
    init(this: Blockly.Block & ProgramCallBlock) {
      this.overrides_ = []
      const program = looseDropdown(() => catalog.programs.map((callee) => callee.slug), 'no programs')
      program.setValidator((slug: string) => {
        this.updateShape_(slug)
        return slug
      })
      this.appendDummyInput().appendField('fn::').appendField(program, 'PROGRAM')
      this.setOutput(true, 'Action')
      this.setStyle('sl_action')
      this.setTooltip('Runs another program of the same language version. A filled socket overrides that constant of the called program; an empty one keeps its value.')
      this.updateShape_(program.getValue() ?? '')
    },
    saveExtraState(this: Blockly.Block) {
      const overrides = this.inputList
        .filter((input) => input.name.startsWith(OVERRIDE_PREFIX) && input.connection?.targetBlock())
        .map((input) => input.name.slice(OVERRIDE_PREFIX.length))
      return overrides.length ? { overrides } : null
    },
    loadExtraState(this: Blockly.Block & ProgramCallBlock, state: { overrides?: string[] }) {
      this.overrides_ = state.overrides ?? []
      this.updateShape_(this.getFieldValue('PROGRAM') ?? '')
    },
    // One socket per constant of the called program, plus the overrides of the loaded AST in their order.
    updateShape_(this: Blockly.Block & ProgramCallBlock, slug: string) {
      const callee = catalog.programs.find((candidate) => candidate.slug === slug)
      const connected = this.inputList
        .filter((input) => input.name.startsWith(OVERRIDE_PREFIX) && input.connection?.targetBlock())
        .map((input) => input.name.slice(OVERRIDE_PREFIX.length))
      const names = [...new Set([...this.overrides_, ...connected, ...(callee?.constants.map((constant) => constant.name) ?? [])])]
      for (const input of [...this.inputList]) {
        if (input.name.startsWith(OVERRIDE_PREFIX) && !names.includes(input.name.slice(OVERRIDE_PREFIX.length))) this.removeInput(input.name)
      }
      for (const name of names) {
        const type = callee?.constants.find((constant) => constant.name === name)?.type
        const check = type === undefined ? VALUE : type === 'bool' ? 'Boolean' : 'Number'
        const input = this.getInput(OVERRIDE_PREFIX + name) ?? this.appendValueInput(OVERRIDE_PREFIX + name).appendField(`${name} =`)
        input.setCheck(check)
        this.moveInputBefore(OVERRIDE_PREFIX + name, null)
      }
    },
  }
}

const functionBlocks = new Set<string>()

/** One block per system function of a language version; called again when the version changes. A deprecated function says so on the block. */
export function defineFunctionBlocks(functions: SystemFunction[]): void {
  // a function of another version stays loadable, marked as not part of this one
  for (const name of functionBlocks) if (!functions.some((fn) => fn.name === name)) missingFunctionBlock(name)
  for (const fn of functions) {
    functionBlocks.add(fn.name)
    const replacement = fn.deprecation?.replacement ? ` Use ${fn.deprecation.replacement}() instead.` : ''
    Blockly.Blocks[FUNCTION_PREFIX + fn.name] = {
      init(this: Blockly.Block) {
        this.appendDummyInput().appendField(`${fn.name}()${fn.deprecation ? ' ⚠' : ''}`)
        this.setOutput(true, fn.returnType === 'bool' ? 'Boolean' : 'Number')
        this.setStyle('sl_function')
        this.setTooltip(fn.deprecation ? `Deprecated since v${fn.deprecation.since}: ${fn.deprecation.note}.${replacement}` : `${fn.description} (${fn.returnType})`)
      },
    }
  }
}

/** A function missing from the version (removed, or a typo in a pasted AST) still gets a block, so the program loads and the backend reports it (E0401, E0408). */
export function defineMissingFunctionBlocks(names: string[]): void {
  for (const name of names) {
    if (Blockly.Blocks[FUNCTION_PREFIX + name]) continue
    functionBlocks.add(name)
    missingFunctionBlock(name)
  }
}

function missingFunctionBlock(name: string): void {
  Blockly.Blocks[FUNCTION_PREFIX + name] = {
    init(this: Blockly.Block) {
      this.appendDummyInput().appendField(`${name}() ✕`)
      this.setOutput(true, VALUE)
      this.setStyle('sl_missing')
      this.setTooltip('Not a function of this language version.')
    },
  }
}

type ProgramCallBlock = { overrides_: string[]; updateShape_: (slug: string) => void }

export function toolbox(catalog: Catalog) {
  const blocks = (...types: string[]) => types.map((type) => ({ kind: 'block', type }))
  return {
    kind: 'categoryToolbox',
    contents: [
      { kind: 'category', name: 'Rules', categorystyle: 'sl_statement', contents: blocks('sl_if', 'sl_return') },
      { kind: 'category', name: 'Result', categorystyle: 'sl_action', contents: blocks('sl_action', 'sl_program_call') },
      { kind: 'category', name: 'Logic', categorystyle: 'sl_logic', contents: blocks('sl_compare', 'sl_logic', 'sl_not', 'sl_boolean') },
      { kind: 'category', name: 'Numbers', categorystyle: 'sl_number', contents: blocks('sl_number', 'sl_arith', 'sl_negate') },
      {
        kind: 'category',
        name: 'Constants',
        categorystyle: 'sl_constant',
        contents: [{ kind: 'block', type: 'sl_const', fields: { NAME: 'limit' }, inputs: { VALUE: { block: { type: 'sl_number' } } } }, ...blocks('sl_const_ref')],
      },
      ...FUNCTION_CATEGORIES.map(([category, name]) => ({
        kind: 'category',
        name,
        categorystyle: `sl_fn_${category}`,
        contents: blocks(...catalog.systemFunctions.filter((fn) => fn.category === category).map((fn) => FUNCTION_PREFIX + fn.name)),
      })),
    ],
  }
}
