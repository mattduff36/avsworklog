import { afterEach, expect, it, vi } from 'vitest';
import { clearBankHolidayCache, fetchUKBankHolidays } from '@/lib/utils/bank-holidays';

afterEach(() => {
  clearBankHolidayCache();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('retries one network failure and keeps fallback dates scoped to their division', async () => {
  vi.useFakeTimers();
  const read = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'))
    .mockRejectedValueOnce(new TypeError('Load failed'))
    .mockResolvedValueOnce(Response.json({ scotland: { events: [{ date: '2026-01-02' }] } }));
  vi.stubGlobal('fetch', read);
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  const dates = await fetchUKBankHolidays('scotland');
  expect(dates.has('2026-01-02')).toBe(true);
  expect(read).toHaveBeenCalledTimes(2);
  expect((await fetchUKBankHolidays()).size).toBe(0);
  vi.advanceTimersByTime(86400001);
  expect(await fetchUKBankHolidays('scotland')).toEqual(dates);
  expect(log).toHaveBeenCalledTimes(2);
});

it('does not replay an HTTP rejection or cancellation', async () => {
  const read = vi.fn().mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockRejectedValueOnce(new DOMException('Aborted', 'AbortError'));
  vi.stubGlobal('fetch', read);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  await fetchUKBankHolidays();
  await fetchUKBankHolidays();
  expect(read).toHaveBeenCalledTimes(2);
});
