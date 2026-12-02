# Clustering & Pricing UI (`clustering-ui`)

Operational frontend for Eneba Price Engine (`/v2.0/price-engine/clustering` and strategy programs).
Built with React 19, Vite, TypeScript, Tailwind CSS v4, Plotly.js, and Blockly.

## Commands

- `npm run dev` — start Vite dev server (`http://localhost:5173`, API at `http://localhost:2080/v2.0` unless overridden in Settings)
- `npm run dev:fixtures` — run standalone with in-memory fixture middleware (`fixtures/mockApi.ts`)
- `npm run fixtures` — regenerate `fixtures/data/*.json`
- `npm run build` — `tsc -b && vite build`
- `npm test` — Node test runner (`node --test test/*.test.ts`) for pure utils & Blockly AST conformance
- `npm run lint` — `oxlint` (keep 0 errors before finishing edits)

## Architecture & Conventions

- **Routing:** Hash-based (`src/router.ts`) across `#/segments`, `#/segments/:id`, `#/offers/:offerId`, `#/movement`, `#/pricing`, and `#/system`.
- **Pure logic in `src/utils/`:** Extract unit formatting, comparison math, projection/t-SNE/Voronoi, trend trace builders, and pipeline status derivation into testable `.ts` modules paired with `test/*.test.ts`.
- **Shared primitives:** Reuse UI controls (`SegmentedControl`, `Badge`, `Button`, `ErrorBox`, `PageHeader`, `UnderlineTabs`, `IsoDateInput`, `INPUT`) from `src/components/ui.tsx`.
- **Dark theme:** `#020617` background, `#0f172a` cards, `#9333ea` purple accent (`--primary`), semantic colors distinct from neutral surfaces.

## shadcn MCP

- **Config:** [`.mcp.json`](.mcp.json) configures the `shadcn` stdio MCP server (`npx --prefer-offline -y shadcn@latest mcp`) against [`components.json`](components.json) (`radix-nova`, `neutral`, `lucide`, `src/index.css`, `@/components/ui`).
- **Usage:** When adding or inspecting shadcn/ui components, prefer the `shadcn` MCP tools (`get_project_registries`, `list_items_in_registries`, `search_items_in_registries`, `view_items_in_registries`, `get_item_examples_from_registries`, `get_add_command_for_items`, `get_audit_checklist`) per [`.claude/skills/shadcn/mcp.md`](.claude/skills/shadcn/mcp.md). Use `npx shadcn@latest info` for local alias/Tailwind config inspection.

## Planning UI Changes (Wireframe-First)

Before implementing new views, modals, charts, or non-trivial UX fixes, write a short plan with **ASCII wireframes** covering both desktop and mobile layouts (see `.claude/rules/ui-wireframe-planning.md` and `.claude/skills/ui-wireframe-planning/SKILL.md`):

1. **State the problem & user intent:** Clarify what the business operator needs to decide at a glance vs. what belongs behind an opt-in engineering toggle.
2. **Sketch Desktop (`1440×900`) and Mobile (`390×844`) ASCII wireframes:**
   - Show exact hierarchy: headers, controls, primary metrics, and secondary/opt-in details.
   - Include edge states where relevant (empty states, prerequisite warnings, single-bar charts, progressive disclosure footers, and mobile stacked legends/rows).
3. **Call out interaction & layout invariants:** Note which controls stay pinned (`shrink-0`), how toggles avoid layout shift, and how long labels truncate or wrap.
4. **Confirm alignment before coding:** Verify the wireframe satisfies all UX standards below before editing components.

```text
Example wireframe format (Mobile 390px):
+---------------------------------------+
| Card Title                  12 events |
| Short business-friendly subtitle.     |
+---------------------------------------+
| Primary Label            100.0%       |
| Group           ↑ Much higher (+1.60) |
+---------------------------------------+
|        [ Show all 12 items v ]        |
+---------------------------------------+
```

## Learned UX & UI Standards

### 1. Lead with Business Meaning, Hide ML Internals Behind Opt-In
- Default tables, charts, and modals to business units (`€`, `%`, `/day`, `min` / `h`) and plain states (`vs Typical`, `Minor drift`, `No material change`, `Cluster focus: Local | Balanced | Global`).
- Keep raw scaled `IQR` values, `(value - median) / IQR` formulas, hyperparameter values (`perplexity`), and raw matrices secondary behind `?` hover tooltips or explicit opt-in toggles (`ML scaled`, `Full heatmap`).
- Never render raw camelCase feature keys in UI titles or axes; map to human labels (`FEATURE_GROUPS` / `TRAITS`).

