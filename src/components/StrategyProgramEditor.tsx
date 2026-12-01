import React, { useEffect, useImperativeHandle, useRef } from 'react'
import * as Blockly from 'blockly'
import { fixtureCatalog, type SystemFunction } from '../strategyLanguage/catalog'
import { CONNECTION_CHECKER, defineBlocks, defineFunctionBlocks, defineMissingFunctionBlocks, foldNegations, toolbox } from '../strategyLanguage/blocks'
import { astToState, blockAt, functionNames, stateToAst, type BlockMap, type Hole, type WorkspaceState } from '../strategyLanguage/mapping'
import type { Program } from '../strategyLanguage/ast'

export type EditorChange = { ast: Program | null; holes: Hole[]; blocks: BlockMap }
/** A message shown on a block: by block id (empty socket) or by AST path (backend diagnostic). */
export type BlockMark = { blockId?: string; path?: string | null; text: string }
export type EditorHandle = { select: (mark: Omit<BlockMark, 'text'>) => void }

// 60-30-10: canvas = base slate-950, toolbox and flyout = slate-900/800 surfaces, accent purple for selection
const theme = Blockly.Theme.defineTheme('strategy_programs', {
  name: 'strategy_programs',
  base: Blockly.Themes.Zelos,
  componentStyles: {
    workspaceBackgroundColour: '#020617',
    toolboxBackgroundColour: '#0f172a',
    toolboxForegroundColour: '#cbd5e1',
    flyoutBackgroundColour: '#1e293b',
    flyoutForegroundColour: '#e2e8f0',
    flyoutOpacity: 0.97,
    scrollbarColour: '#334155',
    insertionMarkerColour: '#ffffff',
    insertionMarkerOpacity: 0.3,
    selectedGlowColour: '#a855f7',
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
  ref?: React.Ref<EditorHandle>
}

export const StrategyProgramEditor: React.FC<Props> = ({ program, functions, onChange, marks, highlight, ref }) => {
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
    workspace.current?.updateToolbox(toolbox({ ...fixtureCatalog, systemFunctions: functions }))
  }, [functions])

  useEffect(() => {
    const target = workspace.current
    if (!target) return
    defineMissingFunctionBlocks(functionNames(program))
    Blockly.serialization.workspaces.load(astToState(program), target)
    // the program block is the program: it cannot be deleted
    target.getBlocksByType('sl_program')[0]?.setDeletable(false)
    target.scroll(0, 0)
  }, [program])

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
  }))

  return <div ref={container} className="h-full w-full" />
}
