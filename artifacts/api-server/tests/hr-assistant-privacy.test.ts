import assert from "node:assert/strict";
import test from "node:test";
import { anonymizeEmployeeNames, restoreEmployeeAliases } from "../src/lib/hr-assistant-privacy.ts";

test("AI prompt removes employee names and nicknames, matching full names first", () => {
  const replacements = [
    { name: "Ratka Kovačević", alias: "ZAPOSLENI_001" },
    { name: "Ratka", alias: "ZAPOSLENI_001" },
  ];
  const safe = anonymizeEmployeeNames(
    "Uporedi Ratku Kovačevića i Ratku. Ne menjaj naziv sektora.",
    replacements,
  );

  assert.equal(safe, "Uporedi ZAPOSLENI_001 i ZAPOSLENI_001. Ne menjaj naziv sektora.");
});

test("AI answer aliases are restored only in the private server response", () => {
  const answer = restoreEmployeeAliases(
    "ZAPOSLENI_001 ima 12 noćnih sati; ZAPOSLENI_002 ima 8.",
    new Map([
      ["ZAPOSLENI_001", "Ratka Kovačević"],
      ["ZAPOSLENI_002", "Maja Đokić"],
    ]),
  );

  assert.equal(answer, "Ratka Kovačević ima 12 noćnih sati; Maja Đokić ima 8.");
});

test("anonymization respects name boundaries and does not alter unrelated words", () => {
  const safe = anonymizeEmployeeNames(
    "Zaposleni Ratka radi; RatkaKovačević je druga reč.",
    [{ name: "Ratka", alias: "ZAPOSLENI_001" }],
  );

  assert.equal(safe, "Zaposleni ZAPOSLENI_001 radi; RatkaKovačević je druga reč.");
});