### 2. Suppress Baseline Noise & Rank by Impact
- Replace repeated `0.00` cells and blank `— / —` dashes with `No material change` and explicit reasons (`No baseline in #<id>`).
- Default feature lists and comparison charts to **By impact** / **Key shifts** (`|Δ| >= 0.15`), keeping unchanged rows muted (`Typical`).
- Reconcile summary strips so sub-counts (`inherited + remapped + new`) match headline totals.

### 3. Semantic Color & Proportional Chart Geometry
- Encode direction distinctly using both color and non-color symbols: **amber + `↑`** for increases, **sky blue + `↓`** for decreases, **muted neutral** for typical/unchanged. Never paint both `+` and `-` extremes amber.
- Cap Plotly horizontal bar trace width (`width`) and scale container height proportionally when only 1–2 rows move (`Math.max(108, rows * 34 + 62)`) so minor deltas (`-€0.01`) do not inflate into giant blocks.

### 4. Mobile (`390px`) First for Legends, Axes & Secondary Columns
- Do not rely on SVG horizontal legends or angled date ticks on `< sm`: hide Plotly's legend (`showlegend: false`), use horizontal `MM-DD` ticks (`tickformat: '%m-%d'`, `tickangle: 0`), and render a stacked native HTML legend with line-dash / color swatches below the chart.
- Keep `< sm` tables to 3 core columns without off-screen scrolling: hide desktop/engineering columns (`Group`, `Scaled`, `Anchor`, `Weekly shift`) via `sm:table-cell` / `md:table-cell` and render essential secondary values inline beneath primary cells (`sm:hidden`).

### 5. Zero Layout Shift & Clean Dark Form Controls
- Keep toolbars stationary when toggling switches or checkboxes (`shrink-0`, fixed static subtitles, `?` tooltips instead of inline expanding formulas) so interactive controls stay under the pointer (`Δx = 0, Δy = 0`).
- Stabilize column widths (`md:w-[...]`) so adding opt-in columns does not shove primary data columns abruptly across the container.
- Wrap ISO dates (`YYYY-MM-DD`) and IDs in `whitespace-nowrap font-mono` inside status banners.
- Style checkboxes cleanly for dark mode (avoid unstyled Chromium light-gray borders).
- **Honest hover & focus states:** Never show hover highlights on disabled controls (`disabled:pointer-events-none`), avoid `hover:underline` on full-row table/card links, use `focus-visible:` instead of `focus:` on non-inputs, and reserve `--primary` purple borders/rings for active selections—never read-only containers.

### 6. Workflow Guardrails, Progressive Disclosure & Units
- In multi-stage jobs (**Run pipeline job**), place date/scope selectors first, display stages in dependency order with live readiness badges, warn inline on missing prerequisites with one-click recovery, and name the exact stage in primary CTAs (`Queue <Stage>`).
- Replace fixed-height inner scrollboxes (`max-h-60 overflow-y-auto`) that slice rows mid-line with progressive disclosure (`5` complete rows + header total count + `Show all N` toggle).
- Use minute granularity (`< 1 min`, `N min`) for sub-hour durations instead of `0.0 h`, and hide locked/mandatory controls (such as `Offer dots` in `t-SNE`) rather than displaying disabled checkboxes.

### 7. Theme Parity, Token Discipline & Narrow-Viewport Rhythm
- **Use semantic shadcn tokens everywhere:** Drive surfaces, borders, text, and third-party canvases (Plotly traces/axes, Blockly carets/inputs) from theme tokens (`--foreground`, `--muted-foreground`, `--border`, `--card`, `--primary`) instead of hardcoded hex or `slate-*` shades so light and dark modes stay balanced.
- **Maintain contrast on muted & non-text UI:** Keep data lines, SVG chevrons, and interactive icons at `>= 3:1` contrast against their plot/pill background in both themes; never dim clickable hints (e.g., `Skipped · click to expand`) below `opacity-55`.
- **Single-row mobile header invariant:** The global top bar must never wrap onto a second row at `390px`—always test against the longest nav labels (`Segments`, `Movement`). Shorten status badges on `< sm` or move secondary utility toggles into the mobile nav drawer rather than letting header height jump between routes.
- **Consistent card wrapping & key/value rhythm:** Within any card or list, use one consistent wrapping pattern across all sibling rows (e.g., `flex-wrap items-baseline gap-x-1.5` or stacked label/value pairs) so multi-line titles never detach trailing slugs or break vertical alignment.

## Verification Before Finishing UI Edits

1. Run `npm run build && npm test && npm run lint`.
2. Visually inspect edited flows in Playwright/browser in **both dark and light modes** at **`1440×900`** and **`390×844`**:
   - `0` console/page/HTTP errors and `0` horizontal overflow (`scrollWidth <= clientWidth`).
   - Confirm toggles preserve pointer position, mobile header stays single-row on longest tab names (`Segments`, `Movement`), Plotly/Blockly strokes and carets stay legible in light mode, and cards never clip bottom rows.
