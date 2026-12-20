import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "crypto";

/**
 * The copy of a password an admin may read back from the users screen.
 *
 * The users screen keeps a readable copy so the general manager, a company
 * manager or the accountant can tell someone their password. It used to be
 * stored as plain text, so a dump of the database — or any one of those
 * accounts — handed over every password in the system.
 *
 * The copy is now sealed with AES-256-GCM under a key derived from the auth
 * secret that is already in the environment, so no new deployment setting is
 * needed. A stored value carries a version prefix; anything without it is an
 * older plain-text row, which is returned unchanged so nothing breaks, and is
 * sealed the next time that account is saved.
 */

const PREFIX = "enc:v1:";
const IV_BYTES = 12;
const TAG_BYTES = 16;

/** The environment secret the key is derived from. */
function secret(): string {
  const value = process.env.CREDENTIAL_KEY ?? process.env.AUTH_SECRET ?? process.env.NEXTAUTH_SECRET;
  if (!value) {
    throw new Error(
      "لا يوجد سر في البيئة لتشفير كلمات المرور. عيّن AUTH_SECRET (أو CREDENTIAL_KEY) قبل تشغيل النظام.",
    );
  }
  return value;
}

/** AES-256 key derived from the environment secret, so rotating AUTH_SECRET rotates this too. */
function key(): Buffer {
  return Buffer.from(hkdfSync("sha256", secret(), "alex-copier-credentials", "display-password", 32));
}

export function isSealedCredential(stored: string | null | undefined): boolean {
  return typeof stored === "string" && stored.startsWith(PREFIX);
}

/** Seal a readable password for storage. Empty values stay empty. */
export function sealCredential(plain: string | null | undefined): string | null {
  if (plain === null || plain === undefined || plain === "") return plain ?? null;
  if (isSealedCredential(plain)) return plain;
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${PREFIX}${iv.toString("base64")}.${tag.toString("base64")}.${body.toString("base64")}`;
}

/**
 * Read a stored password back. A value written before this change has no
 * prefix and is returned as it is: the screen keeps working while the old rows
 * wait to be sealed.
 */
export function openCredential(stored: string | null | undefined): string | null {
  if (stored === null || stored === undefined || stored === "") return stored ?? null;
  if (!isSealedCredential(stored)) return stored;
  const [ivPart, tagPart, bodyPart] = stored.slice(PREFIX.length).split(".");
  if (!ivPart || !tagPart || !bodyPart) {
    throw new Error("كلمة المرور المحفوظة تالفة ولا يمكن قراءتها.");
  }
  const iv = Buffer.from(ivPart, "base64");
  const tag = Buffer.from(tagPart, "base64");
  const body = Buffer.from(bodyPart, "base64");
  if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) {
    throw new Error("كلمة المرور المحفوظة تالفة ولا يمكن قراءتها.");
  }
  const decipher = createDecipheriv("aes-256-gcm", key(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(body), decipher.final()]).toString("utf8");
}
