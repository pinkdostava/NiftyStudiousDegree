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

export class GmailNotificationError extends Error {
  constructor(public readonly status?: number) {
    super("Gmail attendance notification failed");
    this.name = "GmailNotificationError";
  }
}

function safeLine(value: unknown) {
  return String(value ?? "").replace(/[\r\n\t\u0000-\u001f\u007f]+/g, " ").trim();
}

export function buildAttendanceEmailRaw(event: AttendanceEmailEvent, recipient: string) {
  const safeRecipient = safeLine(recipient);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(safeRecipient)) {
    throw new GmailNotificationError();
  }

  const actionLabel = event.action === "start" ? "Dolazak" : "Odlazak";
  const employeeName = safeLine(event.employeeName) || "Zaposleni";
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(event.date);
  const displayDate = dateMatch ? `${dateMatch[3]}.${dateMatch[2]}.${dateMatch[1]}.` : safeLine(event.date);
  const subject = `${actionLabel}: ${employeeName} · ${displayDate} ${safeLine(event.time)}`;
  const shift = event.shiftName
    ? `${event.shiftCode ? `${safeLine(event.shiftCode)} · ` : ""}${safeLine(event.shiftName)}`
    : "Rad van rasporeda";
  const plannedTime = event.plannedStart || event.plannedEnd
    ? `${safeLine(event.plannedStart || "—")}–${safeLine(event.plannedEnd || "—")}`
    : "";
  const body = [
    `Zaposleni: ${employeeName}`,
    `Događaj: ${actionLabel}`,
    `Datum: ${displayDate}`,
    `Vreme: ${safeLine(event.time)}`,
    `Sektor: ${safeLine(event.departmentName) || "—"}`,
    `Smena: ${shift}${plannedTime ? ` (${plannedTime})` : ""}`,
  ].join("\r\n");
  const encodedSubject = Buffer.from(subject, "utf8").toString("base64");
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
