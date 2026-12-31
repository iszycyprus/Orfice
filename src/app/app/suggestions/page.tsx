"use client";

import { useCallback, useEffect, useState } from "react";
import { collection, doc, getDoc, getDocs, orderBy, query } from "firebase/firestore";
import { ShieldCheck } from "lucide-react";
import { auth, db } from "@/lib/firebase/client";
import { submitAnonymousSuggestion, updateSuggestionStatus } from "@/lib/firebase/callables";
import { resolveActiveOrganization } from "@/lib/firebase/workspace";
import { EmptyWorkspace } from "@/components/empty-workspace";

interface SuggestionItem {
  id: string;
  category: string;
  title: string;
  message: string;
  status: "new" | "reviewing" | "planned" | "implemented" | "declined";
  managementResponse?: string;
  createdAt?: { toDate?: () => Date };
}

const CATEGORIES = [
  { value: "workplace", label: "Workplace & Culture" },
  { value: "operations", label: "Operations & Processes" },
  { value: "welfare", label: "Staff Welfare & Benefits" },
  { value: "leadership", label: "Leadership & Communication" },
  { value: "safety", label: "Safety & Ethics" },
  { value: "product", label: "Product & Customer Experience" },
  { value: "other", label: "Other" },
];

const STATUS_OPTIONS: Array<{ value: SuggestionItem["status"]; label: string }> = [
  { value: "new", label: "New" },
  { value: "reviewing", label: "Reviewing" },
  { value: "planned", label: "Planned" },
  { value: "implemented", label: "Implemented" },
  { value: "declined", label: "Declined" },
];

const MANAGEMENT_ROLES = new Set(["owner", "executive", "hr_admin", "department_head"]);

