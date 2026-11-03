import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import type { Data } from "./hr-store";

const PIN_BYTES = 64;

function derivePin(pin: string, salt: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(pin, salt, PIN_BYTES, (error, key) => error ? reject(error) : resolve(key as Buffer));
  });
}

export async function createAttendancePinCredential(pin: string) {
  const salt = randomBytes(16).toString("base64url");
  return { attendancePinSalt: salt, attendancePinHash: (await derivePin(pin, salt)).toString("hex") };
}

export async function matchesAttendancePin(employee: Data, pin: string): Promise<boolean> {
  if (!employee.attendancePinHash || !employee.attendancePinSalt) return false;
  const expected = Buffer.from(employee.attendancePinHash, "hex");
  if (expected.length !== PIN_BYTES) return false;
  const candidate = await derivePin(pin, employee.attendancePinSalt);
  return timingSafeEqual(expected, candidate);
}

export async function findAttendancePinMatches(employees: Data[], pin: string): Promise<Data[]> {
  const candidates = employees.filter(employee => employee.attendancePinHash && employee.attendancePinSalt);
  const matches: Data[] = [];
  let nextIndex = 0;
  const worker = async () => {
    while (true) {
      const index = nextIndex++;
      if (index >= candidates.length) return;
      const employee = candidates[index];
      if (await matchesAttendancePin(employee, pin)) matches.push(employee);
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, candidates.length) }, () => worker()));
  return matches;
}
