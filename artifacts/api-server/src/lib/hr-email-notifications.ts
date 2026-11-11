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

type EmailContent = { subject: string; body: string };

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

function attendanceEmailContent(event: AttendanceEmailEvent): EmailContent {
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
  return { subject, body };
}

export function buildAttendanceEmailRaw(event: AttendanceEmailEvent, recipient: string) {
  const { subject, body } = attendanceEmailContent(event);
  return buildRawMessage(recipient, subject, body);
}

function shiftRequestEmailContent(event: ShiftRequestEmailEvent): EmailContent {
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
  return { subject, body };
}

export function buildShiftRequestEmailRaw(event: ShiftRequestEmailEvent, recipient: string) {
  const { subject, body } = shiftRequestEmailContent(event);
  return buildRawMessage(recipient, subject, body);
}

let connectors: ReplitConnectors | undefined;

/**
 * Slanje jedne poruke.
 *  - RESEND_API_KEY i EMAIL_FROM podešeni: šalje se preko Resend servisa
 *    (koristi se van Replita).
 *  - u suprotnom: Replit veza sa Gmail-om (ponašanje kao do sada).
 */
async function sendOne(recipient: string, content: EmailContent) {
  // Proverava adresu i pravi poruku; baca GmailNotificationError za neispravnu adresu.
  const raw = buildRawMessage(recipient, content.subject, content.body);
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const from = process.env.EMAIL_FROM?.trim();
  if (apiKey && from) {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from,
        to: [safeLine(recipient)],
        subject: safeLine(content.subject),
        text: content.body,
      }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) throw new GmailNotificationError(response.status);
    return;
  }
  connectors ??= new ReplitConnectors();
  const response = await connectors.proxy("google-mail", "/gmail/v1/users/me/messages/send", {
    method: "POST",
    body: { raw: Buffer.from(raw, "utf8").toString("base64url") },
  });
  if (!response.ok) throw new GmailNotificationError(response.status);
}

async function sendToAll(rawRecipients: string[], content: EmailContent) {
  const recipients = [...new Set(rawRecipients.map(value => value.trim().toLowerCase()).filter(Boolean))];
  if (!recipients.length) return;
  const results = await Promise.allSettled(recipients.map(recipient => sendOne(recipient, content)));
  const failure = results.find(result => result.status === "rejected");
  if (failure?.status === "rejected") {
    const reason = failure.reason;
    throw reason instanceof GmailNotificationError
      ? reason
      : new GmailNotificationError();
  }
}

export async function sendAttendanceNotifications(event: AttendanceEmailEvent) {
  await sendToAll(event.recipients, attendanceEmailContent(event));
}

export async function sendShiftRequestNotifications(event: ShiftRequestEmailEvent) {
  await sendToAll(event.recipients, shiftRequestEmailContent(event));
}
