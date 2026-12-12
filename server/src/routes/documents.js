import express from "express";
import multer from "multer";
import mongoose from "mongoose";
import { z } from "zod";
import { DocumentModel } from "../models/Document.js";
import { DocumentChunkModel } from "../models/DocumentChunk.js";
import { UserModel } from "../models/User.js";
import { requireAuth } from "../middleware/auth.js";
import { parsePdfPages } from "../services/pdfParser.js";
import { chunkPages } from "../services/chunker.js";
import { embedTexts } from "../services/embeddings.js";
import { retrievePassages, answerWithRag } from "../services/ragService.js";

const router = express.Router();

// All document and RAG routes require an authenticated, verified user.
router.use(requireAuth);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024 }, // 20 MB limit
  fileFilter: (_req, file, cb) => {
    if (file.mimetype === "application/pdf") {
      cb(null, true);
    } else {
      cb(new Error("Only PDF files are supported."));
    }
  },
});

const searchSchema = z.object({
  query: z.string().min(1, "Query is required").max(1000),
  documentIds: z.array(z.string()).optional(),
  limit: z.number().int().min(1).max(20).optional().default(5),
});

const ragAskSchema = z.object({
  question: z.string().min(1, "Question is required").max(2000),
  documentIds: z.array(z.string()).optional(),
  limit: z.number().int().min(1).max(15).optional().default(5),
});

const shareModeSchema = z.enum(["none", "specific", "all"]);

const updateSharingSchema = z.object({
  shareMode: shareModeSchema,
  sharedWithEmails: z.union([z.string(), z.array(z.string())]).optional(),
});

/**
 * MongoDB filter matching documents a user owns or has been granted access to.
 */
function buildAccessFilter(userId) {
  return {
    $or: [
      { uploadedBy: userId },
      { shareMode: "all" },
      { shareMode: "specific", sharedWith: userId },
    ],
  };
}

/**
 * Validate shareMode and resolve target user IDs when sharing with specific users.
 */
async function resolveSharingSettings({ shareMode = "none", sharedWithEmails, ownerId }) {
  const parsedMode = shareModeSchema.safeParse(shareMode);
  if (!parsedMode.success) {
    const err = new Error("Invalid shareMode. Use 'none', 'specific', or 'all'.");
    err.status = 400;
    throw err;
  }

  if (parsedMode.data !== "specific") {
    return { shareMode: parsedMode.data, sharedWith: [] };
  }

  const rawList = Array.isArray(sharedWithEmails)
    ? sharedWithEmails
    : typeof sharedWithEmails === "string"
      ? sharedWithEmails.split(",")
      : [];

  const emails = [
    ...new Set(
      rawList
        .map((e) => e.trim().toLowerCase())
        .filter(Boolean)
    ),
  ];

  if (emails.length === 0) {
    const err = new Error("Provide at least one email when sharing with specific users.");
    err.status = 400;
    throw err;
  }

  const users = await UserModel.find({ email: { $in: emails } })
    .select("_id email")
    .lean();
  const foundByEmail = new Map(users.map((u) => [u.email, u._id]));
  const missing = emails.filter((e) => !foundByEmail.has(e));

  if (missing.length > 0) {
    const err = new Error(`User(s) not found: ${missing.join(", ")}`);
    err.status = 400;
    throw err;
  }

  const sharedWith = users
    .map((u) => u._id)
    .filter((id) => id.toString() !== ownerId.toString());

  if (sharedWith.length === 0) {
    const err = new Error("Cannot share exclusively with yourself; add another user's email.");
    err.status = 400;
    throw err;
  }

  return { shareMode: "specific", sharedWith };
}

/**
 * Check in JS whether a user owns or has been granted access to a document.
 */
function canUserAccessDocument(doc, userId) {
  const uid = userId.toString();
  if (doc.uploadedBy?.toString() === uid) return true;
  if (doc.shareMode === "all") return true;
  if (
    doc.shareMode === "specific" &&
    Array.isArray(doc.sharedWith) &&
    doc.sharedWith.some((id) => id.toString() === uid)
  ) {
    return true;
  }
  return false;
}

