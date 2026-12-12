import { useEffect, useState } from "react";

export default function App() {
  const [csrfToken, setCsrfToken] = useState("");
  const [user, setUser] = useState(null);
  const [authMode, setAuthMode] = useState("login"); // login | signup | verify
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [verifyToken, setVerifyToken] = useState("");
  const [authInfo, setAuthInfo] = useState("");

  const [documents, setDocuments] = useState([]);
  const [selectedDocIds, setSelectedDocIds] = useState([]);
  const [file, setFile] = useState(null);
  const [title, setTitle] = useState("");
  const [shareMode, setShareMode] = useState("none");
  const [sharedWithEmails, setSharedWithEmails] = useState("");
  const [uploading, setUploading] = useState(false);

  const [editingShareDocId, setEditingShareDocId] = useState(null);
  const [editShareMode, setEditShareMode] = useState("none");
  const [editSharedEmails, setEditSharedEmails] = useState("");

  const [inspectedDoc, setInspectedDoc] = useState(null);
  const [chunks, setChunks] = useState([]);

  const [question, setQuestion] = useState("");
  const [asking, setAsking] = useState(false);
  const [ragResult, setRagResult] = useState(null);
  const [error, setError] = useState("");

  async function initAuth() {
    try {
      const csrfRes = await fetch("/api/auth/csrf-token", {
        credentials: "include",
      });
      const csrfData = await csrfRes.json();
      setCsrfToken(csrfData.csrfToken || "");

      const meRes = await fetch("/api/auth/me", { credentials: "include" });
      if (meRes.ok) {
        const meData = await meRes.json();
        setUser(meData.user);
      } else {
        setUser(null);
      }
    } catch (err) {
      setError("Failed to initialize session: " + err.message);
    }
  }

  async function loadDocuments() {
    try {
      const res = await fetch("/api/documents", { credentials: "include" });
      if (!res.ok) return;
      const data = await res.json();
      setDocuments(data.documents || []);
    } catch (err) {
      setError("Failed to load documents: " + err.message);
    }
  }

  useEffect(() => {
    initAuth();
  }, []);

  useEffect(() => {
    if (user) {
      loadDocuments();
    } else {
      setDocuments([]);
      setSelectedDocIds([]);
      setInspectedDoc(null);
      setChunks([]);
      setRagResult(null);
    }
  }, [user]);

  async function handleSignup(e) {
    e.preventDefault();
    setError("");
    setAuthInfo("");
    try {
      const res = await fetch("/api/auth/signup", {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          "X-CSRF-Token": csrfToken,
        },
        body: JSON.stringify({ name, email, password }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error?.formErrors?.[0] || data.error || "Signup failed");
      if (data.devVerificationToken) {
        setVerifyToken(data.devVerificationToken);
      }
      setAuthInfo(data.message);
      setAuthMode("verify");
    } catch (err) {
      setError(typeof err.message === "string" ? err.message : "Signup failed");
    }
  }

  async function handleVerify(e) {
    e.preventDefault();
    setError("");
    setAuthInfo("");
    try {
      const res = await fetch("/api/auth/verify-email", {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          "X-CSRF-Token": csrfToken,
        },
        body: JSON.stringify({ token: verifyToken }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Verification failed");
      setAuthInfo(data.message);
      setAuthMode("login");
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleLogin(e) {
    e.preventDefault();
    setError("");
    setAuthInfo("");
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          "X-CSRF-Token": csrfToken,
        },
        body: JSON.stringify({ email, password }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Login failed");
      setUser(data.user);
      if (data.csrfToken) setCsrfToken(data.csrfToken);
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleLogout() {
    setError("");
    try {
      await fetch("/api/auth/logout", {
        method: "POST",
        credentials: "include",
        headers: { "X-CSRF-Token": csrfToken },
      });
      setUser(null);
      await initAuth();
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleUpload(e) {
    e.preventDefault();
    if (!file) return;
    setError("");
    setUploading(true);
    try {
      const formData = new FormData();
      formData.append("file", file);
      if (title.trim()) formData.append("title", title.trim());
      formData.append("shareMode", shareMode);
      if (shareMode === "specific" && sharedWithEmails.trim()) {
        formData.append("sharedWithEmails", sharedWithEmails.trim());
      }

      const res = await fetch("/api/documents/upload", {
        method: "POST",
        credentials: "include",
        headers: { "X-CSRF-Token": csrfToken },
        body: formData,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Upload failed");

      setFile(null);
      setTitle("");
      setShareMode("none");
      setSharedWithEmails("");
      await loadDocuments();
    } catch (err) {
      setError(err.message);
    } finally {
      setUploading(false);
    }
  }

  async function handleInspectChunks(doc) {
    setError("");
    try {
      const res = await fetch(`/api/documents/${doc._id}/chunks`, {
        credentials: "include",
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to load chunks");
      setInspectedDoc(data.document);
      setChunks(data.chunks || []);
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleDelete(docId) {
    setError("");
    try {
      const res = await fetch(`/api/documents/${docId}`, {
        method: "DELETE",
        credentials: "include",
        headers: { "X-CSRF-Token": csrfToken },
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Delete failed");
      if (inspectedDoc?._id === docId) {
        setInspectedDoc(null);
        setChunks([]);
      }
      setSelectedDocIds((prev) => prev.filter((id) => id !== docId));
      await loadDocuments();
    } catch (err) {
      setError(err.message);
    }
  }

  function startEditingShare(doc) {
    setEditingShareDocId(doc._id);
    setEditShareMode(doc.shareMode || "none");
    const emails = (doc.sharedWith || []).map((u) => u.email).filter(Boolean).join(", ");
    setEditSharedEmails(emails);
  }

  async function handleSaveSharing(e, docId) {
    e.preventDefault();
    setError("");
    try {
      const res = await fetch(`/api/documents/${docId}/sharing`, {
        method: "PATCH",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          "X-CSRF-Token": csrfToken,
        },
        body: JSON.stringify({
          shareMode: editShareMode,
          sharedWithEmails: editShareMode === "specific" ? editSharedEmails : "",
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to update sharing");
      setEditingShareDocId(null);
      await loadDocuments();
    } catch (err) {
      setError(err.message);
    }
  }

  function isOwner(doc) {
    const ownerId = typeof doc.uploadedBy === "object" ? doc.uploadedBy?._id : doc.uploadedBy;
    return ownerId && user?._id && ownerId === user._id;
  }

  function formatShareLabel(doc) {
    if (doc.shareMode === "all") return "Shared with All";
    if (doc.shareMode === "specific") {
      const emails = (doc.sharedWith || []).map((u) => u.email || u).filter(Boolean);
      return emails.length > 0 ? `Shared with: ${emails.join(", ")}` : "Shared with specific users";
    }
    return "Private (None)";
  }

  function toggleDocSelection(docId) {
    setSelectedDocIds((prev) =>
      prev.includes(docId) ? prev.filter((id) => id !== docId) : [...prev, docId]
    );
  }

  async function handleAsk(e) {
    e.preventDefault();
    if (!question.trim()) return;
    setError("");
    setAsking(true);
    setRagResult(null);
    try {
      const res = await fetch("/api/rag/ask", {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          "X-CSRF-Token": csrfToken,
        },
        body: JSON.stringify({
          question: question.trim(),
          documentIds: selectedDocIds.length > 0 ? selectedDocIds : undefined,
          limit: 5,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "RAG query failed");
      setRagResult(data);
    } catch (err) {
      setError(err.message);
    } finally {
      setAsking(false);
    }
  }

  return (
    <div className="container">
      <header className="card-header">
        <div>
          <h1>Research Reading &amp; RAG Workspace</h1>
          <p className="subtitle">
            Session-authenticated PDF chunking &amp; cited RAG search.
          </p>
        </div>
        {user && (
          <div className="row-form">
            <span className="meta">Signed in as <strong>{user.email}</strong></span>
            <button type="button" onClick={handleLogout}>Logout</button>
          </div>
        )}
      </header>

      {error && <div className="error-banner">{error}</div>}
      {authInfo && <div className="warning-pill" style={{ marginBottom: 12 }}>{authInfo}</div>}

      {!user ? (
        <section className="card">
          <div className="row-form" style={{ marginBottom: 12 }}>
            <button type="button" onClick={() => setAuthMode("login")}>Login</button>
            <button type="button" onClick={() => setAuthMode("signup")}>Sign Up</button>
            <button type="button" onClick={() => setAuthMode("verify")}>Verify Email</button>
          </div>

          {authMode === "signup" && (
            <form onSubmit={handleSignup} className="row-form">
              <input type="text" placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} required />
              <input type="email" placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} required />
              <input type="password" placeholder="Password (8+ chars)" value={password} onChange={(e) => setPassword(e.target.value)} required />
              <button type="submit">Sign Up</button>
            </form>
          )}

          {authMode === "verify" && (
            <form onSubmit={handleVerify} className="row-form">
              <input type="text" className="grow" placeholder="Verification Token" value={verifyToken} onChange={(e) => setVerifyToken(e.target.value)} required />
              <button type="submit">Verify Email</button>
            </form>
          )}

          {authMode === "login" && (
            <form onSubmit={handleLogin} className="row-form">
              <input type="email" placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} required />
              <input type="password" placeholder="Password" value={password} onChange={(e) => setPassword(e.target.value)} required />
              <button type="submit">Login</button>
            </form>
          )}
        </section>
      ) : (
        <>
          <section className="card">
            <h2>1. Upload PDF Document</h2>
            <form onSubmit={handleUpload} className="row-form">
              <input
                type="text"
                placeholder="Optional document title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
              <select
                aria-label="Share paper with"
                value={shareMode}
                onChange={(e) => setShareMode(e.target.value)}
              >
                <option value="none">Share: None (Private)</option>
                <option value="specific">Share: Specific User(s)</option>
                <option value="all">Share: All Users</option>
              </select>
              {shareMode === "specific" && (
                <input
                  type="text"
                  className="grow"
                  placeholder="User email(s), comma-separated"
                  value={sharedWithEmails}
                  onChange={(e) => setSharedWithEmails(e.target.value)}
                  required
                />
              )}
              <input
                type="file"
                accept="application/pdf"
                onChange={(e) => setFile(e.target.files?.[0] || null)}
                required
              />
              <button type="submit" disabled={uploading || !file}>
                {uploading ? "Processing & Embedding..." : "Upload & Chunk PDF"}
              </button>
            </form>
          </section>

          <section className="card">
            <h2>2. Document Library ({documents.length})</h2>
            {documents.length === 0 ? (
              <p className="muted">No PDFs uploaded yet.</p>
            ) : (
              <ul className="doc-list">
                {documents.map((doc) => {
                  const owned = isOwner(doc);
                  const ownerLabel =
                    typeof doc.uploadedBy === "object"
                      ? doc.uploadedBy?.name || doc.uploadedBy?.email
                      : null;

                  return (
                    <li key={doc._id} className="doc-item">
                      <div className="doc-main">
                        <label className="checkbox-label">
                          <input
                            type="checkbox"
                            checked={selectedDocIds.includes(doc._id)}
                            onChange={() => toggleDocSelection(doc._id)}
                          />
                          <strong>{doc.title}</strong>
                        </label>
                        <span className="meta">
                          {doc.pageCount} pages · {doc.chunkCount} chunks · status:{" "}
                          <code>{doc.parseStatus}</code> · <code>{formatShareLabel(doc)}</code>
                          {!owned && ownerLabel ? ` · Owner: ${ownerLabel}` : ""}
                        </span>
                        {editingShareDocId === doc._id && (
                          <form
                            onSubmit={(e) => handleSaveSharing(e, doc._id)}
                            className="row-form"
                            style={{ marginTop: 8 }}
                          >
                            <select
                              value={editShareMode}
                              onChange={(e) => setEditShareMode(e.target.value)}
                            >
                              <option value="none">None (Private)</option>
                              <option value="specific">Specific User(s)</option>
                              <option value="all">All Users</option>
                            </select>
                            {editShareMode === "specific" && (
                              <input
                                type="text"
                                className="grow"
                                placeholder="User email(s), comma-separated"
                                value={editSharedEmails}
                                onChange={(e) => setEditSharedEmails(e.target.value)}
                                required
                              />
                            )}
                            <button type="submit">Save</button>
                            <button type="button" onClick={() => setEditingShareDocId(null)}>
                              Cancel
                            </button>
                          </form>
                        )}
                        {doc.warnings?.length > 0 && (
                          <div className="warnings">
                            {doc.warnings.map((w, i) => (
                              <div key={i} className="warning-pill">{w}</div>
                            ))}
                          </div>
                        )}
                      </div>
                      <div className="doc-actions">
                        <button type="button" onClick={() => handleInspectChunks(doc)}>
                          View Chunks
                        </button>
                        {owned && (
                          <>
                            <button type="button" onClick={() => startEditingShare(doc)}>
                              Share
                            </button>
                            <button type="button" className="danger" onClick={() => handleDelete(doc._id)}>
                              Delete
                            </button>
                          </>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {inspectedDoc && (
            <section className="card">
              <div className="card-header">
                <h2>Chunks for: {inspectedDoc.title} ({chunks.length})</h2>
                <button type="button" onClick={() => setInspectedDoc(null)}>Close</button>
              </div>
              <div className="chunks-box">
                {chunks.map((c) => (
                  <div key={c._id} className="chunk-item">
                    <div className="chunk-meta">Chunk #{c.chunkIndex} · Page {c.pageNumber}</div>
                    <p>{c.text}</p>
                  </div>
                ))}
              </div>
            </section>
          )}

          <section className="card">
            <h2>3. Ask Research Question (RAG)</h2>
            <form onSubmit={handleAsk} className="row-form">
              <input
                type="text"
                className="grow"
                placeholder="e.g. What methods and limitations are reported?"
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                required
              />
              <button type="submit" disabled={asking}>
                {asking ? "Searching & Answering..." : "Ask RAG"}
              </button>
            </form>

            {ragResult && (
              <div className="rag-result">
                {ragResult.warnings?.length > 0 && (
                  <div className="warnings">
                    {ragResult.warnings.map((w, i) => (
                      <div key={i} className="warning-pill">{w}</div>
                    ))}
                  </div>
                )}
                <h3>Cited Answer</h3>
                <div className="answer-box">{ragResult.answer}</div>
                <h3>Retrieved Source Passages ({ragResult.citations?.length || 0})</h3>
                <div className="citations-list">
                  {(ragResult.citations || []).map((c, idx) => (
                    <div key={c.chunkId || idx} className="citation-item">
                      <div className="chunk-meta">
                        <strong>{c.documentTitle}</strong> · Page {c.pageNumber} · Similarity: {c.score}
                      </div>
                      <p>{c.excerpt}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
