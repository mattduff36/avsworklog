import { createPayrollPgClient, loadCanonicalLeaveByDay, resolveRule } from '@/lib/server/timesheet-payroll';
import { PAID_LEAVE_DAILY_HOURS } from '@/lib/utils/timesheet-off-days';
import { calculateLegacyPayroll } from '@/lib/payroll/legacy';
import { getEntryJobNumbers, getNormalizedJobNumbers } from '@/lib/utils/timesheet-job-codes';
import { calculateStandardTimesheetHours } from '@/lib/utils/time-calculations';
import { isSubsistencePaymentRequired } from '@/lib/utils/timesheet-subsistence';
import { isDeletedUserName } from '@/lib/users/deleted-user';
import type { ExcelWorksheetData } from '@/lib/utils/excel';

interface Day {
  user_id: string; employee: string; employee_id: string | null; team_id: string | null;
  date: string; weekday: number; planned: string[] | null; sheet: string | null; status: string | null;
  entry: string | null; job_number: string | null; job_numbers: string[] | null;
  actual: number | null; plant_v2: boolean; time_started: string | null; time_finished: string | null;
  did_not_work: boolean; working_in_yard: boolean; night_shift: boolean; bank_holiday: boolean;
  subsistence_payment_required: boolean; remarks: string | null;
  rollout: boolean; snapshot: string | null; snapshot_day: string | null;
  basic: number; overtime: number; double_time: number; ipr: number; weekly_ipr: number; raw_ipr: number;
  expected: number | null; paid_leave_units: number | null; has_leave: boolean;
}

const readDays = `
WITH latest AS (
  SELECT DISTINCT ON (work_date, scope_team_id) id, work_date, snapshot_version
  FROM daily_allocation_publications
  WHERE work_date BETWEEN $1::date - 6 AND $1::date AND ($3 OR scope_team_id = $4)
  ORDER BY work_date, scope_team_id, revision_no DESC, published_at DESC
), jobs AS (
  SELECT p.work_date, l.profile_id, l.job_code FROM latest p
  JOIN daily_allocation_labour_items l ON l.publication_id = p.id WHERE p.snapshot_version = 1
  UNION ALL
  SELECT p.work_date, l.profile_id, l.job_code FROM latest p
  JOIN daily_allocation_published_labour l ON l.publication_id = p.id WHERE p.snapshot_version = 2
), plan AS (
  SELECT work_date, profile_id, array_agg(DISTINCT job_code ORDER BY job_code) AS planned
  FROM jobs WHERE profile_id = ANY($2::uuid[]) GROUP BY work_date, profile_id
)
SELECT p.id AS user_id, p.full_name AS employee, p.employee_id, p.team_id,
  ($1::date - (7 - d.day))::text AS date, d.day AS weekday, plan.planned,
  t.id AS sheet, t.status, e.id AS entry, e.job_number,
  ARRAY(SELECT c.job_number FROM timesheet_entry_job_codes c WHERE c.timesheet_entry_id = e.id ORDER BY c.display_order) AS job_numbers,
  e.daily_total::float8 AS actual, t.timesheet_type = 'plant' AND t.template_version = 2 AS plant_v2,
  e.time_started, e.time_finished, e.did_not_work, e.working_in_yard, e.night_shift, e.bank_holiday,
  e.subsistence_payment_required, e.remarks,
  EXISTS(SELECT 1 FROM payroll_rollout_activations WHERE effective_week_ending <= $1::date) AS rollout,
  s.id AS snapshot, sd.id AS snapshot_day, sd.basic_minutes AS basic, sd.overtime_minutes AS overtime,
  sd.double_time_minutes AS double_time, sd.ipr_units::float8 AS ipr, s.ipr_units::float8 AS weekly_ipr,
  (SELECT sum(x.ipr_units)::float8 FROM timesheet_payroll_snapshot_days x WHERE x.snapshot_id = s.id) AS raw_ipr,
  sd.paid_leave_units::float8 AS paid_leave_units,
  EXISTS (SELECT 1 FROM absences a WHERE a.profile_id = p.id AND a.status IN ('approved','processed')
    AND a.date <= $1::date AND coalesce(a.end_date,a.date) >= $1::date - 6) AS has_leave,
  CASE WHEN band.treatment = 'basic' THEN band.up_to_minutes END AS expected
FROM profiles p CROSS JOIN generate_series(1,7) AS d(day)
LEFT JOIN plan ON plan.profile_id = p.id AND plan.work_date = $1::date - (7 - d.day)
LEFT JOIN timesheets t ON t.user_id = p.id AND t.week_ending = $1::date
LEFT JOIN timesheet_entries e ON e.timesheet_id = t.id AND e.day_of_week = d.day
LEFT JOIN timesheet_payroll_snapshots s ON s.id = t.current_payroll_snapshot_id AND s.timesheet_id = t.id
LEFT JOIN timesheet_payroll_snapshot_days sd ON sd.snapshot_id = s.id AND sd.day_of_week = d.day
LEFT JOIN payroll_rule_day_bands band ON band.rule_version_id = s.rule_version_id AND band.day_of_week = d.day
WHERE p.id = ANY($2::uuid[]) AND NOT p.is_system_account AND NOT p.is_placeholder
AND (plan.planned IS NOT NULL OR e.id IS NOT NULL OR sd.id IS NOT NULL)
ORDER BY p.full_name, p.id, d.day`;

