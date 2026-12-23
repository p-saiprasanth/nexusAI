import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync } from "node:crypto";

export class CryptoConfigError extends Error {}

/**
 * Provider credentials are encrypted with AES-256-GCM.
 *  v2 format: "v2.<iv>.<tag>.<ciphertext>" with a key derived by scrypt from NX_ENCRYPTION_KEY.
 *  Legacy v1 ("<iv>.<tag>.<ciphertext>", sha256-derived key) is still readable.
 *  Rotation: set NX_ENCRYPTION_KEY to the new secret and NX_ENCRYPTION_KEY_PREVIOUS to the old one;
 *  decrypt tries both, and `reencrypt()` upgrades a stored value to the current key.
 */
const SALT = "nexusai.credentials.v2";
const cache = new Map<string, Buffer>();

function derive(raw: string, legacy: boolean): Buffer {
  const k = `${legacy ? "l" : "s"}:${raw}`;
  let v = cache.get(k);
  if (!v) {
    v = legacy ? createHash("sha256").update(raw).digest() : scryptSync(raw, SALT, 32);
    cache.set(k, v);
  }
  return v;
}

function currentSecret(): string {
  const raw = process.env.NX_ENCRYPTION_KEY;
  if (!raw) {
    if (process.env.NODE_ENV === "production") {
      throw new CryptoConfigError("NX_ENCRYPTION_KEY is not set – provider credentials cannot be stored securely.");
    }
    return "nexusai-dev-only-key";
  }
  if (process.env.NODE_ENV === "production" && raw.length < 24) {
    throw new CryptoConfigError("NX_ENCRYPTION_KEY must be at least 24 characters in production (use `openssl rand -hex 32`).");
  }
  return raw;
}

export function encryptSecret(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", derive(currentSecret(), false), iv);
  const enc = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return ["v2", ...[iv, cipher.getAuthTag(), enc].map((b) => b.toString("base64url"))].join(".");
}

function tryDecrypt(parts: Buffer[], key: Buffer): string {
  const [iv, tag, enc] = parts;
  const d = createDecipheriv("aes-256-gcm", key, iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(enc), d.final()]).toString("utf8");
}

export function decryptSecret(payload: string): string {
  const segs = payload.split(".");
  const legacy = segs[0] !== "v2";
  const parts = (legacy ? segs : segs.slice(1)).map((p) => Buffer.from(p, "base64url"));
  if (parts.length !== 3) throw new CryptoConfigError("Stored credential is malformed.");
  const secrets = [currentSecret(), process.env.NX_ENCRYPTION_KEY_PREVIOUS].filter((s): s is string => !!s);
  let last: unknown;
  for (const s of secrets) {
    try {
      return tryDecrypt(parts, derive(s, legacy));
    } catch (e) {
      last = e;
    }
  }
  throw new CryptoConfigError(`Stored credential cannot be decrypted with the configured key(s)${last ? "" : ""}.`);
}

export const reencrypt = (payload: string) => encryptSecret(decryptSecret(payload));
export const sha256 = (v: string) => createHash("sha256").update(v).digest("hex");
