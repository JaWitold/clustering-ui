---
paths:
  - "next/src/**"
  - "symfony/src/EasyAdmin/**"
  - "symfony/templates/admin/**"
  - "symfony/public/css/**"
---

# UX & color baseline for every UI (Next.js frontend and EasyAdmin)

Baseline rules shared by all frontend + admin skills. Framework skills map checks to concrete tokens/components: [`nextjs-shadcn-ux`](../skills/nextjs-shadcn-ux/SKILL.md), [`easyadmin-ux`](../skills/easyadmin-ux/SKILL.md).

## Core UX principles

- **Visual hierarchy:** Headlines, key data, primary action stand out via size, contrast, whitespace.
- **Orientation:** User always knows where they are, how they got there, how to return.
- **Immediate feedback:** Every action gets timely response — pending state for slow requests, clear error on failure, non-blocking confirmation on success.
- **Error prevention & recovery:** Confirm destructive/irreversible actions. Explain failures in plain language next to cause. Never wipe valid input.
- **Edge states:** Design empty states, zero-result filters, loading states, permission-denied views. No dead ends.
- **Clear microcopy:** Action-oriented labels ("Save product", "Refund order"), not vague ("Submit", "OK").
- **Accessibility:** Full keyboard nav, screen readers, readable type, WCAG AA contrast in light + dark modes.

## Color

Restrained palette: one dominant neutral for surfaces, one secondary for structure (nav, cards, section backgrounds), one accent reserved for most important actions/states. 60-30-10 split OK as mental model, but in UI accent usually covers far less than 10% of screen. Emphasis works only when scarce — several elements competing in accent color = none stand out.

Proportions matter less than these checks:

- Most important element on each screen is most visually prominent.
- Text + interactive elements meet WCAG AA contrast (4.5:1 body text, 3:1 large text and UI components).
- Color never only signal for meaning; pair with text, icons, or shape.
- Semantic colors (error, warning, success) stay distinct from brand accent.
- Hover, focus, disabled, selected states visibly different, dark mode included.

> Applies to every new/changed screen in `next/` and EasyAdmin panel. Tokens + components: see framework skill.