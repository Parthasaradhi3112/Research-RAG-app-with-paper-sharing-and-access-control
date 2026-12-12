import { UserModel } from "../models/User.js";

/**
 * Require an active, verified server-side session and attach req.user.
 */
export async function requireAuth(req, res, next) {
  try {
    const userId = req.session?.userId;
    if (!userId) {
      return res.status(401).json({ error: "Authentication required." });
    }

    const user = await UserModel.findById(userId)
      .select("_id name email role isVerified")
      .lean();

    if (!user) {
      req.session.destroy(() => {});
      return res.status(401).json({ error: "Session is no longer valid." });
    }

    if (!user.isVerified) {
      return res.status(403).json({
        error: "Email verification required before accessing this resource.",
      });
    }

    req.user = user;
    next();
  } catch (err) {
    next(err);
  }
}
