import assert from "node:assert/strict";
import test from "node:test";
import { createKioskPhotoToken, KIOSK_PHOTO_TOKEN_LIFETIME_SECONDS, verifyKioskPhotoToken } from "../src/lib/hr-kiosk-photo";

const employeeId = "employee-123";
const secret = "test-only-secret";
const now = Date.UTC(2026, 10, 5, 12, 0, 0);

test("kiosk photo token is valid only for its employee and short lifetime", () => {
  const token = createKioskPhotoToken(employeeId, secret, now);

  assert.equal(verifyKioskPhotoToken(employeeId, token, secret, now), true);
  assert.equal(verifyKioskPhotoToken("another-employee", token, secret, now), false);
  assert.equal(verifyKioskPhotoToken(employeeId, token, "different-secret", now), false);
  assert.equal(verifyKioskPhotoToken(employeeId, token, secret, now + (KIOSK_PHOTO_TOKEN_LIFETIME_SECONDS + 1) * 1000), false);
  assert.equal(verifyKioskPhotoToken(employeeId, "not-a-token", secret, now), false);
});
