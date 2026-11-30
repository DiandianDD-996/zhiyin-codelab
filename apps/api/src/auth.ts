import {
  randomBytes,
  scrypt,
  scryptSync,
  timingSafeEqual,
  createHash,
} from "node:crypto";

const SCRYPT_KEYLEN = 64;
const SCRYPT_OPTIONS = { N: 16384, r: 8, p: 1 } as const;
const HEX_PATTERN = /^[a-f0-9]+$/i;
// Precomputed valid-shape dummy hash used to equalize work when an email does not exist.
const DUMMY_PASSWORD_HASH = `${"0".repeat(64)}:${scryptSync("codelab-dummy-timing-guard", "0".repeat(64), SCRYPT_KEYLEN, SCRYPT_OPTIONS).toString("hex")}`;

function parseStoredHash(stored: unknown): { salt: string; expected: Buffer } | null {
  if (typeof stored !== "string") return null;
  const parts = stored.split(":");
  if (parts.length !== 2) return null;
  const [salt, hash] = parts;
  if (!salt || !hash || hash.length !== SCRYPT_KEYLEN * 2 || !HEX_PATTERN.test(hash)) {
    return null;
  }
  const expected = Buffer.from(hash, "hex");
  return expected.length === SCRYPT_KEYLEN ? { salt, expected } : null;
}

function scryptAsync(password: string, salt: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, SCRYPT_KEYLEN, SCRYPT_OPTIONS, (err, derivedKey) => {
      if (err) reject(err);
      else resolve(derivedKey);
    });
  });
}

export const token = () => randomBytes(32).toString("hex");
export const digest = (v: string) =>
  createHash("sha256").update(v).digest("hex");

export function hashPassword(password: string) {
  const salt = token();
  return `${salt}:${scryptSync(password, salt, SCRYPT_KEYLEN, SCRYPT_OPTIONS).toString("hex")}`;
}

export async function hashPasswordAsync(password: string): Promise<string> {
  const salt = token();
  const derived = await scryptAsync(password, salt);
  return `${salt}:${derived.toString("hex")}`;
}

export function verifyPassword(password: string, stored: string) {
  const parsed = parseStoredHash(stored);
  if (!parsed) return false;
  const actual = scryptSync(password, parsed.salt, SCRYPT_KEYLEN, SCRYPT_OPTIONS);
  return (
    parsed.expected.length === actual.length &&
    timingSafeEqual(parsed.expected, actual)
  );
}

export async function verifyPasswordAsync(
  password: string,
  stored: string,
): Promise<boolean> {
  const parsed = parseStoredHash(stored);
  if (!parsed) return false;
  const actual = await scryptAsync(password, parsed.salt);
  return (
    parsed.expected.length === actual.length &&
    timingSafeEqual(parsed.expected, actual)
  );
}

/**
 * Constant-work password verification: when the account does not exist or has a
 * malformed hash, still runs scrypt against a dummy hash to prevent timing enumeration.
 */
export async function verifyPasswordConstantTimeAsync(
  password: string,
  stored: string | null | undefined,
): Promise<boolean> {
  const parsed = parseStoredHash(stored);
  if (!parsed) {
    const dummy = parseStoredHash(DUMMY_PASSWORD_HASH)!;
    await scryptAsync(password, dummy.salt);
    return false;
  }
  const actual = await scryptAsync(password, parsed.salt);
  return (
    parsed.expected.length === actual.length &&
    timingSafeEqual(parsed.expected, actual)
  );
}
