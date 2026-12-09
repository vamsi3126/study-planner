import crypto from "crypto";

const ALGORITHM = "aes-256-gcm";
const IV_BYTES = 12;
const KEY_BYTES = 32;

/**
 * Derives a 32-byte encryption key from a hex, base64, or arbitrary string secret.
 */
export function deriveKeyBytes(rawSecret: string): Buffer {
  const trimmed = rawSecret.trim();
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return Buffer.from(trimmed, "hex");
  }
  try {
    const b64 = Buffer.from(trimmed, "base64");
    if (b64.length === KEY_BYTES && b64.toString("base64") === trimmed) {
      return b64;
    }
  } catch {
    // Fall through to HKDF/SHA-256 derivation
  }
  return crypto.createHash("sha256").update(trimmed, "utf8").digest();
}

export interface EncryptedEnvelope {
  v: number;
  alg: "aes-256-gcm";
  kid: string;
  iv: string;
  tag: string;
  ct: string;
}

export function keyFingerprint(key: Buffer): string {
  return crypto.createHash("sha256").update(key).digest("hex").slice(0, 12);
}

/**
 * Encrypts arbitrary UTF-8 string or JSON-serializable object using AES-256-GCM
 * with optional Additional Authenticated Data (AAD) bound to path/user context.
 */
export function encryptWithKey(
  plaintext: string,
  key: Buffer,
  aad?: string
): EncryptedEnvelope {
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
  if (aad) {
    cipher.setAAD(Buffer.from(aad, "utf8"));
  }
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    v: 1,
    alg: "aes-256-gcm",
    kid: keyFingerprint(key),
    iv: iv.toString("base64"),
    tag: tag.toString("base64"),
    ct: encrypted.toString("base64"),
  };
}

/**
 * Decrypts an EncryptedEnvelope using a primary key and optional rotated previous keys.
 */
export function decryptWithKeys(
  envelope: EncryptedEnvelope,
  keys: Buffer[],
  aad?: string
): string {
  if (!envelope || envelope.v !== 1 || envelope.alg !== "aes-256-gcm") {
    throw new Error("Unsupported encrypted envelope format");
  }

  // Prefer key matching kid first, then fallback across all provided keys
  const sortedKeys = [...keys].sort((a, b) => {
    const aMatch = keyFingerprint(a) === envelope.kid ? 0 : 1;
    const bMatch = keyFingerprint(b) === envelope.kid ? 0 : 1;
    return aMatch - bMatch;
  });

  let lastError: unknown;
  for (const key of sortedKeys) {
    try {
      const iv = Buffer.from(envelope.iv, "base64");
      const tag = Buffer.from(envelope.tag, "base64");
      const ct = Buffer.from(envelope.ct, "base64");
      const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
      if (aad) {
        decipher.setAAD(Buffer.from(aad, "utf8"));
      }
      decipher.setAuthTag(tag);
      const decrypted = Buffer.concat([decipher.update(ct), decipher.final()]);
      return decrypted.toString("utf8");
    } catch (err) {
      lastError = err;
    }
  }
  throw new Error(
    `Decryption failed: ${lastError instanceof Error ? lastError.message : "invalid key or tampered data"}`
  );
}

/**
 * Generates a fresh 256-bit per-user Data Encryption Key (DEK) and wraps it with the server KEK.
 */
export function generateAndWrapUserDek(
  kek: Buffer,
  userId: string
): { dek: Buffer; dekWrapped: string } {
  const dek = crypto.randomBytes(KEY_BYTES);
  const envelope = encryptWithKey(dek.toString("base64"), kek, `dek:${userId}`);
  return {
    dek,
    dekWrapped: JSON.stringify(envelope),
  };
}

export function unwrapUserDek(
  dekWrapped: string,
  keks: Buffer[],
  userId: string
): Buffer {
  const envelope = JSON.parse(dekWrapped) as EncryptedEnvelope;
  const b64 = decryptWithKeys(envelope, keks, `dek:${userId}`);
  const buf = Buffer.from(b64, "base64");
  if (buf.length !== KEY_BYTES) {
    throw new Error("Unwrapped DEK has invalid length");
  }
  return buf;
}

/**
 * Computes a keyed HMAC-SHA256 hash of a normalized email address for private index lookup.
 * Prevents exposing raw email addresses in filenames, paths, or commit messages.
 */
export function hashEmailForIndex(email: string, emailIndexSecret: string): string {
  const normalized = email.trim().toLowerCase();
  return crypto
    .createHmac("sha256", deriveKeyBytes(emailIndexSecret))
    .update(normalized, "utf8")
    .digest("hex");
}

export function hashOpaqueToken(token: string): string {
  return crypto.createHash("sha256").update(token, "utf8").digest("hex");
}

export function generateSecureToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString("hex");
}

export function getMasterKeysFromEnv(
  primaryKey: string,
  previousKeysCsv = ""
): { primary: Buffer; all: Buffer[] } {
  const primary = deriveKeyBytes(primaryKey);
  const prev = previousKeysCsv
    .split(",")
    .map((k) => k.trim())
    .filter(Boolean)
    .map(deriveKeyBytes);
  return {
    primary,
    all: [primary, ...prev],
  };
}
