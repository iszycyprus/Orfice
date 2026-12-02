"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { collection, getDocs, orderBy, query } from "firebase/firestore";
import { auth, db } from "@/lib/firebase/client";
import {
  addProjectComment,
  addProjectRisk,
  createMilestone,
  createProject,
  updateMilestone,
  updateProject,
} from "@/lib/firebase/callables";
import { resolveActiveOrganization } from "@/lib/firebase/workspace";
import { EmptyWorkspace } from "@/components/empty-workspace";

export default function ProjectsPage() {
  const [orgId, setOrgId] = useState("");
  const [projects, setProjects] = useState<any[]>([]);
  const [members, setMembers] = useState<any[]>([]);
  const [departments, setDepartments] = useState<any[]>([]);
  const [tasks, setTasks] = useState<any[]>([]);
  const [selectedId, setSelectedId] = useState("");

  // Create project form
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [managerUid, setManagerUid] = useState("");
  const [departmentId, setDepartmentId] = useState("");
  const [status, setStatus] = useState("planning");
  const [health, setHealth] = useState("on_track");
  const [budget, setBudget] = useState("0");
  const [startDate, setStartDate] = useState("");
  const [targetDate, setTargetDate] = useState("");

  // Selected project subcollections
  const [milestones, setMilestones] = useState<any[]>([]);
  const [risks, setRisks] = useState<any[]>([]);
  const [comments, setComments] = useState<any[]>([]);

  const [milestoneTitle, setMilestoneTitle] = useState("");
  const [milestoneDue, setMilestoneDue] = useState("");
  const [riskTitle, setRiskTitle] = useState("");
  const [riskSeverity, setRiskSeverity] = useState("medium");
  const [riskMitigation, setRiskMitigation] = useState("");
  const [commentBody, setCommentBody] = useState("");
  const [spentInput, setSpentInput] = useState("0");

  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const loadProjectDetails = useCallback(async (id: string, projId: string) => {
    if (!db || !id || !projId) return;
    const [mSnap, rSnap, cSnap] = await Promise.all([
      getDocs(query(collection(db, "organizations", id, "projects", projId, "milestones"), orderBy("createdAt", "asc"))),
      getDocs(query(collection(db, "organizations", id, "projects", projId, "risks"), orderBy("createdAt", "desc"))),
      getDocs(query(collection(db, "organizations", id, "projects", projId, "comments"), orderBy("createdAt", "desc"))),
    ]);
    setMilestones(mSnap.docs.map((x) => ({ id: x.id, ...x.data() })));
    setRisks(rSnap.docs.map((x) => ({ id: x.id, ...x.data() })));
    setComments(cSnap.docs.map((x) => ({ id: x.id, ...x.data() })));
  }, []);

  const load = useCallback(async () => {
    if (!db || !auth?.currentUser) return;
    const { orgId: id } = await resolveActiveOrganization();
    if (!id) {
      setLoaded(true);
      return;
    }
    setOrgId(id);
    const [p, m, d, t] = await Promise.all([
      getDocs(query(collection(db, "organizations", id, "projects"), orderBy("createdAt", "desc"))),
      getDocs(collection(db, "organizations", id, "members")),
      getDocs(collection(db, "organizations", id, "departments")),
      getDocs(collection(db, "organizations", id, "tasks")),
    ]);
    const projRows: any[] = p.docs.map((x) => ({ id: x.id, ...x.data() }));
    setProjects(projRows);
    setMembers(m.docs.filter((x) => x.data().status === "active").map((x) => ({ uid: x.id, ...x.data() })));
    setDepartments(d.docs.map((x) => ({ id: x.id, ...x.data() })));
    setTasks(t.docs.map((x) => ({ id: x.id, ...x.data() })));
    setSelectedId((prev) => {
      const activeProj = prev && projRows.some((x) => x.id === prev) ? prev : projRows[0]?.id || "";
      if (activeProj) {
        const current = projRows.find((x) => x.id === activeProj);
        setSpentInput(String(current?.spent ?? 0));
        loadProjectDetails(id, activeProj).catch(() => {});
      }
      return activeProj;
    });
    setLoaded(true);
  }, [loadProjectDetails]);

  useEffect(() => {
    load().catch((e) => setError(e.message));
  }, [load]);

  async function handleCreateProject(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await createProject({
        organizationId: orgId,
        name,
        description,
        managerUid: managerUid || undefined,
        departmentId: departmentId || undefined,
        status,
        health,
        budget: Number(budget) || 0,
        startDate: startDate || undefined,
        targetDate: targetDate || undefined,
      });
      setName("");
      setDescription("");
      setBudget("0");
      setSelectedId(res.projectId);
      setNotice("Project created.");
      await load();
    } catch (e: any) {
      setError(e.message || "Could not create project.");
    } finally {
      setBusy(false);
    }
  }

  async function patchProject(patch: Record<string, unknown>) {
    if (!selectedId) return;
    setBusy(true);
    setError("");
    try {
      await updateProject({ organizationId: orgId, projectId: selectedId, ...patch });
      setNotice("Project updated.");
      await load();
    } catch (e: any) {
      setError(e.message || "Could not update project.");
    } finally {
      setBusy(false);
    }
  }

  async function handleAddMilestone(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedId) return;
    setBusy(true);
    setError("");
    try {
      await createMilestone({ organizationId: orgId, projectId: selectedId, title: milestoneTitle, dueAt: milestoneDue || undefined });
      setMilestoneTitle("");
      setMilestoneDue("");
      await loadProjectDetails(orgId, selectedId);
    } catch (e: any) {
      setError(e.message || "Could not add milestone.");
    } finally {
      setBusy(false);
    }
  }

  async function toggleMilestone(mId: string, nextStatus: "open" | "in_progress" | "completed") {
    setBusy(true);
    setError("");
    try {
      await updateMilestone({ organizationId: orgId, projectId: selectedId, milestoneId: mId, status: nextStatus });
      await loadProjectDetails(orgId, selectedId);
    } catch (e: any) {
      setError(e.message || "Could not update milestone.");
    } finally {
      setBusy(false);
    }
  }

  async function handleAddRisk(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedId) return;
    setBusy(true);
    setError("");
    try {
      await addProjectRisk({ organizationId: orgId, projectId: selectedId, title: riskTitle, severity: riskSeverity, mitigation: riskMitigation });
      setRiskTitle("");
      setRiskMitigation("");
      await loadProjectDetails(orgId, selectedId);
    } catch (e: any) {
      setError(e.message || "Could not add risk.");
    } finally {
      setBusy(false);
    }
  }

  async function handleAddComment(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedId) return;
    setBusy(true);
    setError("");
    try {
      await addProjectComment({ organizationId: orgId, projectId: selectedId, body: commentBody });
      setCommentBody("");
      await loadProjectDetails(orgId, selectedId);
    } catch (e: any) {
      setError(e.message || "Could not post comment.");
    } finally {
      setBusy(false);
    }
  }

  const selectedProject = projects.find((p) => p.id === selectedId);
  const linkedTasks = useMemo(() => tasks.filter((t) => t.projectId === selectedId), [tasks, selectedId]);
  const memberMap = useMemo(() => new Map(members.map((m) => [m.uid, m.displayName || m.email])), [members]);
  const completedMilestones = milestones.filter((m) => m.status === "completed").length;
  const milestonePct = milestones.length ? Math.round((completedMilestones / milestones.length) * 100) : 0;

  return (
    <main className="container">
      <div className="section-head">
        <div>
          <p className="muted" style={{ margin: 0 }}>PORTFOLIO & DELIVERY</p>
          <h1>Projects</h1>
          <p className="muted">Plan initiatives, track milestones, linked tasks, budgets, risks, and discussions.</p>
        </div>
        <span className="pill">{projects.length} projects</span>
      </div>

      <EmptyWorkspace visible={loaded && !orgId} />
      <div className="grid">
        <div className="stat"><span className="muted">Active projects</span><strong>{projects.filter((p) => p.status === "active").length}</strong><span className="muted">{projects.length} total</span></div>
        <div className="stat"><span className="muted">At risk / off track</span><strong>{projects.filter((p) => p.health !== "on_track").length}</strong><span className="muted">Health watch</span></div>
        <div className="stat"><span className="muted">Total budget</span><strong>{projects.reduce((s, p) => s + (Number(p.budget) || 0), 0).toLocaleString()}</strong><span className="muted">Spent: {projects.reduce((s, p) => s + (Number(p.spent) || 0), 0).toLocaleString()}</span></div>
      </div>

      {error && <p className="error" style={{ marginTop: 14 }}>{error}</p>}
      {notice && <p className="success" style={{ marginTop: 14 }}>{notice}</p>}

      <div className="grid" style={{ gridTemplateColumns: "minmax(0,1fr) minmax(0,1.4fr)", marginTop: 18 }}>
        <section className="panel">
          <h2 style={{ marginTop: 0 }}>Create project</h2>
          <form onSubmit={handleCreateProject}>
            <div className="field"><label>Project name</label><input required value={name} onChange={(e) => setName(e.target.value)} placeholder="Q1 ERP Rollout" /></div>
            <div className="field"><label>Description</label><textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} /></div>
            <div className="grid" style={{ gridTemplateColumns: "1fr 1fr" }}>
              <div className="field"><label>Project manager</label><select value={managerUid} onChange={(e) => setManagerUid(e.target.value)}><option value="">Current user</option>{members.map((m) => <option key={m.uid} value={m.uid}>{m.displayName || m.email}</option>)}</select></div>
              <div className="field"><label>Department</label><select value={departmentId} onChange={(e) => setDepartmentId(e.target.value)}><option value="">Cross-functional</option>{departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></div>
              <div className="field"><label>Status</label><select value={status} onChange={(e) => setStatus(e.target.value)}><option value="planning">Planning</option><option value="active">Active</option><option value="on_hold">On hold</option><option value="completed">Completed</option></select></div>
              <div className="field"><label>Health</label><select value={health} onChange={(e) => setHealth(e.target.value)}><option value="on_track">On track</option><option value="at_risk">At risk</option><option value="off_track">Off track</option></select></div>
              <div className="field"><label>Start date</label><input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} /></div>
              <div className="field"><label>Target date</label><input type="date" value={targetDate} onChange={(e) => setTargetDate(e.target.value)} /></div>
            </div>
            <div className="field"><label>Budget</label><input type="number" min={0} value={budget} onChange={(e) => setBudget(e.target.value)} /></div>
            <button className="btn" disabled={busy || !orgId}>Create project</button>
          </form>

          <h3 style={{ marginTop: 22 }}>Portfolio list</h3>
          {projects.map((p) => (
            <div
              key={p.id}
              onClick={() => {
                setSelectedId(p.id);
                setSpentInput(String(p.spent ?? 0));
                loadProjectDetails(orgId, p.id).catch(() => {});
              }}
              style={{
                padding: 12,
                marginTop: 8,
                borderRadius: 10,
                cursor: "pointer",
                border: selectedId === p.id ? "1.5px solid var(--blue)" : "1px solid var(--line)",
                background: selectedId === p.id ? "#f7f9ff" : "white",
              }}
            >
              <div className="row"><b>{p.name}</b><span className="pill">{p.status} · {String(p.health).replaceAll("_", " ")}</span></div>
              <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>PM: {memberMap.get(p.managerUid) || "—"}</div>
            </div>
          ))}
          {!projects.length && <p className="muted">No projects yet.</p>}
        </section>

        <section className="panel">
          {!selectedProject ? (
            <p className="muted">Select or create a project to manage milestones, tasks, risks, and budget.</p>
          ) : (
            <>
              <div className="section-head" style={{ marginBottom: 12 }}>
                <div>
                  <h2 style={{ margin: 0 }}>{selectedProject.name}</h2>
                  <p className="muted" style={{ margin: "4px 0 0" }}>{selectedProject.description || "No description"}</p>
                </div>
                <div className="row">
                  <select value={selectedProject.status} onChange={(e) => patchProject({ status: e.target.value })} style={{ border: "1px solid #dce1ea", borderRadius: 8, padding: "7px 10px", background: "white" }}>
                    <option value="planning">Planning</option><option value="active">Active</option><option value="on_hold">On hold</option><option value="completed">Completed</option><option value="cancelled">Cancelled</option>
                  </select>
                  <select value={selectedProject.health} onChange={(e) => patchProject({ health: e.target.value })} style={{ border: "1px solid #dce1ea", borderRadius: 8, padding: "7px 10px", background: "white" }}>
                    <option value="on_track">On track</option><option value="at_risk">At risk</option><option value="off_track">Off track</option>
                  </select>
                </div>
              </div>

              <div className="row" style={{ marginBottom: 12 }}>
                <span className="muted">Milestone progress: {milestonePct}% ({completedMilestones}/{milestones.length})</span>
                <span className="muted">Linked tasks: {linkedTasks.length}</span>
              </div>
              <div style={{ height: 8, background: "#edf0f5", borderRadius: 9, overflow: "hidden", marginBottom: 16 }}>
                <div style={{ height: "100%", width: `${milestonePct}%`, background: "#4263eb" }} />
              </div>

              <div className="row" style={{ marginBottom: 16 }}>
                <span className="muted">Budget: {Number(selectedProject.budget || 0).toLocaleString()}</span>
                <div className="row">
                  <input type="number" min={0} value={spentInput} onChange={(e) => setSpentInput(e.target.value)} style={{ width: 110, border: "1px solid #dce1ea", borderRadius: 8, padding: "6px 9px" }} />
                  <button className="btn secondary" disabled={busy} onClick={() => patchProject({ spent: Number(spentInput) || 0 })}>Update spent</button>
                </div>
              </div>

              <h3>Milestones</h3>
              <form onSubmit={handleAddMilestone} className="row" style={{ marginBottom: 10 }}>
                <input required value={milestoneTitle} onChange={(e) => setMilestoneTitle(e.target.value)} placeholder="New milestone title" style={{ flex: 1, border: "1px solid #dce1ea", borderRadius: 8, padding: "8px 10px" }} />
                <input type="date" value={milestoneDue} onChange={(e) => setMilestoneDue(e.target.value)} style={{ border: "1px solid #dce1ea", borderRadius: 8, padding: "8px 10px" }} />
                <button className="btn secondary" disabled={busy}>Add</button>
              </form>
              {milestones.map((m) => (
                <div key={m.id} className="row" style={{ padding: "8px 0", borderBottom: "1px solid var(--line)" }}>
                  <span>{m.title}</span>
                  <select value={m.status} onChange={(e) => toggleMilestone(m.id, e.target.value as any)} style={{ border: "1px solid #dce1ea", borderRadius: 8, padding: "5px 8px", background: "white" }}>
                    <option value="open">Open</option><option value="in_progress">In progress</option><option value="completed">Completed</option>
                  </select>
                </div>
              ))}

              <h3 style={{ marginTop: 18 }}>Linked tasks ({linkedTasks.length})</h3>
              {linkedTasks.map((t) => (
                <div key={t.id} className="row" style={{ padding: "7px 0", borderBottom: "1px solid var(--line)", fontSize: 13 }}>
                  <span>{t.title}</span>
                  <span className="pill">{t.status} · {t.progress}%</span>
                </div>
              ))}
              {!linkedTasks.length && <p className="muted">Link tasks to this project from the Tasks page.</p>}

              <h3 style={{ marginTop: 18 }}>Risk register ({risks.length})</h3>
              <form onSubmit={handleAddRisk} className="row" style={{ marginBottom: 10, flexWrap: "wrap" }}>
                <input required value={riskTitle} onChange={(e) => setRiskTitle(e.target.value)} placeholder="Risk description" style={{ flex: 1, minWidth: 160, border: "1px solid #dce1ea", borderRadius: 8, padding: "8px 10px" }} />
                <select value={riskSeverity} onChange={(e) => setRiskSeverity(e.target.value)} style={{ border: "1px solid #dce1ea", borderRadius: 8, padding: "8px 10px", background: "white" }}>
                  <option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option><option value="critical">Critical</option>
                </select>
                <input value={riskMitigation} onChange={(e) => setRiskMitigation(e.target.value)} placeholder="Mitigation plan" style={{ flex: 1, minWidth: 150, border: "1px solid #dce1ea", borderRadius: 8, padding: "8px 10px" }} />
                <button className="btn secondary" disabled={busy}>Log risk</button>
              </form>
              {risks.map((r) => (
                <div key={r.id} style={{ padding: "7px 0", borderBottom: "1px solid var(--line)", fontSize: 13 }}>
                  <b>{r.title}</b> <span className="pill">{r.severity}</span>
                  {r.mitigation && <div className="muted">{r.mitigation}</div>}
                </div>
              ))}

              <h3 style={{ marginTop: 18 }}>Discussions ({comments.length})</h3>
              <form onSubmit={handleAddComment} className="row" style={{ marginBottom: 10 }}>
                <input required value={commentBody} onChange={(e) => setCommentBody(e.target.value)} placeholder="Add a project update…" style={{ flex: 1, border: "1px solid #dce1ea", borderRadius: 8, padding: "8px 10px" }} />
                <button className="btn secondary" disabled={busy}>Post</button>
              </form>
              {comments.map((c) => (
                <div key={c.id} style={{ padding: "7px 0", borderBottom: "1px solid var(--line)", fontSize: 13 }}>
                  <b>{c.authorName}</b>: {c.body}
                </div>
              ))}
            </>
          )}
        </section>
      </div>
    </main>
  );
}
