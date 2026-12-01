import type { Workspace, Employee, ShiftTypeCategory, LeaveStatus, LeaveType, MemberRole } from '@workspace/api-client-react';

export type Role = Workspace['role'];
export type PayMode = 'fixed_monthly' | 'hourly';
export const FIXED_SALARY_HOUR_BASIS = 30 * 8;

export function convertPayAmount(value: string, from: PayMode, to: PayMode): string {
  if (!value.trim() || from === to || !Number.isFinite(Number(value))) return value;
  const amount = Number(value);
  const converted = from === 'fixed_monthly' ? amount / FIXED_SALARY_HOUR_BASIS : amount * FIXED_SALARY_HOUR_BASIS;
  return String(Number(converted.toFixed(2)));
}

export const can = {
  edit: (r?: Role) => r === 'owner' || r === 'manager',
  money: (r?: Role) => r === 'owner',
  settings: (r?: Role) => r === 'owner',
};

export const roleLabel: Record<MemberRole, string> = { owner: 'Vlasnik', manager: 'Menadžer', viewer: 'Pregled', kiosk: 'Samo čekiranje' };
export const leaveTypeLabel: Record<LeaveType, string> = { vacation: 'Godišnji odmor', sick: 'Bolovanje', other: 'Ostalo' };
export const leaveStatusLabel: Record<LeaveStatus, string> = { pending: 'Na čekanju', approved: 'Odobreno', rejected: 'Odbijeno' };
export const categoryLabel: Record<ShiftTypeCategory, string> = { work: 'Rad', off: 'Slobodan dan', vacation: 'Godišnji', sick: 'Bolovanje', other: 'Ostalo', slava: 'Plaćena slava' };
export const weekdayShort = ['Ned', 'Pon', 'Uto', 'Sre', 'Čet', 'Pet', 'Sub'];
export const monthNames = ['Januar', 'Februar', 'Mart', 'April', 'Maj', 'Jun', 'Jul', 'Avgust', 'Septembar', 'Oktobar', 'Novembar', 'Decembar'];

