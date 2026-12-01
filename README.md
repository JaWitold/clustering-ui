# Eneba Price Engine • Clustering & Pricing UI

Operational UI for the Eneba Price Engine (`/v2.0/price-engine/clustering` and strategy programs). Built with **React 19**, **Vite**, **TypeScript**, **Tailwind CSS**, **Blockly**, and **Plotly.js**.

---

## Quick Start

```bash
cd /home/jawitold/Development/digitalcodes/clustering-ui

# Install dependencies
npm install

# Start Vite dev server against a local/configured backend
npm run dev
```

By default, the server runs on `http://localhost:5173`.

### Standalone mode (no backend)

```bash
npm run dev:fixtures   # serves /v2.0/price-engine/* from fixtures/data/*.json
npm run fixtures       # regenerate fixtures (optional date: npm run fixtures -- 2026-11-13)
npm test               # run unit & conformance tests
npm run build          # type-check and build production bundle
npm run lint           # run oxlint
```

`fixtures/generate.ts` ports graph-v2's `ClusteringFixtures` (3 months of trainings, daily/weekly runs including failures, 640 assignments, 12 strategies) into API-shaped JSON. `fixtures/mockApi.ts` and `fixtures/strategyPrograms.ts` serve them via Vite middleware; writes (renames, program assignments, program edits, grouping transitions) live in memory until restart, and pipeline stage triggers answer `202`. A base URL saved in Settings overrides fixtures — clear it to use fixtures.

---

## Places

The UI uses hash routes (`#/…`) organized around five operational places:

### 1. Segments (`#/segments`, `#/segments/:id`)
- **Compare table** (`#/segments`): live grouping only — segment colour and name, distinctive market traits, best-selling products, offer counts, 14-day units and profit, movement summary (leaving soon, joining soon, bouncing), active pricing rule, and key traits (expandable to all 19 traits).
- **Daily trends** (`#/segments?view=trends`): daily profit, revenue, units sold, price changes, and paid price changes per segment, with a **Lines / Stacked** chart toggle and date range presets.
- **Segment page** (`#/segments/:id`): inline segment rename with distinctive-trait name suggestion, **Pricing** box (assign a strategy program, edit fallback cut/hike rules, or fall back to Global default), market traits breakdown, sortable & paginated product sales table, and inline segment movement (leaving/joining soon, flows, bouncing offers).

### 2. Offer (`#/offers/:offerId`)
- Reachable from any offer row across the app or via the **header offer search** (press `/` from anywhere, search by product name, product ID, or offer ID, navigate with arrow keys + Enter).
- **Now**: segment chip, hysteresis state (`Stable` or `Switch pending` with candidate segment and streak start day), forecast (`in ~N days` or stays), and centroid distance.
- **Decision**: live evaluation of the segment's assigned strategy program (`Verdict`), our price vs. cheapest rival, and a **See the rules** link to `#/pricing/:programId?offer=:offerId` (or "Global default applies" when no program is assigned).
- **Sales**: 14-day units sold, revenue, profit, and price changes.
- **Outlook & History** (last 30 days): switch-margin trend with event markers, distance to the 4 nearest segments, largest daily feature movers, and full event history.

### 3. Movement (`#/movement`, `#/movement/cycles`)
- **Upcoming** (`#/movement`): forecast for a selected day (`?day=`), urgency tiles (`Switching tomorrow`, `In 2–3 days`, `In 4–7 days`, `Offers on the day`), and sortable/filterable forecast table.
- **Cycles** (`#/movement/cycles`): cycle tracking for a selected period (`?from=&to=`) — two-way segment pair diverging bar chart ("Where the cycling happens") and day-by-day path timeline with cycle counts and proposed/cancelled ticks.

### 4. Pricing (`#/pricing`, `#/pricing/:id`, `#/pricing/:id/edit`, `#/pricing/new`)
- **Programs list** (`#/pricing`): search by program or segment, "Needs fix" filter, segment chips showing where each program runs, and a language-version selector when more than one version exists.
- **Program rules** (`#/pricing/:id`): readable rules (`ProgramOutline`), linked segments, called/calling programs, **Edit** primary action, **Duplicate / Delete** menu, and live offer trace (`?offer=`) highlighting the executed rules and verdict.
- **Blockly editor** (`#/pricing/:id/edit`, `#/pricing/new`): visual rule editing with **Problems** (empty sockets and backend diagnostics), **Test** (live draft vs. saved verdict comparison on any offer with block highlighting), **Functions** reference list, and **More** (**Text** canonical source and **AST** JSON copy/paste). Guards unsaved edits on navigation and asks confirmation before saving changes to programs in use by segments.

Blocks and mapping:
- `src/strategyLanguage/blocks.ts`: one Blockly block per grammar production, typed sockets (`Boolean`, `Number`, `Action`).
- `src/strategyLanguage/mapping.ts`: pure AST JSON ⇄ Blockly workspace mapping with AST path tracking and empty-socket detection.
- `fixtures/data/strategy-language/corpus/valid/`: frozen conformance corpus tested by `npm test` via AST → blocks → AST round-trips.

### 5. System (`#/system`, `#/system/logs`, `#/system/groupings/:id`, `#/system/capacity`)
- **Pipeline & models (`#/system`)**:
  - **Status strip**: latest `DailyAssignment`, `WeeklyUpdate`, and `Training` runs, with pre-checked **Retry** on failed assignment/update runs.
  - **Post-training review & promotion**: current **Live** baseline alongside the latest training batch's **k-sweep elbow plot** (Inertia vs. `k` with geometric elbow detection, step-to-step `%` drops, and `%` delta vs. live), direct **Compare** links and **Promote** buttons (with older batches and retired groupings collapsed by default). Opening any grouping loads **Grouping review** (`#/system/groupings/:id`) with `ClusterComparison` heatmap/table, PCA & feature-pair centroid map with drift arrows, 19-feature inspector, and **Promote to live** / **Retire** transitions with consequence confirmation.
  - **Run a stage**: single-form manual stage dispatcher (`Assign`, `Update`, `Measure`, `Vectorize`, `Train`).
  - **Latest activity**: compact list of the last 3 runs linking to the full logs sub-view.
- **Run logs (`#/system/logs`)**: dedicated auto-refreshing, filterable run history table with inspection modal (summary JSON collapsed under Details, plus Retry pre-check).
- **Capacity report (`#/system/capacity`)**: OpenSearch and MariaDB sizing estimates accessible directly from System sub-navigation.

---

## Authentication & API Connection

- Pre-configured to connect to `http://localhost:2080/v2.0` (or fixture middleware under `npm run dev:fixtures`).
- Connection settings (base URL and Bearer JWT token) can be edited at any time via the slider icon in the header.
