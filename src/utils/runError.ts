// A failed pipeline run stores the raw exception text; operators read one plain sentence first, the raw text on demand.
const KNOWN: [RegExp, string][] = [
  [/SQLSTATE\[(?:HY000|08006)\].*(?:\[2002\]|connection refused)|connection refused/i, "Couldn't connect to the database, so the run stopped before doing anything. Retry once the database is reachable."],
  [/deadlock/i, 'The database stopped the run because of a lock conflict with another job. Retrying usually works.'],
  [/allowed memory size|out of memory/i, 'The run ran out of memory and stopped.'],
  [/maximum execution time|timed? ?out|timeout/i, 'The run took too long and was stopped.'],
]

/** Plain-language summary of a run's raw error; unknown errors get a generic sentence. */
export function runErrorSummary(raw: string): string {
  return KNOWN.find(([pattern]) => pattern.test(raw))?.[1] ?? 'The run stopped with an error.'
}
