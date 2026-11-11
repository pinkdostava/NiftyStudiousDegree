import { randomUUID } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { access, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Transform, type Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { Storage, type File } from "@google-cloud/storage";

/**
 * Privatno skladište dokumenata i fotografija zaposlenih.
 *
 * Dva načina rada:
 *  - UPLOADS_DIR podešen: fajlovi se čuvaju na lokalnom (trajnom) disku
 *    servera, a učitavanje ide kroz zaštićeni API. Koristi se van Replita.
 *  - UPLOADS_DIR nije podešen: Replit Object Storage (ponašanje kao do sada).
 */

const MAX_BYTES = 25 * 1024 * 1024;
const ID_PATTERN = /^[a-f0-9-]{36}$/i;
const OBJECT_PATH_PATTERN = /^\/objects\/uploads\/[a-f0-9-]{36}$/i;

export interface PrivateFile {
  exists(): Promise<[boolean]>;
  getMetadata(): Promise<[{ contentType?: unknown; size?: unknown }]>;
  createReadStream(): Readable;
}

export class LocalUploadError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
    this.name = "LocalUploadError";
  }
}

function localDir() {
  const dir = process.env.UPLOADS_DIR?.trim().replace(/\/+$/, "");
  return dir || null;
}

export function usesLocalStorage() {
  return localDir() !== null;
}

// ---------------------------------------------------------------------------
// Lokalni disk
// ---------------------------------------------------------------------------

async function createLocalUploadTarget(dir: string) {
  const id = randomUUID();
  await mkdir(dir, { recursive: true, mode: 0o700 });
  // Rezervacija: PUT je dozvoljen samo za ID koji je server upravo izdao.
  await writeFile(join(dir, `${id}.pending`), String(Date.now()), { mode: 0o600 });
  return { uploadURL: `/api/hr/documents/upload/${id}`, objectPath: `/objects/uploads/${id}` };
}

export async function saveLocalUpload(id: string, contentType: string, body: Readable) {
  const dir = localDir();
  if (!dir) throw new LocalUploadError(404, "Lokalno skladište nije uključeno.");
  if (!ID_PATTERN.test(id)) throw new LocalUploadError(400, "Neispravna oznaka dokumenta.");
  const base = join(dir, id);
  try {
    await access(`${base}.pending`);
  } catch {
    throw new LocalUploadError(404, "Učitavanje nije najavljeno ili je već završeno.");
  }

  let size = 0;
  const limiter = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      size += chunk.length;
      if (size > MAX_BYTES) callback(new LocalUploadError(413, "Dokument mora biti manji od 25 MB."));
      else callback(null, chunk);
    },
  });
  try {
    await pipeline(body, limiter, createWriteStream(`${base}.part`, { mode: 0o600 }));
  } catch (error) {
    await rm(`${base}.part`, { force: true });
    throw error;
  }
  if (size === 0) {
    await rm(`${base}.part`, { force: true });
    throw new LocalUploadError(400, "Dokument je prazan.");
  }
  await writeFile(`${base}.json`, JSON.stringify({ contentType, size }), { mode: 0o600 });
  await rename(`${base}.part`, base);
  await rm(`${base}.pending`, { force: true });
}

function localFile(dir: string, id: string): PrivateFile {
  const base = join(dir, id);
  return {
    async exists() {
      try {
        await access(base);
        await access(`${base}.json`);
        return [true];
      } catch {
        return [false];
      }
    },
    async getMetadata() {
      const meta = JSON.parse(await readFile(`${base}.json`, "utf8")) as { contentType?: unknown; size?: unknown };
      return [{ contentType: meta.contentType, size: meta.size }];
    },
    createReadStream() {
      return createReadStream(base);
    },
  };
}

// ---------------------------------------------------------------------------
// Replit Object Storage
// ---------------------------------------------------------------------------

const SIDECAR = "http://127.0.0.1:1106";
let storage: Storage | undefined;

function replitStorage() {
  storage ??= new Storage({
    credentials: {
      audience: "replit",
      subject_token_type: "access_token",
      token_url: `${SIDECAR}/token`,
      type: "external_account",
      credential_source: {
        url: `${SIDECAR}/credential`,
        format: { type: "json", subject_token_field_name: "access_token" },
      },
      universe_domain: "googleapis.com",
    },
    projectId: "",
  });
  return storage;
}

function privateDir() {
  const dir = process.env.PRIVATE_OBJECT_DIR?.replace(/\/+$/, "");
  if (!dir) throw new Error("PRIVATE_OBJECT_DIR nije podešen.");
  return dir;
}

function parsePath(path: string) {
  const parts = path.replace(/^\/+/, "").split("/");
  if (parts.length < 2 || !parts[0] || !parts.slice(1).join("/")) throw new Error("Neispravna putanja objekta.");
  return { bucket: parts[0], object: parts.slice(1).join("/") };
}

async function sign(bucket: string, object: string, method: "PUT") {
  const response = await fetch(`${SIDECAR}/object-storage/signed-object-url`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      bucket_name: bucket,
      object_name: object,
      method,
      expires_at: new Date(Date.now() + 15 * 60_000).toISOString(),
    }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`Potpisivanje privatnog upload URL-a nije uspelo (${response.status}).`);
  const body = await response.json() as { signed_url?: string };
  if (!body.signed_url) throw new Error("Skladište nije vratilo upload URL.");
  return body.signed_url;
}

function replitFile(file: File): PrivateFile {
  return {
    async exists() {
      const [exists] = await file.exists();
      return [exists];
    },
    async getMetadata() {
      const [metadata] = await file.getMetadata();
      return [{ contentType: metadata.contentType, size: metadata.size }];
    },
    createReadStream() {
      return file.createReadStream();
    },
  };
}

// ---------------------------------------------------------------------------
// Zajednički interfejs
// ---------------------------------------------------------------------------

export async function createPrivateUploadTarget() {
  const dir = localDir();
  if (dir) return createLocalUploadTarget(dir);
  const id = randomUUID();
  const object = `${privateDir()}/uploads/${id}`;
  const { bucket, object: objectName } = parsePath(object);
  return { uploadURL: await sign(bucket, objectName, "PUT"), objectPath: `/objects/uploads/${id}` };
}

export function privateObjectFile(objectPath: string): PrivateFile {
  if (!OBJECT_PATH_PATTERN.test(objectPath)) throw new Error("Neispravna putanja privatnog dokumenta.");
  const dir = localDir();
  if (dir) return localFile(dir, objectPath.slice("/objects/uploads/".length));
  const fullPath = `${privateDir()}/${objectPath.slice("/objects/".length)}`;
  const { bucket, object } = parsePath(fullPath);
  return replitFile(replitStorage().bucket(bucket).file(object));
}

export async function privateObjectMatches(objectPath: string, sizeBytes: number, mimeType: string) {
  try {
    const [metadata] = await privateObjectFile(objectPath).getMetadata();
    return Number(metadata.size) === sizeBytes &&
      Number(metadata.size) <= MAX_BYTES &&
      String(metadata.contentType ?? "") === mimeType;
  } catch {
    return false;
  }
}
