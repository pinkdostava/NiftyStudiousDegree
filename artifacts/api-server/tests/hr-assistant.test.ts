import assert from "node:assert/strict";
import test from "node:test";
import {
  appHelpAnswer,
  assistantSystemPrompt,
  assistantTools,
  isLegalOrTaxQuestion,
  isManagerMoneyQuestion,
  legalOrTaxRefusal,
  managerMoneyRefusal,
} from "../src/lib/hr-assistant";

test("manager assistant has no payroll tool and never receives salary permission", () => {
  const names = assistantTools("manager").map(tool => tool.name);
  assert.ok(names.includes("get_schedule"));
  assert.ok(names.includes("get_analytics"));
  assert.ok(!names.includes("get_payroll_estimate"));
  assert.match(assistantSystemPrompt("manager", "2026-11-10"), /samo vlasnik/i);
});

test("owner gets a separate, explicitly estimate-only payroll tool", () => {
  const payroll = assistantTools("owner").find(tool => tool.name === "get_payroll_estimate");
  assert.ok(payroll);
  assert.match(payroll.description, /internu procenu/i);
  assert.match(assistantSystemPrompt("owner", "2026-11-10"), /zvanični obračun/i);
});

test("manager money screening avoids blocking ordinary hours questions", () => {
  assert.equal(isManagerMoneyQuestion("Koliko ima prekovremenih sati?"), false);
  assert.equal(isManagerMoneyQuestion("Kolika je plata za ovaj mesec?"), true);
  assert.equal(isManagerMoneyQuestion("Koliko je isplaćeno preko računa?"), true);
  assert.match(managerMoneyRefusal(), /samo vlasnik/i);
});

test("legal and tax advice is declined deterministically", () => {
  assert.equal(isLegalOrTaxQuestion("Koji je zakonski minimum za noćni rad?"), true);
  assert.equal(isLegalOrTaxQuestion("Koliko je noćnih sati u rasporedu?"), false);
  assert.match(legalOrTaxRefusal(), /pravne ili poreske savete/i);
});

test("app help stays within read-only Restoran HR navigation", () => {
  assert.match(appHelpAnswer("Kako da izmenim raspored?"), /Raspored/);
  assert.match(appHelpAnswer("Kako da promenim platu?"), /Plate/);
  assert.match(appHelpAnswer("nepoznata tema"), /ne menja/);
});
