import type {
  Contract,
  Department,
  Employee,
  Position,
  SalaryChange,
  ScheduleEntry,
  Settings,
  ShiftType,
  TransportChange,
} from '@workspace/api-client-react';

const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;
const FIXED_SALARY_HOUR_BASIS = 240;
const UNPAID_MINUTES_PER_WORKDAY = 30;

type EmployeeDailyCost = {
  wages: number;
  transport: number;
  meal: number;
  total: number;
};

type LiveCostInput = {
  now: Date;
  month: string;
  employees: Employee[];
  departments: Department[];
  positions: Position[];
  salaryChanges: SalaryChange[];
  transportChanges: TransportChange[];
  contracts: Contract[];
  shiftTypes: ShiftType[];
  schedule: ScheduleEntry[];
  settings: Settings;
};

type WorkSegment = { date: string; start: number; end: number };

function normalizeName(value: unknown) {
  return String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLocaleLowerCase('sr-Latn');
}

function belgradeClock(now: Date) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Belgrade',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const part = (name: Intl.DateTimeFormatPartTypes) => parts.find(item => item.type === name)?.value ?? '';
  const date = `${part('year')}-${part('month')}-${part('day')}`;
  const milliseconds = String(now.getMilliseconds()).padStart(3, '0');
  return {
    date,
    stamp: Date.parse(`${date}T${part('hour')}:${part('minute')}:${part('second')}.${milliseconds}Z`),
  };
}

function stamp(date: string, time: string) {
  return Date.parse(`${date}T${time}:00Z`);
}

function dateAtStamp(value: number) {
  return new Date(value).toISOString().slice(0, 10);
}

function dayStart(date: string) {
  return Date.parse(`${date}T00:00:00Z`);
}

function nextDate(date: string) {
  return dateAtStamp(dayStart(date) + DAY_MS);
}

function minutesInTime(time: string) {
  const [hours, minutes] = time.split(':').map(Number);
  return hours * 60 + minutes;
}

function taxiRideQualifiesByEnd(end: string, extraMinutes = 0) {
  const endMinute = ((minutesInTime(end) + extraMinutes) % 1440 + 1440) % 1440;
  return endMinute > 22 * 60 || endMinute <= 6 * 60;
}

function taxiRideEligible(entry: ScheduleEntry, shift: ShiftType) {
  if (shift.category !== 'work') return false;
  const intervals = entry.actualIntervals ?? [];
  const lastInterval = intervals.at(-1);
  const actualEntered = Boolean(intervals.length && lastInterval?.end && lastInterval.endDate);
  if (actualEntered) return intervals.some(interval => interval.end ? taxiRideQualifiesByEnd(interval.end) : false);
  if (!intervals.length && entry.actualStart && entry.actualEnd) {
    return taxiRideQualifiesByEnd(entry.actualEnd);
  }
  return taxiRideQualifiesByEnd(
    entry.plannedEnd || shift.end,
    Number(entry.extraPlannedMinutes ?? 0) - Number(entry.reducedWorkMinutes ?? 0),
  );
}

function durationMinutes(start: string, end: string) {
  const startMinutes = minutesInTime(start);
  const endMinutes = minutesInTime(end);
  return endMinutes > startMinutes ? endMinutes - startMinutes : endMinutes + 1440 - startMinutes;
}

function splitByDate(start: number, end: number): WorkSegment[] {
  const segments: WorkSegment[] = [];
  let cursor = start;
  while (cursor < end) {
    const date = dateAtStamp(cursor);
    const nextDay = dayStart(date) + DAY_MS;
    const segmentEnd = Math.min(end, nextDay);
    segments.push({ date, start: cursor, end: segmentEnd });
    cursor = segmentEnd;
  }
  return segments;
}

