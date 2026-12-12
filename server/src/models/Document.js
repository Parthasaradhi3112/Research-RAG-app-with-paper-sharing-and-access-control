import mongoose from "mongoose";

const documentSchema = new mongoose.Schema(
  {
    uploadedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    shareMode: {
      type: String,
      enum: ["none", "specific", "all"],
      default: "none",
      index: true,
    },
    sharedWith: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        index: true,
      },
    ],
    filename: { type: String, required: true, trim: true },
    title: { type: String, required: true, trim: true },
    mimeType: { type: String, required: true },
    fileSizeBytes: { type: Number, required: true },
    pageCount: { type: Number, required: true, default: 0 },
    chunkCount: { type: Number, required: true, default: 0 },
    parseStatus: {
      type: String,
      enum: ["ok", "scanned_no_text", "partial"],
      required: true,
    },
    missingSections: {
      type: [String],
      default: [],
    },
    warnings: {
      type: [String],
      default: [],
    },
  },
  { timestamps: true }
);

export const DocumentModel = mongoose.model("Document", documentSchema);
