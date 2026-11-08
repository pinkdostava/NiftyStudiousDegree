import assert from "node:assert/strict";
import test from "node:test";
import { buildAttendanceEmailRaw, GmailNotificationError } from "../src/lib/hr-email-notifications";

test("attendance email includes only the event details and Serbian date format", () => {
  const raw = buildAttendanceEmailRaw({
    recipients: ["owner@example.com"],
    employeeName: "Đina Nikolić",
    action: "start",
    date: "2026-11-08",
    time: "08:15",
    departmentName: "Roštilj",
    shiftCode: "I",
    shiftName: "Prva smena",
    plannedStart: "08:00",
    plannedEnd: "16:00",
  }, "owner@example.com");
  const lines = raw.split("\r\n");
  const subject = lines.find(line => line.startsWith("Subject:"))?.split("?B?")[1]?.split("?=")[0];
  const body = Buffer.from(lines.at(-1) ?? "", "base64").toString("utf8");

  assert.equal(subject && Buffer.from(subject, "base64").toString("utf8"), "Dolazak: Đina Nikolić · 08.11.2026. 08:15");
  assert.match(body, /Zaposleni: Đina Nikolić/);
  assert.match(body, /Datum: 08\.11\.2026\./);
  assert.match(body, /Sektor: Roštilj/);
  assert.match(body, /Smena: I · Prva smena \(08:00–16:00\)/);
  assert.doesNotMatch(body, /plata|račun|PIN/i);
});

test("attendance email safely falls back for unplanned work and rejects invalid recipients", () => {
  const raw = buildAttendanceEmailRaw({
    recipients: ["owner@example.com"],
    employeeName: "Ratka",
    action: "end",
    date: "2026-11-09",
    time: "03:22",
  }, "owner@example.com");
  const body = Buffer.from(raw.split("\r\n").at(-1) ?? "", "base64").toString("utf8");

  assert.match(body, /Događaj: Odlazak/);
  assert.match(body, /Smena: Rad van rasporeda/);
  assert.throws(() => buildAttendanceEmailRaw({
    recipients: [],
    employeeName: "Ratka",
    action: "end",
    date: "2026-11-09",
    time: "03:22",
  }, "bad\r\nBcc: attacker@example.com"), GmailNotificationError);
});
