import crypto from "crypto";
import { describe, expect, it } from "vitest";
import {
  decryptWithKeys,
  deriveKeyBytes,
  encryptWithKey,
  generateAndWrapUserDek,
  hashEmailForIndex,
  unwrapUserDek,
} from "@/lib/crypto/encryption";
import { hashPassword, verifyPassword } from "@/lib/auth/password";

describe("Encryption, Key Rotation, and Password Hashing", () => {
  it("encrypts and decrypts payloads with AES-256-GCM and enforces AAD binding", () => {
    const key = crypto.randomBytes(32);
    const envelope = encryptWithKey(
      JSON.stringify({ email: "student@example.com", subject: "Physics" }),
      key,
      "user-1:profile.json"
    );

    const decrypted = decryptWithKeys(envelope, [key], "user-1:profile.json");
    expect(JSON.parse(decrypted)).toEqual({
      email: "student@example.com",
      subject: "Physics",
    });

    expect(() => decryptWithKeys(envelope, [key], "user-2:profile.json")).toThrow();
  });

  it("supports master key rotation via fallback previous keys", () => {
    const oldKek = deriveKeyBytes("old-secret-key-at-least-32-characters-long");
    const newKek = deriveKeyBytes("new-secret-key-at-least-32-characters-long");

    const { dek, dekWrapped } = generateAndWrapUserDek(oldKek, "user-abc");
    const unwrapped = unwrapUserDek(dekWrapped, [newKek, oldKek], "user-abc");
    expect(unwrapped.equals(dek)).toBe(true);
  });

  it("produces deterministic keyed HMAC email hashes without exposing raw email", () => {
    const h1 = hashEmailForIndex("Alice@Example.COM ", "secret-1-at-least-32-characters-long");
    const h2 = hashEmailForIndex("alice@example.com", "secret-1-at-least-32-characters-long");
    const h3 = hashEmailForIndex("alice@example.com", "secret-2-at-least-32-characters-long");

    expect(h1).toBe(h2);
    expect(h1).not.toBe(h3);
    expect(h1.includes("alice")).toBe(false);
    expect(h1).toHaveLength(64);
  });

  it("hashes and verifies passwords with Argon2id", async () => {
    const pwHash = await hashPassword("StrongPass!2026");
    expect(pwHash.startsWith("$argon2id$")).toBe(true);
    expect(await verifyPassword(pwHash, "StrongPass!2026")).toBe(true);
    expect(await verifyPassword(pwHash, "WrongPassword")).toBe(false);
    expect(await verifyPassword(null, "WrongPassword")).toBe(false);
  });
});
