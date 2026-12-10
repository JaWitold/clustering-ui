import React, { useEffect, useImperativeHandle, useRef, useState } from 'react'
import * as Blockly from 'blockly'
import { Crosshair, MoveHorizontal, Trash2, ZoomIn, ZoomOut } from 'lucide-react'
import { editorCatalog, type SystemFunction } from '../strategyLanguage/catalog'
import { BLOCK_THEME, CONNECTION_CHECKER, WORKSPACE_THEME, defineBlocks, defineFunctionBlocks, defineMissingFunctionBlocks, foldNegations, toolbox } from '../strategyLanguage/blocks'
import { astToState, blockAt, functionNames, stateToAst, type BlockMap, type Hole, type WorkspaceState } from '../strategyLanguage/mapping'
import type { Program } from '../strategyLanguage/ast'
import { useTheme } from './theme-provider'

export type EditorChange = { ast: Program | null; holes: Hole[]; blocks: BlockMap }
/** A message shown on a block: by block id (empty socket) or by AST path (backend diagnostic). */
export type BlockMark = { blockId?: string; path?: string | null; text: string }
export type EditorHandle = {
  select: (mark: Omit<BlockMark, 'text'>) => void
  insertFunction: (name: string) => void
}

const DEFAULT_SCALE = 0.75
const darkBlockStyle = (fill: string, stroke: string) => ({
  colourPrimary: fill,
  colourSecondary: WORKSPACE_THEME.blockInputBorder,
  colourTertiary: stroke,
})

const lightBlockStyle = (fill: string, stroke: string) => ({
  colourPrimary: fill,
  colourSecondary: '#cbd5e1',
  colourTertiary: stroke,
})

