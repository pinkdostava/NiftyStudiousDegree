import { Router, type IRouter } from "express";
import { z } from "zod";
import { HrError, records } from "../lib/hr-store";
import { createPrivateUploadTarget, LocalUploadError, privateObjectFile, saveLocalUpload, usesLocalStorage } from "../lib/hr-object-storage";

const router: IRouter = Router();
const uploadInput = z.object({
  name: z.string().trim().min(1).max(240),
  size: z.number().int().min(1).max(25 * 1024 * 1024),
  contentType: z.enum([
    "application/pdf",
    "image/jpeg",
    "image/png",
    "application/msword",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ]),
});
const allowedExtensions: Record<string, string[]> = {
  "application/pdf": [".pdf"],
  "image/jpeg": [".jpg", ".jpeg"],
  "image/png": [".png"],
  "application/msword": [".doc"],
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": [".docx"],
};

router.post("/documents/upload-url", async (req, res) => {
  if (req.hr.role === "viewer") throw new HrError(403, "Dokumentima zaposlenih pristupaju samo vlasnik i menadžer.");
  const parsed = uploadInput.safeParse(req.body);
  if (!parsed.success) throw new HrError(400, "Dozvoljeni su PDF, JPG, PNG, DOC i DOCX dokumenti do 25 MB.");
  const extension = parsed.data.name.toLocaleLowerCase("sr-Latn").slice(parsed.data.name.lastIndexOf("."));
  if (!allowedExtensions[parsed.data.contentType].includes(extension)) throw new HrError(400, "Tip fajla i ekstenzija se ne poklapaju.");
  res.json(await createPrivateUploadTarget());
});

// Učitavanje na lokalni disk servera (kada je UPLOADS_DIR podešen, van Replita).
// Na Replitu se fajl šalje direktno u Object Storage, pa ova ruta ne postoji.
router.put("/documents/upload/:id", async (req, res) => {
  if (!usesLocalStorage()) throw new HrError(404, "Ova putanja nije dostupna.");
  if (req.hr.role === "viewer") throw new HrError(403, "Dokumentima zaposlenih pristupaju samo vlasnik i menadžer.");
  const contentType = uploadInput.shape.contentType.safeParse(String(req.headers["content-type"] ?? "").split(";")[0].trim());
  if (!contentType.success) throw new HrError(400, "Dozvoljeni su PDF, JPG, PNG, DOC i DOCX dokumenti do 25 MB.");
  try {
    await saveLocalUpload(String(req.params.id), contentType.data, req);
  } catch (error) {
    if (error instanceof LocalUploadError) throw new HrError(error.status, error.message);
    throw error;
  }
  res.setHeader("Cache-Control", "no-store, private");
  res.json({ ok: true });
});

router.get("/documents/:id/file", async (req, res) => {
  if (req.hr.role === "viewer") throw new HrError(403, "Dokumentima zaposlenih pristupaju samo vlasnik i menadžer.");
  const all = await records();
  const doc = all.find(r => r.kind === "documents" && r.id === req.params.id);
  if (!doc || doc.archived) throw new HrError(404, "Dokument nije pronađen ili je arhiviran.");
  const file = privateObjectFile(doc.objectPath);
  const [exists] = await file.exists();
  if (!exists) throw new HrError(404, "Datoteka više nije dostupna u privatnom skladištu.");
  const [metadata] = await file.getMetadata();
  const fileName = String(doc.name).replace(/[\r\n"]/g, "_");
  res.setHeader("Content-Type", String(metadata.contentType || doc.mimeType || "application/octet-stream"));
  res.setHeader("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`);
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  file.createReadStream().on("error", error => {
    if (!res.headersSent) res.status(500);
    res.end();
    req.log.error({ err: error }, "Private employee document stream failed");
  }).pipe(res);
});

router.get("/employees/:id/photo", async (req, res) => {
  if (req.hr.role === "viewer") throw new HrError(403, "Fotografijama zaposlenih pristupaju samo vlasnik i menadžer.");
  const all = await records();
  const employee = all.find(r => r.kind === "employees" && r.id === req.params.id);
  if (!employee?.profilePhotoObjectPath ||
    !["image/jpeg", "image/png"].includes(String(employee.profilePhotoMimeType))) {
    throw new HrError(404, "Fotografija zaposlenog nije pronađena.");
  }
  const file = privateObjectFile(employee.profilePhotoObjectPath);
  const [exists] = await file.exists();
  if (!exists) throw new HrError(404, "Fotografija više nije dostupna u privatnom skladištu.");
  const [metadata] = await file.getMetadata();
  if (String(metadata.contentType ?? "") !== employee.profilePhotoMimeType ||
    Number(metadata.size) !== Number(employee.profilePhotoSizeBytes)) {
    throw new HrError(404, "Fotografija nije dostupna zbog neispravnih metapodataka.");
  }
  res.setHeader("Content-Type", employee.profilePhotoMimeType);
  res.setHeader("Content-Disposition", "inline");
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  file.createReadStream().on("error", error => {
    if (!res.headersSent) res.status(500);
    res.end();
    req.log.error({ err: error }, "Private employee profile photo stream failed");
  }).pipe(res);
});

export default router;
