import dotenv from "dotenv";
import { z } from "zod";

dotenv.config();

const envSchema = z.object({
  PORT: z.coerce.number().int().positive().default(5001),
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  MONGODB_URI: z.string().min(1, "MONGODB_URI is required"),
  SESSION_SECRET: z
    .string()
    .min(16, "SESSION_SECRET must be at least 16 characters"),
  CLIENT_ORIGIN: z.string().url().default("http://localhost:5173"),
  OLLAMA_BASE_URL: z.string().url().default("http://127.0.0.1:11434"),
  OLLAMA_EMBED_MODEL: z.string().min(1).default("nomic-embed-text"),
  OLLAMA_CHAT_MODEL: z.string().min(1).default("qwen3:4b"),
  USE_ATLAS_VECTOR_SEARCH: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  ATLAS_VECTOR_INDEX_NAME: z.string().min(1).default("vector_index"),
});

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  console.error("Invalid environment variables:", parsed.error.flatten().fieldErrors);
  process.exit(1);
}

export const env = parsed.data;
