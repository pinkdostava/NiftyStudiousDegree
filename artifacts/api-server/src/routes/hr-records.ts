import { Router, type IRouter } from "express";
import { GetWorkspaceResponse, SaveRecordBody, SaveRecordParams, SaveSettingsBody } from "@workspace/api-zod";
import { pool } from "@workspace/db";
import { atomic, records, entries, settings, putRecord, audit, unseal, HrError, type Data } from "../lib/hr-store";
import { validateRecord, ruleSchema, supportsDepartmentDailyRate } from "../lib/hr-validation";
import { analytics } from "../lib/hr-hours";
import { applyLeave } from "../lib/hr-schedule";
import { belgradeToday, employeeHasSlavaOn } from "../lib/hr-slava";
import { privateObjectMatches } from "../lib/hr-object-storage";
import { owner } from "../middlewares/hr-auth";

const router: IRouter = Router();

router.delete("/audit/:id", async (req, res) => {
  owner(req);
  const id = String(req.params.id ?? "");
  if (!id) throw new HrError(400, "Nedostaje zapis iz dnevnika.");
  await atomic(async c => {
    const result = await c.query("SELECT id FROM hr_audit WHERE id=$1 FOR UPDATE", [id]);
    if (!result.rowCount) throw new HrError(404, "Zapis iz dnevnika nije pronađen.");
    await c.query("DELETE FROM hr_audit WHERE id=$1", [id]);
  });
  res.json({ message: "Zapis iz dnevnika je obrisan. Podaci koje je beležio nisu promenjeni." });
});