function intervalSegments(entry: ScheduleEntry, shift: ShiftType, nowStamp: number): WorkSegment[] {
  const rawPunches = entry.actualIntervals ?? [];
  if (rawPunches.length) {
    const punches = rawPunches.flatMap(punch => {
      const startDate = punch.startDate || entry.date;
      const start = stamp(startDate, punch.start);
      const endDate = punch.endDate || (punch.end && punch.end <= punch.start ? nextDate(startDate) : startDate);
      const end = punch.end ? stamp(endDate, punch.end) : nowStamp;
      if (!Number.isFinite(start) || !Number.isFinite(end)) return [];
      return splitByDate(start, Math.min(end, nowStamp));
    }).filter(segment => segment.end > segment.start);
    if (punches.length) return punches;
  }

  if (entry.actualStart) {
    const start = stamp(entry.date, entry.actualStart);
    const actualEnd = entry.actualEnd;
    const endDate = actualEnd
      ? entry.actualEndDate || (actualEnd <= entry.actualStart ? nextDate(entry.date) : entry.date)
      : entry.date;
    const end = actualEnd ? stamp(endDate, actualEnd) : nowStamp;
    if (Number.isFinite(start) && Number.isFinite(end)) {
      return splitByDate(start, Math.min(end, nowStamp)).filter(segment => segment.end > segment.start);
    }
  }

  const startTime = entry.plannedStart || shift.start;
  const endTime = entry.plannedEnd || shift.end;
  const start = stamp(entry.date, startTime);
  const plannedMinutes = durationMinutes(startTime, endTime) +
    Number(entry.extraPlannedMinutes ?? 0) - Number(entry.reducedWorkMinutes ?? 0);
  const end = start + plannedMinutes * MINUTE_MS;
  if (!Number.isFinite(start) || !Number.isFinite(end)) return [];
  return splitByDate(start, Math.min(end, nowStamp)).filter(segment => segment.end > segment.start);
}

function windowSegments(start: number, end: number, windowStart: string, windowEnd: string) {
  const spans: Array<[number, number]> = [];
  const firstDate = dateAtStamp(start);
  const lastDate = dateAtStamp(end);
  for (let cursor = dayStart(firstDate) - DAY_MS; cursor <= dayStart(lastDate); cursor += DAY_MS) {
    const day = dateAtStamp(cursor);
    const from = cursor + minutesInTime(windowStart) * MINUTE_MS;
    let to = cursor + minutesInTime(windowEnd) * MINUTE_MS;
    if (to <= from) to += DAY_MS;
    const clippedStart = Math.max(start, from);
    const clippedEnd = Math.min(end, to);
    if (clippedEnd > clippedStart) spans.push([clippedStart, clippedEnd]);
  }
  return spans;
}

function hoursInWindow(start: number, end: number, windowStart: string, windowEnd: string) {
  return windowSegments(start, end, windowStart, windowEnd)
    .reduce((total, span) => total + span[1] - span[0], 0) / 3_600_000;
}

function hoursInBothWindows(
  start: number,
  end: number,
  firstStart: string,
  firstEnd: string,
  secondStart: string,
  secondEnd: string,
) {
  const first = windowSegments(start, end, firstStart, firstEnd);
  const second = windowSegments(start, end, secondStart, secondEnd);
  let overlap = 0;
  for (const a of first) for (const b of second) {
    overlap += Math.max(0, Math.min(a[1], b[1]) - Math.max(a[0], b[0]));
  }
  return overlap / 3_600_000;
}

