import React, { useCallback, useEffect, useState } from 'react'
import { AlertCircle, CheckCircle2, ChevronDown, Clock, CopyPlus, Plus, RefreshCw } from 'lucide-react'
import { ApiError } from '../api/client'
import { productRequestsApi } from '../api/productRequests'
import { href, useRoute } from '../router'
import type { KinguinOption, ProductRequest, ProductRequestSubmission } from '../types/productRequests'
import {
  formatPlatformLabel,
  formatRequestedByName,
  formatRequestTimestamp,
  formatSubmissionFields,
  formatSubmissionSummary,
  getSubmissionData,
  hasQueuedSubmission,
  submissionStatusBadgeVariant,
} from '../utils/productRequests'
import { Button, CopyIdButton, ErrorBox, PageHeader, SegmentedControl } from './ui'
import { Badge } from './ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from './ui/card'
import {
  CodeBlock,
  CodeBlockActions,
  CodeBlockContent,
  CodeBlockCopyButton,
  CodeBlockHeader,
  CodeBlockTitle,
} from './ui/code-block'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from './ui/collapsible'

const POLL_INTERVAL_MS = 5000

const SubmissionRow: React.FC<{
  submission: ProductRequestSubmission
  kinguinRegions: KinguinOption[]
}> = ({ submission, kinguinRegions }) => {
  const [payloadOpen, setPayloadOpen] = useState(false)
  const [payloadView, setPayloadView] = useState<'formatted' | 'raw'>('formatted')

  const variant = submissionStatusBadgeVariant(submission.status)
  const summary = formatSubmissionSummary(submission, kinguinRegions)
  const formattedFields = formatSubmissionFields(submission, kinguinRegions)
  const submissionData = getSubmissionData(submission)
  const hasPayload = Boolean(submissionData && Object.keys(submissionData).length > 0)
  const showUpdated = submission.updatedAt !== submission.createdAt
  const updated = showUpdated ? formatRequestTimestamp(submission.updatedAt) : null
  const failureMsg = submission.failureMessage || 'Marketplace rejected the request without an error message.'
  const isLongOrMultilineError = failureMsg.includes('\n') || failureMsg.length > 240

  return (
    <div className="p-4 flex flex-col gap-3">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1 min-w-0">
          <span className="text-sm font-semibold text-foreground w-20 shrink-0">
            {formatPlatformLabel(submission.platform)}
          </span>
          {summary && <span className="text-xs text-muted-foreground min-w-0 break-words">{summary}</span>}
          {submission.requestId && (
            <>
              {summary && <span className="text-muted-foreground/60 text-xs">·</span>}
              <span className="inline-flex items-center gap-1 text-xs text-foreground">
                <span className="text-muted-foreground">ID</span>
                <CopyIdButton value={submission.requestId} className="text-xs text-foreground" />
              </span>
            </>
          )}
          {updated && (
            <>
              {(summary || submission.requestId) && <span className="text-muted-foreground/60 text-xs">·</span>}
              <span className="text-[11px] font-mono text-muted-foreground whitespace-nowrap">
                Updated {updated.date} {updated.time}
              </span>
            </>
          )}
        </div>

        <div className="flex items-center gap-2.5 shrink-0 self-start sm:self-center">
          <Badge variant={variant} className="gap-1">
            {submission.status === 'Queued' && <Clock className="size-3 shrink-0" />}
            {submission.status === 'Sent' && <CheckCircle2 className="size-3 shrink-0" />}
            {submission.status === 'Failed' && <AlertCircle className="size-3 shrink-0" />}
            <span>{submission.status ?? 'Unknown'}</span>
          </Badge>

          {hasPayload && (
            <Collapsible open={payloadOpen} onOpenChange={setPayloadOpen}>
              <CollapsibleTrigger className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-muted-foreground hover:text-foreground hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary/50 transition-colors">
                <span>Payload</span>
                <ChevronDown className={`size-3.5 transition-transform ${payloadOpen ? 'rotate-180' : ''}`} />
              </CollapsibleTrigger>
            </Collapsible>
          )}
        </div>
      </div>

      {submission.status === 'Failed' &&
        (isLongOrMultilineError ? (
          <CodeBlock variant="destructive" size="sm" className="bg-rose-500/5 dark:bg-rose-950/25">
            <CodeBlockHeader className="min-h-8 border-b border-destructive/25 bg-rose-500/10 dark:bg-rose-950/40 px-3 py-1.5">
              <CodeBlockTitle className="text-xs font-semibold text-rose-700 dark:text-rose-200">
                Submission error
              </CodeBlockTitle>
              <CodeBlockActions className="m-0 ms-auto">
                <CodeBlockCopyButton value={failureMsg} />
              </CodeBlockActions>
            </CodeBlockHeader>
            <CodeBlockContent wrap className="max-h-56 overflow-y-auto text-xs text-rose-900 dark:text-rose-100">
              {failureMsg}
            </CodeBlockContent>
          </CodeBlock>
        ) : (
          <div className="rounded-lg border border-rose-500/35 bg-rose-500/10 dark:bg-rose-950/30 px-3 py-2 text-xs text-rose-700 dark:text-rose-200 flex items-start gap-2">
            <AlertCircle className="size-3.5 shrink-0 mt-0.5 text-destructive" />
            <span className="min-w-0 break-words">{failureMsg}</span>
          </div>
        ))}

      {hasPayload && payloadOpen && (
        <Collapsible open={payloadOpen} onOpenChange={setPayloadOpen}>
          <CollapsibleContent className="rounded-lg border border-border bg-muted/20 p-3 flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium text-muted-foreground">Submitted fields</span>
              <SegmentedControl<'formatted' | 'raw'>
                value={payloadView}
                options={[
                  { value: 'formatted', label: 'Formatted' },
                  { value: 'raw', label: 'Raw JSON' },
                ]}
                onChange={setPayloadView}
                ariaLabel={`${formatPlatformLabel(submission.platform)} payload format`}
              />
            </div>

            {payloadView === 'formatted' ? (
              <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-2.5 text-xs">
                {formattedFields.map((item) => (
                  <div
                    key={item.label}
                    className={item.fullWidth ? 'sm:col-span-2 lg:col-span-3 min-w-0' : 'min-w-0'}
                  >
                    <dt className="text-[11px] uppercase tracking-wider text-muted-foreground">{item.label}</dt>
                    <dd className="text-foreground mt-0.5 break-words">{item.value}</dd>
                  </div>
                ))}
              </dl>
            ) : (
              <CodeBlock size="sm" className="bg-background">
                <CodeBlockHeader className="min-h-8 border-b border-border bg-muted/40 px-3 py-1.5">
                  <CodeBlockTitle className="text-xs font-medium text-muted-foreground">JSON</CodeBlockTitle>
                  <CodeBlockActions className="m-0 ms-auto">
                    <CodeBlockCopyButton value={JSON.stringify(submissionData ?? submission, null, 2)} showLabel />
                  </CodeBlockActions>
                </CodeBlockHeader>
                <CodeBlockContent wrap className="max-h-72 overflow-y-auto text-[11px]">
                  {JSON.stringify(submissionData ?? submission, null, 2)}
                </CodeBlockContent>
              </CodeBlock>
            )}
          </CollapsibleContent>
        </Collapsible>
      )}
    </div>
  )
}

