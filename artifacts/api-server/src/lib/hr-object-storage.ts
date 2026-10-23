import { randomUUID } from "node:crypto";
import { Storage, type File } from "@google-cloud/storage";

const SIDECAR = "http://127.0.0.1:1106";
const storage = new Storage({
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

export async function createPrivateUploadTarget() {
  const id = randomUUID();
  const object = `${privateDir()}/uploads/${id}`;
  const { bucket, object: objectName } = parsePath(object);
  return { uploadURL: await sign(bucket, objectName, "PUT"), objectPath: `/objects/uploads/${id}` };
}

export function privateObjectFile(objectPath: string): File {
  if (!/^\/objects\/uploads\/[a-f0-9-]{36}$/i.test(objectPath)) throw new Error("Neispravna putanja privatnog dokumenta.");
  const fullPath = `${privateDir()}/${objectPath.slice("/objects/".length)}`;
  const { bucket, object } = parsePath(fullPath);
  return storage.bucket(bucket).file(object);
}

export async function privateObjectMatches(objectPath: string, sizeBytes: number, mimeType: string) {
  try {
    const [metadata] = await privateObjectFile(objectPath).getMetadata();
    return Number(metadata.size) === sizeBytes &&
      Number(metadata.size) <= 25 * 1024 * 1024 &&
      String(metadata.contentType ?? "") === mimeType;
  } catch {
    return false;
  }
}
