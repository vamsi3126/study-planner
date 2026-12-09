import { hash, verify } from "@node-rs/argon2";

const ARGON2_OPTIONS = {
  algorithm: 2, // Argon2id
  memoryCost: process.env.NODE_ENV === "test" ? 4096 : 19456,
  timeCost: 2,
  parallelism: 1,
};

// Precomputed dummy Argon2id hash for constant-time comparison when user does not exist
const DUMMY_PASSWORD_HASH =
  "$argon2id$v=19$m=19456,t=2,p=1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

export async function hashPassword(plainPassword: string): Promise<string> {
  return hash(plainPassword, ARGON2_OPTIONS);
}

export async function verifyPassword(
  storedHash: string | null | undefined,
  plainPassword: string
): Promise<boolean> {
  if (!storedHash) {
    // Perform dummy verification to avoid timing-based account enumeration
    try {
      await verify(DUMMY_PASSWORD_HASH, plainPassword);
    } catch {
      // Ignore dummy verify failure
    }
    return false;
  }
  try {
    return await verify(storedHash, plainPassword);
  } catch {
    return false;
  }
}
