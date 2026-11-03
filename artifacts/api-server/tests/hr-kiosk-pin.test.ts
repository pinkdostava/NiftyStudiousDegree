import assert from "node:assert/strict";
import test from "node:test";
import { createAttendancePinCredential, matchesAttendancePin } from "../src/lib/hr-kiosk-pin";

test("attendance PINs are salted, one-way credentials", async () => {
  const first = await createAttendancePinCredential("123456");
  const second = await createAttendancePinCredential("123456");

  assert.notEqual(first.attendancePinSalt, second.attendancePinSalt);
  assert.notEqual(first.attendancePinHash, "123456");
  assert.notEqual(first.attendancePinHash, second.attendancePinHash);
  assert.equal(await matchesAttendancePin(first, "123456"), true);
  assert.equal(await matchesAttendancePin(first, "123455"), false);
  assert.equal(await matchesAttendancePin({}, "123456"), false);
});