function workspaceDefaults(record: Data): Data {
  const base: Data = { id: record.id, kind: record.kind, version: record.version };
  if (record.kind === "employees") Object.assign(base, {
    phone: "", email: "", bankAccount: "", positionId: "", leftAt: "", weeklyHours: 0,
    address: "", slavaName: "", slavaMonthDay: "",
    profilePhotoObjectPath: "", profilePhotoMimeType: "", profilePhotoSizeBytes: 0,
    payMode: Number(record.salary ?? 0) > 0 ? "fixed_monthly" : "hourly",
    contractType: "other", salary: 0, hourlyRate: 0, annualLeaveDays: null,
    contractDurationMonths: 0, contractRenewalAnchorDate: "", sanitaryExamDate: "", note: "", demo: false,
  });
  if (record.kind === "contracts") Object.assign(base, {
    customTypeName: "", contractDurationMonths: 0, cooperativeName: "",
    cooperativeContact: "", cooperativeNumber: "", nightPremiumIncludedInBase: false,
    documentId: "", note: "", weeklyHours: 0,
  });
  if (record.kind === "documents") Object.assign(base, { archived: false, expiresAt: "", notes: "" });
  if (record.kind === "departments") Object.assign(base, { dailyRate: 0 });
  const normalized = { ...base, ...record };
  if (record.kind === "departments") {
    normalized.dailyRate = Number.isFinite(Number(record.dailyRate)) ? Number(record.dailyRate) : 0;
  }
  if (record.kind === "employees") {
    normalized.phone = record.phone ?? "";
    normalized.email = record.email ?? "";
    normalized.address = typeof record.address === "string" ? record.address : "";
    normalized.slavaName = typeof record.slavaName === "string" ? record.slavaName : "";
    normalized.slavaMonthDay = typeof record.slavaMonthDay === "string" ? record.slavaMonthDay : "";
    normalized.bankAccount = typeof record.bankAccount === "string" ? record.bankAccount : "";
    normalized.leftAt = record.leftAt ?? "";
    normalized.contractDurationMonths = Number.isFinite(Number(record.contractDurationMonths)) ? Number(record.contractDurationMonths) : 0;
    normalized.contractRenewalAnchorDate = typeof record.contractRenewalAnchorDate === "string" ? record.contractRenewalAnchorDate : "";
    normalized.sanitaryExamDate = typeof record.sanitaryExamDate === "string" ? record.sanitaryExamDate : "";
    normalized.hiredAt = record.hiredAt ?? "";
    normalized.status = ["active", "inactive", "former"].includes(record.status) ? record.status : "active";
    normalized.monthlyHours = Number.isFinite(Number(record.monthlyHours)) ? Number(record.monthlyHours) : 240;
    normalized.salary = Number.isFinite(Number(record.salary)) ? Number(record.salary) : 0;
    normalized.hourlyRate = Number.isFinite(Number(record.hourlyRate)) ? Number(record.hourlyRate) : 0;
    normalized.weeklyHours = Number.isFinite(Number(record.weeklyHours)) ? Number(record.weeklyHours) : 0;
    normalized.annualLeaveDays = record.annualLeaveDays == null ? null : Number(record.annualLeaveDays);
    normalized.profilePhotoObjectPath = typeof record.profilePhotoObjectPath === "string" ? record.profilePhotoObjectPath : "";
    normalized.profilePhotoMimeType = typeof record.profilePhotoMimeType === "string" ? record.profilePhotoMimeType : "";
    normalized.profilePhotoSizeBytes = Number.isFinite(Number(record.profilePhotoSizeBytes)) ? Number(record.profilePhotoSizeBytes) : 0;
    normalized.demo = record.demo === true;
  }
  return normalized;
}
export function redact(all: Data[], role: string): Data[] {
  return all.map(r => {
    const out = workspaceDefaults(r);
    delete out.objectPath;
    if (r.kind === "employees") {
      out.hasProfilePhoto = role !== "viewer" && Boolean(out.profilePhotoObjectPath);
      if (role === "owner") out.hasAttendancePin = Boolean(out.attendancePinHash && out.attendancePinSalt);
      delete out.profilePhotoObjectPath;
      delete out.profilePhotoMimeType;
      delete out.profilePhotoSizeBytes;
      delete out.attendancePinHash;
      delete out.attendancePinSalt;
      if (role !== "owner") {
        delete out.contractDurationMonths;
        delete out.contractRenewalAnchorDate;
        delete out.sanitaryExamDate;
      }
    }
    if (role !== "owner") {
      delete out.salary; delete out.hourlyRate; delete out.bankAccount;
      delete out.address; delete out.slavaName; delete out.slavaMonthDay;
      delete out.dailyRate;
      delete out.agreedAmount;
      if (r.kind === "positions") out.hourlyRate = 0;
      if (r.kind === "shiftTypes" && r.category === "slava") {
        out.name = "Plaćeno odsustvo";
        out.code = "PO";
        out.category = "other";
      }
    }
    return out;
  }).filter(r => role === "owner" || !["members", "adjustments", "payrollPayments", "employeeLoans", "offDayResolutions", "slavaOverrides", "contracts", "salaryChanges", "transportChanges", "payrollRuns"].includes(r.kind))
    .filter(r => role === "owner" || r.kind !== "shiftRequests")
    .filter(r => role !== "viewer" || !["documents", "alertAcknowledgements"].includes(r.kind))
    .filter(r => role === "owner" || r.kind !== "sheetSyncConfigs")
    .filter(r => role === "owner" || r.kind !== "alertAcknowledgements" || r.entityType !== "contract");
}
router.get("/workspace", async (req, res) => {
  const all = redact(await records(), req.hr.role);
  const a = await pool.query("SELECT * FROM hr_audit ORDER BY created_at DESC LIMIT 500");
  const visibleAudit = a.rows.filter(r => req.hr.role === "owner" ||
    !["adjustments", "payrollPayments", "employeeLoans", "offDayResolutions", "salaryChanges", "transportChanges", "payrollRuns", "shiftRequests"].includes(r.entity));
  const payload: Data = {
    role: req.hr.role, settings: await settings(),
    audit: visibleAudit.map(r => {
      const snapshot = unseal(r.payload);
      const before = snapshot.before ?? {}, after = snapshot.after ?? {};
      const fields = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(k =>
        !["kind", "version", "id", "salary", "hourlyRate", "bankAccount", "address", "slavaName", "slavaMonthDay", "contractDurationMonths", "contractRenewalAnchorDate", "sanitaryExamDate", "attendancePinHash", "attendancePinSalt", "amount", "breakMinutes", "actualBreakMinutes"].includes(k) &&
        JSON.stringify(before[k]) !== JSON.stringify(after[k]));
      return { id: r.id, actor: r.actor, entity: r.entity, entityId: r.entity_id, action: r.action,
        createdAt: r.created_at.toISOString(), detail: fields.length ? `Promenjena polja: ${fields.join(", ")}` : "Promena je zabeležena." };
    }),
  };
  for (const kind of ["employees", "departments", "positions", "shiftTypes", "leaves", "adjustments", "payrollPayments", "employeeLoans", "offDayResolutions", "slavaOverrides", "members", "contracts", "documents", "alertAcknowledgements", "sheetSyncConfigs", "salaryChanges", "transportChanges", "payrollRuns"]) payload[kind] = all.filter(r => r.kind === kind);
  const parsed = GetWorkspaceResponse.safeParse(payload);
  if (!parsed.success) {
    req.log.error({ issues: parsed.error.issues.map((issue: { path: unknown[]; message: string }) => ({ path: issue.path.join("."), message: issue.message })) }, "HR workspace response validation failed");
    throw new HrError(500, "Podaci HR prostora nisu usklađeni. Osvežite stranicu; greška je zabeležena za proveru.");
  }
  res.json(parsed.data);
});