/**
 * Resolve the list of document IDs the current user is authorized to search,
 * or return a structured HTTP error if any requested ID is invalid, missing, or denied.
 */
async function getAuthorizedDocumentIds(userId, requestedIds) {
  if (!requestedIds || requestedIds.length === 0) {
    const docs = await DocumentModel.find(buildAccessFilter(userId))
      .select("_id")
      .lean();
    return {
      authorizedIds: docs.map((d) => d._id.toString()),
      errorResponse: null,
    };
  }

  const uniqueIds = [...new Set(requestedIds)];
  const invalidIds = uniqueIds.filter((id) => !mongoose.Types.ObjectId.isValid(id));
  if (invalidIds.length > 0) {
    return {
      authorizedIds: [],
      errorResponse: {
        status: 400,
        body: {
          error: `Invalid document ID(s): ${invalidIds.join(", ")}`,
          invalidDocumentIds: invalidIds,
        },
      },
    };
  }

  const docs = await DocumentModel.find({ _id: { $in: uniqueIds } })
    .select("_id uploadedBy shareMode sharedWith")
    .lean();
  const docsById = new Map(docs.map((d) => [d._id.toString(), d]));

  const missingIds = uniqueIds.filter((id) => !docsById.has(id));
  if (missingIds.length > 0) {
    return {
      authorizedIds: [],
      errorResponse: {
        status: 404,
        body: {
          error: `Document(s) not found: ${missingIds.join(", ")}`,
          missingDocumentIds: missingIds,
        },
      },
    };
  }

  const deniedIds = docs
    .filter((d) => !canUserAccessDocument(d, userId))
    .map((d) => d._id.toString());
  if (deniedIds.length > 0) {
    return {
      authorizedIds: [],
      errorResponse: {
        status: 403,
        body: {
          error: `You do not have access to document(s): ${deniedIds.join(", ")}`,
          deniedDocumentIds: deniedIds,
        },
      },
    };
  }

  return {
    authorizedIds: docs.map((d) => d._id.toString()),
    errorResponse: null,
  };
}

/**
 * POST /api/documents/upload
 * Upload a PDF, extract text page-by-page, chunk it, embed with Ollama, and store in MongoDB.
 */
router.post("/documents/upload", upload.single("file"), async (req, res, next) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: "No PDF file uploaded (field: 'file')." });
    }

    const customTitle =
      typeof req.body?.title === "string" && req.body.title.trim()
        ? req.body.title.trim()
        : req.file.originalname.replace(/\.pdf$/i, "");

    const sharing = await resolveSharingSettings({
      shareMode: req.body?.shareMode || "none",
      sharedWithEmails: req.body?.sharedWithEmails,
      ownerId: req.user._id,
    });

    const parsed = await parsePdfPages(req.file.buffer);
    const chunks = await chunkPages(parsed.pages);

    const doc = await DocumentModel.create({
      uploadedBy: req.user._id,
      shareMode: sharing.shareMode,
      sharedWith: sharing.sharedWith,
      filename: req.file.originalname,
      title: customTitle,
      mimeType: req.file.mimetype,
      fileSizeBytes: req.file.size,
      pageCount: parsed.pageCount,
      chunkCount: chunks.length,
      parseStatus: parsed.parseStatus,
      missingSections: parsed.missingSections,
      warnings: parsed.warnings,
    });

    if (chunks.length > 0) {
      const embeddings = await embedTexts(chunks.map((c) => c.text));
      const chunkDocs = chunks.map((c, idx) => ({
        documentId: doc._id,
        documentTitle: doc.title,
        pageNumber: c.pageNumber,
        chunkIndex: c.chunkIndex,
        text: c.text,
        embedding: embeddings[idx],
      }));
      await DocumentChunkModel.insertMany(chunkDocs);
    }

    return res.status(201).json({
      document: doc,
      chunksStored: chunks.length,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/documents
 * List documents owned by or shared with the current user.
 */
router.get("/documents", async (req, res, next) => {
  try {
    const documents = await DocumentModel.find(buildAccessFilter(req.user._id))
      .populate("uploadedBy", "name email")
      .populate("sharedWith", "name email")
      .sort({ createdAt: -1 })
      .lean();
    res.json({ documents });
  } catch (err) {
    next(err);
  }
});

/**
 * PATCH /api/documents/:id/sharing
 * Update sharing settings for a document owned by the current user.
 */
router.patch("/documents/:id/sharing", async (req, res, next) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: "Invalid document ID." });
    }

    const parsed = updateSharingSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.flatten() });
    }

    const doc = await DocumentModel.findOne({
      _id: req.params.id,
      uploadedBy: req.user._id,
    });
    if (!doc) {
      return res.status(404).json({ error: "Document not found." });
    }

    const sharing = await resolveSharingSettings({
      shareMode: parsed.data.shareMode,
      sharedWithEmails: parsed.data.sharedWithEmails,
      ownerId: req.user._id,
    });

    doc.shareMode = sharing.shareMode;
    doc.sharedWith = sharing.sharedWith;
    await doc.save();

    const populated = await DocumentModel.findById(doc._id)
      .populate("uploadedBy", "name email")
      .populate("sharedWith", "name email")
      .lean();

    res.json({ document: populated });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/documents/:id/chunks
 * Inspect stored chunks for an authorized document.
 */