export const ProductRequestDetailView: React.FC<{ requestId: number }> = ({ requestId }) => {
  const { query } = useRoute()
  const justCreated = query.created === '1'
  const [request, setRequest] = useState<ProductRequest | null>(null)
  const [kinguinRegions, setKinguinRegions] = useState<KinguinOption[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(
    async (silent = false) => {
      if (silent) setRefreshing(true)
      else setLoading(true)
      setError(null)
      try {
        const res = await productRequestsApi.get(requestId)
        setRequest(res)
        if (res.submissions.some((s) => s.platform === 'Kinguin')) {
          productRequestsApi
            .getOptions('kinguin')
            .then((opts) => setKinguinRegions(opts.regions))
            .catch(() => {})
        }
      } catch (caught) {
        if (caught instanceof ApiError && caught.status === 403) {
          setError('You do not have permission to view this product request (requires ProductRequests:list).')
        } else if (caught instanceof ApiError && caught.status === 404) {
          setError(`Product request #${requestId} was not found.`)
        } else {
          setError(caught instanceof Error ? caught.message : 'Could not load product request details.')
        }
      } finally {
        setLoading(false)
        setRefreshing(false)
      }
    },
    [requestId],
  )

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void load(false)
    }, 0)
    return () => window.clearTimeout(timer)
  }, [load])

  const hasQueued = hasQueuedSubmission(request)
  const hasFailed = Boolean(request?.submissions.some((s) => s.status === 'Failed'))

  useEffect(() => {
    if (!hasQueued) return
    const timer = window.setInterval(() => {
      void load(true)
    }, POLL_INTERVAL_MS)
    return () => window.clearInterval(timer)
  }, [hasQueued, load])

  const created = request ? formatRequestTimestamp(request.createdAt) : null
  const authorName = formatRequestedByName(request?.requestedBy)
  const queuedCount = request?.submissions.filter((s) => s.status === 'Queued').length ?? 0
  const headingTitle =
    request?.product?.name || (request?.product?.id ? `Product #${request.product.id}` : `Request #${requestId}`)

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        backHref={href(['requests'])}
        backLabel="Requests"
        title={
          <span className="inline-flex flex-wrap items-center gap-2.5">
            <h1 className="text-xl font-bold text-foreground">{headingTitle}</h1>
            <Badge variant="neutral" className="font-mono text-xs">
              #{requestId}
            </Badge>
          </span>
        }
        subtitle={
          request ? (
            <span className="inline-flex flex-wrap items-center gap-x-2.5 gap-y-1">
              {request.product && (
                <CopyIdButton value={String(request.product.id)} displayValue={`Product #${request.product.id}`} />
              )}
              {created && (
                <span className="font-mono whitespace-nowrap">
                  Created {created.date} {created.time}
                </span>
              )}
              {authorName && (
                <span className="text-muted-foreground whitespace-nowrap">Requested by {authorName}</span>
              )}
              {queuedCount > 0 && (
                <span className="inline-flex items-center gap-1.5 text-sky-700 dark:text-sky-300">
                  <span className="size-1.5 rounded-full bg-current animate-pulse" />
                  <span>{queuedCount} queued · refreshing every 5s</span>
                </span>
              )}
            </span>
          ) : undefined
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" onClick={() => load(true)} disabled={loading || refreshing}>
              <RefreshCw className={`size-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </Button>
            {request?.product && (
              <Button href={href(['requests', 'new'], { productId: request.product.id })} variant="outline">
                <Plus className="size-4" />
                <span>New for #{request.product.id}</span>
              </Button>
            )}
            {request && hasFailed && (
              <Button href={href(['requests', 'new'], { fromRequest: requestId })} variant="default">
                <CopyPlus className="size-4" />
                <span>Duplicate &amp; fix</span>
              </Button>
            )}
          </div>
        }
      />

      {justCreated && (
        <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-700 dark:text-emerald-200 flex items-center gap-2">
          <CheckCircle2 className="size-4 shrink-0" />
          <span>Request queued (202 Accepted). Each marketplace submission is dispatched asynchronously.</span>
        </div>
      )}

      {error && <ErrorBox message={error} />}

      {loading && !request && !error && <div className="h-48 rounded-xl border border-border bg-card/60 animate-pulse" />}

      {request && (
        <Card className="gap-0 py-0 overflow-hidden">
          <CardHeader className="py-3 px-4 border-b border-border bg-muted/20">
            <CardTitle className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Submissions ({request.submissions.length})
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0 divide-y divide-border/60">
            {request.submissions.map((sub) => (
              <SubmissionRow key={sub.id} submission={sub} kinguinRegions={kinguinRegions} />
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  )
}
