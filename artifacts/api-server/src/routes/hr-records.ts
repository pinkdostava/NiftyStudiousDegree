import { Router, type IRouter } from "express";
import { GetWorkspaceResponse, SaveRecordBody, SaveRecordParams, SaveSettingsBody } from "@workspace/api-zod";
import { pool } from "@workspace/db";
import { atomic, records, entries, settings, putRecord, audit, unseal, HrError, type Data } from "../lib/hr-store";
import { validateRecord, ruleSchema } from "../lib/hr-validation";
import { duration } from "../lib/hr-hours";
import { applyLeave } from "../lib/hr-schedule";
import { privateObjectMatches } from "../lib/hr-object-storage";
import { owner } from "../middlewares/hr-auth";

const router: IRouter = Router();
function workspaceDefaults(record: Data): Data {
  const base: Data = { id: record.id, kind: record.kind, version: record.version };
  if (record.kind === "employees") Object.assign(base, {
    phone: "", email: "", positionId: "", leftAt: "", weeklyHours: 0,
    payMode: Number(record.salary ?? 0) > 0 ? "fixed_monthly" : "hourly",
    contractType: "other", salary: 0, hourlyRate: 0, annualLeaveDays: null,
    note: "", demo: false,
  });
  if (record.kind === "contracts") Object.assign(base, {
    customTypeName: "", contractDurationMonths: 0, cooperativeName: "",
    cooperativeContact: "", cooperativeNumber: "", nightPremiumIncludedInBase: false,
    documentId: "", note: "", weeklyHours: 0,
  });
  if (record.kind === "documents") Object.assign(base, { archived: false, expiresAt: "", notes: "" });
  const normalized = { ...base, ...record };
  if (record.kind === "employees") {
    normalized.phone = record.phone ?? "";
    normalized.email = record.email ?? "";
    normalized.leftAt = record.leftAt ?? "";
    normalized.hiredAt = record.hiredAt ?? "";
    normalized.status = ["active", "inactive"].includes(record.status) ? record.status : "active";
    normalized.monthlyHours = Number.isFinite(Number(record.monthlyHours)) ? Number(record.monthlyHours) : 0;
    normalized.salary = Number.isFinite(Number(record.salary)) ? Number(record.salary) : 0;
    normalized.hourlyRate = Number.isFinite(Number(record.hourlyRate)) ? Number(record.hourlyRate) : 0;
    normalized.weeklyHours = Number.isFinite(Number(record.weeklyHours)) ? Number(record.weeklyHours) : 0;
    normalized.annualLeaveDays = record.annualLeaveDays == null ? null : Number(record.annualLeaveDays);
    normalized.roleAssignments = Array.isArray(record.roleAssignments) && record.roleAssignments.length
      ? record.roleAssignments
      : [{ id: `legacy:${record.departmentId}:${record.positionId ?? ""}`, departmentId: record.departmentId,
          positionId: record.positionId ?? "", payMode: record.payMode ?? (Number(record.salary) > 0 ? "fixed_monthly" : "hourly"),
          salary: Number(record.salary ?? 0), hourlyRate: Number(record.hourlyRate ?? 0) }];
    normalized.demo = record.demo === true;
  }
  return normalized;
}
export function redact(all: Data[], role: string): Data[] {
  return all.map(r => {
    const out = workspaceDefaults(r);
    delete out.objectPath;
    if (role !== "owner") {
      delete out.salary; delete out.hourlyRate;
      delete out.agreedAmount;
      if (r.kind === "employees" && Array.isArray(out.roleAssignments)) {
        out.roleAssignments = out.roleAssignments.map((assignment: Data) => ({
          ...assignment, salary: 0, hourlyRate: 0,
        }));
      }
      if (r.kind === "positions") out.hourlyRate = 0;
    }
    return out;
  }).filter(r => role === "owner" || !["members", "adjustments", "contracts"].includes(r.kind))
    .filter(r => role !== "viewer" || !["documents", "alertAcknowledgements"].includes(r.kind))
    .filter(r => role === "owner" || r.kind !== "sheetSyncConfigs")
    .filter(r => role === "owner" || r.kind !== "alertAcknowledgements" || r.entityType !== "contract");
}
router.get("/workspace", async (req, res) => {
  const all = redact(await records(), req.hr.role);
  const a = await pool.query("SELECT * FROM hr_audit ORDER BY created_at DESC LIMIT 500");
  const payload: Data = {
    role: req.hr.role, settings: await settings(),
    audit: a.rows.map(r => {
      const snapshot = unseal(r.payload);
      const before = snapshot.before ?? {}, after = snapshot.after ?? {};
      const fields = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(k =>
        !["kind", "version", "id", "salary", "hourlyRate", "amount"].includes(k) && JSON.stringify(before[k]) !== JSON.stringify(after[k]));
      return { id: r.id, actor: r.actor, entity: r.entity, entityId: r.entity_id, action: r.action,
        createdAt: r.created_at.toISOString(), detail: fields.length ? `Promenjena polja: ${fields.join(", ")}` : "Promena je zabeležena." };
    }),
  };
  for (const kind of ["employees", "departments", "positions", "shiftTypes", "leaves", "adjustments", "members", "contracts", "documents", "alertAcknowledgements", "sheetSyncConfigs"]) payload[kind] = all.filter(r => r.kind === kind);
  const parsed = GetWorkspaceResponse.safeParse(payload);
  if (!parsed.success) {
    req.log.error({ issues: parsed.error.issues.map(issue => ({ path: issue.path.join("."), message: issue.message })) }, "HR workspace response validation failed");
    throw new HrError(500, "Podaci HR prostora nisu usklađeni. Osvežite stranicu; greška je zabeležena za proveru.");
  }
  res.json(parsed.data);
});

