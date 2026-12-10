import { test } from 'node:test'
import assert from 'node:assert/strict'
import { runErrorSummary } from '../src/utils/runError.ts'

test('runErrorSummary words known failures plainly and falls back for the rest', () => {
  assert.match(runErrorSummary('An exception occurred in the driver: SQLSTATE[HY000] [2002] Connection refused'), /^Couldn't connect to the database/)
  assert.match(runErrorSummary('SQLSTATE[40P01]: Deadlock detected'), /lock conflict/)
  assert.match(runErrorSummary('Allowed memory size of 134217728 bytes exhausted'), /out of memory/)
  assert.match(runErrorSummary('Maximum execution time of 300 seconds exceeded'), /too long/)
  assert.equal(runErrorSummary('Undefined index: centroid'), 'The run stopped with an error.')
})