export async function loadWeeklyJobPay(end: string, ids: string[], scope: { is_admin: boolean; team_id: string | null }) {
  const client = createPayrollPgClient();
  await client.connect();
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const result = await client.query<Day>(readDays, [end, ids, scope.is_admin, scope.team_id]);
    const days = result.rows.filter(day => !isDeletedUserName(day.employee));
    const rules = new Map<string, Awaited<ReturnType<typeof resolveRule>>>();
    const leave = new Map<string, Awaited<ReturnType<typeof loadCanonicalLeaveByDay>>>();
    for (const day of days) {
      if (day.entry && !day.plant_v2 && day.paid_leave_units == null && day.has_leave) {
        let weekLeave = leave.get(day.user_id);
        if (!weekLeave) {
          weekLeave = await loadCanonicalLeaveByDay(client, day.user_id, end);
          leave.set(day.user_id, weekLeave);
        }
        day.paid_leave_units = weekLeave.get(day.weekday)?.paidLeaveUnits ?? 0;
      }
      if (day.snapshot || !day.rollout || !day.entry) continue;
      let resolved = rules.get(day.user_id);
      if (!resolved) {
        resolved = await resolveRule(client, { ...day, week_ending: end });
        rules.set(day.user_id, resolved);
      }
      const band = resolved.rule.dayBands[day.weekday];
      day.expected = band?.treatment === 'basic' ? band.upToMinutes ?? null : null;
    }
    await client.query('COMMIT');
    return weeklyJobPaySheets(days, end);
  } finally {
    await client.end();
  }
}

type CellRow = Record<string, string | number | null>;

function worksheet(name: string, headers: string[], data: CellRow[]): ExcelWorksheetData {
  return { sheetName: name, columns: headers.map(key => ({ key, header: key,
    width: key === 'Difference' ? 62 : key.includes('jobs') ? 32 : 22,
    hyperlink: key === 'Timesheet', highlightPopulated: key === 'Difference',
  })), data };
}