function effectiveRate(employee: Employee, month: string, input: LiveCostInput, positions: Map<string, Position>) {
  const monthStart = `${month}-01`;
  const [year, monthNumber] = month.split('-').map(Number);
  const monthEnd = new Date(Date.UTC(year, monthNumber, 0)).toISOString().slice(0, 10);
  const salaryChange = input.salaryChanges
    .filter(change => change.employeeId === employee.id && change.effectiveMonth <= month)
    .sort((a, b) => b.effectiveMonth.localeCompare(a.effectiveMonth))[0];
  const contract = input.contracts
    .filter(item => item.employeeId === employee.id &&
      item.status !== 'archived' && item.status !== 'draft' &&
      item.startDate <= monthEnd && (!item.endDate || item.endDate >= monthStart))
    .sort((a, b) => b.startDate.localeCompare(a.startDate))[0];
  const payMode = salaryChange?.payMode ?? contract?.payMode ?? employee.payMode ??
    (Number(employee.salary ?? 0) > 0 ? 'fixed_monthly' : 'hourly');
  const salary = salaryChange
    ? (salaryChange.payMode === 'fixed_monthly' ? salaryChange.amount : 0)
    : contract ? (contract.payMode === 'fixed_monthly' ? contract.agreedAmount : 0) : Number(employee.salary ?? 0);
  const hourly = salaryChange
    ? (salaryChange.payMode === 'hourly' ? salaryChange.amount : 0)
    : contract ? (contract.payMode === 'hourly' ? contract.agreedAmount : 0) : Number(employee.hourlyRate ?? 0);
  const rate = hourly > 0
    ? hourly
    : payMode === 'fixed_monthly' && salary > 0
      ? salary / FIXED_SALARY_HOUR_BASIS
      : Number(positions.get(employee.positionId)?.hourlyRate ?? 0);
  return {
    rate: Math.max(0, rate),
    fixedMonthly: payMode === 'fixed_monthly',
    nightIncludedInBase: contract?.nightPremiumIncludedInBase === true,
  };
}

function dailyWageDepartment(
  entry: ScheduleEntry,
  employee: Employee,
  shift: ShiftType,
  supported: Department[],
) {
  const assigned = String(entry.departmentId ?? employee.departmentId);
  const assignedSector = supported.find(department => department.id === assigned);
  if (assignedSector) return assignedSector;

  const shiftName = normalizeName(shift.name);
  const shiftLabel = `${shiftName} ${normalizeName(shift.code)}`.trim();
  return supported.find(department => {
    const name = normalizeName(department.name);
    return shiftName === name || shiftName.startsWith(`${name} `) ||
      name === 'lozaci' && shiftLabel.includes('loz') ||
      name === 'ciscenje lokala' && shiftLabel.includes('cisc');
  });
}

function hasOpenPunch(entry: ScheduleEntry) {
  const intervals = entry.actualIntervals ?? [];
  if (intervals.length) {
    const last = intervals.at(-1);
    return Boolean(last && !last.end);
  }
  return Boolean(entry.actualStart && !entry.actualEnd);
}

