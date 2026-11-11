import { randomUUID } from "node:crypto";
import { SaveScheduleBody } from "@workspace/api-zod";
import { type Client, type Data, HrError, records, entries, seal, dateValid, audit, daysBetween } from "./hr-store";
import { time } from "./hr-validation";
import { duration, interval, overlap } from "./hr-hours";
import { actualPunchSpans, closedPunchSpans } from "./hr-attendance-intervals";
import { employeeHasSlavaOn } from "./hr-slava";

function belgradeDate() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Belgrade", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(new Date());
}

export async function saveCell(c: Client, input: Data, actor: string, opts: {
  leaveId?: string; shiftRequestId?: string; importOnly?: boolean; allowHistoricalBeforeHireDate?: boolean; importBatchId?: string;
} = {}) {
  const parsed = SaveScheduleBody.safeParse(input);
  if (!parsed.success) throw new HrError(400, "Neispravni podaci smene.");
  const values = parsed.data as Data;
  const all = await records(c);
  const e = all.find(r => r.kind === "employees" && r.id === values.employeeId);
  const shift = all.find(r => r.kind === "shiftTypes" && r.id === values.shiftTypeId);
  if (!e || !shift || !dateValid(values.date)) throw new HrError(400, "Zaposleni, smena ili datum nisu validni.");
  const historicalBeforeHireDate = opts.allowHistoricalBeforeHireDate && values.date < belgradeDate();
  if ((values.date < e.hiredAt && !historicalBeforeHireDate) || (e.leftAt && values.date > e.leftAt)) {
    throw new HrError(409, "Datum je van perioda zaposlenja.");
  }
  if (e.status === "former" && values.date >= belgradeDate()) {
    throw new HrError(409, "Bivšem zaposlenom se ne mogu dodeljivati nove smene.");
  }
  if (e.status === "inactive" && !e.leftAt && values.date >= belgradeDate()) {
    throw new HrError(409, "Neaktivan zaposleni bez datuma odlaska može se rasporediti samo za raniji datum.");
  }
  if (employeeHasSlavaOn(e, values.date) && shift.category !== "slava") {
    throw new HrError(409, "Ovaj datum je automatski rezervisan za plaćenu slavu. Izmenite datum u profilu zaposlenog ako je potrebno.");
  }
  if (e.slavaMonthDay && shift.category === "slava" && !employeeHasSlavaOn(e, values.date)) {
    throw new HrError(409, "Za ovog zaposlenog se slava automatski raspoređuje prema datumu u profilu.");
  }

  const schedule = await entries(c);
  const employeeDay = schedule.filter(s => s.employeeId === e.id && s.date === values.date);
  const old = values.id
    ? schedule.find(s => s.id === values.id && s.employeeId === e.id)
    : values.version
      ? employeeDay.find(s => s.version === values.version)
      : undefined;
  if ((values.id || values.version) && !old) throw new HrError(409, "Smena je promenjena ili obrisana u drugoj sesiji. Osvežite raspored.");
  if (old && (old.date !== values.date || old.employeeId !== e.id)) throw new HrError(409, "Zaposleni i datum postojeće smene ne mogu se promeniti.");
  if (opts.importOnly && employeeDay.length) throw new HrError(409, "Zaposleni već ima unos tog dana; postojeći raspored nije prepisan.");
  if (old?.sourceLeaveId && old.sourceLeaveId !== opts.leaveId) throw new HrError(409, "Ćelija pripada odobrenom odsustvu. Izmenite zahtev za odsustvo.");
  if (old && values.version !== old.version) throw new HrError(409, "Smena je promenjena u drugoj sesiji. Osvežite raspored.");

  const departmentId = values.departmentId ?? old?.departmentId ?? e.departmentId;
  if (!all.some(r => r.kind === "departments" && r.id === departmentId)) throw new HrError(400, "Izabrani sektor ne postoji.");
  const extraPlannedMinutes = Number(values.extraPlannedMinutes ?? old?.extraPlannedMinutes ?? 0);
  const reducedWorkMinutes = Number(values.reducedWorkMinutes ?? old?.reducedWorkMinutes ?? 0);
  const actualTimesChanged = Boolean(old && (
    values.actualStart !== undefined && (values.actualStart ?? null) !== (old.actualStart ?? null) ||
    values.actualEnd !== undefined && (values.actualEnd ?? null) !== (old.actualEnd ?? null)
  ));
  const actualIntervals = values.actualIntervals ?? (!actualTimesChanged ? old?.actualIntervals : undefined);
  const actualStart = values.actualStart === undefined ? old?.actualStart ?? null : values.actualStart || null;
  const actualEnd = values.actualEnd === undefined ? old?.actualEnd ?? null : values.actualEnd || null;
  const otherDayEntries = employeeDay.filter(s => s.id !== old?.id);
  const otherDayCategories = otherDayEntries.map(s => all.find(r => r.kind === "shiftTypes" && r.id === s.shiftTypeId)?.category);
  if (shift.category === "work") {
    if (otherDayCategories.some(category => category !== "work")) {
      throw new HrError(409, "Slobodan dan ili odsustvo ne može da se preklapa sa radnom smenom istog dana.");
    }
    if (!old && otherDayEntries.length && values.confirmMultiAssignment !== true) {
      throw new HrError(409, "Zaposleni već ima planiranu smenu tog dana. Potvrdite dodatnu dodelu.");
    }
  } else if (otherDayEntries.length) {
    throw new HrError(409, "Slobodan dan ili odsustvo ne može da postoji uz drugu dodelu istog dana.");
  }

  const data: Data = { employeeId: e.id, date: values.date, departmentId, shiftTypeId: shift.id,
    plannedStart: values.plannedStart ?? shift.start, plannedEnd: values.plannedEnd ?? shift.end,
    extraPlannedMinutes, reducedWorkMinutes,
    actualStart, actualEnd,
    actualEndDate: values.actualEndDate ?? (actualTimesChanged ? null : old?.actualEndDate ?? null),
    ...(actualIntervals !== undefined ? { actualIntervals } : {}),
    note: values.note || "",
    ...(opts.importBatchId ? { sourceImportBatchId: opts.importBatchId } : {}),
    ...(opts.leaveId ? { sourceLeaveId: opts.leaveId } : {}),
    ...(opts.shiftRequestId ? { sourceShiftRequestId: opts.shiftRequestId } : {}) };
  for (const k of ["plannedStart", "plannedEnd", "actualStart", "actualEnd"]) if (data[k] && !time.safeParse(data[k]).success) throw new HrError(400, "Vreme mora biti HH:mm.");
  if (data.actualEnd && !data.actualStart) throw new HrError(400, "Stvarni kraj ne može biti unet bez stvarnog početka.");
  if (shift.category === "work") {
    if (!Number.isInteger(extraPlannedMinutes) || extraPlannedMinutes < 0 || extraPlannedMinutes > 1440 || extraPlannedMinutes % 15 !== 0) throw new HrError(400, "Dodatno planirano vreme mora biti od 0 do 24 sata, u koracima od 0,25 sata.");
    if (!Number.isInteger(reducedWorkMinutes) || reducedWorkMinutes < 0 || reducedWorkMinutes > 1440 || reducedWorkMinutes % 15 !== 0) throw new HrError(400, "Umanjenje rada mora biti od 0 do 24 sata, u koracima od 0,25 sata.");
    const plannedSpan = duration(data.plannedStart, data.plannedEnd) + extraPlannedMinutes - reducedWorkMinutes;
    if (data.plannedStart === data.plannedEnd || plannedSpan > 1440 || plannedSpan <= 0 || data.actualStart && data.actualStart === data.actualEnd) {
      throw new HrError(400, "Planirano trajanje smene mora biti veće od nule i najviše 24 sata.");
    }
    for (const other of schedule.filter(s => s.employeeId === e.id && s.id !== old?.id)) {
      const otherShift = all.find(s => s.kind === "shiftTypes" && s.id === other.shiftTypeId);
      if (otherShift?.category !== "work") continue;
      const plannedA = interval(data), plannedB = interval(other);
      const confirmedSameDayAssignment = values.confirmMultiAssignment === true && other.date === data.date;
      if (plannedA && plannedB && overlap(plannedA, plannedB) && !confirmedSameDayAssignment) {
        throw new HrError(409, `Sukob planiranog vremena sa smenom ${other.date}.`);
      }
      const actualA = actualPunchSpans(data), actualB = actualPunchSpans(other);
      if (actualA.some(a => actualB.some(b => overlap(a, b)))) {
        throw new HrError(409, `Sukob stvarnog vremena sa smenom ${other.date}.`);
      }
    }
  } else {
    if (extraPlannedMinutes !== 0 || reducedWorkMinutes !== 0) throw new HrError(400, "Dodatno vreme i umanjenje mogu se uneti samo za radnu smenu.");
    if (data.actualStart || data.actualEnd || closedPunchSpans(data).length) throw new HrError(400, "Odsustvo/slobodan dan ne može imati stvarna vremena rada.");
    if (shift.category === "vacation") {
      if (e.annualLeaveDays == null || e.leaveYear !== Number(values.date.slice(0, 4))) throw new HrError(409, "Prvo podesite broj dana godišnjeg odmora za godinu ovog datuma.");
      const used = schedule.filter(s => s.id !== old?.id && s.employeeId === e.id && s.date.startsWith(String(e.leaveYear)) &&
        all.find(r => r.kind === "shiftTypes" && r.id === s.shiftTypeId)?.category === "vacation").length;
      if (used >= e.annualLeaveDays) throw new HrError(409, "Nema preostalih dana godišnjeg odmora za ovu godinu.");
    }
    data.plannedStart = "00:00"; data.plannedEnd = "00:00";
  }
  const id = old?.id || randomUUID(), version = (old?.version || 0) + 1;
  await c.query("INSERT INTO hr_schedule(id,employee_id,date,shift_type_id,payload,version) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(id) DO UPDATE SET employee_id=$2,date=$3,shift_type_id=$4,payload=$5,version=$6",
    [id, e.id, values.date, shift.id, seal(data), version]);
  const result = { ...data, id, version };
  const confirmedAdditional = !old && otherDayEntries.length > 0 && shift.category === "work";
  await audit(c, actor, confirmedAdditional ? "Potvrđena dodatna smena" : old ? "Izmena" : "Unos", "schedule", id, old, result);
  return result;
}

