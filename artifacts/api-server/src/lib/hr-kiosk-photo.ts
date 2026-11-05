import { createHmac, timingSafeEqual } from "node:crypto";

export const KIOSK_PHOTO_TOKEN_LIFETIME_SECONDS = 5 * 60;

export function createKioskPhotoToken(employeeId: string, secret: string, nowMs = Date.now()) {
  const expires = Math.floor(nowMs / 1000) + KIOSK_PHOTO_TOKEN_LIFETIME_SECONDS;
  const signature = createHmac("sha256", secret).update(`${employeeId}:${expires}`).digest("hex");
  return `${expires}.${signature}`;
}

export function verifyKioskPhotoToken(employeeId: string, token: string, secret: string, nowMs = Date.now()) {
  const match = /^(\d{10})\.([a-f0-9]{64})$/.exec(token);
  const expires = Number(match?.[1]);
  const signature = match?.[2];
  const now = Math.floor(nowMs / 1000);
  if (!match || !signature || !Number.isSafeInteger(expires) ||
    expires <= now || expires > now + KIOSK_PHOTO_TOKEN_LIFETIME_SECONDS) return false;
  const expected = createHmac("sha256", secret).update(`${employeeId}:${expires}`).digest();
  const candidate = Buffer.from(signature, "hex");
  return candidate.length === expected.length && timingSafeEqual(candidate, expected);
}
