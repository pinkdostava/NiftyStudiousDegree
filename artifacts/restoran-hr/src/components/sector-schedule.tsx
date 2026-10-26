import type { Department, Employee, ScheduleEntry, ShiftType } from '@workspace/api-client-react';
import { Plus } from 'lucide-react';
import { Dot, EmptyBlock } from '@/components/common';
import { cn } from '@/lib/utils';
import { fmtNum, weekday, weekdayShort } from '@/lib/hr';
import { plannedShiftDeltaHours } from '@/lib/shift-hours';

const categoryOrder: Record<ShiftType['category'], number> = {
  work: 0,
  off: 1,
  sick: 2,
  vacation: 3,
  other: 4,
  slava: 5,
};

export function orderShiftTypes(types: ShiftType[]): ShiftType[] {
  const collator = new Intl.Collator('sr', { numeric: true, sensitivity: 'base' });
  return [...types].sort((a, b) => {
    const categoryDifference = categoryOrder[a.category] - categoryOrder[b.category];
    if (categoryDifference !== 0) return categoryDifference;
    if (a.category === 'work') return collator.compare(a.code, b.code) || collator.compare(a.name, b.name);
    return 0;
  });
}

type Props = {
  days: string[];
  departments: Department[];
  employees: Employee[];
  shiftTypes: ShiftType[];
  entries: ScheduleEntry[];
  departmentId: string;
  query: string;
  today: string;
  workDays: number[];
  editable: boolean;
  canAssignSlava: boolean;
  onEdit: (entry: ScheduleEntry, employee: Employee) => void;
  onAdd: (day: string, departmentId: string, shiftTypeId: string, entriesForDay: ScheduleEntry[]) => void;
};

