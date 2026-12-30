"use client";

import { useCallback, useEffect, useState } from "react";
import { collection, doc, getDoc, getDocs, orderBy, query, where } from "firebase/firestore";
import { auth, db } from "@/lib/firebase/client";
import {
  addOrgDocumentVersion,
  adjustInventoryStock,
  askOrgAssistant,
  createModuleRecord,
  createOrgDocument,
  runAutomationRules,
  updateModuleRecordStatus,
  updateOrganizationPlan,
  upsertInventoryItem,
} from "@/lib/firebase/callables";
import { resolveActiveOrganization } from "@/lib/firebase/workspace";
import { uploadMediaToCloudinary } from "@/lib/firebase/uploads";
import { EmptyWorkspace } from "@/components/empty-workspace";

type TabKey =
  | "communication"
  | "documents"
  | "performance"
  | "crm"
  | "supply"
  | "automation"
  | "governance"
  | "assistant";

const TABS: Array<{ key: TabKey; label: string }> = [
  { key: "communication", label: "Communication" },
  { key: "documents", label: "Documents & KB" },
  { key: "performance", label: "Performance" },
  { key: "crm", label: "CRM" },
  { key: "supply", label: "Procurement, Inventory & Assets" },
  { key: "automation", label: "Workflows & Automation" },
  { key: "governance", label: "Governance & SaaS" },
  { key: "assistant", label: "AI Assistant" },
];

