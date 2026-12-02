---
name: ui-wireframe-planning
description: Plan new views, modals, charts, tables, or non-trivial UX fixes in clustering-ui with Desktop (1440×900) and Mobile (390×844) ASCII wireframes before editing components. Use whenever designing or modifying UI layout, hierarchy, charts, multi-step modals, or responsive behavior in src/.
---

# Wireframe-First UI Planning (`clustering-ui`)

Plan UI changes in **ASCII wireframes** at both **`1440×900` (Desktop)** and **`390×844` (Mobile)** before editing React components. This ensures business meaning leads, ML internals stay opt-in, mobile never overflows horizontally, and interactive toggles never cause layout shift.

Rule baseline: [`ui-wireframe-planning.md`](../../rules/ui-wireframe-planning.md) and `## Learned UX & UI Standards` in [`CLAUDE.md`](../../../CLAUDE.md).

## When to Use (and When to Skip)

- **Use** before implementing new routes/views, modals, Plotly charts, tables, filter toolbars, pipeline workflows, or non-trivial responsive/UX fixes.
- **Skip** for one-line copy edits, pure `src/utils/` refactors with unchanged UI, or trivial typo/color token fixes.

## Workflow (4 Steps Before Coding)

### 1. State the Problem & User Intent

Write two short bullets separating immediate operator decisions from secondary diagnostics:

- **At a glance (default):** What the business operator needs to decide immediately, in business units (`€`, `%`, `/day`, `min` / `h`) and plain states (`vs Typical`, `Minor drift`, `No material change`).
- **Behind opt-in / secondary (`?` tooltip, toggle, or progressive disclosure):** Engineering or ML internals (`IQR`, `(value - median) / IQR`, `perplexity`, raw matrices, `ML scaled`, `Full heatmap`, `Show all N`).

### 2. Sketch Desktop (`1440×900`) and Mobile (`390×844`) ASCII Wireframes

Draw both viewports explicitly so hierarchy, wrapping, and responsive collapse are concrete before touching JSX:

- **Hierarchy:** Page/card header (`PageHeader`, `CARD`), toolbar controls (`SegmentedControl`, `UnderlineTabs`, `IsoDateInput`, `INPUT`, `Button`), primary metrics (`Tile`, `Badge`), and secondary/opt-in regions.
- **Edge states (include every relevant case):**
  - Empty / missing baseline (`No material change`, `No baseline in #<id>`, never blank `— / —` or repeated `0.00`).
  - Prerequisite warnings (inline alert with one-click recovery, date/scope selectors first, exact stage in CTA `Queue <Stage>`).
  - Single-bar / sparse charts (proportional height `Math.max(108, rows * 34 + 62)` and capped bar `width`).
  - Progressive disclosure footers (`5` complete rows + total count in header + `[ Show all N items v ]` instead of `max-h-60 overflow-y-auto`).
  - Mobile stacked legends (`showlegend: false` in Plotly, horizontal `MM-DD` ticks, native HTML legend below chart) and 3-column mobile tables (secondary fields stacked inline via `sm:hidden`, engineering columns hidden via `sm:table-cell` / `md:table-cell`).

#### Example Wireframe Format

```text
Desktop (1440×900):
+----------------------------------------------------------------------------------+
| Card Title                                          [ By impact | All ]  [?]     |
| Short business-friendly subtitle (static height).                     12 events  |
+----------------------------------------------------------------------------------+
| Feature / Metric        | Group (md+)   | Business Delta        | Scaled (opt)   |
| Primary Label           | Pricing       | ↑ Much higher (€1.60) | +1.60 IQR      |
| Secondary Label         | Demand        | ↓ Lower (-€0.25)      | -0.42 IQR      |
| ... (5 rows shown)                                                               |
+----------------------------------------------------------------------------------+
|                             [ Show all 12 items v ]                              |
+----------------------------------------------------------------------------------+

Mobile (390×844):
+---------------------------------------+
| Card Title                  12 events |
| Short business-friendly subtitle.     |
| [ By impact | All ]            [?]    |
+---------------------------------------+
| Primary Label            100.0%       |
| Group           ↑ Much higher (+1.60) |
+---------------------------------------+
|        [ Show all 12 items v ]        |
+---------------------------------------+
```

### 3. Call Out Interaction & Layout Invariants

Explicitly list what must remain stable across state changes and viewports:

- **Pinned controls (`shrink-0`):** Which buttons, toggles, or badges stay anchored under the pointer when state changes (`Δx = 0, Δy = 0`).
- **Zero layout shift on toggle:** Static subtitles (no inline expanding formulas — use `?` hover tooltips), stabilized column widths (`md:w-[...]`) when opt-in columns appear, and hiding mandatory/locked controls instead of rendering disabled checkboxes.
- **Truncation & wrapping:** Which labels truncate (`truncate min-w-0`), which tokens never break mid-value (`whitespace-nowrap font-mono` for `YYYY-MM-DD` dates and `#id`s), and confirmation that `390px` has zero horizontal overflow (`scrollWidth <= clientWidth`).

### 4. Confirm Alignment Before Coding

Verify the wireframe satisfies every standard in `CLAUDE.md` (`## Learned UX & UI Standards`):

1. **Business meaning first:** Human labels (`FEATURE_GROUPS` / `TRAITS`), business units, and minute granularity (`< 1 min`, `N min`) for sub-hour durations; ML internals behind opt-in.
2. **Noise suppressed & ranked by impact:** Default `By impact` / `Key shifts` (`|Δ| >= 0.15`), muted `Typical` rows, reconciled summary sub-counts.
3. **Semantic color + symbols:** **Amber + `↑`** for increases, **sky blue + `↓`** for decreases, **muted neutral** for typical/unchanged; proportional bar geometry.
4. **Mobile (`390px`) first:** Max 3 core table columns without horizontal scrolling, native HTML legends below charts, horizontal `MM-DD` date ticks.
5. **Zero layout shift & clean dark controls:** Stationary toolbars, dark-styled checkboxes, `#020617` / `#0f172a` / `#9333ea` theme tokens from `src/index.css` and shared primitives from `src/components/ui.tsx`.
6. **Workflow guardrails & progressive disclosure:** Dependency-ordered stages, no mid-line clipped scrollboxes.

## Post-Edit Verification

After implementing the approved wireframe:

1. Run `npm run build && npm test && npm run lint`.
2. Inspect the changed flow in a real browser / Playwright at **`1440×900`** and **`390×844`**:
   - `0` console, page, or HTTP errors.
   - `0` horizontal overflow (`scrollWidth <= clientWidth`).
   - Toggles keep pointer position (`Δx = 0, Δy = 0`), mobile legends/ticks do not collide, and cards never clip bottom rows.
