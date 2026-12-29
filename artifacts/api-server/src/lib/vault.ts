import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { MailError } from "./mail-error";

/** The key every secret in the database is sealed with. Without it, nothing is stored. */
export function vault() {
  const raw = process.env.MAIL_VAULT_KEY;
  if (!raw || !/^[0-9a-f]{64}$/i.test(raw)) return null;
  return Buffer.from(raw, "hex");
}
export function storageKey() {
  const key = vault();
  if (!key) throw new MailError(503, "Secure key storage is not configured.");
  return key;
}
/** Sealed for one person and one purpose, so it opens nowhere else. */
export function seal(owner: string, purpose: string, secret: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", storageKey(), iv);
  cipher.setAAD(Buffer.from(JSON.stringify([owner, purpose])));
  const data = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64");
}
export function open(owner: string, purpose: string, ciphertext: string) {
  const data = Buffer.from(ciphertext, "base64");
  const decipher = createDecipheriv(
    "aes-256-gcm",
    storageKey(),
    data.subarray(0, 12),
  );
  decipher.setAuthTag(data.subarray(12, 28));
  decipher.setAAD(Buffer.from(JSON.stringify([owner, purpose])));
  try {
    return Buffer.concat([
      decipher.update(data.subarray(28)),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    throw new MailError(409, "Reconnect your provider in AI settings.");
  }
}
