import { describe, expect, it } from 'vitest';
import { weeklyJobPaySheets } from '@/lib/server/weekly-job-pay';
import { reportAccessDeniedReason } from '@/lib/reports/report-access';

type Day = Parameters<typeof weeklyJobPaySheets>[0][number];
const example: Day = {
  user_id: 'one', employee: 'Employee A', employee_id: '001', team_id: 'a', date: '2026-11-30', weekday: 1,
  planned: ['11111-KK'], sheet: 'sheet-a', status: 'approved', entry: 'entry-a',
  job_numbers: ['11111-KK', '22222-JJ', '11111-kk'], job_number: null, actual: 10, plant_v2: false,
  time_started: null, time_finished: null, did_not_work: false, working_in_yard: false, night_shift: false,
  bank_holiday: false, subsistence_payment_required: true, remarks: null, rollout: true, snapshot: 's',
  snapshot_day: 'sd', basic: 480, overtime: 120, double_time: 0, ipr: 0.2, weekly_ipr: 1, raw_ipr: 1.2, expected: 480, paid_leave_units: null, has_leave: false,
};
const week = '2026-12-06';
describe('weekly job pay', () => {
  it('splits each pay band and capped IPR equally across unique timesheet jobs, retaining one subsistence payment', () => {
    const [pay, differences, subs] = weeklyJobPaySheets([example], week);
    expect(pay.data.map(row => row.Job)).toEqual(['11111-KK', '22222-JJ']);
    for (const row of pay.data) {
      expect(row.Basic).toBe(4);
      expect(row.Overtime).toBe(1);
      expect(row['IPR units']).toBeCloseTo(1 / 12);
    }
    expect(subs.data).toHaveLength(1);
    expect(differences.data[0]).toMatchObject({ 'Difference (h)': 2, Difference: expect.stringMatching(/Job codes differ.*Hours differ/) });
  });
  it('keeps planned-only and unapproved days visible without allocating pay', () => {
    const [pay, differences, subs] = weeklyJobPaySheets([
      { ...example, sheet: null, entry: null, status: null, actual: null, job_numbers: null },
      { ...example, status: 'submitted' },
    ], week);
    expect(pay.data).toHaveLength(0);
    expect(subs.data).toHaveLength(0);
    expect(differences.data.map(row => row.Difference)).toEqual([expect.stringContaining('Missing timesheet'), expect.stringContaining('outside approved payroll')]);
  });
  it('supports older single-code timesheets and flags missing post-rollout pay detail', () => {
    const day = { ...example, job_number: '11111-KK', job_numbers: [], snapshot_day: null, snapshot: null, raw_ipr: 0 };
    const [pay, differences] = weeklyJobPaySheets([{ ...day, rollout: false, weekday: 6 }, day], week);
    expect(pay.data[0]).toMatchObject({ Job: '11111-KK', Overtime: 10 });
    expect(differences.data.at(-1)?.Difference).toContain('Missing approved payroll detail');
  });
  it('excludes paid leave hours from the actual worked comparison', () => {
    const [, differences] = weeklyJobPaySheets([{ ...example, paid_leave_units: 0.5 }], week);
    expect(differences.data[0]['Actual hours']).toBe(5.5);
  });
  it('requires reports, timesheets and Daily Allocation manager access', () => {
    const levels = { reports: 1, timesheets: 1, 'daily-allocation': 4 };
    const ready = { state: 'ready' as const, permissionLevels: levels, moduleMinimumAccessLevels: levels };
    expect(reportAccessDeniedReason('weekly-job-pay', ready)).toBeNull();
    for (const key of Object.keys(levels)) {
      expect(reportAccessDeniedReason('weekly-job-pay', { ...ready, permissionLevels: { ...levels, [key]: 0 } })).toBeTruthy();
    }
  });
});
