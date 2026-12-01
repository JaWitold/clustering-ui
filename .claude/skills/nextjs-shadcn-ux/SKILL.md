---
name: nextjs-shadcn-ux
description: Use when planning, designing, building, or reviewing PRs for UI in the Next.js frontend with shadcn/ui — pages, layouts, forms, tables, modals, dashboards, Symfony API integration through the BFF (loading, pagination, 422 validation errors, 401/403 states), or refactoring cluttered screens. Enforces a shadcn-first building-block approach paired with UX, accessibility, and token-based color standards.
---

# Next.js + shadcn/ui UX & Component Skill

Build interfaces **shadcn-first, UX-driven**. Compose from shadcn/ui blocks and primitives and adjust them through props, Tailwind utilities, and semantic CSS tokens to fit the workflow and the Symfony API contract.

Shared baseline (hierarchy, feedback, edge states, color checks): [`ux-color-principles.md`](../../rules/ux-color-principles.md). This skill maps it to this app.

---

## Installed Here

Snapshot — re-check `next/package.json`, `next/components.json` and `next/src/components/ui/` before relying on it.

*   **Framework:** Next.js 16 App Router, React 19, TypeScript strict. `@/*` → `src/*`.
*   **Styling:** Tailwind CSS 4, shadcn preset `b0` (nova, neutral; `--only theme`). Tokens are full colour values in `src/app/globals.css` (`--primary: oklch(0.205 0 0)`), mapped in `@theme inline` as `--color-primary: var(--primary)`. Dark mode = `.dark` class, switched by `next-themes` (`components/theme/theme-provider.tsx` + `mode-toggle.tsx` in the header).
*   **shadcn:** `components.json` style `default`, Radix-based. Installed in `src/components/ui/`: `alert`, `badge`, `button`, `card`, `dialog`, `dropdown-menu`, `input`, `label`, `skeleton`, `tabs`. CLI details, presets and composition rules: the `shadcn` skill (`.claude/skills/shadcn`). More shadcn components: `npx shadcn add <name>` (copies source, may add a `@radix-ui/*` package — fine).
*   **Other libraries:** `zod` 4, `lucide-react`, `class-variance-authority`, `next-themes`, `cn()` in `@/lib/utils`.
*   **Not installed:** `react-hook-form`, `@tanstack/react-table`, `sonner`, `vaul` (Drawer), `cmdk` (Command), `recharts`, `@dnd-kit`. Adding any npm library is a design decision: propose it and ask (`/feature-planning`) first.
*   **Data layer:** client components call typed clients in `src/lib/api/` (e.g. `auth-client.ts`) → `/api/bff/*` route handlers → `src/lib/bff/upstream.ts` → Symfony. The session is the httpOnly `unishop_session` cookie, set by the BFF. No Server Actions and no server-side reads exist yet; introducing either is a design decision.
*   **Errors:** Symfony returns `{ error: { code, message, details } }`; a 422 `ValidationFailed` carries `details.violations: [{ field, message }]` (`field` = request path), other errors have `details: {}`. The client throws `ApiClientError` (`status`, `code`, `violations`, `retryAfterSeconds`); `formatApiError()` (`src/components/auth/auth-helpers.ts`) turns it into `{ message, fieldErrors }`.

---

## Workflow and Output Format

When planning, building or reviewing, work and answer in this order:

1. **Goal & states:** the primary action, the API endpoints, and the edge states (loading, empty, 422, 401, 403, 429).
2. **Level (§1) and building blocks:** which components are installed, which come from `npx shadcn add`, and which need a new library (ask first).
3. **Audit:** check the plan against the baseline and §2–§4.
4. **Structure:** routes, `'use client'` boundaries, `components/ui/` vs `components/<feature>/`, the `src/lib/api/` client methods and `src/types/` types.
5. **Verification:** run §5.

---

## 1. Customization Ladder

Pick the **lowest level that fits** the workflow:

| Level | Tooling | When It Is Enough | When to Escalate |
| :--- | :--- | :--- | :--- |
| **1. Official Blocks** | shadcn/ui blocks (`sidebar`, `dashboard`, `login`) via `npx shadcn add` | App shells, sidebar navigation, auth pages, standard dashboard layouts. | The screen needs a domain-specific layout no block covers. |
| **2. Primitives** | Installed primitives, plus `Sheet`, `AlertDialog`, `Skeleton`, `Tooltip`, `Table`, `Select` via `npx shadcn add` | Feature screens, forms, side panels, filters, confirmations, simple tables. | You need brand-wide visual tuning across components. |
| **3. Theme & Semantic Tokens** | CSS variables in `globals.css` (`--background`, `--card`, `--primary`, `--destructive`, `--radius`) | Brand palette, dark-mode contrast, radius, surface hierarchy without touching component internals. | Several routes reuse the same domain widget (e.g. `OrderStatusBadge`, `PriceDisplay`). |
| **4. Composed Feature Components** | Thin wrappers in `components/<feature>/` built from `components/ui/` | Reusable domain UI combining primitives and domain logic (`ConfirmDeleteDialog`, `ProductForm`). | An interaction has no shadcn primitive (drag-and-drop board, rich chart, sortable/filterable data grid). |
| **5. Third-Party Library** (not installed) | Accessible library (`@dnd-kit`, `recharts` via shadcn Charts, `@tanstack/react-table`) styled with shadcn tokens | Complex data viz or specialized widgets, wrapped so they inherit focus rings, tokens and dark mode. | None (top level). |