export function calculateLiveCost(input: LiveCostInput) {
  const clock = belgradeClock(input.now);
  if (!Number.isFinite(clock.stamp) || input.month !== clock.date.slice(0, 7)) {
    return { today: 0, monthToDate: 0, todayByEmployee: {} as Record<string, EmployeeDailyCost> };
  }
  const employees = new Map(input.employees.map(employee => [employee.id, employee]));
  const shifts = new Map(input.shiftTypes.map(shift => [shift.id, shift]));
  const positions = new Map(input.positions.map(position => [position.id, position]));
  const rates = new Map(input.employees.map(employee => [employee.id, effectiveRate(employee, input.month, input, positions)]));
  const supportedWageSectors = input.departments.filter(department => {
    const name = normalizeName(department.name);
    return name === 'lozaci' || name === 'ciscenje lokala';
  });
  const previousDate = dateAtStamp(dayStart(clock.date) - DAY_MS);
  const employeesWithOpenPreviousDayShift = new Set(input.schedule
    .filter(entry => entry.date === previousDate && hasOpenPunch(entry))
    .map(entry => entry.employeeId));
  const dailyWageDays = new Set<string>();
  const taxiEligibleEmployees = new Set<string>();
  const mealEligibleEmployees = new Set<string>();
  const workDays = new Map<string, { employeeId: string; date: string; segments: WorkSegment[] }>();
  const costsByDate = new Map<string, number>();
  const costsByEmployeeDate = new Map<string, Omit<EmployeeDailyCost, 'total'>>();
  const ensureEmployeeDay = (employeeId: string, date: string) => {
    const key = `${employeeId}|${date}`;
    let current = costsByEmployeeDate.get(key);
    if (!current) {
      current = { wages: 0, transport: 0, meal: 0 };
      costsByEmployeeDate.set(key, current);
    }
    return current;
  };
  const addCost = (date: string, amount: number) => {
    if (date.startsWith(input.month) && date <= clock.date && amount > 0) {
      costsByDate.set(date, (costsByDate.get(date) ?? 0) + amount);
    }
  };
  const addEmployeeWage = (date: string, amount: number, employeeId: string) => {
    if (!date.startsWith(input.month) || date > clock.date || amount <= 0) return;
    addCost(date, amount);
    ensureEmployeeDay(employeeId, date).wages += amount;
  };
  const addEmployeeExtra = (amount: number, employeeId: string, category: 'transport' | 'meal') => {
    if (amount <= 0) return;
    ensureEmployeeDay(employeeId, clock.date)[category] += amount;
  };
  const transportRates = new Map(input.employees.map(employee => {
    const change = input.transportChanges
      .filter(item => item.employeeId === employee.id && item.effectiveMonth <= input.month)
      .sort((a, b) => b.effectiveMonth.localeCompare(a.effectiveMonth))[0];
    return [employee.id, Math.max(0, Number(change?.amount ?? 0))];
  }));

  for (const entry of input.schedule) {
    const inMonth = entry.date.startsWith(input.month);
    const previousDayOpenShift = entry.date === previousDate && employeesWithOpenPreviousDayShift.has(entry.employeeId);
    if ((!inMonth && !previousDayOpenShift) || entry.date > clock.date) continue;
    const employee = employees.get(entry.employeeId);
    const shift = shifts.get(entry.shiftTypeId);
    if (!employee || !shift) continue;
    if (entry.date === clock.date && shift.category === 'work') {
      if (taxiRideEligible(entry, shift)) taxiEligibleEmployees.add(employee.id);
      if (employee.mealEligible !== false) mealEligibleEmployees.add(employee.id);
    }
    if (shift.category !== 'work') {
      const rateInfo = rates.get(employee.id);
      if (!rateInfo?.fixedMonthly) continue;
      const paidAbsenceKey = `${employee.id}|${entry.date}|paid-absence`;
      if (dailyWageDays.has(paidAbsenceKey)) continue;
      if (shift.category === 'sick') {
        dailyWageDays.add(paidAbsenceKey);
        addEmployeeWage(entry.date, 1_500, employee.id);
      } else if (['off', 'vacation', 'slava'].includes(shift.category)) {
        dailyWageDays.add(paidAbsenceKey);
        addEmployeeWage(entry.date, rateInfo.rate * 8, employee.id);
      }
      continue;
    }
    const wageSector = dailyWageDepartment(entry, employee, shift, supportedWageSectors);
    if (wageSector) {
      const key = `${employee.id}|${wageSector.id}|${entry.date}`;
      if (inMonth && !dailyWageDays.has(key)) {
        dailyWageDays.add(key);
        addEmployeeWage(entry.date, Math.max(0, Number(wageSector.dailyRate ?? 0)), employee.id);
      }
      continue;
    }
    const segments = intervalSegments(entry, shift, clock.stamp);
    if (!segments.length) continue;
    const key = `${employee.id}|${entry.date}`;
    const day = workDays.get(key) ?? { employeeId: employee.id, date: entry.date, segments: [] };
    day.segments.push(...segments);
    workDays.set(key, day);
  }

  for (const employeeId of taxiEligibleEmployees) {
    addEmployeeExtra(transportRates.get(employeeId) ?? 0, employeeId, 'transport');
  }
  const mealRate = Math.max(0, Number(input.settings.mealRate ?? 0));
  for (const employeeId of mealEligibleEmployees) addEmployeeExtra(mealRate, employeeId, 'meal');

  for (const day of workDays.values()) {
    const rateInfo = rates.get(day.employeeId);
    const rate = rateInfo?.rate ?? 0;
    if (rate <= 0) continue;
    day.segments.sort((a, b) => a.start - b.start);
    const totalMinutes = day.segments.reduce((sum, segment) => sum + (segment.end - segment.start) / MINUTE_MS, 0);
    if (totalMinutes <= 0) continue;
    const paidFactor = Math.max(0, totalMinutes - UNPAID_MINUTES_PER_WORKDAY) / totalMinutes;
    const overtimeThreshold = Math.max(0, Number(input.settings.dailyOvertimeHours ?? 8.5)) * 60;
    let elapsedMinutes = 0;
    const nightIncludedInBase = rateInfo?.nightIncludedInBase ?? false;

    for (const segment of day.segments) {
      const segmentMinutes = (segment.end - segment.start) / MINUTE_MS;
      const baseCost = segmentMinutes / 60 * paidFactor * rate;
      addEmployeeWage(segment.date, baseCost, day.employeeId);

      const overtimeMinutes = Math.max(0, elapsedMinutes + segmentMinutes - overtimeThreshold) -
        Math.max(0, elapsedMinutes - overtimeThreshold);
      if (rateInfo?.fixedMonthly) {
        addEmployeeWage(segment.date, overtimeMinutes / 60 * rate * Number(input.settings.overtimePremiumPercent ?? 0) / 100, day.employeeId);
      }
      elapsedMinutes += segmentMinutes;

      if (rateInfo?.fixedMonthly && !nightIncludedInBase) {
        const night = hoursInWindow(segment.start, segment.end, input.settings.nightStart, input.settings.nightEnd);
        const legalNight = hoursInWindow(segment.start, segment.end, input.settings.legalNightStart, input.settings.legalNightEnd);
        const overlap = hoursInBothWindows(
          segment.start, segment.end,
          input.settings.nightStart, input.settings.nightEnd,
          input.settings.legalNightStart, input.settings.legalNightEnd,
        );
        const internalOnly = Math.max(0, night - overlap);
        const legalOnly = Math.max(0, legalNight - overlap);
        const internalPercent = Number(input.settings.nightPremiumPercent ?? 0);
        const legalFloor = Number(input.settings.legalNightPremiumFloorPercent ?? 0);
        const overlapPercent = input.settings.applyLegalPremiumFloor
          ? Math.max(internalPercent, legalFloor)
          : internalPercent;
        const legalOnlyPercent = input.settings.applyLegalPremiumFloor ? legalFloor : 0;
        const nightCost = rate / 100 * (
          internalOnly * internalPercent + overlap * overlapPercent + legalOnly * legalOnlyPercent
        );
        addEmployeeWage(segment.date, nightCost, day.employeeId);
      }
    }
  }

  const todayByEmployee: Record<string, EmployeeDailyCost> = {};
  for (const [key, costs] of costsByEmployeeDate) {
    const separator = key.lastIndexOf('|');
    if (key.slice(separator + 1) !== clock.date) continue;
    const employeeId = key.slice(0, separator);
    const wages = Math.round((costs.wages + Number.EPSILON) * 100) / 100;
    const transport = Math.round((costs.transport + Number.EPSILON) * 100) / 100;
    const meal = Math.round((costs.meal + Number.EPSILON) * 100) / 100;
    todayByEmployee[employeeId] = {
      wages,
      transport,
      meal,
      total: Math.round((wages + transport + meal + Number.EPSILON) * 100) / 100,
    };
  }

  const monthToDate = [...costsByDate.entries()]
    .filter(([date]) => date >= `${input.month}-01` && date <= clock.date)
    .reduce((sum, [, amount]) => sum + amount, 0);
  return {
    today: costsByDate.get(clock.date) ?? 0,
    monthToDate,
    todayByEmployee,
  };
}
