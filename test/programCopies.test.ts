import { test } from 'node:test'
import assert from 'node:assert/strict'
import { orderCopies, problemText, summarizeCopies, uncopiedSlugs } from '../src/utils/programCopies.ts'
import type { ProgramCopy } from '../src/strategyLanguage/programs.ts'

const diag = (severity: 'Error' | 'Warning') => ({ severity }) as ProgramCopy['diagnostics'][number]
const copy = (slug: string, status: ProgramCopy['status'], fixRequired = false, diagnostics: ProgramCopy['diagnostics'] = []): ProgramCopy => ({
  slug,
  originalId: 1,
  copyId: status === 'Missing' ? null : 2,
  status,
  fixRequired,
  diagnostics,
  rendering: '',
})

test('uncopiedSlugs: source slugs the target lacks, in source order', () => {
  assert.deepEqual(uncopiedSlugs([{ slug: 'b' }, { slug: 'a' }, { slug: 'c' }], [{ slug: 'a' }]), ['b', 'c'])
  assert.deepEqual(uncopiedSlugs([{ slug: 'a' }], [{ slug: 'a' }]), [])
})

test('summarizeCopies: created includes needs-fix, and the parts add up to the total', () => {
  const s = summarizeCopies([copy('a', 'Created', true), copy('b', 'Created'), copy('c', 'Exists', true), copy('d', 'Missing')])
  assert.deepEqual(s, { total: 4, created: 2, needsFix: 1, exists: 1, missing: 1 })
  assert.equal(s.created + s.exists + s.missing, s.total)
})

test('orderCopies: needs fix, copied, skipped, already there (broken first); server order kept within each', () => {
  const rows = [copy('x', 'Exists'), copy('ok1', 'Created'), copy('gone', 'Missing'), copy('xfix', 'Exists', true), copy('fix', 'Created', true), copy('ok2', 'Created')]
  assert.deepEqual(orderCopies(rows).map((c) => c.slug), ['fix', 'ok1', 'ok2', 'gone', 'xfix', 'x'])
})

test('problemText: errors and warnings counted, null when clean', () => {
  assert.equal(problemText(copy('a', 'Created', true, [diag('Error'), diag('Error'), diag('Warning')])), '2 errors · 1 warning')
  assert.equal(problemText(copy('a', 'Created', false, [diag('Warning')])), '1 warning')
  assert.equal(problemText(copy('a', 'Created')), null)
})