router.get("/documents/:id/chunks", async (req, res, next) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: "Invalid document ID." });
    }

    const doc = await DocumentModel.findById(req.params.id).lean();
    if (!doc) {
      return res.status(404).json({ error: "Document not found." });
    }
    if (!canUserAccessDocument(doc, req.user._id)) {
      return res.status(403).json({
        error: `You do not have access to document: ${req.params.id}`,
        deniedDocumentIds: [req.params.id],
      });
    }

    const chunks = await DocumentChunkModel.find({ documentId: doc._id })
      .select("_id pageNumber chunkIndex text createdAt")
      .sort({ chunkIndex: 1 })
      .lean();

    res.json({ document: doc, chunks });
  } catch (err) {
    next(err);
  }
});

/**
 * DELETE /api/documents/:id
 * Delete an authorized document AND cascade-delete all of its searchable chunks.
 */
router.delete("/documents/:id", async (req, res, next) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: "Invalid document ID." });
    }

    const doc = await DocumentModel.findOneAndDelete({
      _id: req.params.id,
      uploadedBy: req.user._id,
    });
    if (!doc) {
      return res.status(404).json({ error: "Document not found." });
    }

    const deleteResult = await DocumentChunkModel.deleteMany({
      documentId: doc._id,
    });

    res.json({
      deletedDocumentId: doc._id,
      deletedChunks: deleteResult.deletedCount,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/rag/search
 * Pure semantic vector search scoped to the user's authorized documents.
 */
router.post("/rag/search", async (req, res, next) => {
  try {
    const parsed = searchSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.flatten() });
    }

    const { authorizedIds, errorResponse } = await getAuthorizedDocumentIds(
      req.user._id,
      parsed.data.documentIds
    );
    if (errorResponse) {
      return res.status(errorResponse.status).json(errorResponse.body);
    }
    if (authorizedIds.length === 0) {
      return res.json({ passages: [] });
    }

    const passages = await retrievePassages({
      query: parsed.data.query,
      documentIds: authorizedIds,
      limit: parsed.data.limit,
    });
    res.json({ passages });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/rag/ask
 * Full RAG pipeline scoped to the user's authorized documents.
 */
router.post("/rag/ask", async (req, res, next) => {
  try {
    const parsed = ragAskSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.flatten() });
    }

    const { authorizedIds, errorResponse } = await getAuthorizedDocumentIds(
      req.user._id,
      parsed.data.documentIds
    );
    if (errorResponse) {
      return res.status(errorResponse.status).json(errorResponse.body);
    }
    if (authorizedIds.length === 0) {
      return res.json({
        answer:
          "No authorized documents are available to search. Please upload a PDF first.",
        citations: [],
        warnings: ["No authorized documents found."],
      });
    }

    const result = await answerWithRag({
      question: parsed.data.question,
      documentIds: authorizedIds,
      limit: parsed.data.limit,
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

export default router;
