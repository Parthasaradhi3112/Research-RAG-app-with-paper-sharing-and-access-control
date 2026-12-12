import crypto from "node:crypto";

/**
 * Generate a cryptographically random token and its SHA-256 hash.
 * Only the hash is stored in MongoDB so raw tokens cannot be leaked from DB dumps.
 */
export function generateVerificationToken(ttlMs) {
  const rawToken = crypto.randomBytes(32).toString("hex");
  const tokenHash = hashToken(rawToken);
  const expiresAt = new Date(Date.now() + ttlMs);
  return { rawToken, tokenHash, expiresAt };
}

export function hashToken(rawToken) {
  return crypto.createHash("sha256").update(rawToken).digest("hex");
}
