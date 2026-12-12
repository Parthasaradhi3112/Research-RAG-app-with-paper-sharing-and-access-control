# Research RAG — PDF Question & Answering App

A full-stack Retrieval-Augmented Generation (RAG) web application for uploading PDF documents (such as research papers), inspecting extracted page chunks, and asking grounded questions using local LLMs via Ollama and MongoDB.

## Features

- **Authentication & Security**
  - Session-based authentication stored in MongoDB (`express-session` + `connect-mongo`)
  - Password hashing with `bcryptjs` and request validation with `zod`
  - CSRF protection (`X-CSRF-Token`) on state-changing `/api` routes
  - Rate limiting on auth endpoints (`signup`, `login`, `forgot-password`)
  - Email verification and password reset flows
- **PDF Ingestion & Diagnostics**
  - Page-by-page text extraction using `pdfjs-dist`
  - Detects scanned/image-only PDFs, low-text pages, and missing `Abstract` sections with warnings
  - Overlapping text chunking (`RecursiveCharacterTextSplitter`: 800 chars, 150-char overlap) preserving page numbers and chunk indices
- **Paper Sharing & Access Control**
  - Upload PDFs as **Private (`none`)**, shared with **Specific User(s) (`specific`)** by email, or shared with **All Users (`all`)**
  - Owners can update sharing settings after upload or delete their papers; shared users can inspect chunks and run RAG queries
  - Enforces document-level authorization on chunk inspection and RAG queries, returning `400`/`404`/`403` errors with explicit IDs (`deniedDocumentIds`, `missingDocumentIds`, `invalidDocumentIds`)
- **RAG Search & Q&A**
  - Local embeddings (`nomic-embed-text`) and chat generation (`qwen3:4b`) via `@langchain/ollama`
  - Supports **MongoDB Atlas Vector Search** (`$vectorSearch`) and a **local cosine-similarity fallback** for local MongoDB instances
  - Multi-document filtering and chunk inspection in the UI

## Tech Stack

- **Frontend:** React 19, Vite 6
- **Backend:** Node.js, Express 5, Mongoose, Multer, Zod
- **Database:** MongoDB (local or MongoDB Atlas)
- **AI / RAG:** LangChain (`@langchain/ollama`, `@langchain/textsplitters`, `@langchain/core`), Ollama, `pdfjs-dist`

## Project Structure

```text
project/
├── client/                 # React + Vite frontend
│   ├── src/
│   │   ├── App.jsx
│   │   ├── App.css
│   │   └── main.jsx
│   └── vite.config.js      # Proxies /api requests to localhost:5001
└── server/                 # Express + MongoDB backend
    ├── src/
    │   ├── config/         # Environment config
    │   ├── db/             # MongoDB connection
    │   ├── middleware/     # Auth, CSRF, rate limiting
    │   ├── models/         # User, Document, DocumentChunk schemas
    │   ├── routes/         # /api/auth and /api/documents, /api/rag/*
    │   ├── services/       # PDF parser, chunker, embeddings, RAG service
    │   └── index.js
    └── .env.example
```

## Prerequisites

- **Node.js** (v18+ recommended)
- **MongoDB** (local instance or MongoDB Atlas URI)
- **Ollama** running locally with the embedding and chat models pulled:
  ```bash
  ollama pull nomic-embed-text
  ollama pull qwen3:4b
  ```

## Getting Started

### 1. Configure and start the server

```bash
cd server
npm install
cp .env.example .env
```

Update `server/.env` if needed (especially `SESSION_SECRET` and `MONGODB_URI`):

```env
PORT=5001
NODE_ENV=development
MONGODB_URI=mongodb://127.0.0.1:27017/research_rag
SESSION_SECRET=replace-with-long-random-secret-at-least-32-chars
CLIENT_ORIGIN=http://localhost:5173
OLLAMA_BASE_URL=http://127.0.0.1:11434
OLLAMA_EMBED_MODEL=nomic-embed-text
OLLAMA_CHAT_MODEL=qwen3:4b
USE_ATLAS_VECTOR_SEARCH=false
ATLAS_VECTOR_INDEX_NAME=vector_index
```

Start the backend in development mode:

```bash
npm run dev
```

### 2. Start the client

```bash
cd client
npm install
npm run dev
```

Open `http://localhost:5173` in your browser. Vite proxies `/api` requests to `http://localhost:5001`.

## API Overview

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/api/health` | Server health and active vector search / model config |
| `GET` | `/api/auth/csrf-token` | Fetch CSRF token for the current session |
| `POST` | `/api/auth/signup` | Register a new user |
| `POST` | `/api/auth/verify-email` | Verify user email with token |
| `POST` | `/api/auth/login` | Log in and establish session |
| `POST` | `/api/auth/logout` | Log out and destroy session |
| `POST` | `/api/auth/forgot-password` | Request password reset token |
| `POST` | `/api/auth/reset-password` | Reset password with token |
| `GET` | `/api/auth/me` | Get current authenticated user |
| `POST` | `/api/documents/upload` | Upload, parse, chunk, and embed a PDF (with optional `shareMode`: `none`, `specific`, `all`) |
| `GET` | `/api/documents` | List documents owned by or shared with the current user |
| `PATCH` | `/api/documents/:id/sharing` | Update sharing mode/users for an owned document |
| `GET` | `/api/documents/:id/chunks` | Inspect stored chunks for an authorized document |
| `DELETE` | `/api/documents/:id` | Delete an owned document and its chunks |
| `POST` | `/api/rag/search` | Semantic search over document chunks |
| `POST` | `/api/rag/ask` | Ask a question with retrieved context |
