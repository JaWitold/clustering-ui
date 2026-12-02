---
paths:
  - "src/**"
---

# Planning UI Changes (Wireframe-First)

Before implementing new views, modals, charts, or non-trivial UX fixes in `src/`, follow the [`ui-wireframe-planning`](../skills/ui-wireframe-planning/SKILL.md) skill and write a short plan with **ASCII wireframes** covering both desktop (`1440×900`) and mobile (`390×844`) layouts:

1. **State the problem & user intent:** Clarify what the business operator needs to decide at a glance vs. what belongs behind an opt-in engineering toggle.
2. **Sketch Desktop (`1440×900`) and Mobile (`390×844`) ASCII wireframes:**
   - Show exact hierarchy: headers, controls, primary metrics, and secondary/opt-in details.
   - Include edge states where relevant (empty states, prerequisite warnings, single-bar charts, progressive disclosure footers, and mobile stacked legends/rows).
3. **Call out interaction & layout invariants:** Note which controls stay pinned (`shrink-0`), how toggles avoid layout shift (`Δx = 0, Δy = 0`, fixed subtitles, `?` tooltips, stabilized `md:w-[...]` columns), and how long labels, ISO dates, or IDs truncate or wrap (`whitespace-nowrap font-mono`).
4. **Confirm alignment before coding:** Verify the wireframe satisfies all UX standards in [`CLAUDE.md`](../../CLAUDE.md) (`## Learned UX & UI Standards`) before editing components.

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
