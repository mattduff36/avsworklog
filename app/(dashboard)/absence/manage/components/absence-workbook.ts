import ExcelJS from 'exceljs';
import { fetchWorkShiftMatrix } from '@/lib/client/work-shifts';
import { getWorkingDisplayDatesForAbsence, parseIsoDateAsLocalMidnight } from '@/lib/utils/absence-calendar-display';
import { getWorkingDayFraction } from '@/lib/utils/work-shifts';
import type { WorkShiftPattern, WorkShiftSession } from '@/types/work-shifts';

export interface ReportBooking {
  profileId: string;
  date: string;
  endDate: string | null;
  isHalfDay: boolean;
  halfDaySession: WorkShiftSession | null;
  days: number;
  annual: boolean;
  reason: string;
}

interface Employee {
  id: string;
  full_name: string;
  employee_id: string | null;
  totalAllowance: number;
  taken: number;
  upcoming: number;
  pending: number;
  remaining: number;
}

export async function buildAbsenceWorkbook(employees: Employee[], bookings: ReportBooking[], year: number, calendar: boolean) {
  const workbook = new ExcelJS.Workbook();
  if (!calendar) {
    const sheet = workbook.addWorksheet('Employee allowances');
    sheet.addRow(['Employee', 'Employee ID', 'Allowance', 'Taken', 'Upcoming', 'Pending', 'Remaining']);
    for (const person of employees) {
      sheet.addRow([person.full_name, person.employee_id, person.totalAllowance, person.taken, person.upcoming, person.pending, person.remaining]);
    }
  } else {
    const months = Array.from({ length: 12 }, (_, index) => new Date(year, 3 + index, 1));
    const labels = months.map(date => date.toLocaleDateString('en-GB', { month: 'short', year: 'numeric' }));
    const monthly = workbook.addWorksheet('Holiday days by month');
    monthly.addRow(['Employee', 'Employee ID', ...labels, 'Total']);
    const grid = workbook.addWorksheet('Employee calendars');
    grid.addRow(['Employee', 'Employee ID', 'Month', ...Array.from({ length: 31 }, (_, i) => i + 1)]);
    const selected = new Set(employees.map(person => person.id));
    const byEmployee = new Map<string, ReportBooking[]>();
    for (const booking of bookings) {
      if (!selected.has(booking.profileId)) continue;
      const list = byEmployee.get(booking.profileId) || [];
      list.push(booking);
      byEmployee.set(booking.profileId, list);
    }
    const patterns = new Map<string, WorkShiftPattern>();
    if (Array.from(byEmployee.values()).some(list => list.some(b => b.endDate && b.endDate !== b.date))) {
      const matrix = await fetchWorkShiftMatrix();
      for (const row of matrix.employees) patterns.set(row.profile_id, row.pattern);
    }
    const codes = new Map<string, string>();
    for (const person of employees) {
      const totals = Array<number>(12).fill(0);
      const marks = new Map<string, string[]>();
      for (const booking of byEmployee.get(person.id) || []) {
        const multi = Boolean(booking.endDate && booking.endDate !== booking.date);
        const pattern = patterns.get(person.id);
        if (multi && !pattern) throw new Error('Work shift unavailable for a multi-day booking.');
        const dates = multi ? getWorkingDisplayDatesForAbsence(booking, pattern) : [booking.date];
        const code = booking.annual ? 'H' : codes.get(booking.reason) || `A${codes.size + 1}`;
        if (!booking.annual) codes.set(booking.reason, code);
        let allocated = 0;
        for (const iso of dates) {
          const date = parseIsoDateAsLocalMidnight(iso);
          const days = multi ? getWorkingDayFraction(date, pattern) : booking.days;
          allocated += days;
          const index = (date.getFullYear() - year) * 12 + date.getMonth() - 3;
          if (index < 0 || index >= 12) continue;
          if (booking.annual) totals[index] += days;
          const mark = days === 0.5 ? `${code} ½${booking.halfDaySession || ''}` : code;
          marks.set(iso, [...(marks.get(iso) || []), mark]);
        }
        if (allocated !== booking.days) throw new Error(`Work shift and booked days differ for ${person.full_name} on ${booking.date}. Check the booking before exporting.`);
      }
      monthly.addRow([person.full_name, person.employee_id, ...totals, totals.reduce((a, b) => a + b, 0)]);
      months.forEach((month, i) => {
        const row = grid.addRow([person.full_name, person.employee_id, labels[i]]);
        for (let day = 1; day <= 31; day++) {
          const date = new Date(month.getFullYear(), month.getMonth(), day);
          const cell = row.getCell(day + 3);
          const iso = `${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
          const valid = date.getMonth() === month.getMonth();
          const mark = valid && marks.get(iso)?.join(' / ');
          if (mark) cell.value = mark;
          const color = mark ? 'FFB7E4CC' : !valid ? 'FFAAAAAA' : [0, 6].includes(date.getDay()) ? 'FFE0E0E0' : null;
          if (color) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: color } };
        }
      });
    }
    const key = workbook.addWorksheet('Calendar key');
    key.addRows([['Code', 'Meaning'], ['H', 'Annual leave'], ...Array.from(codes, ([reason, code]) => [code, reason]), ['½', 'Half day'], ['Light grey', 'Weekend'], ['Dark grey', 'Outside month']]);
  }
  for (const sheet of workbook.worksheets) {
    sheet.getRow(1).font = { bold: true };
    sheet.views = [{ state: 'frozen', ySplit: 1, xSplit: sheet.name === 'Employee calendars' ? 3 : 1 }];
    sheet.columns.forEach((column, i) => { column.width = i === 0 || sheet.name === 'Calendar key' ? 28 : 13; });
  }
  return workbook;
}

export async function downloadAbsenceWorkbook(employees: Employee[], bookings: ReportBooking[], year: number, calendar: boolean) {
  const workbook = await buildAbsenceWorkbook(employees, bookings, year, calendar);
  const label = `${year}-${year + 1}`;
  const bytes = await workbook.xlsx.writeBuffer();
  const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `${calendar ? 'Absence_calendars' : 'Employee_allowances'}_${label}.xlsx`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
