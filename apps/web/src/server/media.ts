import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { env } from "./env";
import { localDelete, localGet, localPut, signMediaKey, verifyMediaSignature } from "./media-local";

let client: S3Client | null = null;

function s3(): S3Client {
  if (!client) {
    const r2 = env.r2;
    client = new S3Client({
      region: r2.region,
      endpoint: r2.endpoint,
      credentials: { accessKeyId: r2.accessKeyId, secretAccessKey: r2.secretAccessKey },
      forcePathStyle: true,
    });
  }
  return client;
}

export function mediaKey(prefix: string, name: string): string {
  const clean = name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-80);
  return `${prefix}/${new Date().toISOString().slice(0, 10)}/${crypto.randomUUID()}-${clean}`;
}

/** Key for a processed derivative of an upload (downscaled photo). */
export function derivedKey(sourceKey: string, suffix: string, extension: string): string {
  const base = sourceKey.replace(/\.[a-zA-Z0-9]{1,8}$/, "");
  const safeSuffix = suffix.replace(/[^a-zA-Z0-9._-]/g, "_");
  return `${base}-${safeSuffix}.${extension}`;
}

export async function presignPut(key: string, contentType: string, size: number): Promise<string> {
  if (!env.r2Configured) {
    // Local disk fallback. The client PUTs with a bearer token.
    return `/api/media/upload?key=${encodeURIComponent(key)}&size=${size}`;
  }
  return getSignedUrl(
    s3(),
    new PutObjectCommand({
      Bucket: env.r2.bucket,
      Key: key,
      ContentType: contentType,
      ContentLength: size,
    }),
    { expiresIn: 900 },
  );
}

/**
 * A signature costs CPU, not a request, but a list page signs one URL per
 * recipe. The map keeps a signature until shortly before it expires.
 */
const signedCache = new Map<string, { url: string; until: number }>();
const SIGNED_CACHE_MAX = 2000;

function pruneSignedCache(now: number): void {
  if (signedCache.size < SIGNED_CACHE_MAX) return;
  for (const [cacheKey, entry] of signedCache) {
    if (entry.until <= now) signedCache.delete(cacheKey);
    if (signedCache.size < SIGNED_CACHE_MAX / 2) break;
  }
}

export async function signedGet(key: string, expiresIn = 3600): Promise<string> {
  const now = Date.now();
  const cached = signedCache.get(key);
  // A minute of head room: a URL must not expire between render and use.
  if (cached && cached.until > now + 60_000) return cached.url;
  const url: string = env.r2Configured
    ? await getSignedUrl(s3(), new GetObjectCommand({ Bucket: env.r2.bucket, Key: key }), { expiresIn })
    : await signMediaKey(key, expiresIn);
  pruneSignedCache(now);
  signedCache.set(key, { url, until: now + expiresIn * 1000 });
  return url;
}

export async function putObject(key: string, body: Uint8Array, contentType: string): Promise<void> {
  if (!env.r2Configured) return localPut(key, body);
  await s3().send(
    new PutObjectCommand({
      Bucket: env.r2.bucket,
      Key: key,
      Body: body,
      ContentType: contentType,
      // A key is written once and then kept. The browser may hold it for long.
      CacheControl: "private, max-age=31536000, immutable",
    }),
  );
}

export async function getObject(key: string): Promise<Uint8Array> {
  if (!env.r2Configured) return localGet(key);
  const result = await s3().send(new GetObjectCommand({ Bucket: env.r2.bucket, Key: key }));
  const bytes = await result.Body?.transformToByteArray();
  if (!bytes) throw new Error("empty_object");
  return bytes;
}

export async function deleteObject(key: string): Promise<void> {
  if (!env.r2Configured) return localDelete(key);
  await s3().send(new DeleteObjectCommand({ Bucket: env.r2.bucket, Key: key })).catch(() => {});
}

export { verifyMediaSignature };
