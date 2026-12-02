import React, { useEffect, useImperativeHandle, useRef, useState } from 'react'
import * as Blockly from 'blockly'
import { Crosshair, Trash2, ZoomIn, ZoomOut } from 'lucide-react'
import { fixtureCatalog, type SystemFunction } from '../strategyLanguage/catalog'
import { BLOCK_THEME, CONNECTION_CHECKER, WORKSPACE_THEME, defineBlocks, defineFunctionBlocks, defineMissingFunctionBlocks, foldNegations, toolbox } from '../strategyLanguage/blocks'
import { astToState, blockAt, functionNames, stateToAst, type BlockMap, type Hole, type WorkspaceState } from '../strategyLanguage/mapping'
import type { Program } from '../strategyLanguage/ast'

export type EditorChange = { ast: Program | null; holes: Hole[]; blocks: BlockMap }
/** A message shown on a block: by block id (empty socket) or by AST path (backend diagnostic). */
export type BlockMark = { blockId?: string; path?: string | null; text: string }
export type EditorHandle = {
  select: (mark: Omit<BlockMark, 'text'>) => void
  insertFunction: (name: string) => void
}

const DEFAULT_SCALE = 0.75
const blockStyle = (fill: string, stroke: string) => ({
  colourPrimary: fill,
  colourSecondary: WORKSPACE_THEME.blockInputBorder,
  colourTertiary: stroke,
})

// App-aligned navy-slate surfaces on #0b101d dot-grid canvas with muted structural borders
const theme = Blockly.Theme.defineTheme('strategy_programs', {
  name: 'strategy_programs',
  base: Blockly.Themes.Zelos,
  blockStyles: {
    sl_program: blockStyle(WORKSPACE_THEME.programSurface, WORKSPACE_THEME.containerBorderHex),
    sl_statement: blockStyle(WORKSPACE_THEME.blockSurface, WORKSPACE_THEME.containerBorderHex),
    sl_action: blockStyle(WORKSPACE_THEME.blockSurface, BLOCK_THEME.accent.action),
    sl_logic: blockStyle(WORKSPACE_THEME.blockSurface, BLOCK_THEME.accent.logic),
    sl_number: blockStyle(WORKSPACE_THEME.blockSurface, BLOCK_THEME.accent.number),
    sl_constant: blockStyle(WORKSPACE_THEME.blockSurface, BLOCK_THEME.accent.constant),
    sl_function: blockStyle(WORKSPACE_THEME.blockSurface, BLOCK_THEME.accent.function),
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
    workspaceBackgroundColour: WORKSPACE_THEME.canvasBg,
    toolboxBackgroundColour: WORKSPACE_THEME.toolboxBg,
    toolboxForegroundColour: WORKSPACE_THEME.blockText,
    flyoutBackgroundColour: WORKSPACE_THEME.flyoutBg,
    flyoutForegroundColour: WORKSPACE_THEME.blockText,
    flyoutOpacity: 0.98,
    scrollbarColour: '#94a3b8',
    insertionMarkerColour: WORKSPACE_THEME.blockText,
    insertionMarkerOpacity: 0.25,
    selectedGlowColour: BLOCK_THEME.accent.action,
  },
  fontStyle: { family: "'Inter', system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", weight: '500', size: 11 },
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
    target.scroll(-xy.x + 32, -xy.y + 28)
  } else {
    target.scroll(32, 28)
  }
}