export default function EnterpriseSuitePage() {
  const [tab, setTab] = useState<TabKey>("communication");
  const [orgId, setOrgId] = useState("");
  const [superAdmin, setSuperAdmin] = useState(false);
  const [orgDoc, setOrgDoc] = useState<any>(null);
  const [members, setMembers] = useState<any[]>([]);

  const [announcements, setAnnouncements] = useState<any[]>([]);
  const [messages, setMessages] = useState<any[]>([]);
  const [notifications, setNotifications] = useState<any[]>([]);
  const [documents, setDocuments] = useState<any[]>([]);
  const [kbArticles, setKbArticles] = useState<any[]>([]);
  const [kpis, setKpis] = useState<any[]>([]);
  const [reviews, setReviews] = useState<any[]>([]);
  const [deals, setDeals] = useState<any[]>([]);
  const [suppliers, setSuppliers] = useState<any[]>([]);
  const [purchaseOrders, setPurchaseOrders] = useState<any[]>([]);
  const [inventory, setInventory] = useState<any[]>([]);
  const [assets, setAssets] = useState<any[]>([]);
  const [workflows, setWorkflows] = useState<any[]>([]);
  const [rules, setRules] = useState<any[]>([]);
  const [policies, setPolicies] = useState<any[]>([]);

  // Form states
  const [form, setForm] = useState<Record<string, string>>({});
  const [repoFile, setRepoFile] = useState<File | null>(null);
  const [assistantQuestion, setAssistantQuestion] = useState("");
  const [assistantAnswer, setAssistantAnswer] = useState("");
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const setField = (k: string, v: string) => setForm((f) => ({ ...f, [k]: v }));

  const load = useCallback(async () => {
    if (!db || !auth?.currentUser) return;
    const { orgId: id, isSuperAdmin } = await resolveActiveOrganization();
    setSuperAdmin(isSuperAdmin);
    if (!id) {
      setLoaded(true);
      return;
    }
    setOrgId(id);

    const uid = auth.currentUser.uid;
    const fetchCol = (col: string) =>
      getDocs(query(collection(db!, "organizations", id, col), orderBy("createdAt", "desc")))
        .then((s) => s.docs.map((x) => ({ id: x.id, ...x.data() })))
        .catch(() => []);

    const [
      orgSnap,
      myMemberSnap,
      mSnap,
      ann,
      msg,
      notifSnap,
      docs,
      kb,
      kpiList,
      dealList,
      supList,
      poList,
      invList,
      assetList,
      wfList,
      ruleList,
      polList,
    ] = await Promise.all([
      getDoc(doc(db, "organizations", id)),
      getDoc(doc(db, "organizations", id, "members", uid)),
      getDocs(collection(db, "organizations", id, "members")),
      fetchCol("announcements"),
      fetchCol("messages"),
      getDocs(query(collection(db, "organizations", id, "notifications"), where("recipientUid", "in", [uid, "__all__"]))),
      fetchCol("documents"),
      fetchCol("kbArticles"),
      fetchCol("kpis"),
      fetchCol("crmDeals"),
      fetchCol("suppliers"),
      fetchCol("purchaseOrders"),
      fetchCol("inventory"),
      fetchCol("assets"),
      fetchCol("workflows"),
      fetchCol("automationRules"),
      fetchCol("policies"),
    ]);

    const myRole = myMemberSnap.exists() ? (myMemberSnap.get("role") as string) : "staff";
    const canReadAllReviews =
      isSuperAdmin || ["owner", "executive", "hr_admin", "department_head", "team_lead"].includes(myRole);
    const revSnap = canReadAllReviews
      ? await getDocs(query(collection(db, "organizations", id, "performanceReviews"), orderBy("createdAt", "desc"))).catch(() => null)
      : await getDocs(query(collection(db, "organizations", id, "performanceReviews"), where("employeeUid", "==", uid))).catch(() => null);
    const revList = revSnap ? revSnap.docs.map((x) => ({ id: x.id, ...x.data() })) : [];

    const notif = notifSnap.docs
      .map((x) => ({ id: x.id, ...(x.data() as any) }))
      .sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));

    if (orgSnap.exists()) setOrgDoc({ id: orgSnap.id, ...orgSnap.data() });
    setMembers(mSnap.docs.map((x) => ({ uid: x.id, ...x.data() })));
    setAnnouncements(ann);
    setMessages(msg);
    setNotifications(notif);
    setDocuments(docs);
    setKbArticles(kb);
    setKpis(kpiList);
    setReviews(revList);
    setDeals(dealList);
    setSuppliers(supList);
    setPurchaseOrders(poList);
    setInventory(invList);
    setAssets(assetList);
    setWorkflows(wfList);
    setRules(ruleList);
    setPolicies(polList);
    setLoaded(true);
  }, []);

  useEffect(() => {
    load().catch((e) => setError(e.message));
  }, [load]);

  async function submitKind(e: React.FormEvent, kind: string, record: Record<string, unknown>, resetKeys: string[]) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await createModuleRecord({ organizationId: orgId, kind, record });
      setForm((prev) => {
        const next = { ...prev };
        for (const k of resetKeys) delete next[k];
        return next;
      });
      setNotice("Saved successfully.");
      await load();
    } catch (err: any) {
      setError(err.message || "Could not save record.");
    } finally {
      setBusy(false);
    }
  }

  async function patchKind(kind: string, recordId: string, patch: Record<string, unknown>) {
    setBusy(true);
    setError("");
    try {
      await updateModuleRecordStatus({ organizationId: orgId, kind, recordId, patch });
      await load();
    } catch (err: any) {
      setError(err.message || "Could not update record.");
    } finally {
      setBusy(false);
    }
  }

  async function handleAskAssistant(e: React.FormEvent, overrideQ?: string) {
    e.preventDefault();
    const q = (overrideQ ?? assistantQuestion).trim();
    if (!q) return;
    setBusy(true);
    setError("");
    try {
      const res = await askOrgAssistant({ organizationId: orgId, question: q });
      setAssistantAnswer(res.answer);
    } catch (err: any) {
      setError(err.message || "Assistant error.");
    } finally {
      setBusy(false);
    }
  }

  const memberMap = new Map(members.map((m) => [m.uid, m.displayName || m.email]));

  return (
    <main className="container">
      <div className="section-head">
        <div>
          <p className="muted" style={{ margin: 0 }}>ENTERPRISE SUITE</p>
          <h1>Business Modules & Intelligence</h1>
          <p className="muted">Communication, Documents, Performance, CRM, Supply Chain, Automation, Governance & AI.</p>
        </div>
      </div>

      <div className="nav" style={{ marginBottom: 18 }}>
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => { setTab(t.key); setError(""); setNotice(""); }}
            className={tab === t.key ? "btn" : "btn secondary"}
          >
            {t.label}
          </button>
        ))}
      </div>

      <EmptyWorkspace visible={loaded && !orgId} />
      {error && <p className="error">{error}</p>}
      {notice && <p className="success">{notice}</p>}

      {tab === "communication" && (
        <div className="grid" style={{ gridTemplateColumns: "1fr 1fr" }}>
          <section className="panel">
            <h2 style={{ marginTop: 0 }}>Announcements ({announcements.length})</h2>
            <form onSubmit={(e) => submitKind(e, "announcement", { title: form.annTitle, body: form.annBody, priority: form.annPriority || "normal" }, ["annTitle", "annBody"])}>
              <div className="field"><label>Title</label><input required value={form.annTitle || ""} onChange={(e) => setField("annTitle", e.target.value)} /></div>
              <div className="field"><label>Priority</label><select value={form.annPriority || "normal"} onChange={(e) => setField("annPriority", e.target.value)}><option value="normal">Normal</option><option value="important">Important</option><option value="urgent">Urgent</option></select></div>
              <div className="field"><label>Message</label><textarea required rows={3} value={form.annBody || ""} onChange={(e) => setField("annBody", e.target.value)} /></div>
              <button className="btn" disabled={busy || !orgId}>Post announcement</button>
            </form>
            {announcements.map((a) => (
              <div key={a.id} style={{ padding: "10px 0", borderBottom: "1px solid var(--line)" }}>
                <div className="row"><b>{a.title}</b><span className="pill">{a.priority}</span></div>
                <p className="muted" style={{ margin: "4px 0 0", fontSize: 13 }}>{a.body}</p>
              </div>
            ))}
          </section>

          <section className="panel">
            <h2 style={{ marginTop: 0 }}>Team channel & notifications</h2>
            <form onSubmit={(e) => submitKind(e, "message", { channel: form.msgChannel || "general", body: form.msgBody }, ["msgBody"])}>
              <div className="row">
                <input value={form.msgChannel || "general"} onChange={(e) => setField("msgChannel", e.target.value)} placeholder="Channel (#general)" style={{ width: 130, border: "1px solid #dce1ea", borderRadius: 10, padding: "9px 11px" }} />
                <input required value={form.msgBody || ""} onChange={(e) => setField("msgBody", e.target.value)} placeholder="Send message to team…" style={{ flex: 1, border: "1px solid #dce1ea", borderRadius: 10, padding: "9px 11px" }} />
                <button className="btn" disabled={busy || !orgId}>Send</button>
              </div>
            </form>
            {messages.slice(0, 10).map((m) => (
              <div key={m.id} style={{ padding: "8px 0", borderBottom: "1px solid var(--line)", fontSize: 13 }}>
                <span className="pill">#{m.channel}</span> <b>{m.createdByName}</b>: {m.body}
              </div>
            ))}
            <h3 style={{ marginTop: 18 }}>Notifications ({notifications.filter((n) => !n.recipientUid || n.recipientUid === auth?.currentUser?.uid).length})</h3>
            {notifications
              .filter((n) => !n.recipientUid || n.recipientUid === auth?.currentUser?.uid)
              .slice(0, 8)
              .map((n) => (
                <div key={n.id} style={{ padding: "7px 0", borderBottom: "1px solid var(--line)", fontSize: 13 }}>
                  <b>{n.title}</b>: <span className="muted">{n.message}</span>
                </div>
              ))}
          </section>
        </div>
      )}

      {tab === "documents" && (
        <div className="grid" style={{ gridTemplateColumns: "1fr 1fr" }}>
          <section className="panel">
            <h2 style={{ marginTop: 0 }}>Document repository ({documents.length})</h2>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setBusy(true);
                setError("");
                try {
                  let url = (form.docUrl || "").trim();
                  let publicId = "";
                  if (repoFile) {
                    const uploaded = await uploadMediaToCloudinary(repoFile, `orfice/${orgId}/documents`);
                    url = uploaded.url;
                    publicId = uploaded.publicId;
                  }
                  if (!url) throw new Error("Upload a file or paste a URL.");
                  await createOrgDocument({
                    organizationId: orgId,
                    title: form.docTitle || repoFile?.name || "Document",
                    category: form.docCat || "Policy",
                    url,
                    publicId: publicId || undefined,
                  });
                  setForm((p) => ({ ...p, docTitle: "", docUrl: "" }));
                  setRepoFile(null);
                  setNotice("Document added.");
                  await load();
                } catch (err: any) {
                  setError(err.message);
                } finally {
                  setBusy(false);
                }
              }}
            >
              <div className="field"><label>Document title</label><input required={!repoFile} value={form.docTitle || ""} onChange={(e) => setField("docTitle", e.target.value)} /></div>
              <div className="field"><label>Category</label><input value={form.docCat || "Policy"} onChange={(e) => setField("docCat", e.target.value)} /></div>
              <div className="field"><label>Upload file / image via Cloudinary</label><input type="file" onChange={(e) => setRepoFile(e.target.files?.[0] || null)} /></div>
              <div className="field"><label>Or paste file URL</label><input type="url" required={!repoFile} value={form.docUrl || ""} onChange={(e) => setField("docUrl", e.target.value)} placeholder="https://..." /></div>
              <button className="btn" disabled={busy || !orgId}>Save document (v1)</button>
            </form>
            {documents.map((d) => (
              <div key={d.id} style={{ padding: "10px 0", borderBottom: "1px solid var(--line)" }}>
                <div className="row">
                  <a href={d.url} target="_blank" rel="noreferrer"><b>{d.title}</b></a>
                  <span className="pill">v{d.version || 1}</span>
                </div>
                <div className="row" style={{ marginTop: 6, flexWrap: "wrap" }}>
                  <input placeholder="New version URL" value={form[`ver_${d.id}`] || ""} onChange={(e) => setField(`ver_${d.id}`, e.target.value)} style={{ flex: 1, border: "1px solid #dce1ea", borderRadius: 8, padding: "6px 9px" }} />
                  <label className="btn secondary" style={{ cursor: "pointer", padding: "6px 10px" }}>
                    Upload v{(d.version || 1) + 1}
                    <input
                      type="file"
                      style={{ display: "none" }}
                      onChange={async (e) => {
                        const f = e.target.files?.[0];
                        if (!f) return;
                        setBusy(true);
                        try {
                          const uploaded = await uploadMediaToCloudinary(f, `orfice/${orgId}/documents`);
                          await addOrgDocumentVersion({ organizationId: orgId, documentId: d.id, url: uploaded.url, publicId: uploaded.publicId, note: f.name });
                          await load();
                        } catch (err: any) {
                          setError(err.message);
                        } finally {
                          setBusy(false);
                        }
                      }}
                    />
                  </label>
                  <button
                    className="btn secondary"
                    disabled={busy || !form[`ver_${d.id}`]}
                    onClick={async () => {
                      setBusy(true);
                      try {
                        await addOrgDocumentVersion({ organizationId: orgId, documentId: d.id, url: form[`ver_${d.id}`] });
                        setField(`ver_${d.id}`, "");
                        await load();
                      } catch (err: any) {
                        setError(err.message);
                      } finally {
                        setBusy(false);
                      }
                    }}
                  >
                    Bump version
                  </button>
                </div>
              </div>
            ))}
          </section>

          <section className="panel">
            <h2 style={{ marginTop: 0 }}>Knowledge base ({kbArticles.length})</h2>
            <form onSubmit={(e) => submitKind(e, "kbArticle", { title: form.kbTitle, category: form.kbCat || "SOP", content: form.kbBody }, ["kbTitle", "kbBody"])}>
              <div className="field"><label>Article title</label><input required value={form.kbTitle || ""} onChange={(e) => setField("kbTitle", e.target.value)} /></div>
              <div className="field"><label>Category</label><input value={form.kbCat || "SOP"} onChange={(e) => setField("kbCat", e.target.value)} /></div>
              <div className="field"><label>Content</label><textarea required rows={4} value={form.kbBody || ""} onChange={(e) => setField("kbBody", e.target.value)} /></div>
              <button className="btn" disabled={busy || !orgId}>Publish article</button>
            </form>
            {kbArticles.map((k) => (
              <div key={k.id} style={{ padding: "10px 0", borderBottom: "1px solid var(--line)" }}>
                <b>{k.title}</b> <span className="pill">{k.category}</span>
                <p className="muted" style={{ margin: "4px 0 0", fontSize: 13 }}>{k.content}</p>
              </div>
            ))}
          </section>
        </div>
      )}

      {tab === "performance" && (
        <div className="grid" style={{ gridTemplateColumns: "1fr 1fr" }}>
          <section className="panel">
            <h2 style={{ marginTop: 0 }}>KPIs & targets ({kpis.length})</h2>
            <form onSubmit={(e) => submitKind(e, "kpi", { title: form.kpiTitle, targetValue: form.kpiTarget || 100, currentValue: form.kpiCurrent || 0, unit: form.kpiUnit || "%" }, ["kpiTitle"])}>
              <div className="field"><label>KPI name</label><input required value={form.kpiTitle || ""} onChange={(e) => setField("kpiTitle", e.target.value)} placeholder="Monthly on-time delivery" /></div>
              <div className="grid" style={{ gridTemplateColumns: "1fr 1fr 1fr" }}>
                <div className="field"><label>Target</label><input type="number" value={form.kpiTarget || "100"} onChange={(e) => setField("kpiTarget", e.target.value)} /></div>
                <div className="field"><label>Current</label><input type="number" value={form.kpiCurrent || "0"} onChange={(e) => setField("kpiCurrent", e.target.value)} /></div>
                <div className="field"><label>Unit</label><input value={form.kpiUnit || "%"} onChange={(e) => setField("kpiUnit", e.target.value)} /></div>
              </div>
              <button className="btn" disabled={busy || !orgId}>Create KPI</button>
            </form>
            {kpis.map((k) => (
              <div key={k.id} className="row" style={{ padding: "9px 0", borderBottom: "1px solid var(--line)" }}>
                <span><b>{k.title}</b> ({k.currentValue}/{k.targetValue} {k.unit})</span>
                <button className="btn secondary" onClick={() => patchKind("kpi", k.id, { currentValue: Number(k.currentValue || 0) + 5 })}>+5</button>
              </div>
            ))}
          </section>

          <section className="panel">
            <h2 style={{ marginTop: 0 }}>Assessments & improvement plans ({reviews.length})</h2>
            <form onSubmit={(e) => submitKind(e, "performanceReview", { employeeUid: form.revUid ?? (members[0]?.uid || ""), period: form.revPeriod ?? "Q4 2026", rating: form.revRating ?? 4, summary: form.revSummary, improvementPlan: form.revPip || "" }, ["revSummary", "revPip"])}>
              <div className="field"><label>Employee</label><select value={form.revUid ?? (members[0]?.uid || "")} onChange={(e) => setField("revUid", e.target.value)}>{members.map((m) => <option key={m.uid} value={m.uid}>{m.displayName || m.email}</option>)}</select></div>
              <div className="grid" style={{ gridTemplateColumns: "1fr 1fr" }}>
                <div className="field"><label>Period</label><input required value={form.revPeriod ?? "Q4 2026"} onChange={(e) => setField("revPeriod", e.target.value)} /></div>
                <div className="field"><label>Rating (1-5)</label><input type="number" min={1} max={5} value={form.revRating ?? "4"} onChange={(e) => setField("revRating", e.target.value)} /></div>
              </div>
              <div className="field"><label>Assessment summary</label><textarea required rows={2} value={form.revSummary || ""} onChange={(e) => setField("revSummary", e.target.value)} /></div>
              <div className="field"><label>Improvement plan (optional)</label><input value={form.revPip || ""} onChange={(e) => setField("revPip", e.target.value)} /></div>
              <button className="btn" disabled={busy || !orgId || !members.length}>Save review</button>
            </form>
            {reviews.map((r) => (
              <div key={r.id} style={{ padding: "9px 0", borderBottom: "1px solid var(--line)", fontSize: 13 }}>
                <b>{memberMap.get(r.employeeUid) || r.employeeUid}</b> · {r.period} · <span className="pill">{r.rating}/5</span>
                <div className="muted">{r.summary}</div>
              </div>
            ))}
          </section>
        </div>
      )}

      {tab === "crm" && (
        <section className="panel">
          <h2 style={{ marginTop: 0 }}>CRM & sales pipeline ({deals.length})</h2>
          <form onSubmit={(e) => submitKind(e, "crmDeal", { customerName: form.crmCustomer, contactEmail: form.crmEmail || "", title: form.crmTitle, stage: form.crmStage || "lead", value: form.crmValue || 0, nextFollowUp: form.crmFollowUp || "" }, ["crmCustomer", "crmEmail", "crmTitle", "crmValue", "crmFollowUp"])} className="grid">
            <div className="field"><label>Customer / account</label><input required value={form.crmCustomer || ""} onChange={(e) => setField("crmCustomer", e.target.value)} /></div>
            <div className="field"><label>Deal title</label><input required value={form.crmTitle || ""} onChange={(e) => setField("crmTitle", e.target.value)} /></div>
            <div className="field"><label>Deal value</label><input type="number" min={0} value={form.crmValue || "0"} onChange={(e) => setField("crmValue", e.target.value)} /></div>
            <div className="field"><label>Contact email</label><input type="email" value={form.crmEmail || ""} onChange={(e) => setField("crmEmail", e.target.value)} /></div>
            <div className="field"><label>Stage</label><select value={form.crmStage || "lead"} onChange={(e) => setField("crmStage", e.target.value)}><option value="lead">Lead</option><option value="qualified">Qualified</option><option value="proposal">Proposal</option><option value="negotiation">Negotiation</option><option value="won">Won</option><option value="lost">Lost</option></select></div>
            <div className="field"><label>Next follow-up</label><input type="date" value={form.crmFollowUp || ""} onChange={(e) => setField("crmFollowUp", e.target.value)} /></div>
            <div><button className="btn" disabled={busy || !orgId}>Add deal</button></div>
          </form>
          <div className="table-wrap" style={{ marginTop: 14 }}>
            <table className="table">
              <thead><tr><th>Customer</th><th>Deal</th><th>Value</th><th>Follow-up</th><th>Stage</th></tr></thead>
              <tbody>
                {deals.map((d) => (
                  <tr key={d.id}>
                    <td><b>{d.customerName}</b><div className="muted">{d.contactEmail}</div></td>
                    <td>{d.title}</td>
                    <td>{Number(d.value || 0).toLocaleString()}</td>
                    <td>{d.nextFollowUp || "—"}</td>
                    <td>
                      <select value={d.stage} onChange={(e) => patchKind("crmDeal", d.id, { stage: e.target.value })}>
                        <option value="lead">Lead</option><option value="qualified">Qualified</option><option value="proposal">Proposal</option><option value="negotiation">Negotiation</option><option value="won">Won</option><option value="lost">Lost</option>
                      </select>
                    </td>
                  </tr>
                ))}
                {!deals.length && <tr><td colSpan={5} className="muted">No CRM deals logged yet.</td></tr>}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {tab === "supply" && (
        <div className="grid">
          <section className="panel">
            <h2 style={{ marginTop: 0 }}>Procurement ({purchaseOrders.length})</h2>
            <form onSubmit={(e) => submitKind(e, "supplier", { name: form.supName, contactEmail: form.supEmail || "", category: form.supCat || "General" }, ["supName", "supEmail"])}>
              <div className="row"><input required value={form.supName || ""} onChange={(e) => setField("supName", e.target.value)} placeholder="Add supplier name" style={{ flex: 1, border: "1px solid #dce1ea", borderRadius: 8, padding: "8px 10px" }} /><button className="btn secondary" disabled={busy}>+ Supplier</button></div>
            </form>
            <form onSubmit={(e) => submitKind(e, "purchaseOrder", { title: form.poTitle, supplierName: (form.poSup ?? suppliers[0]?.name) || "Default Supplier", amount: form.poAmt || 0 }, ["poTitle", "poAmt"])} style={{ marginTop: 12 }}>
              <div className="field"><label>PO item</label><input required value={form.poTitle || ""} onChange={(e) => setField("poTitle", e.target.value)} placeholder="10 laptops" /></div>
              <div className="field"><label>Supplier</label><input required value={form.poSup ?? (suppliers[0]?.name || "")} onChange={(e) => setField("poSup", e.target.value)} /></div>
              <div className="field"><label>Amount</label><input type="number" min={0} value={form.poAmt || "0"} onChange={(e) => setField("poAmt", e.target.value)} /></div>
              <button className="btn" disabled={busy}>Create purchase order</button>
            </form>
            {purchaseOrders.map((po) => (
              <div key={po.id} className="row" style={{ padding: "8px 0", borderBottom: "1px solid var(--line)", fontSize: 13 }}>
                <span><b>{po.title}</b> ({po.supplierName})</span>
                <select value={po.status} onChange={(e) => patchKind("purchaseOrder", po.id, { status: e.target.value })}>
                  <option value="requested">Requested</option><option value="approved">Approved</option><option value="ordered">Ordered</option><option value="received">Received</option><option value="rejected">Rejected</option>
                </select>
              </div>
            ))}
          </section>

          <section className="panel">
            <h2 style={{ marginTop: 0 }}>Inventory ({inventory.length})</h2>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setBusy(true);
                try {
                  await upsertInventoryItem({ organizationId: orgId, sku: form.invSku || "", name: form.invName || "", warehouse: form.invWh || "Main", quantity: Number(form.invQty || 0), reorderLevel: Number(form.invReorder || 5) });
                  setForm((p) => ({ ...p, invSku: "", invName: "", invQty: "0" }));
                  await load();
                } catch (err: any) {
                  setError(err.message);
                } finally {
                  setBusy(false);
                }
              }}
            >
              <div className="field"><label>SKU</label><input required value={form.invSku || ""} onChange={(e) => setField("invSku", e.target.value)} placeholder="SKU-001" /></div>
              <div className="field"><label>Item name</label><input required value={form.invName || ""} onChange={(e) => setField("invName", e.target.value)} /></div>
              <div className="grid" style={{ gridTemplateColumns: "1fr 1fr" }}>
                <div className="field"><label>Qty</label><input type="number" min={0} value={form.invQty || "0"} onChange={(e) => setField("invQty", e.target.value)} /></div>
                <div className="field"><label>Reorder at</label><input type="number" min={0} value={form.invReorder || "5"} onChange={(e) => setField("invReorder", e.target.value)} /></div>
              </div>
              <button className="btn" disabled={busy}>Add stock item</button>
            </form>
            {inventory.map((item) => (
              <div key={item.id} className="row" style={{ padding: "8px 0", borderBottom: "1px solid var(--line)", fontSize: 13 }}>
                <span><b>{item.name}</b> ({item.sku}) · {item.quantity} left {item.quantity <= item.reorderLevel ? <span className="pill" style={{ background: "#fff1f0", color: "#b42318" }}>Low</span> : null}</span>
                <div className="row">
                  <button className="btn secondary" disabled={busy} onClick={() => adjustInventoryStock({ organizationId: orgId, itemId: item.id, delta: 1 }).then(load)}>+1</button>
                  <button className="btn secondary" disabled={busy || item.quantity <= 0} onClick={() => adjustInventoryStock({ organizationId: orgId, itemId: item.id, delta: -1 }).then(load)}>-1</button>
                </div>
              </div>
            ))}
          </section>

          <section className="panel">
            <h2 style={{ marginTop: 0 }}>Asset management ({assets.length})</h2>
            <form onSubmit={(e) => submitKind(e, "asset", { name: form.asName, assetTag: form.asTag, category: form.asCat || "Hardware", assignedToUid: form.asUid || "", status: form.asStatus || "available" }, ["asName", "asTag"])}>
              <div className="field"><label>Asset name</label><input required value={form.asName || ""} onChange={(e) => setField("asName", e.target.value)} placeholder="MacBook Pro 14" /></div>
              <div className="field"><label>Asset tag</label><input required value={form.asTag || ""} onChange={(e) => setField("asTag", e.target.value)} placeholder="AST-104" /></div>
              <div className="field"><label>Assign to</label><select value={form.asUid || ""} onChange={(e) => setField("asUid", e.target.value)}><option value="">Unassigned</option>{members.map((m) => <option key={m.uid} value={m.uid}>{m.displayName || m.email}</option>)}</select></div>
              <button className="btn" disabled={busy}>Register asset</button>
            </form>
            {assets.map((a) => (
              <div key={a.id} className="row" style={{ padding: "8px 0", borderBottom: "1px solid var(--line)", fontSize: 13 }}>
                <span><b>{a.name}</b> ({a.assetTag})</span>
                <select value={a.status} onChange={(e) => patchKind("asset", a.id, { status: e.target.value })}>
                  <option value="available">Available</option><option value="allocated">Allocated</option><option value="maintenance">Maintenance</option><option value="retired">Retired</option>
                </select>
              </div>
            ))}
          </section>
        </div>
      )}

      {tab === "automation" && (
        <div className="grid" style={{ gridTemplateColumns: "1fr 1fr" }}>
          <section className="panel">
            <h2 style={{ marginTop: 0 }}>Approval workflows ({workflows.length})</h2>
            <form onSubmit={(e) => submitKind(e, "workflow", { name: form.wfName, module: form.wfModule || "expenses", approvalLevels: form.wfLevels || 1, thresholdAmount: form.wfThreshold || 0, approverRole: form.wfRole || "executive" }, ["wfName"])}>
              <div className="field"><label>Workflow name</label><input required value={form.wfName || ""} onChange={(e) => setField("wfName", e.target.value)} placeholder="Expense > 50k executive signoff" /></div>
              <div className="grid" style={{ gridTemplateColumns: "1fr 1fr" }}>
                <div className="field"><label>Module</label><select value={form.wfModule || "expenses"} onChange={(e) => setField("wfModule", e.target.value)}><option value="expenses">Expenses</option><option value="leave">Leave</option><option value="procurement">Procurement</option><option value="tasks">Tasks</option></select></div>
                <div className="field"><label>Approval levels</label><input type="number" min={1} max={5} value={form.wfLevels || "1"} onChange={(e) => setField("wfLevels", e.target.value)} /></div>
              </div>
              <button className="btn" disabled={busy}>Save workflow</button>
            </form>
            {workflows.map((w) => (
              <div key={w.id} style={{ padding: "8px 0", borderBottom: "1px solid var(--line)", fontSize: 13 }}>
                <b>{w.name}</b> · <span className="pill">{w.module} · {w.approvalLevels} level(s)</span>
              </div>
            ))}
          </section>

          <section className="panel">
            <div className="section-head" style={{ marginBottom: 10 }}>
              <h2 style={{ margin: 0 }}>Automation engine ({rules.length})</h2>
              <button
                className="btn secondary"
                disabled={busy || !orgId}
                onClick={async () => {
                  setBusy(true);
                  try {
                    const res = await runAutomationRules({ organizationId: orgId });
                    setNotice(`Automation evaluated: ${res.executed} rule(s) triggered.`);
                    await load();
                  } catch (err: any) {
                    setError(err.message);
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                Run rules now
              </button>
            </div>
            <form onSubmit={(e) => submitKind(e, "automationRule", { name: form.arName, trigger: form.arTrigger || "overdue_tasks", actionType: form.arAction || "post_announcement", enabled: true }, ["arName"])}>
              <div className="field"><label>Rule name</label><input required value={form.arName || ""} onChange={(e) => setField("arName", e.target.value)} placeholder="Escalate overdue tasks" /></div>
              <div className="grid" style={{ gridTemplateColumns: "1fr 1fr" }}>
                <div className="field"><label>Trigger</label><select value={form.arTrigger || "overdue_tasks"} onChange={(e) => setField("arTrigger", e.target.value)}><option value="overdue_tasks">Overdue tasks</option><option value="low_inventory">Low inventory</option><option value="pending_approvals">Pending approvals</option></select></div>
                <div className="field"><label>Action</label><select value={form.arAction || "post_announcement"} onChange={(e) => setField("arAction", e.target.value)}><option value="post_announcement">Post announcement</option><option value="create_notification">Create notification</option><option value="escalate">Escalate</option></select></div>
              </div>
              <button className="btn" disabled={busy}>Create automation rule</button>
            </form>
            {rules.map((r) => (
              <div key={r.id} className="row" style={{ padding: "8px 0", borderBottom: "1px solid var(--line)", fontSize: 13 }}>
                <span><b>{r.name}</b> ({r.trigger} → {r.actionType})</span>
                <button className="btn secondary" onClick={() => patchKind("automationRule", r.id, { enabled: !r.enabled })}>{r.enabled ? "Disable" : "Enable"}</button>
              </div>
            ))}
          </section>
        </div>
      )}

      {tab === "governance" && (
        <div className="grid" style={{ gridTemplateColumns: "1fr 1fr" }}>
          <section className="panel">
            <h2 style={{ marginTop: 0 }}>Governance & access policies ({policies.length})</h2>
            <form onSubmit={(e) => submitKind(e, "policy", { title: form.polTitle, category: form.polCat || "Security", summary: form.polSummary }, ["polTitle", "polSummary"])}>
              <div className="field"><label>Policy title</label><input required value={form.polTitle || ""} onChange={(e) => setField("polTitle", e.target.value)} placeholder="Access & MFA Policy" /></div>
              <div className="field"><label>Category</label><input value={form.polCat || "Security"} onChange={(e) => setField("polCat", e.target.value)} /></div>
              <div className="field"><label>Summary</label><textarea required rows={3} value={form.polSummary || ""} onChange={(e) => setField("polSummary", e.target.value)} /></div>
              <button className="btn" disabled={busy}>Publish policy</button>
            </form>
            {policies.map((p) => (
              <div key={p.id} style={{ padding: "9px 0", borderBottom: "1px solid var(--line)", fontSize: 13 }}>
                <b>{p.title}</b> <span className="pill">{p.category} · {p.status}</span>
                <div className="muted">{p.summary}</div>
              </div>
            ))}
          </section>

          <section className="panel">
            <h2 style={{ marginTop: 0 }}>SaaS subscription & usage</h2>
            <p className="muted">Current plan: <b>{orgDoc?.plan || "starter"}</b> · Billing: <b>{orgDoc?.billingStatus || "active"}</b> · Seat usage: <b>{members.length}/{orgDoc?.seatLimit || 25}</b></p>
            {superAdmin ? (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setBusy(true);
                  try {
                    await updateOrganizationPlan({
                      organizationId: orgId,
                      plan: (form.plan || orgDoc?.plan || "starter") as any,
                      seatLimit: Number(form.seatLimit || orgDoc?.seatLimit || 25),
                      billingStatus: (form.billingStatus || orgDoc?.billingStatus || "active") as any,
                    });
                    setNotice("Subscription plan updated.");
                    await load();
                  } catch (err: any) {
                    setError(err.message);
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                <div className="field"><label>Plan tier</label><select value={form.plan || orgDoc?.plan || "starter"} onChange={(e) => setField("plan", e.target.value)}><option value="starter">Starter</option><option value="growth">Growth</option><option value="enterprise">Enterprise</option></select></div>
                <div className="field"><label>Seat limit</label><input type="number" min={1} value={form.seatLimit || String(orgDoc?.seatLimit || 25)} onChange={(e) => setField("seatLimit", e.target.value)} /></div>
                <div className="field"><label>Billing status</label><select value={form.billingStatus || orgDoc?.billingStatus || "active"} onChange={(e) => setField("billingStatus", e.target.value)}><option value="trial">Trial</option><option value="active">Active</option><option value="past_due">Past due</option></select></div>
                <button className="btn" disabled={busy}>Update tenant plan</button>
              </form>
            ) : (
              <p className="muted" style={{ fontSize: 13 }}>Contact your Platform Super Admin to change subscription tiers or seat limits.</p>
            )}
          </section>
        </div>
      )}

      {tab === "assistant" && (
        <section className="panel">
          <h2 style={{ marginTop: 0 }}>ORFFICE Organisational Assistant</h2>
          <p className="muted">Ask questions about live tasks, bottlenecks, expenses, inventory, or CRM pipeline.</p>
          <div className="row" style={{ justifyContent: "flex-start", flexWrap: "wrap", marginBottom: 12 }}>
            {["Give me an overall operational summary", "What tasks are overdue or at risk?", "What is our expense and budget status?", "Any low stock or CRM updates?"].map((prompt) => (
              <button key={prompt} type="button" className="btn secondary" onClick={(e) => { setAssistantQuestion(prompt); handleAskAssistant(e, prompt); }}>
                {prompt}
              </button>
            ))}
          </div>
          <form onSubmit={(e) => handleAskAssistant(e)} className="row">
            <input required value={assistantQuestion} onChange={(e) => setAssistantQuestion(e.target.value)} placeholder="Ask ORFFICE anything about your organisation…" style={{ flex: 1, border: "1px solid #dce1ea", borderRadius: 10, padding: "11px 13px" }} />
            <button className="btn" disabled={busy || !orgId}>Ask</button>
          </form>
          {assistantAnswer && (
            <pre style={{ whiteSpace: "pre-wrap", background: "#f7f9ff", border: "1px solid var(--line)", borderRadius: 12, padding: 16, marginTop: 16, fontFamily: "inherit" }}>
              {assistantAnswer}
            </pre>
          )}
        </section>
      )}
    </main>
  );
}