router.post("/records/:kind", async (req, res) => {
  const { kind } = SaveRecordParams.parse(req.params);
  SaveRecordBody.parse(req.body);
  if (["members", "adjustments", "payrollPayments", "employeeLoans", "offDayResolutions", "slavaOverrides", "shiftTypes", "contracts", "sheetSyncConfigs", "salaryChanges", "transportChanges", "payrollRuns"].includes(kind)) owner(req);
  const salaryChangeInput = kind === "employees" && req.body.salaryChange != null
    ? validateRecord("salaryChanges", { ...req.body.salaryChange, employeeId: req.body.id })
    : undefined;
  const transportChangeInput = kind === "employees" && req.body.transportChange != null
    ? validateRecord("transportChanges", { ...req.body.transportChange, employeeId: req.body.id ?? "__new_employee__" })
    : undefined;
  if (salaryChangeInput && req.hr.role !== "owner") throw new HrError(403, "Samo vlasnik može da menja platu.");
  if (transportChangeInput && req.hr.role !== "owner") throw new HrError(403, "Samo vlasnik može da menja iznos prevoza.");
  if (kind === "documents" && req.hr.role === "viewer") throw new HrError(403, "Dokumentima zaposlenih pristupaju samo vlasnik i menadžer.");
  if (kind === "alertAcknowledgements" && req.hr.role === "viewer") throw new HrError(403, "Samo vlasnik i menadžer mogu potvrditi upozorenje.");
  const storedDocument = kind === "documents" && req.body.id
    ? (await records()).find(r => r.kind === "documents" && r.id === req.body.id)
    : undefined;
  const input = validateRecord(kind, kind === "documents" && storedDocument
    ? { ...req.body, objectPath: storedDocument.objectPath }
    : req.body);
  if (kind === "documents" && !await privateObjectMatches(input.objectPath, input.sizeBytes, input.mimeType)) {
    throw new HrError(400, "Privatna datoteka nedostaje ili se veličina/tip ne poklapaju. Ponovite učitavanje.");
  }
  if (kind === "employees" && input.profilePhotoObjectPath &&
    !await privateObjectMatches(input.profilePhotoObjectPath, input.profilePhotoSizeBytes, input.profilePhotoMimeType)) {
    throw new HrError(400, "Privatna fotografija nedostaje ili se veličina/tip ne poklapaju. Ponovite učitavanje.");
  }
  const result = await atomic(async c => {
    const all = await records(c);
    const old = input.id ? all.find(r => r.kind === kind && r.id === input.id) : undefined;
    if (input.id && !old) throw new HrError(404, "Podatak nije pronađen.");
    if (old) input.demo = old.demo ?? false;
    if (kind === "employees") {
        // Attendance PIN credentials are managed through their dedicated
        // owner-only endpoint and must survive ordinary profile edits.
        input.attendancePinHash = old?.attendancePinHash ?? "";
        input.attendancePinSalt = old?.attendancePinSalt ?? "";
      if (!all.some(r => r.kind === "departments" && r.id === input.departmentId)) throw new HrError(400, "Izaberite postojeći sektor.");
      if (input.positionId && !all.some(r => r.kind === "positions" && r.id === input.positionId && r.departmentId === input.departmentId)) throw new HrError(400, "Pozicija ne pripada izabranom sektoru.");
      if (all.some(r => r.kind === kind && r.id !== input.id && r.nickname.toLocaleLowerCase("sr-Latn") === input.nickname.toLocaleLowerCase("sr-Latn"))) throw new HrError(409, "Nadimak je već u upotrebi.");
      if (input.leftAt && input.leftAt < input.hiredAt) throw new HrError(400, "Datum odlaska ne može biti pre datuma zaposlenja.");
      if (req.hr.role !== "owner") {
        if (["salary", "hourlyRate", "payMode", "weeklyHours", "contractType", "bankAccount"].some(k => Object.hasOwn(req.body, k))) throw new HrError(403, "Ugovorne, platne i bankovne podatke menja samo vlasnik.");
         if (["address", "slavaName", "slavaMonthDay", "contractDurationMonths", "contractRenewalAnchorDate", "sanitaryExamDate"].some(k => Object.hasOwn(req.body, k))) throw new HrError(403, "Lične podatke, podatke o ugovoru i sanitarnom pregledu može da menja samo vlasnik.");
        input.salary = old?.salary ?? 0; input.hourlyRate = old?.hourlyRate ?? 0;
        input.payMode = old?.payMode ?? (input.salary > 0 ? "fixed_monthly" : "hourly");
        input.weeklyHours = old?.weeklyHours ?? 0;
        input.contractType = old?.contractType;
        input.bankAccount = old?.bankAccount ?? "";
        input.address = old?.address ?? "";
        input.slavaName = old?.slavaName ?? "";
        input.slavaMonthDay = old?.slavaMonthDay ?? "";
        input.contractDurationMonths = old?.contractDurationMonths ?? 0;
        input.contractRenewalAnchorDate = old?.contractRenewalAnchorDate ?? "";
        input.sanitaryExamDate = old?.sanitaryExamDate ?? "";
      } else {
        input.salary ??= old?.salary ?? 0; input.hourlyRate ??= old?.hourlyRate ?? 0;
        input.payMode ??= old?.payMode ?? (input.salary > 0 ? "fixed_monthly" : "hourly");
        input.weeklyHours ??= old?.weeklyHours ?? 0;
        input.contractType ??= old?.contractType;
        if (!Object.hasOwn(req.body, "bankAccount")) input.bankAccount = old?.bankAccount ?? "";
        for (const field of ["address", "slavaName", "slavaMonthDay", "contractRenewalAnchorDate", "sanitaryExamDate"]) {
          if (!Object.hasOwn(req.body, field)) input[field] = old?.[field] ?? "";
        }
        if (!Object.hasOwn(req.body, "contractDurationMonths")) input.contractDurationMonths = old?.contractDurationMonths ?? 0;
      }
      input.demo ??= false;
      for (const field of ["profilePhotoObjectPath", "profilePhotoMimeType", "profilePhotoSizeBytes"]) {
        if (!Object.hasOwn(req.body, field)) input[field] = old?.[field] ?? (field === "profilePhotoSizeBytes" ? 0 : "");
      }
      if (req.hr.role === "owner" && input.slavaMonthDay) {
        const schedule = await entries(c);
        const conflictingDates = [...new Set(schedule
          .filter(s => s.employeeId === input.id && s.date >= belgradeToday() &&
            employeeHasSlavaOn(input, s.date) &&
            all.find(r => r.kind === "shiftTypes" && r.id === s.shiftTypeId)?.category !== "slava")
          .map(s => s.date))].sort();
        if (conflictingDates.length) {
          throw new HrError(409, `Za buduće datume slave već postoje unosi rasporeda (${conflictingDates.join(", ")}). Uklonite ili promenite te unose pre čuvanja.`);
        }
      }
      if (old && (input.hiredAt !== old.hiredAt || input.leftAt !== old.leftAt ||
        input.status === "former" && old.status !== "former")) {
        const schedule = await entries(c);
        if (schedule.some(s => s.employeeId === input.id && (s.date < input.hiredAt || input.leftAt && s.date > input.leftAt))) throw new HrError(409, "Postoje smene van novog perioda zaposlenja; prvo ispravite raspored.");
      }
      if (salaryChangeInput) {
        if (!input.id) throw new HrError(400, "Početnu platu unesite u profilu novog zaposlenog.");
        const previousChange = salaryChangeInput.id
          ? all.find(r => r.kind === "salaryChanges" && r.id === salaryChangeInput.id)
          : undefined;
        if (salaryChangeInput.id && (!previousChange || previousChange.employeeId !== input.id)) {
          throw new HrError(404, "Promena plate nije pronađena za ovog zaposlenog.");
        }
        if (all.some(r => r.kind === "salaryChanges" && r.id !== salaryChangeInput.id &&
          r.employeeId === input.id && r.effectiveMonth === salaryChangeInput.effectiveMonth)) {
          throw new HrError(409, "Za ovog zaposlenog već postoji promena plate koja važi od izabranog meseca.");
        }
      }
      if (transportChangeInput) {
        const previousChange = transportChangeInput.id
          ? all.find(r => r.kind === "transportChanges" && r.id === transportChangeInput.id)
          : undefined;
        if (transportChangeInput.id && (!previousChange || previousChange.employeeId !== input.id)) {
          throw new HrError(404, "Promena iznosa prevoza nije pronađena za ovog zaposlenog.");
        }
        if (all.some(r => r.kind === "transportChanges" && r.id !== transportChangeInput.id &&
          r.employeeId === input.id && r.effectiveMonth === transportChangeInput.effectiveMonth)) {
          throw new HrError(409, "Za ovog zaposlenog već postoji promena prevoza koja važi od izabranog meseca.");
        }
      }
    }
    if (kind === "departments" && all.some(r => r.kind === kind && r.id !== input.id && r.name.toLowerCase() === input.name.toLowerCase())) throw new HrError(409, "Sektor sa ovim nazivom već postoji.");
    if (kind === "departments") {
      const dailyRateAllowed = supportsDepartmentDailyRate(input.name);
      if (req.hr.role !== "owner") {
        if (Object.hasOwn(req.body, "dailyRate")) throw new HrError(403, "Samo vlasnik može da podešava dnevnicu sektora.");
        if (supportsDepartmentDailyRate(old?.name) !== dailyRateAllowed) {
          throw new HrError(403, "Samo vlasnik može da menja naziv sektora sa dnevnicom.");
        }
        input.dailyRate = dailyRateAllowed ? old?.dailyRate ?? 0 : 0;
      } else {
        if (!dailyRateAllowed && Object.hasOwn(req.body, "dailyRate") && Number(req.body.dailyRate ?? 0) > 0) {
          throw new HrError(400, "Dnevnica može da se podesi samo za sektore Ložači i Čišćenje lokala.");
        }
        input.dailyRate = dailyRateAllowed ? Number(input.dailyRate ?? old?.dailyRate ?? 0) : 0;
      }
    }
    if (kind === "positions") {
      if (!all.some(r => r.kind === "departments" && r.id === input.departmentId)) throw new HrError(400, "Sektor ne postoji.");
      if (req.hr.role !== "owner") input.hourlyRate = old?.hourlyRate ?? 0;
      if (old && old.departmentId !== input.departmentId && all.some(r => r.kind === "employees" && r.positionId === old.id)) throw new HrError(409, "Pozicija je dodeljena zaposlenima; ne može se prebaciti u drugi sektor.");
    }
    if (kind === "shiftTypes") {
      if (input.id === "shift-slava" && input.category !== "slava") throw new HrError(400, "Sistemski tip slave ne može da menja kategoriju.");
      if (all.some(r => r.kind === kind && r.id !== input.id && r.code.toUpperCase() === input.code.toUpperCase())) throw new HrError(409, "Šifra smene već postoji.");
      if (input.category === "work" && input.start === input.end) throw new HrError(400, "Početak i kraj smene moraju biti različiti.");
      if (old && old.category !== input.category && (await entries(c)).some(s => s.shiftTypeId === old.id)) throw new HrError(409, "Kategorija korišćene smene se ne menja; napravite novu šifru.");
    }
    if (kind === "leaves" || kind === "adjustments" || kind === "payrollPayments" || kind === "employeeLoans" || kind === "offDayResolutions" || kind === "transportChanges" || kind === "contracts" || kind === "documents" || kind === "alertAcknowledgements") {
      if (!all.some(r => r.kind === "employees" && r.id === input.employeeId)) throw new HrError(400, "Zaposleni ne postoji.");
    }
    if (kind === "slavaOverrides") {
      const employee = all.find(r => r.kind === "employees" && r.id === input.employeeId);
      if (!employee || !employeeHasSlavaOn(employee, input.date)) {
        throw new HrError(400, "Izabrani datum ne odgovara slavi sa profila zaposlenog.");
      }
      const overrideId = `slava-skip:${input.employeeId}:${input.date}`;
      if (input.id && input.id !== overrideId) throw new HrError(400, "Neispravna oznaka izuzetka slave.");
      input.id = overrideId;
    }
    if (kind === "contracts" || kind === "documents") {
      if (!all.some(r => r.kind === "employees" && r.id === input.employeeId)) throw new HrError(400, "Zaposleni ne postoji.");
    }
    if (kind === "contracts") {
      if (input.documentId && !all.some(r => r.kind === "documents" && r.id === input.documentId && r.employeeId === input.employeeId)) {
        throw new HrError(400, "Dokument ugovora ne pripada izabranom zaposlenom.");
      }
    }
    if (kind === "salaryChanges") {
      if (!all.some(r => r.kind === "employees" && r.id === input.employeeId)) throw new HrError(400, "Zaposleni ne postoji.");
      if (all.some(r => r.kind === kind && r.id !== input.id && r.employeeId === input.employeeId && r.effectiveMonth === input.effectiveMonth)) {
        throw new HrError(409, "Za ovog zaposlenog već postoji promena plate koja važi od izabranog meseca.");
      }
    }
    if (kind === "transportChanges" && all.some(r => r.kind === kind && r.id !== input.id &&
      r.employeeId === input.employeeId && r.effectiveMonth === input.effectiveMonth)) {
      throw new HrError(409, "Za ovog zaposlenog već postoji promena prevoza koja važi od izabranog meseca.");
    }
    if (kind === "offDayResolutions" && all.some(r => r.kind === kind && r.id !== input.id &&
      r.employeeId === input.employeeId && r.month === input.month)) {
      throw new HrError(409, "Za ovog zaposlenog već postoji odluka o slobodnim danima za izabrani mesec.");
    }
    if (kind === "payrollPayments") {
      const employee = all.find(r => r.kind === "employees" && r.id === input.employeeId);
      if (!employee) throw new HrError(400, "Zaposleni ne postoji.");
      const existingPayment = all.find(r => r.kind === kind && r.id !== input.id &&
        r.employeeId === input.employeeId && r.month === input.month);
      if (existingPayment) throw new HrError(409, "Evidencija isplata za ovog zaposlenog i mesec već postoji.");
      if (!Object.hasOwn(req.body, "advanceAmount") && old?.advanceAmount != null) {
        input.advanceAmount = old.advanceAmount;
      }
      if (!Object.hasOwn(req.body, "taxiAdvanceAmount") && old?.taxiAdvanceAmount != null) {
        input.taxiAdvanceAmount = old.taxiAdvanceAmount;
      }
      if (!Object.hasOwn(req.body, "actualCashPaid") && old?.actualCashPaid != null) {
        input.actualCashPaid = old.actualCashPaid;
      }
      for (const field of ["accountDate", "advanceDate", "taxiAdvanceDate", "actualCashPaidDate"]) {
        if (!Object.hasOwn(req.body, field) && old?.[field] != null) input[field] = old[field];
      }
      const report = analytics(input.month, all, await entries(c), await settings(c), "owner");
      const payRow = report.rows.find(r => r.employeeId === input.employeeId);
      const employeePay = payRow?.estimatedPay ?? 0;
      const netPay = payRow?.payBreakdown?.netPay ?? employeePay;
      const advanceAmount = Number(input.advanceAmount ?? 0);
      const taxiAdvanceAmount = Number(input.taxiAdvanceAmount ?? 0);
      const transportAllowance = Number(payRow?.payBreakdown?.transportAllowance ?? 0);
      if (input.accountAmount + advanceAmount > netPay) throw new HrError(400, "Uplata preko računa i akontacija zajedno ne mogu biti veće od procene nakon odbitka rate pozajmice.");
      if (input.accountAmount + advanceAmount + taxiAdvanceAmount > netPay + transportAllowance) {
        throw new HrError(400, "Uplate, obična akontacija i akontacija za taksi ne mogu biti veće od ukupne procene zarade i taksi prevoza.");
      }
      input.cashBaseDue = input.actualCashPaid == null
        ? null
        : Math.round((netPay - input.accountAmount - advanceAmount +
          transportAllowance - taxiAdvanceAmount +
          Number.EPSILON) * 100) / 100;
    }
    if (kind === "documents" && old) input.objectPath = old.objectPath;
    if (kind === "alertAcknowledgements") {
      const targetKind = input.entityType === "contract" ? "contracts" : "documents";
      if (!all.some(r => r.kind === targetKind && r.id === input.entityId && r.employeeId === input.employeeId)) {
        throw new HrError(400, "Upozorenje nije povezano sa dokumentom ili ugovorom tog zaposlenog.");
      }
    }
    if (kind === "sheetSyncConfigs") {
      const mappedIds = Object.values(input.nicknameMappings ?? {});
      if (mappedIds.some(id => !all.some(r => r.kind === "employees" && r.id === id))) throw new HrError(400, "Mapiranje sadrži zaposlenog koji ne postoji.");
    }
    if (kind === "leaves") {
      if (input.endDate < input.startDate || Date.parse(input.endDate) - Date.parse(input.startDate) > 366 * 86400000) throw new HrError(400, "Neispravan period odsustva (najviše godinu dana po zahtevu).");
    }
    if (kind === "members") {
      if (old?.id === "bootstrap-owner") throw new HrError(409, "Glavni vlasnički nalog se ne menja kroz aplikaciju.");
      if (all.some(r => r.kind === "members" && r.id !== input.id && r.email === input.email)) throw new HrError(409, "Ova email adresa već ima pristup.");
    }
    const saved = await putRecord(c, kind, input);
    if (salaryChangeInput) {
      const salaryChange: Data = { ...salaryChangeInput, employeeId: saved.id };
      const oldSalaryChange = salaryChange.id
        ? all.find(r => r.kind === "salaryChanges" && r.id === salaryChange.id)
        : undefined;
      const savedSalaryChange = await putRecord(c, "salaryChanges", salaryChange);
      await audit(c, req.hr.userId, oldSalaryChange ? "Izmena" : "Unos", "salaryChanges", savedSalaryChange.id, oldSalaryChange, savedSalaryChange);
    }
    if (transportChangeInput) {
      const transportChange: Data = { ...transportChangeInput, employeeId: saved.id };
      const oldTransportChange = transportChange.id
        ? all.find(r => r.kind === "transportChanges" && r.id === transportChange.id)
        : undefined;
      const savedTransportChange = await putRecord(c, "transportChanges", transportChange);
      await audit(c, req.hr.userId, oldTransportChange ? "Izmena" : "Unos", "transportChanges", savedTransportChange.id, oldTransportChange, savedTransportChange);
    }
    if (kind === "leaves") await applyLeave(c, saved, req.hr.userId, all, await settings(c));
    await audit(c, req.hr.userId, old ? "Izmena" : "Unos", kind, saved.id, old, saved);
    return saved;
  });
  res.json(redact([{ ...result, kind }], req.hr.role)[0]);
});