// App-aligned navy-slate surfaces on #0b101d dot-grid canvas with muted structural borders
const darkTheme = Blockly.Theme.defineTheme('strategy_programs_dark', {
  name: 'strategy_programs_dark',
  base: Blockly.Themes.Zelos,
  blockStyles: {
    sl_program: darkBlockStyle(WORKSPACE_THEME.programSurface, WORKSPACE_THEME.containerBorderHex),
    sl_statement: darkBlockStyle(WORKSPACE_THEME.blockSurface, WORKSPACE_THEME.containerBorderHex),
    sl_action: darkBlockStyle(WORKSPACE_THEME.blockSurface, BLOCK_THEME.accent.action),
    sl_logic: darkBlockStyle(WORKSPACE_THEME.blockSurface, BLOCK_THEME.accent.logic),
    sl_number: darkBlockStyle(WORKSPACE_THEME.blockSurface, BLOCK_THEME.accent.number),
    sl_constant: darkBlockStyle(WORKSPACE_THEME.blockSurface, BLOCK_THEME.accent.constant),
    sl_function: darkBlockStyle(WORKSPACE_THEME.blockSurface, BLOCK_THEME.accent.function),
    sl_missing: darkBlockStyle('#1f1215', BLOCK_THEME.accent.missing),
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

const lightTheme = Blockly.Theme.defineTheme('strategy_programs_light', {
  name: 'strategy_programs_light',
  base: Blockly.Themes.Zelos,
  blockStyles: {
    sl_program: lightBlockStyle('#f1f5f9', '#cbd5e1'),
    sl_statement: lightBlockStyle('#ffffff', '#cbd5e1'),
    sl_action: lightBlockStyle('#ffffff', '#7c3aed'),
    sl_logic: lightBlockStyle('#ffffff', '#059669'),
    sl_number: lightBlockStyle('#ffffff', '#2563eb'),
    sl_constant: lightBlockStyle('#ffffff', '#d97706'),
    sl_function: lightBlockStyle('#ffffff', '#0d9488'),
    sl_missing: lightBlockStyle('#fff1f2', '#e11d48'),
  },
  categoryStyles: {
    sl_statement: { colour: BLOCK_THEME.accent.statement },
    sl_action: { colour: '#7c3aed' },
    sl_logic: { colour: '#059669' },
    sl_number: { colour: '#2563eb' },
    sl_constant: { colour: '#d97706' },
    sl_function: { colour: '#0d9488' },
    sl_fn_price: { colour: '#0d9488' },
    sl_fn_competitors: { colour: '#0284c7' },
    sl_fn_price_changes: { colour: '#d97706' },
    sl_fn_margin: { colour: '#059669' },
    sl_fn_time: { colour: '#db2777' },
  },
  componentStyles: {
    workspaceBackgroundColour: '#f8fafc',
    toolboxBackgroundColour: '#f1f5f9',
    toolboxForegroundColour: '#0f172a',
    flyoutBackgroundColour: '#ffffff',
    flyoutForegroundColour: '#0f172a',
    flyoutOpacity: 0.98,
    scrollbarColour: '#64748b',
    insertionMarkerColour: '#0f172a',
    insertionMarkerOpacity: 0.2,
    selectedGlowColour: '#7c3aed',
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

// zooms out until the widest rule fits; text gets small, so on desktop it is the operator's choice; phones fit on load with a higher floor
const fitWorkspaceWidth = (target: Blockly.WorkspaceSvg, floor: number) => {
  const box = target.getBlocksBoundingBox()
  const width = box.right - box.left
  if (width <= 0) return
  const view = target.getMetricsManager().getViewMetrics()
  target.setScale(Math.max(floor, Math.min(DEFAULT_SCALE, (view.width - 48) / width)))
  resetViewportToProgram(target)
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
  const { resolvedTheme } = useTheme()
  const initialThemeRef = useRef(resolvedTheme)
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
    defineBlocks(editorCatalog)
    const injected = Blockly.inject(container.current, {
      toolbox: { kind: 'categoryToolbox', contents: [] },
      renderer: 'zelos',
      theme: initialThemeRef.current === 'dark' ? darkTheme : lightTheme,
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
    const target = workspace.current
    if (!target) return
    target.setTheme(resolvedTheme === 'dark' ? darkTheme : lightTheme)
  }, [resolvedTheme])

  useEffect(() => {
    defineFunctionBlocks(functions)
    const target = workspace.current
    if (!target) return
    target.updateToolbox(toolbox({ ...editorCatalog, systemFunctions: functions }))
    requestAnimationFrame(() => resetViewportToProgram(target))
  }, [functions])

  useEffect(() => {
    const target = workspace.current
    if (!target) return
    defineMissingFunctionBlocks(functionNames(program))
    Blockly.serialization.workspaces.load(astToState(program), target)
    // the program block is the program: it cannot be deleted
    target.getBlocksByType('sl_program')[0]?.setDeletable(false)
    // a phone cannot show a rule at the default scale: fit it on load, but not below a readable scale
    requestAnimationFrame(() => (window.matchMedia('(max-width: 639px)').matches ? fitWorkspaceWidth(target, 0.5) : resetViewportToProgram(target)))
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
      const id = blockAt(blocks.current, path)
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

  const fitWidth = () => {
    if (workspace.current) fitWorkspaceWidth(workspace.current, 0.3)
  }

  const deleteSelected = () => {
    const sel = Blockly.common.getSelected()
    if (sel instanceof Blockly.BlockSvg && sel.isDeletable()) {
      sel.dispose(true, true)
      setCanDeleteSelected(false)
    }
  }

  const iconBtn =
    'inline-flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary disabled:opacity-40 disabled:pointer-events-none'

  return (
    <div className="flex h-full w-full flex-col">
      <div ref={container} className={`min-h-0 w-full flex-1 ${toolboxVisible ? '' : 'sl-toolbox-hidden'}`} />
      {/* a strip under the canvas, not floating over it, so it never covers a block */}
      <div role="toolbar" aria-label="Workspace controls" className="flex shrink-0 items-center justify-end gap-0.5 border-t border-border bg-card px-2 py-1">
        <button type="button" onClick={() => zoomBy(1)} title="Zoom in" aria-label="Zoom in" className={iconBtn}>
          <ZoomIn className="size-3.5" />
        </button>
        <button type="button" onClick={() => zoomBy(-1)} title="Zoom out" aria-label="Zoom out" className={iconBtn}>
          <ZoomOut className="size-3.5" />
        </button>
        <button type="button" onClick={fitWidth} title="Fit width" aria-label="Fit width" className={iconBtn}>
          <MoveHorizontal className="size-3.5" />
        </button>
        <button type="button" onClick={resetView} title="Reset view" aria-label="Reset view" className={iconBtn}>
          <Crosshair className="size-3.5" />
        </button>
        <span className="mx-0.5 h-4 w-px bg-border" aria-hidden="true" />
        <button
          ref={trashButtonRef}
          type="button"
          onClick={deleteSelected}
          disabled={!canDeleteSelected && !dragOverTrash}
          title={dragOverTrash ? 'Drop to delete block' : 'Delete selected block (Del)'}
          aria-label="Delete selected block"
          className={`inline-flex size-7 items-center justify-center rounded-md transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-destructive ${
            dragOverTrash
              ? 'bg-rose-500/20 text-rose-700 dark:text-rose-300'
              : canDeleteSelected
                ? 'text-muted-foreground hover:bg-rose-500/10 hover:text-destructive dark:hover:bg-rose-950/60'
                : 'text-muted-foreground/40 cursor-not-allowed'
          }`}
        >
          <Trash2 className="size-3.5" />
        </button>
      </div>
    </div>
  )
}