export function SectorSchedule({
  days, departments, employees, shiftTypes, entries, departmentId, query, today, workDays, editable, canAssignSlava, onEdit, onAdd,
}: Props) {
  const visibleDepartments = departments.filter((d) => departmentId === 'all' || d.id === departmentId);
  const orderedTypes = orderShiftTypes(shiftTypes);
  const employeeById = new Map(employees.map((e) => [e.id, e]));
  const grouped = new Map<string, ScheduleEntry[]>();
  for (const entry of entries) {
    const date = entry.date.slice(0, 10);
    const employee = employeeById.get(entry.employeeId);
    if (!employee) continue;
    const key = `${date}|${entry.departmentId ?? employee.departmentId}|${entry.shiftTypeId}`;
    grouped.set(key, [...(grouped.get(key) ?? []), entry]);
  }
  const normalizedQuery = query.trim().toLocaleLowerCase('sr');
  const matchesSearch = (employee: Employee) =>
    !normalizedQuery || `${employee.firstName} ${employee.lastName} ${employee.nickname}`.toLocaleLowerCase('sr').includes(normalizedQuery);

  if (departments.length === 0) {
    return <EmptyBlock title="Dodajte sektore pre izrade rasporeda" text="Sektori će biti prikazani kao grupe kolona." />;
  }
  if (shiftTypes.length === 0) {
    return <EmptyBlock title="Nema definisanih smena i odsustava" text="Dodajte tipove smena, slobodnog dana i odsustava u Podešavanjima." />;
  }

  return (
    <div className="rounded-xl border bg-card shadow-sm overflow-auto max-h-[calc(100dvh-300px)]" data-testid="grid-sector-schedule">
      <table className="border-separate border-spacing-0 text-xs">
        <thead className="sticky top-0 z-20">
          <tr>
            <th rowSpan={2} className="sticky left-0 z-30 min-w-[112px] border-b border-r bg-muted px-3 py-2 text-left font-semibold">Dan</th>
            {visibleDepartments.map((department) => (
              <th key={department.id} colSpan={orderedTypes.length} className="border-b border-r bg-muted/80 px-3 py-2 text-left font-semibold">
                <span className="inline-flex items-center gap-1.5"><Dot color={department.color} className="h-2.5 w-2.5" />{department.name}</span>
              </th>
            ))}
          </tr>
          <tr>
            {visibleDepartments.flatMap((department) => orderedTypes.map((shift) => (
              <th key={`${department.id}-${shift.id}`} className="min-w-[112px] border-b border-r bg-card px-2 py-2 text-left align-top font-medium">
                <div className="flex items-center gap-1.5">
                  <Dot color={shift.color} className="h-2 w-2" />
                  <span className="tnum font-semibold">{shift.code}</span>
                  <span className="truncate">{shift.name}</span>
                </div>
                {shift.category === 'work' && (shift.start || shift.end) && <div className="mt-0.5 pl-3.5 text-[10px] text-muted-foreground tnum">{shift.start}–{shift.end}</div>}
              </th>
            )))}
          </tr>
        </thead>
        <tbody>
          {days.map((day) => {
            const dayEntries = entries.filter((entry) => entry.date.slice(0, 10) === day);
            const offDay = !workDays.includes(weekday(day));
            return (
              <tr key={day} className="group">
                <th className={cn('sticky left-0 z-10 min-w-[112px] border-b border-r px-3 py-2 text-left', offDay ? 'bg-secondary/70' : 'bg-card', day === today && 'text-primary')}>
                  <div className="font-semibold tnum">{Number(day.slice(8))}. {weekdayShort[weekday(day)]}</div>
                  <div className="text-[10px] font-normal text-muted-foreground">{day.slice(5, 7)}.{day.slice(0, 4)}.</div>
                </th>
                {visibleDepartments.flatMap((department) => orderedTypes.map((shift) => {
                  const key = `${day}|${department.id}|${shift.id}`;
                  const assigned = (grouped.get(key) ?? [])
                    .map((entry) => ({ entry, employee: employeeById.get(entry.employeeId) }))
                    .filter((item): item is { entry: ScheduleEntry; employee: Employee } => !!item.employee && matchesSearch(item.employee))
                    .sort((a, b) => (a.employee.nickname || a.employee.lastName).localeCompare(b.employee.nickname || b.employee.lastName, 'sr'));
                   const create = () => onAdd(day, department.id, shift.id, dayEntries);
                  return (
                    <td key={`${day}-${department.id}-${shift.id}`} className={cn('min-w-[112px] border-b border-r p-1 align-top', offDay && 'bg-secondary/30')} data-testid={`sector-cell-${day}-${department.id}-${shift.id}`}>
                      <div className="flex min-h-10 flex-col gap-1">
                         {assigned.map(({ entry, employee }) => {
                           const delta = plannedShiftDeltaHours(entry, shift) ?? 0;
                           const deltaText = delta > 0
                             ? ` · +${fmtNum(delta)} h viška`
                             : delta < 0
                             ? ` · −${fmtNum(Math.abs(delta))} h manjka`
                             : '';
                           return (
                          <button
                            key={entry.id}
                            type="button"
                            onClick={() => onEdit(entry, employee)}
                            title={`${employee.firstName} ${employee.lastName}${employee.nickname ? ` · ${employee.nickname}` : ''} · ${shift.name}${entry.plannedStart ? ` · ${entry.plannedStart}–${entry.plannedEnd ?? ''}` : ''}${deltaText}${entry.note ? ` · ${entry.note}` : ''}`}
                            className="rounded-md border px-1.5 py-1 text-left text-[11px] font-medium leading-tight hover:ring-2 hover:ring-primary/40 focus:outline-none focus:ring-2 focus:ring-primary"
                            style={{ borderColor: `${shift.color}66`, backgroundColor: `${shift.color}16`, color: shift.color }}
                          >
                            <span className="block truncate">{employee.nickname || employee.firstName}</span>
                            {entry.plannedStart && <span className="block text-[9px] font-normal opacity-80 tnum">{entry.plannedStart}–{entry.plannedEnd}{delta !== 0 ? ` · ${delta > 0 ? '+' : '−'}${fmtNum(Math.abs(delta))}` : ''}</span>}
                          </button>
                           );
                         })}
                        {editable && (shift.id !== 'shift-slava' || canAssignSlava) && (
                          <button type="button" onClick={create} aria-label={`Dodaj zaposlenog: ${department.name}, ${shift.name}, ${day}`} title="Dodeli zaposlenog"
                            className="flex min-h-6 items-center justify-center rounded-md border border-dashed border-muted-foreground/25 text-muted-foreground/60 hover:border-primary/50 hover:bg-primary/5 hover:text-primary focus:outline-none focus:ring-2 focus:ring-primary">
                            <Plus className="h-3.5 w-3.5" /><span className="ml-1 text-[10px]">Dodaj</span>
                          </button>
                        )}
                      </div>
                    </td>
                  );
                }))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
