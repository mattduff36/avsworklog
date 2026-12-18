'use client';

import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { fetchDailyAllocationResourceJobs } from '@/lib/client/daily-allocation';
import { useDailyAllocationBoard } from './use-daily-allocation-board';

export function useDailyAllocationResourceJobs(search: string, enabled = true) {
  const board = useDailyAllocationBoard().viewBoard;
  const term = search.trim();
  const [debouncedTerm, setDebouncedTerm] = useState(term);
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedTerm(term), 300);
    return () => clearTimeout(timer);
  }, [term]);
  const start = board?.start_date || '';
  const end = board?.end_date || '';
  const context = board?.context;
  const planVersions = board?.plan_days.map((plan) => `${plan.id}:${plan.plan_version}`).join(',');
  const [requested, setRequested] = useState<string | null>(null);
  const lookup = JSON.stringify([context?.user_id, context?.team_id, start, end, term]);
  const legacy = enabled && requested === lookup;
  const ready = term === debouncedTerm && (legacy || term.length !== 1);
  // Discard the explicit request as soon as the picker closes or its search context changes.
  if (requested !== null && !legacy) setRequested(null);
  const query = useQuery({
    queryKey: ['daily-allocation-resource-jobs', context?.user_id, context?.team_id, context?.access_level, start, end, legacy ? 'legacy' : planVersions, debouncedTerm],
    queryFn: ({ signal }) => fetchDailyAllocationResourceJobs(start, end, debouncedTerm, signal, legacy),
    ...(legacy ? { refetchOnWindowFocus: false, refetchOnReconnect: false, retry: false } : {}),
    enabled: enabled && Boolean(board) && ready,
    staleTime: 60_000,
  });
  return {
    term, legacy,
    searchLegacy: () => setRequested(lookup),
    back: () => setRequested(null),
    refine: legacy && query.data?.refine,
    ambiguous: legacy && query.data?.ambiguous,
    jobs: ready ? query.data?.jobs || [] : [],
    isLoading: enabled && (legacy || term.length !== 1) && (!ready || query.isPending),
    error: ready ? query.error : null,
    retry: () => { void query.refetch(); },
    needsMoreCharacters: !legacy && term.length === 1,
  };
}