export default function SuggestionsPage() {
  const [orgId, setOrgId] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [isManagement, setIsManagement] = useState(false);
  const [suggestions, setSuggestions] = useState<SuggestionItem[]>([]);

  // Anonymous submission form
  const [category, setCategory] = useState("workplace");
  const [title, setTitle] = useState("");
  const [message, setMessage] = useState("");

  // Management inbox filters & per-item edits
  const [statusFilter, setStatusFilter] = useState("all");
  const [draftStatus, setDraftStatus] = useState<Record<string, SuggestionItem["status"]>>({});
  const [draftNote, setDraftNote] = useState<Record<string, string>>({});

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    if (!db || !auth?.currentUser) return;
    const { orgId: id, isSuperAdmin } = await resolveActiveOrganization();
    if (!id) {
      setLoaded(true);
      return;
    }
    setOrgId(id);

    const uid = auth.currentUser.uid;
    const memberSnap = await getDoc(doc(db, "organizations", id, "members", uid));
    const role = memberSnap.exists() ? String(memberSnap.get("role") || "staff") : "staff";
    const mgmt = isSuperAdmin || MANAGEMENT_ROLES.has(role);
    setIsManagement(mgmt);

    if (mgmt) {
      const snap = await getDocs(
        query(collection(db, "organizations", id, "suggestions"), orderBy("createdAt", "desc"))
      ).catch(() => null);
      if (snap) {
        setSuggestions(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SuggestionItem, "id">) })));
      }
    }
    setLoaded(true);
  }, []);

  useEffect(() => {
    load().catch((e) => setError(e.message || "Could not load suggestion box."));
  }, [load]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await submitAnonymousSuggestion({
        organizationId: orgId,
        category,
        title: title.trim() || undefined,
        message,
      });
      setTitle("");
      setMessage("");
      setCategory("workplace");
      setNotice("Your anonymous suggestion has been sent. Management has been notified without any identity information.");
      if (isManagement) await load();
    } catch (e: any) {
      setError(e.message || "Could not submit suggestion.");
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveReview(item: SuggestionItem) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const nextStatus = draftStatus[item.id] ?? item.status;
      const nextNote = draftNote[item.id] !== undefined ? draftNote[item.id] : item.managementResponse || "";
      await updateSuggestionStatus({
        organizationId: orgId,
        suggestionId: item.id,
        status: nextStatus,
        managementResponse: nextNote,
      });
      setNotice("Suggestion status updated.");
      await load();
    } catch (e: any) {
      setError(e.message || "Could not update suggestion.");
    } finally {
      setBusy(false);
    }
  }

  const visibleSuggestions = suggestions.filter(
    (s) => statusFilter === "all" || s.status === statusFilter
  );

  return (
    <main className="container">
      <div className="section-head">
        <div>
          <p className="muted" style={{ margin: 0 }}>SPEAK UP SAFELY</p>
          <h1>Anonymous Suggestion Box</h1>
          <p className="muted">
            Share honest ideas, concerns, or improvements with management. Submissions are 100% anonymous.
          </p>
        </div>
        <span className="pill" style={{ background: "#ecfdf3", color: "#067647", gap: 6 }}>
          <ShieldCheck size={14} />
          Identity never recorded
        </span>
      </div>

      <EmptyWorkspace visible={loaded && !orgId} />
      {error && <p className="error">{error}</p>}
      {notice && <p className="success">{notice}</p>}

      <section className="panel">
        <div
          style={{
            background: "#f4f7ff",
            border: "1px solid #d9e2ff",
            borderRadius: 12,
            padding: 14,
            marginBottom: 16,
            fontSize: 13,
            lineHeight: 1.5,
          }}
        >
          <strong style={{ display: "inline-flex", alignItems: "center", gap: 6, color: "#14213d" }}>
            <ShieldCheck size={15} color="#4263eb" />
            Strict Anonymity Guarantee
          </strong>
          <div className="muted" style={{ marginTop: 4 }}>
            Your name, email, user ID, and department are <b>never saved</b> with your suggestion, notification, or audit log.
            Management is automatically notified when a new anonymous suggestion arrives, and only authorised management can read it.
          </div>
        </div>

        <form onSubmit={handleSubmit}>
          <div className="grid" style={{ gridTemplateColumns: "minmax(0,1fr) minmax(0,2fr)" }}>
            <div className="field">
              <label>Category</label>
              <select value={category} onChange={(e) => setCategory(e.target.value)}>
                {CATEGORIES.map((c) => (
                  <option key={c.value} value={c.value}>{c.label}</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>Short title (optional)</label>
              <input
                maxLength={140}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Flexible remote day on Fridays"
              />
            </div>
          </div>

          <div className="field">
            <label>Your anonymous suggestion</label>
            <textarea
              required
              rows={5}
              maxLength={4000}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="Write freely — avoid including personal details if you want to stay completely unidentifiable…"
            />
          </div>

          <button className="btn" disabled={busy || !orgId || !message.trim()}>
            {busy ? "Sending anonymously…" : "Send Anonymous Suggestion"}
          </button>
        </form>
      </section>

      {isManagement && (
        <section className="panel" style={{ marginTop: 20 }}>
          <div className="section-head" style={{ flexWrap: "wrap", marginBottom: 14 }}>
            <div>
              <h2 style={{ margin: 0 }}>Management Inbox ({visibleSuggestions.length})</h2>
              <p className="muted" style={{ margin: "4px 0 0", fontSize: 13 }}>
                All submissions are strictly anonymous — sender identity is never stored or displayed.
              </p>
            </div>
            <select
              aria-label="Filter suggestions by status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              style={{ border: "1px solid #dce1ea", borderRadius: 10, padding: "8px 11px", background: "white" }}
            >
              <option value="all">All statuses</option>
              {STATUS_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>{opt.label}</option>
              ))}
            </select>
          </div>

          <div style={{ display: "grid", gap: 14 }}>
            {visibleSuggestions.map((item) => (
              <article key={item.id} style={{ border: "1px solid var(--line)", borderRadius: 13, padding: 16 }}>
                <div className="row" style={{ flexWrap: "wrap" }}>
                  <div>
                    <span className="pill" style={{ marginRight: 8 }}>{item.category}</span>
                    <strong>{item.title || "Anonymous Suggestion"}</strong>
                  </div>
                  <div className="row" style={{ gap: 8 }}>
                    <span className="muted" style={{ fontSize: 12 }}>
                      From: <b>Anonymous Staff</b>
                      {item.createdAt?.toDate ? ` · ${item.createdAt.toDate().toLocaleString()}` : ""}
                    </span>
                    <span className="pill">{item.status}</span>
                  </div>
                </div>

                <p style={{ margin: "10px 0 12px", whiteSpace: "pre-wrap", lineHeight: 1.6 }}>
                  {item.message}
                </p>

                <div style={{ display: "grid", gridTemplateColumns: "180px 1fr auto", gap: 10, alignItems: "end" }}>
                  <div className="field" style={{ margin: 0 }}>
                    <label>Status</label>
                    <select
                      value={draftStatus[item.id] ?? item.status}
                      onChange={(e) =>
                        setDraftStatus((prev) => ({
                          ...prev,
                          [item.id]: e.target.value as SuggestionItem["status"],
                        }))
                      }
                    >
                      {STATUS_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>{opt.label}</option>
                      ))}
                    </select>
                  </div>
                  <div className="field" style={{ margin: 0 }}>
                    <label>Internal management note / action taken</label>
                    <input
                      value={draftNote[item.id] !== undefined ? draftNote[item.id] : item.managementResponse || ""}
                      onChange={(e) => setDraftNote((prev) => ({ ...prev, [item.id]: e.target.value }))}
                      placeholder="Track follow-up action…"
                    />
                  </div>
                  <button
                    type="button"
                    className="btn secondary"
                    disabled={busy}
                    onClick={() => handleSaveReview(item)}
                  >
                    Save
                  </button>
                </div>
              </article>
            ))}

            {!visibleSuggestions.length && (
              <p className="muted" style={{ marginBottom: 0 }}>
                No anonymous suggestions match this filter yet.
              </p>
            )}
          </div>
        </section>
      )}
    </main>
  );
}