router.delete("/records/:kind/:id", async (req, res) => {
  const kind = String(req.params.kind), id = String(req.params.id);
    if (!["employees", "departments", "positions", "shiftTypes", "leaves", "adjustments", "payrollPayments", "employeeLoans", "offDayResolutions", "slavaOverrides", "members", "contracts", "documents", "alertAcknowledgements", "sheetSyncConfigs", "salaryChanges", "transportChanges"].includes(kind)) throw new HrError(400, "Nepoznata vrsta podatka.");
    if (["members", "adjustments", "payrollPayments", "employeeLoans", "offDayResolutions", "slavaOverrides", "shiftTypes", "contracts", "sheetSyncConfigs", "salaryChanges", "transportChanges"].includes(kind)) owner(req);
    if (kind === "documents" && req.hr.role === "viewer") throw new HrError(403, "Dokumentima zaposlenih pristupaju samo vlasnik i menadžer.");
    if (kind === "alertAcknowledgements" && req.hr.role === "viewer") throw new HrError(403, "Samo vlasnik i menadžer mogu potvrditi upozorenje.");
  await atomic(async c => {
    const all = await records(c), schedule = await entries(c);
    const old = all.find(r => r.kind === kind && r.id === id);
    if (!old) throw new HrError(404, "Podatak nije pronađen.");
    if (kind === "shiftTypes" && id === "shift-slava") throw new HrError(409, "Sistemski tip plaćene slave ne može da se obriše.");
      if (kind === "documents" || kind === "contracts") throw new HrError(409, "Dokumente i ugovore arhivirajte izmenom statusa; istorija se ne briše.");
    if (id === "bootstrap-owner") throw new HrError(409, "Glavni vlasnik se ne može obrisati.");
    const referenced = all.some(r => r.id !== id && (r.departmentId === id || r.positionId === id || r.employeeId === id)) ||
      schedule.some(s => s.employeeId === id || s.shiftTypeId === id);
    if (kind !== "leaves" && referenced) throw new HrError(409, "Podatak se koristi u evidenciji. Za zaposlenog koristite status Neaktivan.");
    if (kind === "leaves") await applyLeave(c, { ...old, status: "rejected" }, req.hr.userId, all, await settings(c));
    await c.query("DELETE FROM hr_records WHERE id=$1 AND kind=$2", [id, kind]);
    await audit(c, req.hr.userId, "Brisanje", kind, id, old, null);
  });
  res.json({ message: "Podatak je obrisan." });
});

router.put("/settings", async (req, res) => {
  owner(req);
  SaveSettingsBody.parse(req.body);
  const rules = ruleSchema.parse(req.body);
  await atomic(async c => {
    const before = await settings(c);
    await c.query("UPDATE hr_settings SET data=$1 WHERE id='main'", [rules]);
    await audit(c, req.hr.userId, "Podešavanja", "settings", "main", before, rules);
  });
  res.json(rules);
});
export default router;