export function weeklyJobPaySheets(days: Day[], end: string): ExcelWorksheetData[] {
  const totals = new Map<string, { Employee: string; 'Employee ID': string | null; Job: string; Basic: number; Overtime: number; 'Double time': number; 'IPR units': number }>();
  const subs = new Map<string, CellRow>();
  const discrepancies: CellRow[] = [];
  for (const day of days) {
    const planned = getNormalizedJobNumbers(day.planned).sort();
    const jobs = day.did_not_work ? [] : getEntryJobNumbers(day).sort();
    const approved = day.status === 'approved' || day.status === 'processed';
    const actual = day.did_not_work ? 0 : day.plant_v2
      ? calculateStandardTimesheetHours(day.time_started, day.time_finished) : day.actual == null ? null : Math.max(0, day.actual - (day.paid_leave_units || 0) * PAID_LEAVE_DAILY_HOURS);
    const expected = day.expected == null ? null : day.expected / 60;
    const reasons: string[] = [];
    const identity = { Employee: day.employee, 'Employee ID': day.employee_id };
    const evidence = { ...identity, Date: day.date, Timesheet: day.sheet ? `/timesheets/${day.sheet}` : null };
    if (!day.entry && planned.length) reasons.push(day.sheet ? 'Missing timesheet entry' : 'Missing timesheet');
    if (jobs.join('|') !== planned.join('|')) reasons.push('Job codes differ');
    if (day.entry && !jobs.length && (actual || 0) > 0 && !day.working_in_yard) reasons.push('Missing timesheet job code');
    if (day.entry && !approved && (jobs.length || planned.length || actual)) reasons.push('Timesheet outside approved payroll');
    if (day.entry && actual != null && expected != null && Math.round(actual * 60) !== day.expected) reasons.push('Hours differ from settings');
    if (approved && day.entry && !day.did_not_work) {
      if (isSubsistencePaymentRequired(day)) subs.set(day.user_id + day.date, { ...evidence, Subsistence: 1 });
      if (day.rollout && !day.snapshot_day) {
        if (actual || jobs.length) reasons.push('Missing approved payroll detail');
      } else {
        const legacy = calculateLegacyPayroll([{ dayOfWeek: day.weekday, workedHours: actual || 0, nightShift: day.night_shift, bankHoliday: day.bank_holiday }]);
        const basic = day.snapshot_day ? day.basic / 60 : legacy.basicHours;
        const overtime = day.snapshot_day ? day.overtime / 60 : legacy.overtimeHours;
        const double = day.snapshot_day ? day.double_time / 60 : legacy.doubleTimeHours;
        // Spread any weekly IPR cap proportionally across the days that earned it.
        const ipr = day.raw_ipr ? day.ipr * day.weekly_ipr / day.raw_ipr : 0;
        const codes = jobs.length ? jobs : [day.working_in_yard ? 'Yard' : 'Missing job code'];
        for (const job of codes) {
          if (!(basic || overtime || double || ipr)) continue;
          const key = day.user_id + ':' + job;
          const row = totals.get(key) || { ...identity, Job: job, Basic: 0, Overtime: 0, 'Double time': 0, 'IPR units': 0 };
          row.Basic += basic / codes.length;
          row.Overtime += overtime / codes.length;
          row['Double time'] += double / codes.length;
          row['IPR units'] += ipr / codes.length;
          totals.set(key, row);
        }
      }
    }
    if (reasons.length) discrepancies.push({ ...evidence, 'Scheduled jobs': planned.join(', '), 'Timesheet jobs': jobs.join(', '),
      Status: day.status, 'Actual hours': actual, 'Basic threshold (h)': expected,
      'Difference (h)': actual != null && expected != null ? actual - expected : null, Difference: reasons.join('. ') });
  }
  return [
    worksheet('Weekly job pay', ['Week ending', 'Employee', 'Employee ID', 'Job', 'Basic', 'Overtime', 'Double time', 'IPR units'],
      Array.from(totals.values(), row => ({ 'Week ending': end, ...row }))),
    worksheet('Daily discrepancies', ['Date', 'Employee', 'Employee ID', 'Scheduled jobs', 'Timesheet jobs', 'Status', 'Actual hours', 'Basic threshold (h)', 'Difference (h)', 'Difference', 'Timesheet'], discrepancies),
    worksheet('Subsistence by day', ['Date', 'Employee', 'Employee ID', 'Subsistence', 'Timesheet'], [...subs.values()]),
  ];
}
