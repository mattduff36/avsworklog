import { Archive, ArrowLeft } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { useDailyAllocationResourceJobs } from './hooks/use-daily-allocation-resource-jobs';

type Result = ReturnType<typeof useDailyAllocationResourceJobs>;

export function LegacyBadge() {
  return <span className="float-right rounded bg-sky-900 px-2 text-xs text-sky-100">Legacy</span>;
}

export function JobSearchStatus({ result }: { result: Result }) {
  const { legacy, jobs, error, isLoading, needsMoreCharacters, term } = result;
  return (
    <div className="flex flex-wrap items-center justify-between gap-1 text-xs text-muted-foreground" aria-live="polite">
      {error ? (
        <span role="alert">{error.message}{' '}
          <button type="button" className="underline" onClick={result.retry}>Retry</button>
        </span>
      ) : needsMoreCharacters ? 'Enter at least 2 characters.'
        : isLoading ? (legacy ? 'Searching legacy quotes...' : 'Searching catalogue...')
        : legacy ? <span>{jobs.length} legacy {jobs.length === 1 ? 'quote' : 'quotes'}</span>
        : !term ? 'Up to 80 current jobs, scheduled first.'
        : jobs.length ? 'Up to 80 matching current jobs.' : null}
      {legacy ? (
        <button type="button" className="flex min-h-9 items-center gap-1 text-sky-300 hover:underline" onClick={result.back}>
          <ArrowLeft className="h-4 w-4" aria-hidden /> Back to current jobs
        </button>
      ) : null}
    </div>
  );
}

export function JobSearchFooter({ result }: { result: Result }) {
  const { term, legacy, jobs, error, isLoading, needsMoreCharacters } = result;
  if (error || isLoading) return null;
  const empty = !jobs.length;
  const canSearch = !legacy && /^[a-z0-9-]{1,32}$/i.test(term) && /[a-z0-9]/i.test(term);
  if (needsMoreCharacters && !canSearch) return null;
  if (!empty && !canSearch && !result.ambiguous) return null;
  return (
    <div className={empty
      ? 'space-y-3 rounded-lg border border-dashed border-border px-3 py-5 text-center text-sm text-muted-foreground'
      : 'border-t border-border pt-2 text-center text-xs text-muted-foreground'}>
      <div role="status" className="break-words">
        {result.refine ? 'More than 20 matches. Enter more of the legacy code.'
          : result.ambiguous ? 'Duplicate codes are hidden. Check the reference in Quotes.'
          : empty && !needsMoreCharacters && (term ? `No ${legacy ? 'legacy quotes' : 'current jobs'} match “${term}”.` : 'No current jobs.')}
      </div>
      {canSearch ? (
        <Button type="button" variant={empty ? 'outline' : 'ghost'} onClick={result.searchLegacy}
          className="h-auto min-h-11 w-full gap-2 whitespace-normal px-2 text-sky-200">
          <Archive className="h-4 w-4 shrink-0" aria-hidden />
          <span className="min-w-0 break-words">Search legacy quotes for “{term}”</span>
        </Button>
      ) : null}
    </div>
  );
}