export const StrategyProgramEditor: React.FC<Props> = ({ program, functions, onChange, marks, highlight, toolboxVisible = true, ref }) => {
  const container = useRef<HTMLDivElement>(null)
  const trashButtonRef = useRef<HTMLButtonElement>(null)
  const workspace = useRef<Blockly.WorkspaceSvg | null>(null)
  const blocks = useRef<BlockMap>({})
  const notify = useRef(onChange)
  const [canDeleteSelected, setCanDeleteSelected] = useState(false)
  const [dragOverTrash, setDragOverTrash] = useState(false)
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
      grid: { spacing: 20, length: 2, colour: WORKSPACE_THEME.dotGrid, snap: true },
      zoom: { controls: false, wheel: true, startScale: DEFAULT_SCALE },
      trashcan: false,
      move: { scrollbars: true, drag: true, wheel: false },
    })
    workspace.current = injected
    let draggedBlockId: string | null = null

    const syncSelection = () => {
      const sel = Blockly.common.getSelected()
      setCanDeleteSelected(sel instanceof Blockly.BlockSvg && sel.isDeletable())
    }

    const onPointerMove = (e: PointerEvent) => {
      if (!draggedBlockId || !trashButtonRef.current) return
      const rect = trashButtonRef.current.getBoundingClientRect()
      const hit = e.clientX >= rect.left && e.clientX <= rect.right && e.clientY >= rect.top && e.clientY <= rect.bottom
      setDragOverTrash(hit)
    }

    const onPointerUp = (e: PointerEvent) => {
      if (!draggedBlockId) return
      const blockId = draggedBlockId
      draggedBlockId = null
      setDragOverTrash(false)
      if (!trashButtonRef.current) return
      const rect = trashButtonRef.current.getBoundingClientRect()
      if (e.clientX >= rect.left && e.clientX <= rect.right && e.clientY >= rect.top && e.clientY <= rect.bottom) {
        const block = injected.getBlockById(blockId)
        if (block?.isDeletable()) {
          requestAnimationFrame(() => block.dispose(true, true))
        }
      }
    }

    const refresh = (event: Blockly.Events.Abstract) => {
      if (event.type === Blockly.Events.SELECTED) syncSelection()
      if (event.type === Blockly.Events.BLOCK_DRAG) {
        const drag = event as Blockly.Events.BlockDrag
        draggedBlockId = drag.isStart && drag.blockId ? drag.blockId : null
        if (!drag.isStart) setDragOverTrash(false)
      }
      if (event.isUiEvent || injected.isDragging()) return
      if (event.type === Blockly.Events.BLOCK_MOVE || event.type === Blockly.Events.BLOCK_CREATE) foldNegations(injected)
      const result = stateToAst(Blockly.serialization.workspaces.save(injected) as WorkspaceState)
      blocks.current = result.blocks
      notify.current(result)
      syncSelection()
    }
    injected.addChangeListener(Blockly.Events.disableOrphans)
    injected.addChangeListener(refresh)
    window.addEventListener('pointermove', onPointerMove)
    window.addEventListener('pointerup', onPointerUp)
    // the canvas follows its box: side panel, window size
    const observer = new ResizeObserver(() => Blockly.svgResize(injected))
    observer.observe(container.current)
    return () => {
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', onPointerUp)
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

  const zoomBy = (amount: number) => {
    const target = workspace.current
    if (!target) return
    target.zoomCenter(amount)
  }

  const resetView = () => {
    const target = workspace.current
    if (!target) return
    target.setScale(DEFAULT_SCALE)
    resetViewportToProgram(target)
  }

  const deleteSelected = () => {
    const sel = Blockly.common.getSelected()
    if (sel instanceof Blockly.BlockSvg && sel.isDeletable()) {
      sel.dispose(true, true)
      setCanDeleteSelected(false)
    }
  }

  const iconBtn =
    'inline-flex size-7 items-center justify-center rounded-md text-slate-300 transition-colors hover:bg-slate-800 hover:text-slate-100 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary disabled:opacity-40 disabled:pointer-events-none'

  return (
    <div className="relative h-full w-full">
      <div ref={container} className={`h-full w-full ${toolboxVisible ? '' : 'sl-toolbox-hidden'}`} />
      <div
        role="toolbar"
        aria-label="Workspace controls"
        className="absolute bottom-3 right-3 z-20 flex items-center gap-0.5 rounded-lg border border-slate-800 bg-slate-900/90 p-1 shadow-lg backdrop-blur-sm"
      >
        <button type="button" onClick={() => zoomBy(1)} title="Zoom in" aria-label="Zoom in" className={iconBtn}>
          <ZoomIn className="size-3.5" />
        </button>
        <button type="button" onClick={() => zoomBy(-1)} title="Zoom out" aria-label="Zoom out" className={iconBtn}>
          <ZoomOut className="size-3.5" />
        </button>
        <button type="button" onClick={resetView} title="Reset view" aria-label="Reset view" className={iconBtn}>
          <Crosshair className="size-3.5" />
        </button>
        <span className="mx-0.5 h-4 w-px bg-slate-800" aria-hidden="true" />
        <button
          ref={trashButtonRef}
          type="button"
          onClick={deleteSelected}
          disabled={!canDeleteSelected && !dragOverTrash}
          title={dragOverTrash ? 'Drop to delete block' : 'Delete selected block (Del)'}
          aria-label="Delete selected block"
          className={`inline-flex size-7 items-center justify-center rounded-md transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-rose-400 ${
            dragOverTrash
              ? 'bg-rose-500/20 text-rose-300'
              : canDeleteSelected
                ? 'text-slate-300 hover:bg-rose-950/60 hover:text-rose-300'
                : 'text-slate-600 cursor-not-allowed'
          }`}
        >
          <Trash2 className="size-3.5" />
        </button>
      </div>
    </div>
  )
}
