"use client";

import { useCallback, useEffect, useState } from "react";
import { doc, getDoc } from "firebase/firestore";
import { Compass, Flag, HeartHandshake, Shield, Target, TrendingUp } from "lucide-react";
import { auth, db } from "@/lib/firebase/client";
import { updateCompanyCharter } from "@/lib/firebase/callables";
import { uploadMediaToCloudinary } from "@/lib/firebase/uploads";
import { resolveActiveOrganization } from "@/lib/firebase/workspace";
import { EmptyWorkspace } from "@/components/empty-workspace";
import type { CompanyCharter } from "@/lib/types";

const EMPTY_CHARTER: CompanyCharter = {
  vision: "",
  mission: "",
  coreValues: "",
  managementPolicy: "",
  goals: "",
  plans: "",
};

const EDIT_ROLES = new Set(["owner", "executive", "hr_admin"]);

export default function CultureAndCharterPage() {
  const [orgId, setOrgId] = useState("");
  const [orgName, setOrgName] = useState("Your Organisation");
  const [canEdit, setCanEdit] = useState(false);
  const [editing, setEditing] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [charter, setCharter] = useState<CompanyCharter>(EMPTY_CHARTER);

  const [vision, setVision] = useState("");
  const [mission, setMission] = useState("");
  const [coreValues, setCoreValues] = useState("");
  const [managementPolicy, setManagementPolicy] = useState("");
  const [goals, setGoals] = useState("");
  const [plans, setPlans] = useState("");
  const [policyFile, setPolicyFile] = useState<File | null>(null);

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
    const [orgSnap, memberSnap, charterSnap] = await Promise.all([
      getDoc(doc(db, "organizations", id)),
      getDoc(doc(db, "organizations", id, "members", uid)),
      getDoc(doc(db, "organizations", id, "settings", "charter")).catch(() => null),
    ]);

    if (orgSnap.exists()) setOrgName(String(orgSnap.get("name") || "Your Organisation"));
    const role = memberSnap.exists() ? String(memberSnap.get("role") || "staff") : "staff";
    setCanEdit(isSuperAdmin || EDIT_ROLES.has(role));

    if (charterSnap?.exists()) {
      const data = charterSnap.data() as CompanyCharter;
      const merged: CompanyCharter = {
        vision: data.vision || "",
        mission: data.mission || "",
        coreValues: data.coreValues || "",
        managementPolicy: data.managementPolicy || "",
        goals: data.goals || "",
        plans: data.plans || "",
        policyUrl: data.policyUrl,
        policyPublicId: data.policyPublicId,
        policyFileName: data.policyFileName,
        updatedByName: data.updatedByName,
        updatedAt: data.updatedAt,
      };
      setCharter(merged);
      setVision(merged.vision);
      setMission(merged.mission);
      setCoreValues(merged.coreValues);
      setManagementPolicy(merged.managementPolicy);
      setGoals(merged.goals);
      setPlans(merged.plans);
    }
    setLoaded(true);
  }, []);

  useEffect(() => {
    load().catch((e) => setError(e.message || "Could not load company charter."));
  }, [load]);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      let uploaded: { url: string; publicId: string; fileName: string } | null = null;
      if (policyFile) {
        uploaded = await uploadMediaToCloudinary(policyFile, `orfice/${orgId}/charter`);
      }
      await updateCompanyCharter({
        organizationId: orgId,
        vision,
        mission,
        coreValues,
        managementPolicy,
        goals,
        plans,
        ...(uploaded
          ? {
              policyUrl: uploaded.url,
              policyPublicId: uploaded.publicId,
              policyFileName: uploaded.fileName,
            }
          : {}),
      });
      setPolicyFile(null);
      setEditing(false);
      setNotice("Company vision, mission, policy, goals, and plans updated for all staff.");
      await load();
    } catch (e: any) {
      setError(e.message || "Could not save company charter.");
    } finally {
      setBusy(false);
    }
  }

  const hasContent = Boolean(
    charter.vision ||
      charter.mission ||
      charter.coreValues ||
      charter.managementPolicy ||
      charter.goals ||
      charter.plans ||
      charter.policyUrl
  );

  return (
    <main className="container">
      <div className="section-head">
        <div>
          <p className="muted" style={{ margin: 0 }}>COMPANY CHARTER & DIRECTION</p>
          <h1>{orgName} — Vision, Mission & Policies</h1>
          <p className="muted">
            Always visible to every member so the entire team stays aligned on values, management policy, goals, and strategic plans.
          </p>
        </div>
        <div className="row no-print">
          <button type="button" className="btn secondary" onClick={() => window.print()}>
            Print / PDF
          </button>
          {canEdit && (
            <button type="button" className="btn" onClick={() => setEditing((v) => !v)}>
              {editing ? "Close editor" : hasContent ? "Edit charter" : "Upload charter"}
            </button>
          )}
        </div>
      </div>

      <EmptyWorkspace visible={loaded && !orgId} />
      {error && <p className="error">{error}</p>}
      {notice && <p className="success">{notice}</p>}

      {editing && canEdit && (
        <section className="panel no-print" style={{ marginBottom: 20, borderColor: "#b8c7ff" }}>
          <h2 style={{ marginTop: 0 }}>Publish / Update Company Charter</h2>
          <form onSubmit={handleSave}>
            <div className="grid" style={{ gridTemplateColumns: "1fr 1fr" }}>
              <div className="field">
                <label>Vision statement</label>
                <textarea rows={3} value={vision} onChange={(e) => setVision(e.target.value)} placeholder="Where is the company heading?" />
              </div>
              <div className="field">
                <label>Mission statement</label>
                <textarea rows={3} value={mission} onChange={(e) => setMission(e.target.value)} placeholder="Why does the company exist and who do we serve?" />
              </div>
            </div>

            <div className="field">
              <label>Core values (one per line or paragraph)</label>
              <textarea rows={4} value={coreValues} onChange={(e) => setCoreValues(e.target.value)} placeholder="Integrity&#10;Excellence&#10;Accountability&#10;Teamwork" />
            </div>

            <div className="field">
              <label>Management policy</label>
              <textarea rows={5} value={managementPolicy} onChange={(e) => setManagementPolicy(e.target.value)} placeholder="Key operational standards, code of conduct, attendance, and leadership expectations…" />
            </div>

            <div className="grid" style={{ gridTemplateColumns: "1fr 1fr" }}>
              <div className="field">
                <label>Company goals (quarterly / annual)</label>
                <textarea rows={4} value={goals} onChange={(e) => setGoals(e.target.value)} placeholder="List measurable company goals…" />
              </div>
              <div className="field">
                <label>Strategic plans & roadmap</label>
                <textarea rows={4} value={plans} onChange={(e) => setPlans(e.target.value)} placeholder="Outline key initiatives, priorities, and milestones…" />
              </div>
            </div>

            <div className="field">
              <label>Attach full handbook / policy PDF or document (optional, Cloudinary)</label>
              <input type="file" accept=".pdf,.doc,.docx,image/*" onChange={(e) => setPolicyFile(e.target.files?.[0] || null)} />
            </div>

            <div className="row" style={{ justifyContent: "flex-start" }}>
              <button className="btn" disabled={busy || !orgId}>
                {busy ? "Publishing…" : "Publish for all staff"}
              </button>
              <button type="button" className="btn secondary" onClick={() => setEditing(false)}>
                Cancel
              </button>
            </div>
          </form>
        </section>
      )}

      {loaded && !hasContent && !editing && (
        <section className="panel" style={{ textAlign: "center", padding: 36 }}>
          <h2 style={{ marginTop: 0 }}>No company charter published yet</h2>
          <p className="muted">
            {canEdit
              ? "Click Upload charter above to share your company's vision, mission, core values, management policy, goals, and plans with all staff."
              : "Management has not published the company vision, mission, and policies yet."}
          </p>
        </section>
      )}

      {hasContent && (
        <div style={{ display: "grid", gap: 18 }}>
          <div className="grid" style={{ gridTemplateColumns: "1fr 1fr" }}>
            <section className="panel">
              <div className="row" style={{ justifyContent: "flex-start", gap: 8, marginBottom: 8 }}>
                <Compass size={19} color="#4263eb" />
                <h2 style={{ margin: 0 }}>Our Vision</h2>
              </div>
              <p style={{ margin: 0, whiteSpace: "pre-wrap", lineHeight: 1.65 }}>
                {charter.vision || "Not specified yet."}
              </p>
            </section>

            <section className="panel">
              <div className="row" style={{ justifyContent: "flex-start", gap: 8, marginBottom: 8 }}>
                <Flag size={19} color="#4263eb" />
                <h2 style={{ margin: 0 }}>Our Mission</h2>
              </div>
              <p style={{ margin: 0, whiteSpace: "pre-wrap", lineHeight: 1.65 }}>
                {charter.mission || "Not specified yet."}
              </p>
            </section>
          </div>

          <section className="panel">
            <div className="row" style={{ justifyContent: "flex-start", gap: 8, marginBottom: 8 }}>
              <HeartHandshake size={19} color="#4263eb" />
              <h2 style={{ margin: 0 }}>Core Values</h2>
            </div>
            <p style={{ margin: 0, whiteSpace: "pre-wrap", lineHeight: 1.7 }}>
              {charter.coreValues || "Not specified yet."}
            </p>
          </section>

          <section className="panel">
            <div className="row" style={{ justifyContent: "space-between", flexWrap: "wrap", marginBottom: 8 }}>
              <div className="row" style={{ justifyContent: "flex-start", gap: 8 }}>
                <Shield size={19} color="#4263eb" />
                <h2 style={{ margin: 0 }}>Management Policy</h2>
              </div>
              {charter.policyUrl && (
                <a href={charter.policyUrl} target="_blank" rel="noreferrer" className="btn secondary no-print">
                  Open {charter.policyFileName || "Policy Document"} →
                </a>
              )}
            </div>
            <p style={{ margin: 0, whiteSpace: "pre-wrap", lineHeight: 1.7 }}>
              {charter.managementPolicy || "Not specified yet."}
            </p>
          </section>

          <div className="grid" style={{ gridTemplateColumns: "1fr 1fr" }}>
            <section className="panel">
              <div className="row" style={{ justifyContent: "flex-start", gap: 8, marginBottom: 8 }}>
                <Target size={19} color="#4263eb" />
                <h2 style={{ margin: 0 }}>Goals</h2>
              </div>
              <p style={{ margin: 0, whiteSpace: "pre-wrap", lineHeight: 1.65 }}>
                {charter.goals || "Not specified yet."}
              </p>
            </section>

            <section className="panel">
              <div className="row" style={{ justifyContent: "flex-start", gap: 8, marginBottom: 8 }}>
                <TrendingUp size={19} color="#4263eb" />
                <h2 style={{ margin: 0 }}>Strategic Plans</h2>
              </div>
              <p style={{ margin: 0, whiteSpace: "pre-wrap", lineHeight: 1.65 }}>
                {charter.plans || "Not specified yet."}
              </p>
            </section>
          </div>
        </div>
      )}
    </main>
  );
}
