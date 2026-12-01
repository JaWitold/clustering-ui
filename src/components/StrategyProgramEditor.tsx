import React, { useEffect, useImperativeHandle, useRef } from 'react'
import * as Blockly from 'blockly'
import { fixtureCatalog, type SystemFunction } from '../strategyLanguage/catalog'
import { BLOCK_THEME, CONNECTION_CHECKER, defineBlocks, defineFunctionBlocks, defineMissingFunctionBlocks, foldNegations, toolbox } from '../strategyLanguage/blocks'
import { astToState, blockAt, functionNames, stateToAst, type BlockMap, type Hole, type WorkspaceState } from '../strategyLanguage/mapping'
import type { Program } from '../strategyLanguage/ast'

export type EditorChange = { ast: Program | null; holes: Hole[]; blocks: BlockMap }
/** A message shown on a block: by block id (empty socket) or by AST path (backend diagnostic). */
export type BlockMark = { blockId?: string; path?: string | null; text: string }
export type EditorHandle = {
  select: (mark: Omit<BlockMark, 'text'>) => void
  insertFunction: (name: string) => void
}

const blockStyle = (fill: string, stroke: string) => ({
  colourPrimary: fill,
  colourSecondary: BLOCK_THEME.border,
  colourTertiary: stroke,
})

// Shadcn dark surfaces (#18181b) on zinc-950 (#09090b) dot-grid canvas with subtle semantic border accents
const theme = Blockly.Theme.defineTheme('strategy_programs', {
  name: 'strategy_programs',
  base: Blockly.Themes.Zelos,
  blockStyles: {
    sl_program: blockStyle(BLOCK_THEME.programSurface, BLOCK_THEME.programBorder),
    sl_statement: blockStyle(BLOCK_THEME.surface, BLOCK_THEME.accent.statement),
    sl_action: blockStyle(BLOCK_THEME.surface, BLOCK_THEME.accent.action),
    sl_logic: blockStyle(BLOCK_THEME.surface, BLOCK_THEME.accent.logic),
    sl_number: blockStyle(BLOCK_THEME.surface, BLOCK_THEME.accent.number),
    sl_constant: blockStyle(BLOCK_THEME.surface, BLOCK_THEME.accent.constant),
    sl_function: blockStyle(BLOCK_THEME.surface, BLOCK_THEME.accent.function),
    sl_missing: blockStyle('#1f1215', BLOCK_THEME.accent.missing),
  },
  categoryStyles: {
    sl_statement: { colour: BLOCK_THEME.accent.statement },
    sl_action: { colour: BLOCK_THEME.accent.action },
    sl_logic: { colour: BLOCK_THEME.accent.logic },
    sl_number: { colour: BLOCK_THEME.accent.number },
    sl_constant: { colour: BLOCK_THEME.accent.constant },
    sl_function: { colour: BLOCK_THEME.accent.function },
    sl_fn_price: { colour: BLOCK_THEME.accent.fnPrice },
    sl_fn_competitors: { colour: BLOCK_THEME.accent.fnCompetitors },
    sl_fn_price_changes: { colour: BLOCK_THEME.accent.fnPriceChanges },
    sl_fn_margin: { colour: BLOCK_THEME.accent.fnMargin },
    sl_fn_time: { colour: BLOCK_THEME.accent.fnTime },
  },
  componentStyles: {
    workspaceBackgroundColour: BLOCK_THEME.canvas,
    toolboxBackgroundColour: BLOCK_THEME.surface,
    toolboxForegroundColour: BLOCK_THEME.text,
    flyoutBackgroundColour: BLOCK_THEME.surface,
    flyoutForegroundColour: BLOCK_THEME.text,
    flyoutOpacity: 0.98,
    scrollbarColour: '#3f3f46',
    insertionMarkerColour: BLOCK_THEME.text,
    insertionMarkerOpacity: 0.25,
    selectedGlowColour: BLOCK_THEME.accent.action,
  },
  fontStyle: { family: 'system-ui, sans-serif', weight: '500', size: 11 },
})

type Props = {
  /** Loaded into the canvas whenever a new object is passed. */
  program: Program
  /** System functions of the program's language version: the palette. */
  functions: SystemFunction[]
  onChange: (change: EditorChange) => void
  marks: BlockMark[]
  /** AST paths to glow: the path a test decision took. */
  highlight: string[]
  toolboxVisible?: boolean
  ref?: React.Ref<EditorHandle>
}

