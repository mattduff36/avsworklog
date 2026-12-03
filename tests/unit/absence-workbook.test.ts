import { describe, expect, it, vi } from 'vitest';
import ExcelJS from 'exceljs';
import { buildAbsenceWorkbook, type ReportBooking } from '@/app/(dashboard)/absence/manage/components/absence-workbook';
import { STANDARD_WORK_SHIFT_PATTERN } from '@/lib/utils/work-shifts';

vi.mock('@/lib/client/work-shifts', () => ({
  fetchWorkShiftMatrix: async () => ({ employees: [{ profile_id: 'a', pattern: STANDARD_WORK_SHIFT_PATTERN }] }),
}));

const employee = { id: 'a', full_name: 'Example', employee_id: '001', taken: 4, upcoming: 1, pending: 0.5, totalAllowance: 20, remaining: 14.5 };
const booking: ReportBooking = { profileId: 'a', date: '2026-04-30', endDate: '2026-05-04', days: 3, annual: true, isHalfDay: false, halfDaySession: null, reason: 'Annual leave' };

describe('absence workbook', () => {
  it('writes the allowance tab values as Excel numbers', async () => {
    const book = await buildAbsenceWorkbook([employee], [], 2026, false);
    const saved = new ExcelJS.Workbook();
    await saved.xlsx.load(await book.xlsx.writeBuffer());
    expect(saved.worksheets[0].getRow(2).values).toEqual([, 'Example', '001', 20, 4, 1, 0.5, 14.5]);
  });

  it('splits leave across months, skips weekends and marks other reasons separately', async () => {
    const book = await buildAbsenceWorkbook([employee], [booking,
      { ...booking, date: '2026-05-06', endDate: null, days: 0.5, isHalfDay: true, halfDaySession: 'PM' },
      { ...booking, date: '2026-05-07', endDate: null, days: 1, annual: false, reason: 'Training' },
      { ...booking, profileId: 'outside' },
    ], 2026, true);
    const [monthly, grid, key] = book.worksheets;
    expect(monthly.getCell('C2').value).toBe(1);
    expect(monthly.getCell('D2').value).toBe(2.5);
    expect(monthly.getCell('O2').value).toBe(3.5);
    expect(grid.getRow(3).getCell(5).value).toBeNull();
    expect(grid.getRow(3).getCell(9).value).toBe('H ½PM');
    expect(grid.getRow(3).getCell(10).value).toBe('A1');
    expect(key.getCell('B3').value).toBe('Training');
  });
});
