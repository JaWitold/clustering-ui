// Copying a language version's programs into a newer one (`LCP`): what is still to copy, and the report read for an operator.
import type { ProgramCopy } from '../strategyLanguage/programs'

/** Slugs of `source` with no program of that slug in `target`: what a copy would create. */
export const uncopiedSlugs = (source: { slug: string }[], target: { slug: string }[]) => {
  const there = new Set(target.map((program) => program.slug))
  return source.map((program) => program.slug).filter((slug) => !there.has(slug))
}

/** Counts that add up: `created` includes `needsFix`; created + exists + missing = total. */
export const summarizeCopies = (copies: ProgramCopy[]) => ({
  total: copies.length,
  created: copies.filter((copy) => copy.status === 'Created').length,
  needsFix: copies.filter((copy) => copy.status === 'Created' && copy.fixRequired).length,
  exists: copies.filter((copy) => copy.status === 'Exists').length,
  missing: copies.filter((copy) => copy.status === 'Missing').length,
})

const rank = (copy: ProgramCopy) => (copy.status === 'Created' ? (copy.fixRequired ? 0 : 1) : copy.status === 'Missing' ? 2 : copy.fixRequired ? 3 : 4)

/** Copies needing a fix, clean copies, skipped, then the ones already there (those needing a fix first); server (callee-first) order within each. */
export const orderCopies = (copies: ProgramCopy[]) => [...copies].sort((a, b) => rank(a) - rank(b))

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`

/** `2 errors · 1 warning`, or null when the copy compiled clean. */
export const problemText = (copy: ProgramCopy) => {
  const errors = copy.diagnostics.filter((d) => d.severity === 'Error').length
  const warnings = copy.diagnostics.length - errors
  const parts = [errors && plural(errors, 'error'), warnings && plural(warnings, 'warning')].filter(Boolean)
  return parts.length ? parts.join(' · ') : null
}