export async function applyLeave(c: Client, leave: Data, actor: string, all: Data[], rules: Data, opts: {
  shiftRequestId?: string;
} = {}) {
  const schedule = await entries(c);
  const previous = schedule.filter(s => s.sourceLeaveId === leave.id);
  for (const s of previous) {
    await c.query("DELETE FROM hr_schedule WHERE id=$1", [s.id]);
    await audit(c, actor, "Uklanjanje odsustva", "schedule", s.id, s, null);
  }
  if (leave.status !== "approved") return;
  const e = all.find(r => r.kind === "employees" && r.id === leave.employeeId);
  if (!e) throw new HrError(400, "Zaposleni ne postoji.");
  const days = daysBetween(leave.startDate, leave.endDate).filter(d => rules.workDays.includes(new Date(`${d}T12:00:00Z`).getUTCDay()));
  if (!days.length) throw new HrError(400, "U periodu nema radnih dana prema podešavanjima.");
  const others = all.filter(r => r.kind === "leaves" && r.id !== leave.id && r.status === "approved" && r.employeeId === e.id);
  if (others.some(r => r.startDate <= leave.endDate && r.endDate >= leave.startDate)) throw new HrError(409, "Postoji preklapanje sa odobrenim odsustvom.");
  if (leave.type === "vacation") {
    if (e.annualLeaveDays == null) throw new HrError(409, "Prvo podesite raspoložive dane godišnjeg odmora na profilu zaposlenog.");
    if (days.some(d => Number(d.slice(0, 4)) !== e.leaveYear)) throw new HrError(409, "Stanje odmora nije podešeno za ovu godinu. Unesite zahtev po godinama.");
    const used = schedule.filter(s => s.employeeId === e.id && !previous.some(p => p.id === s.id) && s.date.startsWith(String(e.leaveYear)) &&
      all.find(r => r.id === s.shiftTypeId)?.category === "vacation").length;
    if (used + days.length > e.annualLeaveDays) throw new HrError(409, `Nema dovoljno dana godišnjeg odmora. Preostalo: ${e.annualLeaveDays - used}.`);
  }
  const shift = all.find(r => r.kind === "shiftTypes" && r.category === leave.type);
  if (!shift) throw new HrError(409, "Podesite šifru za ovu kategoriju odsustva.");
  for (const date of days) await saveCell(c, { employeeId: e.id, date, shiftTypeId: shift.id }, actor, {
    leaveId: leave.id,
    importOnly: true,
    ...(opts.shiftRequestId ? { shiftRequestId: opts.shiftRequestId } : {}),
  });
}
