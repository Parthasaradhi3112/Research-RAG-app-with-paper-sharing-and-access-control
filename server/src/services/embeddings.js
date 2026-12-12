import { OllamaEmbeddings } from "@langchain/ollama";
import { env } from "../config/env.js";

const embeddingsClient = new OllamaEmbeddings({
  baseUrl: env.OLLAMA_BASE_URL,
  model: env.OLLAMA_EMBED_MODEL,
});

/**
 * Generate embeddings for an array of text strings.
 * @param {string[]} texts
 * @returns {Promise<number[][]>}
 */
export async function embedTexts(texts) {
  if (texts.length === 0) return [];
  return embeddingsClient.embedDocuments(texts);
}

/**
 * Generate an embedding vector for a single search query.
 * @param {string} query
 * @returns {Promise<number[]>}
 */
export async function embedQuery(query) {
  return embeddingsClient.embedQuery(query);
}
