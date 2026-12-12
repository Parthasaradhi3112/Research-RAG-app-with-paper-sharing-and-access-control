import express from "express";
import cors from "cors";
import session from "express-session";
import MongoStore from "connect-mongo";
import { env } from "./config/env.js";
import { connectDB } from "./db/connect.js";
import { verifyCsrf } from "./middleware/csrf.js";
import authRouter from "./routes/auth.js";
import documentsRouter from "./routes/documents.js";

const app = express();

app.set("trust proxy", 1);

app.use(
  cors({
    origin: env.CLIENT_ORIGIN,
    credentials: true,
  })
);
app.use(express.json({ limit: "2mb" }));

app.use(
  session({
    secret: env.SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    store: MongoStore.create({
      mongoUrl: env.MONGODB_URI,
      collectionName: "sessions",
      stringify: false,
      ttl: 60 * 60 * 24, // 24 hours
    }),
    cookie: {
      httpOnly: true,
      sameSite: "lax",
      secure: env.NODE_ENV === "production",
      maxAge: 1000 * 60 * 60 * 24, // 24 hours
    },
  })
);

app.get("/api/health", (_req, res) => {
  res.json({
    status: "ok",
    vectorSearchMode: env.USE_ATLAS_VECTOR_SEARCH ? "atlas" : "cosine_fallback",
    embedModel: env.OLLAMA_EMBED_MODEL,
    chatModel: env.OLLAMA_CHAT_MODEL,
  });
});

// Enforce CSRF protection on all state-changing API requests.
app.use("/api", verifyCsrf);

app.use("/api/auth", authRouter);
app.use("/api", documentsRouter);

app.use((err, _req, res, _next) => {
  console.error("Server error:", err);
  res.status(err.status || 500).json({
    error: err.message || "Internal server error",
  });
});

connectDB()
  .then(() => {
    app.listen(env.PORT, () => {
      console.log(`RAG server listening on http://localhost:${env.PORT}`);
    });
  })
  .catch((err) => {
    console.error("Failed to connect to MongoDB:", err);
    process.exit(1);
  });