router.post("/records/:kind", async (req, res) => {
  const { kind } = SaveRecordParams.parse(req.params);
  SaveRecordBody.parse(req.body);
  if (["members", "adjustments", "shiftTypes", "contracts", "sheetSyncConfigs"].includes(kind)) owner(req);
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
  const result = await atomic(async c => {
    const all = await records(c);
    const old = input.id ? all.find(r => r.kind === kind && r.id === input.id) : undefined;
    if (input.id && !old) throw new HrError(404, "Podatak nije pronađen.");
    if (old) input.demo = old.demo ?? false;
    if (kind === "employees") {
      const assignments = input.roleAssignments ?? old?.roleAssignments ?? [];
      if (!assignments.length) throw new HrError(400, "Zaposlenom dodelite bar jedan sektor i poziciju.");
      const previousAssignments: Data[] = Array.isArray(old?.roleAssignments) && old.roleAssignments.length
        ? old.roleAssignments
        : old ? [{ id: `legacy:${old.departmentId}:${old.positionId ?? ""}`, departmentId: old.departmentId,
            positionId: old.positionId ?? "", payMode: old.payMode, salary: old.salary ?? 0, hourlyRate: old.hourlyRate ?? 0 }] : [];
      const ids = new Set<string>(), roleKeys = new Set<string>();
      for (const assignment of assignments) {
        if (ids.has(assignment.id)) throw new HrError(400, "Radni angažmani moraju imati različite oznake.");
        ids.add(assignment.id);
        if (!all.some(r => r.kind === "departments" && r.id === assignment.departmentId)) throw new HrError(400, "Izaberite postojeći sektor za svaki angažman.");
        if (assignment.positionId && !all.some(r => r.kind === "positions" && r.id === assignment.positionId && r.departmentId === assignment.departmentId)) throw new HrError(400, "Pozicija ne pripada izabranom sektoru.");
        const key = `${assignment.departmentId}|${assignment.positionId}`;
        if (roleKeys.has(key)) throw new HrError(400, "Ista pozicija u sektoru ne može biti dodata dva puta.");
        roleKeys.add(key);
      }
      if (req.hr.role !== "owner") {
        const oldAssignments = new Map(previousAssignments.map((r: Data) => [r.id, r]));
        input.roleAssignments = assignments.map((assignment: Data) => {
          const prior = oldAssignments.get(assignment.id);
          return { id: assignment.id, departmentId: assignment.departmentId, positionId: assignment.positionId,
            payMode: prior?.payMode ?? "hourly", salary: prior?.salary ?? 0, hourlyRate: prior?.hourlyRate ?? 0 };
        });
      } else {
        input.roleAssignments = assignments.map((assignment: Data) => ({
          ...assignment, payMode: assignment.payMode ?? "hourly",
          salary: assignment.salary ?? 0, hourlyRate: assignment.hourlyRate ?? 0,
        }));
      }
      if (old) {
        const schedule = await entries(c);
        const usedRole = previousAssignments.find((prior: Data) => {
          const next = input.roleAssignments.find((assignment: Data) => assignment.id === prior.id);
          const identityChanged = !next || next.departmentId !== prior.departmentId || next.positionId !== prior.positionId;
          return identityChanged && schedule.some(s => s.employeeId === old.id &&
            (s.roleAssignmentId === prior.id || (!s.roleAssignmentId && prior.id.startsWith("legacy:") &&
              (s.departmentId ?? old.departmentId) === prior.departmentId)));
        });
        if (usedRole) throw new HrError(409, "Ova pozicija se koristi u ranijem rasporedu. Ne uklanjajte je niti menjajte sektor/poziciju; možete promeniti njenu platu ili dodati novu poziciju.");
      }
      input.departmentId = input.roleAssignments[0].departmentId;
      input.positionId = input.roleAssignments[0].positionId;
      if (all.some(r => r.kind === kind && r.id !== input.id && r.nickname.toLocaleLowerCase("sr-Latn") === input.nickname.toLocaleLowerCase("sr-Latn"))) throw new HrError(409, "Nadimak je već u upotrebi.");
      if (input.leftAt && input.leftAt < input.hiredAt) throw new HrError(400, "Datum odlaska ne može biti pre datuma zaposlenja.");
      if (req.hr.role !== "owner") {
        if (["salary", "hourlyRate", "payMode", "weeklyHours", "contractType"].some(k => Object.hasOwn(req.body, k))) throw new HrError(403, "Ugovorne i platne podatke menja samo vlasnik.");
        input.salary = old?.salary ?? 0; input.hourlyRate = old?.hourlyRate ?? 0;
        input.payMode = old?.payMode ?? (input.salary > 0 ? "fixed_monthly" : "hourly");
        input.weeklyHours = old?.weeklyHours ?? 0;
        input.contractType = old?.contractType;
      } else {
        input.salary ??= old?.salary ?? 0; input.hourlyRate ??= old?.hourlyRate ?? 0;
        input.payMode ??= old?.payMode ?? (input.salary > 0 ? "fixed_monthly" : "hourly");
        input.weeklyHours ??= old?.weeklyHours ?? 0;
        input.contractType ??= old?.contractType;
      }
      input.demo ??= false;
      if (old && (input.hiredAt !== old.hiredAt || input.leftAt !== old.leftAt)) {
        const schedule = await entries(c);
        if (schedule.some(s => s.employeeId === input.id && (s.date < input.hiredAt || input.leftAt && s.date > input.leftAt))) throw new HrError(409, "Postoje smene van novog perioda zaposlenja; prvo ispravite raspored.");
      }
    }
    if (kind === "departments" && all.some(r => r.kind === kind && r.id !== input.id && r.name.toLowerCase() === input.name.toLowerCase())) throw new HrError(409, "Sektor sa ovim nazivom već postoji.");
    if (kind === "positions") {
      if (!all.some(r => r.kind === "departments" && r.id === input.departmentId)) throw new HrError(400, "Sektor ne postoji.");
      if (req.hr.role !== "owner") input.hourlyRate = old?.hourlyRate ?? 0;
      if (old && old.departmentId !== input.departmentId && all.some(r => r.kind === "employees" &&
        (r.positionId === old.id || r.roleAssignments?.some((assignment: Data) => assignment.positionId === old.id)))) {
        throw new HrError(409, "Pozicija je dodeljena zaposlenima; ne može se prebaciti u drugi sektor.");
      }
    }
    if (kind === "shiftTypes") {
      if (all.some(r => r.kind === kind && r.id !== input.id && r.code.toUpperCase() === input.code.toUpperCase())) throw new HrError(409, "Šifra smene već postoji.");
      if (input.category === "work" && (input.start === input.end || input.breakMinutes >= duration(input.start, input.end))) throw new HrError(400, "Neispravno trajanje ili pauza smene.");
      if (old && old.category !== input.category && (await entries(c)).some(s => s.shiftTypeId === old.id)) throw new HrError(409, "Kategorija korišćene smene se ne menja; napravite novu šifru.");
    }
    if (kind === "leaves" || kind === "adjustments" || kind === "contracts" || kind === "documents" || kind === "alertAcknowledgements") {
      if (!all.some(r => r.kind === "employees" && r.id === input.employeeId)) throw new HrError(400, "Zaposleni ne postoji.");
    }
    if (kind === "contracts" || kind === "documents") {
      if (!all.some(r => r.kind === "employees" && r.id === input.employeeId)) throw new HrError(400, "Zaposleni ne postoji.");
    }
    if (kind === "contracts") {
      if (input.documentId && !all.some(r => r.kind === "documents" && r.id === input.documentId && r.employeeId === input.employeeId)) {
        throw new HrError(400, "Dokument ugovora ne pripada izabranom zaposlenom.");
      }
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
    if (kind === "leaves") await applyLeave(c, saved, req.hr.userId, all, await settings(c));
    await audit(c, req.hr.userId, old ? "Izmena" : "Unos", kind, saved.id, old, saved);
    return saved;
  });
  res.json(redact([{ ...result, kind }], req.hr.role)[0]);
});

router.delete("/records/:kind/:id", async (req, res) => {
  const kind = String(req.params.kind), id = String(req.params.id);
    if (!["employees", "departments", "positions", "shiftTypes", "leaves", "adjustments", "members", "contracts", "documents", "alertAcknowledgements", "sheetSyncConfigs"].includes(kind)) throw new HrError(400, "Nepoznata vrsta podatka.");
    if (["members", "adjustments", "shiftTypes", "contracts", "sheetSyncConfigs"].includes(kind)) owner(req);
    if (kind === "documents" && req.hr.role === "viewer") throw new HrError(403, "Dokumentima zaposlenih pristupaju samo vlasnik i menadžer.");
    if (kind === "alertAcknowledgements" && req.hr.role === "viewer") throw new HrError(403, "Samo vlasnik i menadžer mogu potvrditi upozorenje.");
  await atomic(async c => {
    const all = await records(c), schedule = await entries(c);
    const old = all.find(r => r.kind === kind && r.id === id);
    if (!old) throw new HrError(404, "Podatak nije pronađen.");
      if (kind === "documents" || kind === "contracts") throw new HrError(409, "Dokumente i ugovore arhivirajte izmenom statusa; istorija se ne briše.");
    if (id === "bootstrap-owner") throw new HrError(409, "Glavni vlasnik se ne može obrisati.");
    const referenced = all.some(r => r.id !== id && (r.departmentId === id || r.positionId === id || r.employeeId === id ||
      r.roleAssignments?.some((assignment: Data) => assignment.departmentId === id || assignment.positionId === id))) ||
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
