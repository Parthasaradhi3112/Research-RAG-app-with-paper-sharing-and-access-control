import mongoose from "mongoose";
import { ChatOllama } from "@langchain/ollama";
import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { env } from "../config/env.js";
import { DocumentModel } from "../models/Document.js";
import { DocumentChunkModel } from "../models/DocumentChunk.js";
import { embedQuery } from "./embeddings.js";

const chatModel = new ChatOllama({
  baseUrl: env.OLLAMA_BASE_URL,
  model: env.OLLAMA_CHAT_MODEL,
  temperature: 0.1,
});

function cosineSimilarity(a, b) {
  if (!a || !b || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}

/**
 * Retrieve top-K matching chunks using MongoDB Atlas Vector Search or local cosine fallback.
 * @param {{ query: string, documentIds?: string[], limit?: number }} params
 */
export async function retrievePassages({ query, documentIds, limit = 5 }) {
  const queryVector = await embedQuery(query);
  const objectIds =
    documentIds && documentIds.length > 0
      ? documentIds.map((id) => new mongoose.Types.ObjectId(id))
      : null;

  if (env.USE_ATLAS_VECTOR_SEARCH) {
    const vectorSearchStage = {
      index: env.ATLAS_VECTOR_INDEX_NAME,
      path: "embedding",
      queryVector,
      numCandidates: Math.max(limit * 10, 50),
      limit,
    };

    if (objectIds) {
      vectorSearchStage.filter = { documentId: { $in: objectIds } };
    }

    const results = await DocumentChunkModel.aggregate([
      { $vectorSearch: vectorSearchStage },
      {
        $project: {
          _id: 1,
          documentId: 1,
          documentTitle: 1,
          pageNumber: 1,
          chunkIndex: 1,
          text: 1,
          score: { $meta: "vectorSearchScore" },
        },
      },
    ]);

    return results;
  }

  // Fallback for local MongoDB or Atlas before Vector Index creation
  const filter = objectIds ? { documentId: { $in: objectIds } } : {};
  const chunks = await DocumentChunkModel.find(filter)
    .select("_id documentId documentTitle pageNumber chunkIndex text embedding")
    .lean();

  return chunks
    .map((chunk) => ({
      _id: chunk._id,
      documentId: chunk.documentId,
      documentTitle: chunk.documentTitle,
      pageNumber: chunk.pageNumber,
      chunkIndex: chunk.chunkIndex,
      text: chunk.text,
      score: cosineSimilarity(queryVector, chunk.embedding),
    }))
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

/**
 * Run the RAG pipeline: retrieve passages, check document parse warnings, and generate a cited answer.
 * @param {{ question: string, documentIds?: string[], limit?: number }} params
 */
export async function answerWithRag({ question, documentIds, limit = 5 }) {
  const docFilter =
    documentIds && documentIds.length > 0
      ? { _id: { $in: documentIds } }
      : {};

  const docs = await DocumentModel.find(docFilter)
    .select("title filename parseStatus missingSections warnings chunkCount")
    .lean();

  if (docs.length === 0) {
    return {
      answer:
        "No documents are available in the workspace yet. Please upload at least one text-based PDF first.",
      citations: [],
      warnings: ["No documents found."],
    };
  }

  const docWarnings = docs.flatMap((d) =>
    (d.warnings || []).map((w) => `[${d.title}] ${w}`)
  );

  const passages = await retrievePassages({
    query: question,
    documentIds,
    limit,
  });

  if (passages.length === 0) {
    return {
      answer:
        "No searchable text passages were found in the selected documents. If you uploaded a scanned PDF, it contains no extractable text to search.",
      citations: [],
      warnings: docWarnings,
    };
  }

  const contextBlock = passages
    .map(
      (p, i) =>
        `[Source ${i + 1}] Document: "${p.documentTitle}" | Page: ${p.pageNumber} | Score: ${p.score.toFixed(3)}\n${p.text}`
    )
    .join("\n\n---\n\n");

  const warningBlock =
    docWarnings.length > 0
      ? `\nDocument Limitations / Missing Sections:\n${docWarnings.join("\n")}\n`
      : "";

  const systemPrompt = `You are a careful research reading assistant.
Answer the user's question using ONLY the provided source passages.
Rules:
1. Cite every factual claim inline using the format [Document Title, p. X].
2. If the passages do not contain enough information, say what is missing instead of guessing or fabricating statistics.
3. Never treat an abstract alone as proof of full-paper findings if full methods/results are not in the passages.
4. If document warnings report missing sections (e.g., missing abstract) or scanned/unreadable pages, explicitly mention that limitation in your answer.`;

  const userPrompt = `${warningBlock}
Source Passages:
${contextBlock}

Question: ${question}`;

  const response = await chatModel.invoke([
    new SystemMessage(systemPrompt),
    new HumanMessage(userPrompt),
  ]);

  const answerText =
    typeof response.content === "string"
      ? response.content
      : JSON.stringify(response.content);

  return {
    answer: answerText,
    citations: passages.map((p) => ({
      chunkId: p._id,
      documentId: p.documentId,
      documentTitle: p.documentTitle,
      pageNumber: p.pageNumber,
      chunkIndex: p.chunkIndex,
      score: Number(p.score.toFixed(4)),
      excerpt: p.text,
    })),
    warnings: docWarnings,
  };
}
