import { randomUUID } from "node:crypto";
import { SaveScheduleBody } from "@workspace/api-zod";
import { type Client, type Data, HrError, records, entries, seal, dateValid, audit, daysBetween } from "./hr-store";
import { time } from "./hr-validation";
import { duration, interval, overlap } from "./hr-hours";

export async function saveCell(c: Client, input: Data, actor: string, opts: { leaveId?: string; importOnly?: boolean } = {}) {
  const parsed = SaveScheduleBody.safeParse(input);
  if (!parsed.success) throw new HrError(400, "Neispravni podaci smene.");
  const all = await records(c);
  const e = all.find(r => r.kind === "employees" && r.id === input.employeeId);
  const shift = all.find(r => r.kind === "shiftTypes" && r.id === input.shiftTypeId);
  if (!e || !shift || !dateValid(input.date)) throw new HrError(400, "Zaposleni, smena ili datum nisu validni.");
  if (input.date < e.hiredAt || (e.leftAt && input.date > e.leftAt)) throw new HrError(409, "Datum je van perioda zaposlenja.");
  if (e.status === "inactive" && !e.leftAt) throw new HrError(409, "Zaposleni je neaktivan; podesite datum odlaska ili aktivirajte profil.");
  const schedule = await entries(c);
  const old = schedule.find(s => s.employeeId === e.id && s.date === input.date);
  if (old && opts.importOnly) throw new HrError(409, "Ćelija već postoji; preskočena bez prepisivanja.");
  if (old?.sourceLeaveId && old.sourceLeaveId !== opts.leaveId) throw new HrError(409, "Ćelija pripada odobrenom odsustvu. Izmenite zahtev za odsustvo.");
  if (old && input.version !== old.version) throw new HrError(409, "Smena je promenjena u drugoj sesiji. Osvežite raspored.");
  if (!old && input.version) throw new HrError(409, "Smena je obrisana u drugoj sesiji. Osvežite raspored.");
  const data: Data = { employeeId: e.id, date: input.date, shiftTypeId: shift.id,
    plannedStart: input.plannedStart ?? shift.start, plannedEnd: input.plannedEnd ?? shift.end,
    breakMinutes: input.breakMinutes ?? shift.breakMinutes, actualStart: input.actualStart || null,
    actualEnd: input.actualEnd || null, actualBreakMinutes: input.actualBreakMinutes ?? null,
    note: input.note || "", ...(opts.leaveId ? { sourceLeaveId: opts.leaveId } : {}) };
  for (const k of ["plannedStart", "plannedEnd", "actualStart", "actualEnd"]) if (data[k] && !time.safeParse(data[k]).success) throw new HrError(400, "Vreme mora biti HH:mm.");
  if (Boolean(data.actualStart) !== Boolean(data.actualEnd)) throw new HrError(400, "Unesite i stvarni početak i stvarni kraj smene.");
  for (const key of ["breakMinutes", "actualBreakMinutes"]) {
    if (data[key] != null && (!Number.isInteger(data[key]) || data[key] < 0)) throw new HrError(400, "Pauza mora biti nenegativan broj minuta.");
  }
  if (shift.category === "work") {
    if (data.plannedStart === data.plannedEnd || data.actualStart && data.actualStart === data.actualEnd) throw new HrError(400, "Početak i kraj radne smene ne mogu biti isti.");
    if (data.breakMinutes >= duration(data.plannedStart, data.plannedEnd) ||
      data.actualStart && (data.actualBreakMinutes ?? data.breakMinutes) >= duration(data.actualStart, data.actualEnd)) throw new HrError(400, "Pauza mora biti kraća od smene.");
    for (const other of schedule.filter(s => s.employeeId === e.id && s.id !== old?.id)) {
      const otherShift = all.find(s => s.kind === "shiftTypes" && s.id === other.shiftTypeId);
      if (otherShift?.category !== "work") continue;
      for (const actual of [false, true]) {
        const a = interval(data, actual), b = interval(other, actual);
        if (a && b && overlap(a, b)) throw new HrError(409, `Sukob ${actual ? "stvarnog" : "planiranog"} vremena sa smenom ${other.date}.`);
      }
    }
  } else {
    if (data.actualStart || data.actualEnd) throw new HrError(400, "Odsustvo/slobodan dan ne može imati stvarna vremena rada.");
    if (shift.category === "vacation") {
      if (e.annualLeaveDays == null || e.leaveYear !== Number(input.date.slice(0, 4))) throw new HrError(409, "Prvo podesite broj dana godišnjeg odmora za godinu ovog datuma.");
      const used = schedule.filter(s => s.id !== old?.id && s.employeeId === e.id && s.date.startsWith(String(e.leaveYear)) &&
        all.find(r => r.kind === "shiftTypes" && r.id === s.shiftTypeId)?.category === "vacation").length;
      if (used >= e.annualLeaveDays) throw new HrError(409, "Nema preostalih dana godišnjeg odmora za ovu godinu.");
    }
    data.plannedStart = "00:00"; data.plannedEnd = "00:00"; data.breakMinutes = 0; data.actualBreakMinutes = null;
  }
  const id = old?.id || randomUUID(), version = (old?.version || 0) + 1;
  await c.query("INSERT INTO hr_schedule(id,employee_id,date,shift_type_id,payload,version) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(employee_id,date) DO UPDATE SET shift_type_id=$4,payload=$5,version=$6",
    [id, e.id, input.date, shift.id, seal(data), version]);
  const result = { ...data, id, version };
  await audit(c, actor, old ? "Izmena" : "Unos", "schedule", id, old, result);
  return result;
}

export async function applyLeave(c: Client, leave: Data, actor: string, all: Data[], rules: Data) {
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
  for (const date of days) await saveCell(c, { employeeId: e.id, date, shiftTypeId: shift.id }, actor, { leaveId: leave.id, importOnly: true });
}