Constraints at every level:
*   **Don't rebuild accessible primitives** (modals, selects, popovers, tooltips, tabs, comboboxes) from raw `<div>`s. Radix already handles focus trapping, keyboard support and ARIA; a hand-built copy loses them.
*   **Keep `components/ui/` domain-free.** No API calls, DTOs or business rules there; domain compositions go in `components/<feature>/`. Otherwise `shadcn add` updates collide with app logic.
*   **Extend by composition.** Pass `className` (merged with `cn()`) or add a `cva` variant instead of duplicating a primitive into a second file.

---

## 2. UX Rules

*   **Forms follow the house pattern.** Controlled state + a `zod` schema (`safeParse`) + `formatApiError()` for API errors, as in `components/auth/LoginForm.tsx`. Show `fieldErrors[field]` under its input with `aria-invalid` and `aria-describedby` pointing at the message, and the top-level `message` in `<Alert variant="destructive">`. React Hook Form + shadcn `Field` is not installed; switching means migrating every form at once (one approved pattern), so ask first.
*   **One clear primary action.** Usually one `variant="default"` `Button` per view or dialog footer; supporting actions use `outline`, `secondary` or `ghost`. Two equally loud buttons make users hesitate.
*   **Confirm only what can't be undone.** Use `AlertDialog` (`npx shadcn add alert-dialog`) for irreversible actions, styled destructive with `className={buttonVariants({ variant: "destructive" })}` on `AlertDialogAction`. Confirming harmless actions trains users to click through the dangerous ones.
*   **Keep input on failure.** Never close a `Dialog` or reset form state when a request fails with a validation or network error; the user fixes the highlighted field and retries.
*   **Loading keeps the layout.** Use `Skeleton` placeholders sized like the incoming content (in `loading.tsx` for route loads, in the component for client fetches) and explicit dimensions on `next/image`, so nothing jumps under the user's pointer.
*   **Navigable table state lives in the URL.** Put pagination, sort, search and filters in search params (`useSearchParams`), so Back, refresh and shared links work.
*   **Small screens stay usable.** Collapse the sidebar into a `Sheet` and keep dialogs scrollable on narrow viewports, so controls stay reachable without horizontal overflow.
*   **Label icon-only controls.** Every icon-only `Button` gets `<span className="sr-only">…</span>` and a `Tooltip`, so keyboard, screen-reader and mouse users know what it does.
*   **Two different empty states.** "Nothing exists yet" shows the primary create action; "filters matched nothing" shows a `Reset filters` button.

---

## 3. Symfony API Integration & Access Control

*   **Calls go through the BFF.** Add a method to a typed client in `src/lib/api/` (types in `src/types/`) that calls `/api/bff/<symfony path>`. Never call Symfony from the browser and never read or store the session token in JavaScript: an injected script could steal it.
*   **422 lands on the field.** Keep form field keys identical to Symfony's `field` names, so `formatApiError()` maps them without translation. Violations for fields the form doesn't render must appear in the form-level `Alert`, not vanish; if `formatApiError()` drops them, extend it there once, not per form.
*   **401:** the BFF already clears the cookie for `me/*` and the session endpoint. On `ApiClientError` with status 401, send the user to `/login`; never leave a broken empty screen. Returning to the original page needs wiring: `LoginForm` has a `redirectTo` prop, but `app/login/page.tsx` doesn't pass one yet.
*   **403: hiding a button is not security.** Symfony enforces permissions. Show an explicit permission-denied state (what is missing, a link back), never a blank screen.
*   **429:** `formatApiError()` turns it into "Too many attempts. Try again in N s|min." from `retryAfterSeconds`; show it and keep the submit button disabled until then.
*   **Pending and success feedback:** disable the submit button with a spinner while pending. `sonner` is not installed; confirm success inline (an `Alert` or updated content) unless adding toasts is agreed.

---

## 4. Color & Semantic Tokens

Follow the color checks in the baseline. Don't scatter palette classes (`bg-green-500`, `text-amber-600`, `bg-[#...]`) across components: they ignore `.dark` and drift from the theme. Use token classes (`bg-primary`, `text-destructive`).

`globals.css` defines `--success` and `--warning` (plus `--destructive`). Every token holds a full colour value and is mapped with `var()`, never `hsl(var(--x))` — a bare triplet or an `hsl()` wrapper around an `oklch()` value renders no colour at all. Current pairs (5.2–9.6:1 contrast):

```css
:root {
  --success: hsl(142 76% 28%);
  --success-foreground: hsl(0 0% 100%);
  --warning: hsl(38 92% 50%);
  --warning-foreground: hsl(26 83% 14%);
}

.dark {
  --success: hsl(142 69% 58%);
  --success-foreground: hsl(144 61% 10%);
  --warning: hsl(48 96% 53%);
  --warning-foreground: hsl(26 83% 14%);
}

@theme inline {
  --color-success: var(--success);
  --color-success-foreground: var(--success-foreground);
  --color-warning: var(--warning);
  --color-warning-foreground: var(--warning-foreground);
}
```

---

## 5. Verification

*   Contrast and states hold in light and `.dark` mode.
*   Keyboard only: tab order is logical, focus is trapped in open dialogs and returns to the trigger on close.
*   At 375px width: no horizontal scroll, all actions reachable.
*   A 422 highlights the right field; a violation for an unrendered field shows in the form-level alert.
*   401 leads to `/login`; 403 shows the permission-denied state.
*   `cd next && npm run lint && npm run build` pass.
