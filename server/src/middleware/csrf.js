import crypto from "node:crypto";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * Ensure the current session has a CSRF token and return it.
 */
export function getOrCreateCsrfToken(req) {
  if (!req.session.csrfToken) {
    req.session.csrfToken = crypto.randomBytes(32).toString("hex");
  }
  return req.session.csrfToken;
}

/**
 * Verify X-CSRF-Token header against the session's CSRF token on state-changing requests.
 */
export function verifyCsrf(req, res, next) {
  if (SAFE_METHODS.has(req.method)) {
    return next();
  }

  const sessionToken = req.session?.csrfToken;
  const headerToken = req.get("x-csrf-token");

  if (!sessionToken || !headerToken) {
    return res.status(403).json({ error: "Missing CSRF token." });
  }

  const a = Buffer.from(sessionToken, "utf8");
  const b = Buffer.from(headerToken, "utf8");

  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return res.status(403).json({ error: "Invalid CSRF token." });
  }

  next();
}
