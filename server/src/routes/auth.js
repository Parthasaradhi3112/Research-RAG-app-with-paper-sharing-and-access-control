import express from "express";
import bcrypt from "bcryptjs";
import mongoose from "mongoose";
import { z } from "zod";
import { env } from "../config/env.js";
import { UserModel } from "../models/User.js";
import { requireAuth } from "../middleware/auth.js";
import { getOrCreateCsrfToken } from "../middleware/csrf.js";
import { authRateLimiter } from "../middleware/rateLimit.js";
import { generateVerificationToken, hashToken } from "../utils/tokens.js";

const router = express.Router();

const signupSchema = z.object({
  name: z.string().trim().min(2, "Name must be at least 2 characters").max(120),
  email: z.string().trim().email("Valid email is required").toLowerCase(),
  password: z
    .string()
    .min(8, "Password must be at least 8 characters")
    .max(128),
});

const verifyEmailSchema = z.object({
  token: z.string().min(10, "Verification token is required"),
});

const loginSchema = z.object({
  email: z.string().trim().email().toLowerCase(),
  password: z.string().min(1, "Password is required"),
});

const forgotPasswordSchema = z.object({
  email: z.string().trim().email().toLowerCase(),
});

const resetPasswordSchema = z.object({
  token: z.string().min(10, "Reset token is required"),
  newPassword: z
    .string()
    .min(8, "New password must be at least 8 characters")
    .max(128),
});

/**
 * GET /api/auth/csrf-token
 * Initialize a session if needed and return its CSRF token.
 */
router.get("/csrf-token", (req, res, next) => {
  const csrfToken = getOrCreateCsrfToken(req);
  req.session.save((err) => {
    if (err) return next(err);
    res.json({ csrfToken });
  });
});

/**
 * POST /api/auth/signup
 * Register a new user (role is always locked to 'user') and issue an email verification token.
 */
router.post("/signup", authRateLimiter, async (req, res, next) => {
  try {
    const parsed = signupSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.flatten() });
    }

    const { name, email, password } = parsed.data;
    const existing = await UserModel.findOne({ email }).lean();
    if (existing) {
      return res.status(409).json({ error: "Email is already registered." });
    }

    const passwordHash = await bcrypt.hash(password, 12);
    const { rawToken, tokenHash, expiresAt } = generateVerificationToken(
      24 * 60 * 60 * 1000 // 24 hours
    );

    const user = await UserModel.create({
      name,
      email,
      passwordHash,
      role: "user",
      isVerified: false,
      emailVerificationTokenHash: tokenHash,
      emailVerificationExpiresAt: expiresAt,
    });

    console.log(`[Email Verification] ${email} -> token: ${rawToken}`);

    const payload = {
      message: "Signup successful. Please verify your email before logging in.",
      user: {
        _id: user._id,
        name: user.name,
        email: user.email,
        role: user.role,
        isVerified: user.isVerified,
      },
    };

    if (env.NODE_ENV !== "production") {
      payload.devVerificationToken = rawToken;
    }
 
    res.status(201).json(payload);
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/auth/verify-email
 * Verify a user's email using the raw verification token.
 */
router.post("/verify-email", async (req, res, next) => {
  try {
    const parsed = verifyEmailSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.flatten() });
    }

    const tokenHash = hashToken(parsed.data.token);
    const user = await UserModel.findOne({
      emailVerificationTokenHash: tokenHash,
      emailVerificationExpiresAt: { $gt: new Date() },
    });

    if (!user) {
      return res
        .status(400)
        .json({ error: "Invalid or expired verification token." });
    }

    user.isVerified = true;
    user.emailVerificationTokenHash = undefined;
    user.emailVerificationExpiresAt = undefined;
    await user.save();

    res.json({ message: "Email verified successfully. You can now log in." });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/auth/login
 * Authenticate with email + password and create a server-side session.
 */
router.post("/login", authRateLimiter, async (req, res, next) => {
  try {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.flatten() });
    }

    const { email, password } = parsed.data;
    const user = await UserModel.findOne({ email }).select("+passwordHash");

    if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
      return res.status(401).json({ error: "Invalid email or password." });
    }

    if (!user.isVerified) {
      return res.status(403).json({
        error: "Please verify your email before logging in.",
      });
    }

    // Regenerate session ID to prevent session fixation attacks.
    req.session.regenerate((regenErr) => {
      if (regenErr) return next(regenErr);

      req.session.userId = user._id.toString();
      const csrfToken = getOrCreateCsrfToken(req);

      req.session.save((saveErr) => {
        if (saveErr) return next(saveErr);
        res.json({
          user: {
            _id: user._id,
            name: user.name,
            email: user.email,
            role: user.role,
            isVerified: user.isVerified,
          },
          csrfToken,
        });
      });
    });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/auth/logout
 * Destroy the server-side session and clear the session cookie.
 */
router.post("/logout", (req, res, next) => {
  req.session.destroy((err) => {
    if (err) return next(err);
    res.clearCookie("connect.sid", {
      httpOnly: true,
      sameSite: "lax",
      secure: env.NODE_ENV === "production",
    });
    res.json({ message: "Logged out successfully." });
  });
});

/**
 * POST /api/auth/forgot-password
 * Issue a 1-hour password reset token without leaking whether the email exists.
 */
router.post("/forgot-password", authRateLimiter, async (req, res, next) => {
  try {
    const parsed = forgotPasswordSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.flatten() });
    }

    const user = await UserModel.findOne({ email: parsed.data.email });
    const responsePayload = {
      message:
        "If an account with that email exists, a password reset token has been generated.",
    };

    if (user) {
      const { rawToken, tokenHash, expiresAt } = generateVerificationToken(
        60 * 60 * 1000 // 1 hour
      );
      user.passwordResetTokenHash = tokenHash;
      user.passwordResetExpiresAt = expiresAt;
      await user.save();

      console.log(`[Password Reset] ${user.email} -> token: ${rawToken}`);
      if (env.NODE_ENV !== "production") {
        responsePayload.devResetToken = rawToken;
      }
    }

    res.json(responsePayload);
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/auth/reset-password
 * Reset password using a valid token and revoke all existing sessions for that user.
 */
router.post("/reset-password", async (req, res, next) => {
  try {
    const parsed = resetPasswordSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.flatten() });
    }

    const tokenHash = hashToken(parsed.data.token);
    const user = await UserModel.findOne({
      passwordResetTokenHash: tokenHash,
      passwordResetExpiresAt: { $gt: new Date() },
    });

    if (!user) {
      return res
        .status(400)
        .json({ error: "Invalid or expired password reset token." });
    }

    user.passwordHash = await bcrypt.hash(parsed.data.newPassword, 12);
    user.passwordResetTokenHash = undefined;
    user.passwordResetExpiresAt = undefined;
    await user.save();

    // Revoke all active server-side sessions for this user immediately.
    await mongoose.connection
      .collection("sessions")
      .deleteMany({ "session.userId": user._id.toString() });

    res.json({ message: "Password reset successful. Please log in again." });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/auth/me
 * Return the currently authenticated user.
 */
router.get("/me", requireAuth, (req, res) => {
  res.json({ user: req.user });
});

export default router;
