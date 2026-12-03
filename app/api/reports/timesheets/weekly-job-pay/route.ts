import { NextRequest, NextResponse } from 'next/server';
import { requireDailyAllocationUser, DailyAllocationError } from '@/lib/server/daily-allocation';
import { loadScopedProfileIds, requireDailyAllocationManagerContext } from '@/lib/server/daily-allocation/auth';
import { filterTimesheetRowsForReportScope } from '@/lib/server/reports-timesheet-scope';
import { canEffectiveRoleAccessModule } from '@/lib/utils/rbac';
import { parseReportDateRange } from '@/lib/server/report-date-range';
import { generateExcelFile } from '@/lib/utils/excel';
import { loadWeeklyJobPay } from '@/lib/server/weekly-job-pay';

export async function GET(request: NextRequest) {
  try {
    const { supabase } = await requireDailyAllocationUser();
    const modules = await Promise.all([
      canEffectiveRoleAccessModule('reports'), canEffectiveRoleAccessModule('timesheets'),
      canEffectiveRoleAccessModule('daily-allocation'),
    ]);
    if (!modules.every(Boolean)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    const allocation = await requireDailyAllocationManagerContext();
    const { range, error } = parseReportDateRange(request.nextUrl.searchParams);
    if (!range?.dateFrom) return NextResponse.json({ error: error || 'Choose a date in the reporting week.' }, { status: 400 });
    const date = new Date(range.dateFrom + 'T00:00:00Z');
    date.setUTCDate(date.getUTCDate() + (7 - date.getUTCDay()) % 7);
    const end = date.toISOString().slice(0, 10);
    const allocationIds = await loadScopedProfileIds(supabase, allocation.is_admin);
    const visible = await filterTimesheetRowsForReportScope(allocationIds.map(user_id => ({ user_id })));
    const sheets = await loadWeeklyJobPay(end, visible.map(row => row.user_id), allocation);
    const buffer = await generateExcelFile(sheets);
    return new NextResponse(new Uint8Array(buffer), { headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="Weekly_Job_Pay_${end}.xlsx"`,
      'Cache-Control': 'private, no-store',
    } });
  } catch (error) {
    if (error instanceof DailyAllocationError) return NextResponse.json({ error: error.message }, { status: error.status });
    console.error('Weekly job pay export failed', error);
    return NextResponse.json({ error: 'Unable to generate the weekly job pay report.' }, { status: 500 });
  }
}
