import { clerkClient, getAuth } from "@clerk/express";
import type { Request, Response, NextFunction } from "express";
import { records, HrError } from "../lib/hr-store";

export type HrRole = "owner" | "manager" | "viewer" | "kiosk";
declare global {
  namespace Express { interface Request { hr: { userId: string; role: HrRole }; } }
}
const verifiedCache = new Map<string, { until: number; emails: string[] }>();
export async function hrAuth(req: Request, res: Response, next: NextFunction) {
  const userId = getAuth(req).userId;
  if (!userId) { res.status(401).json({ error: "Prijavite se da biste pristupili podacima." }); return; }
  let cached = verifiedCache.get(userId);
  if (!cached || cached.until < Date.now()) {
    const user = await clerkClient.users.getUser(userId);
    cached = { until: Date.now() + 30000, emails: user.emailAddresses.filter(e => e.verification?.status === "verified").map(e => e.emailAddress.toLowerCase()) };
    if (verifiedCache.size > 500) verifiedCache.clear();
    verifiedCache.set(userId, cached);
  }
  const members = await records(undefined, "members");
  const member = members.find(m => cached!.emails.includes(m.email));
  if (!member) { res.status(403).json({ error: "Nemate odobren pristup. Vlasnik mora dodati vašu potvrđenu email adresu." }); return; }
  req.hr = { userId, role: member.role };
  res.setHeader("Cache-Control", "no-store, private");
  res.setHeader("Pragma", "no-cache");
  if (!["GET", "HEAD", "OPTIONS"].includes(req.method)) {
    // Same-origin mutations only. Clerk browser sessions are cookie-based.
    const site = req.get("sec-fetch-site");
    const origin = req.get("origin");
    const host = req.get("x-forwarded-host")?.split(",")[0].trim() || req.get("host");
    if (site === "cross-site" || origin && new URL(origin).host !== host) {
      res.status(403).json({ error: "Zahtev mora poticati iz aplikacije." }); return;
    }
    if (req.hr.role === "viewer") { res.status(403).json({ error: "Imate pravo samo na pregled." }); return; }
  }
  next();
}
export function owner(req: Request) {
  if (req.hr.role !== "owner") throw new HrError(403, "Ova radnja je dostupna samo vlasniku.");
}
