import { ReplitConnectors } from "@replit/connectors-sdk";

export type AttendanceEmailEvent = {
  recipients: string[];
  employeeName: string;
  action: "start" | "end";
  date: string;
  time: string;
  departmentName?: string;
  shiftName?: string;
  shiftCode?: string;
  plannedStart?: string;
  plannedEnd?: string;
};

export type ShiftRequestEmailEvent = {
  recipients: string[];
  employeeName: string;
  requestType: "shift" | "off_day" | "vacation";
  date: string;
  endDate: string | null;
  shiftName?: string | null;
  shiftCode?: string | null;
};

export class GmailNotificationError extends Error {
  constructor(public readonly status?: number) {
    super("Gmail notification failed");
    this.name = "GmailNotificationError";
  }
}

function safeLine(value: unknown) {
  return String(value ?? "").replace(/[\r\n\t\u0000-\u001f\u007f]+/g, " ").trim();
}

function displayDate(value: string) {
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  return dateMatch ? `${dateMatch[3]}.${dateMatch[2]}.${dateMatch[1]}.` : safeLine(value);
}

function buildRawMessage(recipient: string, subject: string, body: string) {
  const safeRecipient = safeLine(recipient);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(safeRecipient)) {
    throw new GmailNotificationError();
  }
  const encodedSubject = Buffer.from(safeLine(subject), "utf8").toString("base64");
  const encodedBody = Buffer.from(body, "utf8").toString("base64");
  return [
    `To: ${safeRecipient}`,
    `Subject: =?UTF-8?B?${encodedSubject}?=`,
    "MIME-Version: 1.0",
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    encodedBody,
  ].join("\r\n");
}

export function buildAttendanceEmailRaw(event: AttendanceEmailEvent, recipient: string) {
  const actionLabel = event.action === "start" ? "Dolazak" : "Odlazak";
  const employeeName = safeLine(event.employeeName) || "Zaposleni";
  const date = displayDate(event.date);
  const subject = `${actionLabel}: ${employeeName} · ${date} ${safeLine(event.time)}`;
  const shift = event.shiftName
    ? `${event.shiftCode ? `${safeLine(event.shiftCode)} · ` : ""}${safeLine(event.shiftName)}`
    : "Rad van rasporeda";
  const plannedTime = event.plannedStart || event.plannedEnd
    ? `${safeLine(event.plannedStart || "—")}–${safeLine(event.plannedEnd || "—")}`
    : "";
  const body = [
    `Zaposleni: ${employeeName}`,
    `Događaj: ${actionLabel}`,
    `Datum: ${date}`,
    `Vreme: ${safeLine(event.time)}`,
    `Sektor: ${safeLine(event.departmentName) || "—"}`,
    `Smena: ${shift}${plannedTime ? ` (${plannedTime})` : ""}`,
  ].join("\r\n");
  return buildRawMessage(recipient, subject, body);
}

export function buildShiftRequestEmailRaw(event: ShiftRequestEmailEvent, recipient: string) {
  const employeeName = safeLine(event.employeeName) || "Zaposleni";
  const typeLabel = event.requestType === "shift"
    ? "Željena smena"
    : event.requestType === "off_day" ? "Slobodan dan" : "Godišnji odmor";
  const date = displayDate(event.date);
  const endDate = event.endDate ? displayDate(event.endDate) : null;
  const period = endDate && endDate !== date ? `${date}–${endDate}` : date;
  const shift = event.requestType === "shift"
    ? `${event.shiftCode ? `${safeLine(event.shiftCode)} · ` : ""}${safeLine(event.shiftName) || "Smena"}`
    : null;
  const subject = `Nova želja za raspored: ${employeeName} · ${period}`;
  const body = [
    `Zaposleni: ${employeeName}`,
    `Vrsta želje: ${typeLabel}`,
    `Datum: ${period}`,
    ...(shift ? [`Željena smena: ${shift}`] : []),
    "Odgovor možete uneti u aplikaciji, u odeljku Želje za smene.",
  ].join("\r\n");
  return buildRawMessage(recipient, subject, body);
}

let connectors: ReplitConnectors | undefined;

export async function sendAttendanceNotifications(event: AttendanceEmailEvent) {
  const recipients = [...new Set(event.recipients.map(value => value.trim().toLowerCase()).filter(Boolean))];
  if (!recipients.length) return;
  connectors ??= new ReplitConnectors();

  const results = await Promise.allSettled(recipients.map(async recipient => {
    const raw = buildAttendanceEmailRaw(event, recipient);
    const response = await connectors!.proxy("google-mail", "/gmail/v1/users/me/messages/send", {
      method: "POST",
      body: { raw: Buffer.from(raw, "utf8").toString("base64url") },
    });
    if (!response.ok) throw new GmailNotificationError(response.status);
  }));

  const failure = results.find(result => result.status === "rejected");
  if (failure?.status === "rejected") {
    const reason = failure.reason;
    throw reason instanceof GmailNotificationError
      ? reason
      : new GmailNotificationError();
  }
}

export async function sendShiftRequestNotifications(event: ShiftRequestEmailEvent) {
  const recipients = [...new Set(event.recipients.map(value => value.trim().toLowerCase()).filter(Boolean))];
  if (!recipients.length) return;
  connectors ??= new ReplitConnectors();

  const results = await Promise.allSettled(recipients.map(async recipient => {
    const raw = buildShiftRequestEmailRaw(event, recipient);
    const response = await connectors!.proxy("google-mail", "/gmail/v1/users/me/messages/send", {
      method: "POST",
      body: { raw: Buffer.from(raw, "utf8").toString("base64url") },
    });
    if (!response.ok) throw new GmailNotificationError(response.status);
  }));

  const failure = results.find(result => result.status === "rejected");
  if (failure?.status === "rejected") {
    const reason = failure.reason;
    throw reason instanceof GmailNotificationError
      ? reason
      : new GmailNotificationError();
  }
}
