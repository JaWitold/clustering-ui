import type { ClusteringRun, RunType } from '../types/clustering'

export type PipelineStageId = 'measure' | 'vectorize' | 'assign' | 'update' | 'train'

export interface PipelineStageDef {
  id: PipelineStageId
  step: string
  label: string
  hint: string
  cadence: string
  runType?: RunType
}

export const PIPELINE_PREP_STAGES: PipelineStageDef[] = [
  {
    id: 'measure',
    step: '1',
    label: 'Measure market days',
    hint: 'Raw market snapshots → daily market metrics',
    cadence: 'Backfill / on demand',
  },
  {
    id: 'vectorize',
    step: '2',
    label: 'Vectorize features',
    hint: '14-day market metrics → 19-feature offer vectors',
    cadence: 'Daily',
  },
]

export const PIPELINE_DOWNSTREAM_STAGES: PipelineStageDef[] = [
  {
    id: 'assign',
    step: '3a',
    label: 'Daily assignment',
    hint: 'Assigns vectorized offers to the live grouping',
    cadence: 'Daily',
    runType: 'DailyAssignment',
  },
  {
    id: 'update',
    step: '3b',
    label: 'Weekly centroid update',
    hint: 'Moves live grouping centroids toward their offers',
    cadence: 'Weekly',
    runType: 'WeeklyUpdate',
  },
  {
    id: 'train',
    step: '3c',
    label: 'Model training',
    hint: 'Fits scaler and trains candidate groupings across k range',
    cadence: 'On demand',
    runType: 'Training',
  },
]

export const ALL_PIPELINE_STAGES: PipelineStageDef[] = [...PIPELINE_PREP_STAGES, ...PIPELINE_DOWNSTREAM_STAGES]

export interface StageStatusBadge {
  tone: 'neutral' | 'success' | 'warning' | 'danger' | 'info'
  kind: 'done' | 'failed' | 'running' | 'missing' | 'untracked' | 'idle' | 'loading'
  label: string
}

export function computePipelineStatuses(params: {
  runs: ClusteringRun[]
  vectorsCount: number | null
  loading: boolean
  vectorsError: boolean
}): Record<PipelineStageId, StageStatusBadge> {
  const { runs, vectorsCount, loading, vectorsError } = params

  const vectorize: StageStatusBadge = loading
    ? { tone: 'neutral', kind: 'loading', label: 'Checking…' }
    : vectorsError || vectorsCount === null
      ? { tone: 'warning', kind: 'untracked', label: 'Unavailable' }
      : vectorsCount > 0
        ? { tone: 'success', kind: 'done', label: `Vectors ready (${vectorsCount})` }
        : { tone: 'warning', kind: 'missing', label: 'No vectors' }

  const latestByType = (type: RunType): ClusteringRun | undefined =>
    runs
      .filter((r) => r.type === type)
      .sort((a, b) => b.id - a.id)[0]

  const runBadge = (type: RunType): StageStatusBadge => {
    const run = latestByType(type)
    if (!run) {
      return loading
        ? { tone: 'neutral', kind: 'loading', label: 'Checking…' }
        : { tone: 'neutral', kind: 'idle', label: 'Not run' }
    }
    if (run.marking === 'Completed') return { tone: 'success', kind: 'done', label: 'Done' }
    if (run.marking === 'Failed') return { tone: 'danger', kind: 'failed', label: 'Failed' }
    return { tone: 'info', kind: 'running', label: run.marking }
  }

  return {
    measure: { tone: 'neutral', kind: 'untracked', label: 'Not tracked' },
    vectorize,
    assign: runBadge('DailyAssignment'),
    update: runBadge('WeeklyUpdate'),
    train: runBadge('Training'),
  }
}

export interface StageWarning {
  tone: 'warning' | 'neutral'
  message: string
  switchTo?: PipelineStageId
  switchLabel?: string
}

export function getPipelineStageWarning(params: {
  stage: PipelineStageId
  day: string
  statuses: Record<PipelineStageId, StageStatusBadge>
  hasPromotedCluster: boolean | null
}): StageWarning | null {
  const { stage, day, statuses, hasPromotedCluster } = params
  if (stage === 'measure' || stage === 'vectorize') return null

  if (statuses.vectorize.kind === 'missing') {
    return {
      tone: 'warning',
      message: `Vectorize features hasn't completed for ${day} (0 vectors found).`,
      switchTo: 'vectorize',
      switchLabel: 'Select Vectorize features instead',
    }
  }

  if ((stage === 'assign' || stage === 'update') && hasPromotedCluster === false) {
    return {
      tone: 'warning',
      message: 'No live grouping is promoted yet. Train and promote a grouping first.',
      switchTo: 'train',
      switchLabel: 'Select Model training instead',
    }
  }

  if (statuses[stage].kind === 'done') {
    return {
      tone: 'neutral',
      message: `Already completed for ${day}. Re-queuing is deduplicated by the backend.`,
    }
  }

  return null
}
