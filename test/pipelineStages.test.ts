import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  ALL_PIPELINE_STAGES,
  computePipelineStatuses,
  getPipelineStageWarning,
} from '../src/utils/pipelineStages.ts'
import type { ClusteringRun } from '../src/types/clustering.ts'

const run = (overrides: Partial<ClusteringRun>): ClusteringRun => ({
  id: 1,
  type: 'DailyAssignment',
  day: '2026-12-01',
  cluster: { id: 8 },
  marking: 'Completed',
  startedAt: null,
  finishedAt: null,
  createdAt: '2026-12-01T01:00:00Z',
  updatedAt: '2026-12-01T01:00:00Z',
  ...overrides,
})

test('pipeline stages are listed in dependency order from Measure to Model training', () => {
  assert.deepEqual(
    ALL_PIPELINE_STAGES.map((s) => `${s.step}:${s.id}`),
    ['1:measure', '2:vectorize', '3a:assign', '3b:update', '3c:train'],
  )
})

test('computePipelineStatuses maps vectors and newest run per type accurately', () => {
  const loadingStatuses = computePipelineStatuses({
    runs: [],
    vectorsCount: null,
    loading: true,
    vectorsError: false,
  })
  assert.equal(loadingStatuses.measure.label, 'Not tracked')
  assert.equal(loadingStatuses.vectorize.label, 'Checking…')
  assert.equal(loadingStatuses.assign.label, 'Checking…')

  const readyStatuses = computePipelineStatuses({
    runs: [
      run({ id: 10, type: 'DailyAssignment', marking: 'Failed' }),
      run({ id: 12, type: 'DailyAssignment', marking: 'Completed' }),
      run({ id: 11, type: 'WeeklyUpdate', marking: 'Failed' }),
    ],
    vectorsCount: 265,
    loading: false,
    vectorsError: false,
  })
  assert.equal(readyStatuses.vectorize.tone, 'success')
  assert.equal(readyStatuses.vectorize.label, 'Vectors ready (265)')
  assert.equal(readyStatuses.assign.kind, 'done')
  assert.equal(readyStatuses.update.kind, 'failed')
  assert.equal(readyStatuses.train.label, 'Not run')
})

test('getPipelineStageWarning flags missing vectors, missing live cluster, and completed runs', () => {
  const noVectors = computePipelineStatuses({
    runs: [],
    vectorsCount: 0,
    loading: false,
    vectorsError: false,
  })
  const missingVecWarn = getPipelineStageWarning({
    stage: 'assign',
    day: '2026-12-01',
    statuses: noVectors,
    hasPromotedCluster: true,
  })
  assert.ok(missingVecWarn)
  assert.equal(missingVecWarn.switchTo, 'vectorize')
  assert.equal(missingVecWarn.switchLabel, 'Select Vectorize features instead')

  assert.equal(
    getPipelineStageWarning({
      stage: 'vectorize',
      day: '2026-12-01',
      statuses: noVectors,
      hasPromotedCluster: false,
    }),
    null,
  )

  const withVectors = computePipelineStatuses({
    runs: [run({ id: 20, type: 'DailyAssignment', marking: 'Completed' })],
    vectorsCount: 265,
    loading: false,
    vectorsError: false,
  })
  const noLiveWarn = getPipelineStageWarning({
    stage: 'assign',
    day: '2026-12-01',
    statuses: withVectors,
    hasPromotedCluster: false,
  })
  assert.equal(noLiveWarn?.switchTo, 'train')

  const alreadyDoneWarn = getPipelineStageWarning({
    stage: 'assign',
    day: '2026-12-01',
    statuses: withVectors,
    hasPromotedCluster: true,
  })
  assert.equal(alreadyDoneWarn?.tone, 'neutral')
})