export function currentMonth(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}
export function currentDate(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Belgrade', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date());
}
export function shiftMonth(m: string, delta: number): string {
  const [y, mo] = m.split('-').map(Number);
  const d = new Date(y, mo - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}
export function monthLabel(m: string): string {
  const [y, mo] = m.split('-').map(Number);
  if (!y || !mo) return m;
  return `${monthNames[mo - 1]} ${y}.`;
}
export function daysInMonth(m: string): string[] {
  const [y, mo] = m.split('-').map(Number);
  const n = new Date(y, mo, 0).getDate();
  return Array.from({ length: n }, (_, i) => `${m}-${String(i + 1).padStart(2, '0')}`);
}
export function weekday(date: string): number {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(y, m - 1, d).getDay();
}
export function fmtDate(s?: string | null): string {
  if (!s) return '—';
  const [y, m, d] = s.slice(0, 10).split('-');
  if (!d) return s;
  return `${d}.${m}.${y}.`;
}
export function addCalendarMonths(date: string, months: number): string {
  const [year, month, day] = date.slice(0, 10).split('-').map(Number);
  if (!year || !month || !day || !Number.isInteger(months)) return '';
  const targetMonth = month - 1 + months;
  const targetYear = year + Math.floor(targetMonth / 12);
  const normalizedMonth = ((targetMonth % 12) + 12) % 12;
  const targetDay = Math.min(day, new Date(Date.UTC(targetYear, normalizedMonth + 1, 0)).getUTCDate());
  return `${targetYear}-${String(normalizedMonth + 1).padStart(2, '0')}-${String(targetDay).padStart(2, '0')}`;
}
export function employeeContractExpiry(
  employee: Pick<Employee, 'hiredAt' | 'contractType' | 'contractDurationMonths'> & Partial<Pick<Employee, 'contractRenewalAnchorDate'>>,
  today = currentDate(),
): string {
  const duration = Number(employee.contractDurationMonths);
  if (employee.contractType !== 'fixed_term' || !Number.isInteger(duration) || duration < 1) return '';
  const anchor = employee.contractRenewalAnchorDate || employee.hiredAt;
  if (!anchor) return '';

  const [anchorYear, anchorMonth] = anchor.slice(0, 10).split('-').map(Number);
  const [todayYear, todayMonth] = today.slice(0, 10).split('-').map(Number);
  const monthsSinceAnchor = (todayYear - anchorYear) * 12 + todayMonth - anchorMonth;
  let cycle = Math.max(1, Math.floor(monthsSinceAnchor / duration));
  let expiry = addCalendarMonths(anchor, cycle * duration);
  while (expiry && expiry < today) {
    cycle += 1;
    expiry = addCalendarMonths(anchor, cycle * duration);
  }
  return expiry;
}
export function sanitaryRenewalDate(examDate?: string | null, today = currentDate()): string {
  if (!examDate) return '';
  let cycle = 1;
  let renewalDate = addCalendarMonths(examDate, 6);
  while (renewalDate && renewalDate <= today) {
    cycle += 1;
    renewalDate = addCalendarMonths(examDate, 6 * cycle);
  }
  return renewalDate;
}
export function fmtDateTime(s: string): string {
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return s;
  return d.toLocaleString('sr-Latn-RS', { dateStyle: 'short', timeStyle: 'short' });
}
export function fmtNum(n: number | null | undefined, digits = 1): string {
  if (n === null || n === undefined || Number.isNaN(n)) return '—';
  return n.toLocaleString('sr-Latn-RS', { maximumFractionDigits: digits, minimumFractionDigits: 0 });
}
export function hoursToMinutes(value: number | null | undefined): number {
  return value == null || !Number.isFinite(value) ? 0 : Math.round(value * 60);
}
export function fmtHours(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return '—';
  const minutes = hoursToMinutes(value);
  const exactHours = minutes / 60;
  let hoursText = exactHours.toLocaleString('sr-Latn-RS', { maximumFractionDigits: 4, minimumFractionDigits: 0 });
  for (let digits = 1; digits <= 4; digits += 1) {
    const candidate = exactHours.toLocaleString('sr-Latn-RS', { maximumFractionDigits: digits, minimumFractionDigits: 0 });
    const parsed = Number(candidate.replace(/\./g, '').replace(',', '.'));
    if (Math.round(parsed * 60) === minutes) {
      hoursText = candidate;
      break;
    }
  }
  return `${hoursText} h (${minutes.toLocaleString('sr-Latn-RS', { maximumFractionDigits: 0 })} min)`;
}
export function fundHoursDifference(paidHours: number | null | undefined, fundHours: number | null | undefined): number {
  const difference = Number(paidHours ?? 0) - Number(fundHours ?? 0);
  return Math.round((difference + Number.EPSILON) * 100) / 100;
}
export function fundHoursDifferenceLabel(difference: number): string {
  if (Math.abs(difference) < 0.005) return 'Fond sati usklađen';
  return difference < 0 ? 'Manjak prema fondu' : 'Višak prema fondu';
}
export function fmtHoursText(text: string): string {
  return text.replace(/(-?\d+(?:[.,]\d+)?)\s+(plaćenih sati|sati|sata|sat|h)\b/gi, (match, raw: string, unit: string) => {
    const value = Number(raw.replace(',', '.'));
    if (!Number.isFinite(value)) return match;
    const minutes = hoursToMinutes(value);
    return unit.toLowerCase() === 'h'
      ? fmtHours(value)
      : `${raw} ${unit} (${minutes.toLocaleString('sr-Latn-RS', { maximumFractionDigits: 0 })} min)`;
  });
}
export function fmtMoney(n: number | null | undefined, currency = 'RSD'): string {
  if (n === null || n === undefined) return '—';
  return `${n.toLocaleString('sr-Latn-RS', { maximumFractionDigits: 0 })} ${currency}`;
}
export function fullName(e?: Pick<Employee, 'firstName' | 'lastName'> | null): string {
  return e ? `${e.firstName} ${e.lastName}`.trim() : 'Nepoznat';
}
export function initials(e?: Pick<Employee, 'firstName' | 'lastName'> | null): string {
  return e ? `${e.firstName[0] ?? ''}${e.lastName[0] ?? ''}`.toUpperCase() : '?';
}
export function dayCount(start: string, end: string): number {
  const a = new Date(start).getTime();
  const b = new Date(end).getTime();
  if (Number.isNaN(a) || Number.isNaN(b) || b < a) return 0;
  return Math.round((b - a) / 86400000) + 1;
}

export function errorMessage(err: unknown): string {
  if (err && typeof err === 'object') {
    const e = err as { status?: number; data?: unknown; message?: string };
    const data = e.data as { error?: string; message?: string } | null | undefined;
    const detail = data?.error || data?.message;
    if (e.status === 409) return detail ? `Konflikt: ${detail}` : 'Konflikt: zapis je u međuvremenu izmenjen ili je u upotrebi. Osvežite i pokušajte ponovo.';
    if (e.status === 403) return detail || 'Nemate dozvolu za ovu radnju.';
    if (e.status === 400) return detail ? `Neispravni podaci: ${detail}` : 'Neispravni podaci.';
    if (detail) return detail;
    if (e.message) return e.message;
  }
  return 'Došlo je do greške. Pokušajte ponovo.';
}
export function errorStatus(err: unknown): number | undefined {
  return err && typeof err === 'object' ? (err as { status?: number }).status : undefined;
}

export function num(v: unknown): number {
  return typeof v === 'number' ? v : Number(v) || 0;
}
export function str(v: unknown): string {
  return v === null || v === undefined ? '' : String(v);
}

export function exportUrl(
  format: 'csv' | 'xlsx' | 'json',
  month: string,
  fromDate?: string,
  toDate?: string,
  departmentId?: string,
  employeeId?: string,
): string {
  const params = new URLSearchParams({ format, month });
  if (fromDate && toDate) {
    params.set('fromDate', fromDate);
    params.set('toDate', toDate);
  }
  if (departmentId) params.set('departmentId', departmentId);
  if (employeeId) params.set('employeeId', employeeId);
  return `/api/hr/export?${params.toString()}`;
}