const resetViewportToProgram = (target: Blockly.WorkspaceSvg) => {
  Blockly.svgResize(target)
  const root = target.getBlocksByType('sl_program')[0]
  if (root) {
    const xy = root.getRelativeToSurfaceXY()
    target.scroll(-xy.x + 16, -xy.y + 16)
  } else {
    target.scroll(16, 16)
  }
}

export const StrategyProgramEditor: React.FC<Props> = ({ program, functions, onChange, marks, highlight, toolboxVisible = true, ref }) => {
  const container = useRef<HTMLDivElement>(null)
  const workspace = useRef<Blockly.WorkspaceSvg | null>(null)
  const blocks = useRef<BlockMap>({})
  const notify = useRef(onChange)
  useEffect(() => {
    notify.current = onChange
  }, [onChange])

  useEffect(() => {
    if (!container.current) return
    defineBlocks(fixtureCatalog)
    const injected = Blockly.inject(container.current, {
      toolbox: { kind: 'categoryToolbox', contents: [] },
      renderer: 'zelos',
      theme,
      plugins: { connectionChecker: CONNECTION_CHECKER },
      grid: { spacing: 20, length: 2, colour: BLOCK_THEME.border, snap: true },
      zoom: { controls: true, wheel: true, startScale: 0.75 },
      trashcan: true,
      move: { scrollbars: true, drag: true, wheel: false },
    })
    workspace.current = injected
    const refresh = (event: Blockly.Events.Abstract) => {
      if (event.isUiEvent || injected.isDragging()) return
      if (event.type === Blockly.Events.BLOCK_MOVE || event.type === Blockly.Events.BLOCK_CREATE) foldNegations(injected)
      const result = stateToAst(Blockly.serialization.workspaces.save(injected) as WorkspaceState)
      blocks.current = result.blocks
      notify.current(result)
    }
    injected.addChangeListener(Blockly.Events.disableOrphans)
    injected.addChangeListener(refresh)
    // the canvas follows its box: side panel, window size
    const observer = new ResizeObserver(() => Blockly.svgResize(injected))
    observer.observe(container.current)
    return () => {
      observer.disconnect()
      injected.dispose()
      workspace.current = null
    }
  }, [])

  useEffect(() => {
    defineFunctionBlocks(functions)
    const target = workspace.current
    if (!target) return
    target.updateToolbox(toolbox({ ...fixtureCatalog, systemFunctions: functions }))
    requestAnimationFrame(() => resetViewportToProgram(target))
  }, [functions])

  useEffect(() => {
    const target = workspace.current
    if (!target) return
    defineMissingFunctionBlocks(functionNames(program))
    Blockly.serialization.workspaces.load(astToState(program), target)
    // the program block is the program: it cannot be deleted
    target.getBlocksByType('sl_program')[0]?.setDeletable(false)
    requestAnimationFrame(() => resetViewportToProgram(target))
  }, [program])

  useEffect(() => {
    const target = workspace.current
    if (!target) return
    requestAnimationFrame(() => resetViewportToProgram(target))
  }, [toolboxVisible])

  useEffect(() => {
    const target = workspace.current
    if (!target) return
    const texts = new Map<string, string[]>()
    for (const mark of marks) {
      const id = mark.blockId ?? (mark.path != null ? blockAt(blocks.current, mark.path) : undefined)
      if (id) texts.set(id, [...(texts.get(id) ?? []), mark.text])
    }
    for (const block of target.getAllBlocks(false)) block.setWarningText(texts.get(block.id)?.join('\n') ?? null)
  }, [marks])

  useEffect(() => {
    const target = workspace.current
    if (!target) return
    target.highlightBlock(null)
    for (const path of highlight) {
      const id = blocks.current[path]
      if (id) target.highlightBlock(id, true)
    }
  }, [highlight])

  useImperativeHandle(ref, () => ({
    select(mark) {
      const target = workspace.current
      const id = mark.blockId ?? (mark.path != null ? blockAt(blocks.current, mark.path) : undefined)
      const block = id ? target?.getBlockById(id) : null
      if (!target || !block) return
      Blockly.common.setSelected(block)
      target.centerOnBlock(block.id)
    },
    insertFunction(name) {
      const target = workspace.current
      if (!target) return
      const block = target.newBlock(`sl_fn_${name}`)
      block.initSvg()
      block.render()
      block.moveBy(60, 60)
      Blockly.common.setSelected(block)
      target.centerOnBlock(block.id)
    },
  }))

  return <div ref={container} className={`h-full w-full ${toolboxVisible ? '' : 'sl-toolbox-hidden'}`} />
}
