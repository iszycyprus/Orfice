"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { collection, getDocs, orderBy, query } from "firebase/firestore";
import { auth, db } from "@/lib/firebase/client";
import {
  addTaskComment,
  createTask,
  reassignTask,
  reviewTask,
  updateTaskPoints,
  updateTaskProgress,
} from "@/lib/firebase/callables";
import { resolveActiveOrganization } from "@/lib/firebase/workspace";
import { uploadFilesToCloudinary } from "@/lib/firebase/uploads";
import { DEFAULT_PRIORITY_POINTS, getTaskPoints } from "@/lib/productivity";
import { EmptyWorkspace } from "@/components/empty-workspace";

const progressValues = [0, 10, 25, 50, 75, 90, 100];
const PAGE_SIZE = 10;
const MANAGER_ROLES = new Set(["owner", "executive", "department_head", "team_lead", "project_manager"]);

export default function TasksPage() {
  const [orgId, setOrgId] = useState("");
  const [tasks, setTasks] = useState<any[]>([]);
  const [members, setMembers] = useState<any[]>([]);
  const [departments, setDepartments] = useState<any[]>([]);
  const [projects, setProjects] = useState<any[]>([]);

  // Create task form
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [assigneeUids, setAssigneeUids] = useState<string[]>([]);
  const [departmentId, setDepartmentId] = useState("");
  const [projectId, setProjectId] = useState("");
  const [recurringInterval, setRecurringInterval] = useState<"none" | "daily" | "weekly" | "monthly">("none");
  const [dueAt, setDueAt] = useState("");
  const [priority, setPriority] = useState("normal");
  const [points, setPoints] = useState(String(DEFAULT_PRIORITY_POINTS.normal));
  const [pointsEdits, setPointsEdits] = useState<Record<string, string>>({});
  const [isManager, setIsManager] = useState(false);

  // Filters & pagination
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [priorityFilter, setPriorityFilter] = useState("all");
  const [projectFilter, setProjectFilter] = useState("all");
  const [page, setPage] = useState(1);

  // Per-task state
  const [progress, setProgress] = useState<Record<string, number>>({});
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});
  const [evidenceFiles, setEvidenceFiles] = useState<Record<string, FileList | null>>({});
  const [reassignTarget, setReassignTarget] = useState<Record<string, string>>({});
  const [expandedTaskId, setExpandedTaskId] = useState("");
  const [taskComments, setTaskComments] = useState<any[]>([]);
  const [taskActivity, setTaskActivity] = useState<any[]>([]);
  const [commentBody, setCommentBody] = useState("");

  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const loadTaskDetails = useCallback(async (id: string, taskId: string) => {
    if (!db || !id || !taskId) return;
    const [cSnap, aSnap] = await Promise.all([
      getDocs(query(collection(db, "organizations", id, "tasks", taskId, "comments"), orderBy("createdAt", "desc"))),
      getDocs(query(collection(db, "organizations", id, "tasks", taskId, "activity"), orderBy("createdAt", "desc"))),
    ]);
    setTaskComments(cSnap.docs.map((x) => ({ id: x.id, ...x.data() })));
    setTaskActivity(aSnap.docs.map((x) => ({ id: x.id, ...x.data() })));
  }, []);

  const load = useCallback(async () => {
    if (!db || !auth?.currentUser) return;
    const { orgId: id, isSuperAdmin } = await resolveActiveOrganization();
    if (!id) {
      setLoaded(true);
      return;
    }
    setOrgId(id);
    const [t, m, d, p] = await Promise.all([
      getDocs(query(collection(db, "organizations", id, "tasks"), orderBy("createdAt", "desc"))),
      getDocs(collection(db, "organizations", id, "members")),
      getDocs(collection(db, "organizations", id, "departments")),
      getDocs(collection(db, "organizations", id, "projects")),
    ]);
    const myUid = auth.currentUser.uid;
    const myMemberDoc = m.docs.find((x) => x.id === myUid);
    const myRole = myMemberDoc ? String(myMemberDoc.get("role") || "staff") : "staff";
    setIsManager(isSuperAdmin || MANAGER_ROLES.has(myRole));
    setTasks(t.docs.map((x) => ({ id: x.id, ...x.data() })));
    setMembers(m.docs.filter((x) => x.data().status === "active").map((x) => ({ uid: x.id, ...x.data() })));
    setDepartments(d.docs.map((x) => ({ id: x.id, ...x.data() })));
    setProjects(p.docs.map((x) => ({ id: x.id, ...x.data() })));
    setLoaded(true);
  }, []);

  useEffect(() => {
    load().catch((e) => setError(e.message));
  }, [load]);

  async function uploadEvidenceIfAny(taskId: string) {
    const files = evidenceFiles[taskId];
    if (!files || !files.length) return [];
    return uploadFilesToCloudinary(files, `orfice/${orgId}/tasks/${taskId}`);
  }

  async function makeTask(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await createTask({
        organizationId: orgId,
        title,
        description,
        assigneeUids,
        departmentId: departmentId || undefined,
        projectId: projectId || undefined,
        recurringInterval,
        dueAt: dueAt || undefined,
        priority: priority as any,
        points: Math.max(0, Math.min(1000, Number(points) || DEFAULT_PRIORITY_POINTS[priority] || 25)),
      });
      setTitle("");
      setDescription("");
      setAssigneeUids([]);
      setPoints(String(DEFAULT_PRIORITY_POINTS[priority] || 25));
      setNotice("Task created and assigned.");
      await load();
    } catch (e: any) {
      setError(e.message || "Could not create task.");
    } finally {
      setBusy(false);
    }
  }

  async function saveProgress(taskId: string) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const evidence = await uploadEvidenceIfAny(taskId);
      const result = await updateTaskProgress({
        organizationId: orgId,
        taskId,
        progress: progress[taskId] ?? 0,
        note: notes[taskId] || "",
        evidence,
      });
      setNotice(result.status === "in_review" ? "Task submitted for review." : "Progress updated.");
      setNotes((x) => ({ ...x, [taskId]: "" }));
      setEvidenceFiles((x) => ({ ...x, [taskId]: null }));
      await load();
    } catch (e: any) {
      setError(e.message || "Progress update failed.");
    } finally {
      setBusy(false);
    }
  }

  async function decide(taskId: string, decision: "approve" | "reject") {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await reviewTask({ organizationId: orgId, taskId, decision, note: reviewNotes[taskId] || "" });
      setNotice(decision === "approve" ? "Task approved and completed." : "Task returned for further work.");
      await load();
    } catch (e: any) {
      setError(e.message || "Review action failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handleReassign(taskId: string) {
    const uid = reassignTarget[taskId];
    if (!uid) return;
    setBusy(true);
    setError("");
    try {
      await reassignTask({ organizationId: orgId, taskId, assigneeUids: [uid] });
      setNotice("Task reassigned.");
      await load();
    } catch (e: any) {
      setError(e.message || "Could not reassign task.");
    } finally {
      setBusy(false);
    }
  }

  async function handleComment(e: React.FormEvent) {
    e.preventDefault();
    if (!expandedTaskId) return;
    setBusy(true);
    setError("");
    try {
      await addTaskComment({ organizationId: orgId, taskId: expandedTaskId, body: commentBody });
      setCommentBody("");
      await loadTaskDetails(orgId, expandedTaskId);
    } catch (e: any) {
      setError(e.message || "Could not add comment.");
    } finally {
      setBusy(false);
    }
  }

  async function handleSavePoints(taskId: string, fallbackPoints: number) {
    const raw = pointsEdits[taskId];
    const nextPoints = raw !== undefined ? Number(raw) : fallbackPoints;
    if (!Number.isFinite(nextPoints) || nextPoints < 0 || nextPoints > 1000) {
      setError("Task points must be between 0 and 1000.");
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await updateTaskPoints({ organizationId: orgId, taskId, points: Math.round(nextPoints) });
      setNotice(`Task points updated to ${Math.round(nextPoints)} pts.`);
      await load();
    } catch (e: any) {
      setError(e.message || "Could not update task points.");
    } finally {
      setBusy(false);
    }
  }

  const projectMap = useMemo(() => new Map(projects.map((p) => [p.id, p.name])), [projects]);
  const memberMap = useMemo(() => new Map(members.map((m) => [m.uid, m.displayName || m.email])), [members]);

  const filteredTasks = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tasks.filter((t) => {
      if (statusFilter !== "all" && t.status !== statusFilter) return false;
      if (priorityFilter !== "all" && t.priority !== priorityFilter) return false;
      if (projectFilter !== "all" && (t.projectId || "") !== projectFilter) return false;
      if (q && !String(t.title || "").toLowerCase().includes(q) && !String(t.description || "").toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [tasks, search, statusFilter, priorityFilter, projectFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredTasks.length / PAGE_SIZE));
  const pagedTasks = filteredTasks.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const open = tasks.filter((t) => !["completed", "cancelled"].includes(t.status));

  return (
    <main className="container">
      <div className="section-head">
        <div>
          <p className="muted" style={{ margin: 0 }}>EXECUTION MANAGEMENT</p>
          <h1>Tasks</h1>
          <p className="muted">Create work, link to projects, comment, reassign, track progress, and review deliverables.</p>
        </div>
        <span className="pill">{open.length} active tasks</span>
      </div>

      <EmptyWorkspace visible={loaded && !orgId} />
      <section className="panel">
        <h2 style={{ marginTop: 0 }}>Create a task</h2>
        <form onSubmit={makeTask}>
          <div className="field">
            <label>Task title</label>
            <input required maxLength={160} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="What needs to be done?" />
          </div>
          <div className="field">
            <label>Description / expected outcome</label>
            <textarea rows={3} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Describe the deliverable and success criteria…" />
          </div>
          <div className="grid">
            <div className="field">
              <label>Assign employees (optional if assigning a department)</label>
              <select multiple size={6} value={assigneeUids} onChange={(e) => setAssigneeUids(Array.from(e.target.selectedOptions).map((o) => o.value))}>
                {members.map((m) => <option key={m.uid} value={m.uid}>{m.displayName || m.email} — {m.email}</option>)}
              </select>
            </div>
            <div>
              <div className="field">
                <label>Department (optional)</label>
                <select value={departmentId} onChange={(e) => setDepartmentId(e.target.value)}>
                  <option value="">No department</option>
                  {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                </select>
              </div>
              <div className="field">
                <label>Project (optional)</label>
                <select value={projectId} onChange={(e) => setProjectId(e.target.value)}>
                  <option value="">No project</option>
                  {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </div>
            </div>
            <div>
              <div className="field">
                <label>Priority</label>
                <select
                  value={priority}
                  onChange={(e) => {
                    const next = e.target.value;
                    setPriority(next);
                    setPoints(String(DEFAULT_PRIORITY_POINTS[next] ?? 25));
                  }}
                >
                  <option value="low">Low (10 pts)</option><option value="normal">Normal (25 pts)</option><option value="high">High (50 pts)</option><option value="urgent">Urgent (100 pts)</option>
                </select>
              </div>
              <div className="field">
                <label>Task points (for leaderboard)</label>
                <input
                  type="number"
                  min={0}
                  max={1000}
                  step={1}
                  value={points}
                  onChange={(e) => setPoints(e.target.value)}
                  placeholder="25"
                />
              </div>
              <div className="field">
                <label>Recurrence</label>
                <select value={recurringInterval} onChange={(e) => setRecurringInterval(e.target.value as any)}>
                  <option value="none">One-time</option><option value="daily">Daily</option><option value="weekly">Weekly</option><option value="monthly">Monthly</option>
                </select>
              </div>
              <div className="field">
                <label>Due date</label>
                <input type="date" value={dueAt} onChange={(e) => setDueAt(e.target.value)} />
              </div>
            </div>
          </div>
          <button className="btn" disabled={busy || !orgId || (!assigneeUids.length && !departmentId)}>
            {busy ? "Saving…" : "Create and assign task"}
          </button>
        </form>
      </section>

      {error && <p className="error" style={{ marginTop: 14 }}>{error}</p>}
      {notice && <p className="success" style={{ marginTop: 14 }}>{notice}</p>}

      <section className="panel" style={{ marginTop: 20 }}>
        <div className="section-head" style={{ flexWrap: "wrap" }}>
          <h2 style={{ margin: 0 }}>Task register ({filteredTasks.length})</h2>
          <div className="row" style={{ flexWrap: "wrap" }}>
            <input
              placeholder="Search tasks…"
              value={search}
              onChange={(e) => { setSearch(e.target.value); setPage(1); }}
              style={{ border: "1px solid #dce1ea", borderRadius: 10, padding: "8px 11px" }}
            />
            <select value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }} style={{ border: "1px solid #dce1ea", borderRadius: 10, padding: "8px 11px", background: "white" }}>
              <option value="all">All statuses</option><option value="open">Open</option><option value="in_progress">In progress</option><option value="in_review">In review</option><option value="completed">Completed</option>
            </select>
            <select value={priorityFilter} onChange={(e) => { setPriorityFilter(e.target.value); setPage(1); }} style={{ border: "1px solid #dce1ea", borderRadius: 10, padding: "8px 11px", background: "white" }}>
              <option value="all">All priorities</option><option value="urgent">Urgent</option><option value="high">High</option><option value="normal">Normal</option><option value="low">Low</option>
            </select>
            {projects.length > 0 && (
              <select value={projectFilter} onChange={(e) => { setProjectFilter(e.target.value); setPage(1); }} style={{ border: "1px solid #dce1ea", borderRadius: 10, padding: "8px 11px", background: "white" }}>
                <option value="all">All projects</option>
                {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            )}
          </div>
        </div>

        {!pagedTasks.length && <p className="muted">No matching tasks found.</p>}
        <div style={{ display: "grid", gap: 14 }}>
          {pagedTasks.map((t) => (
            <article key={t.id} style={{ border: "1px solid var(--line)", borderRadius: 13, padding: 16 }}>
              <div className="row">
                <div>
                  <strong>{t.title}</strong>
                  <div className="muted" style={{ fontSize: 13 }}>{t.description || "No description"}</div>
                </div>
                <span className="pill">{String(t.status).replaceAll("_", " ")}</span>
              </div>
              <div className="row" style={{ marginTop: 12, flexWrap: "wrap", justifyContent: "flex-start" }}>
                <span className="pill" style={{ background: "#fff8eb", color: "#b54708" }}>★ {getTaskPoints(t)} pts</span>
                <span className="muted">Progress: {t.progress}%</span>
                <span className="muted">Priority: {t.priority}</span>
                <span className="muted">Assignees: {(t.assigneeUids || []).map((u: string) => memberMap.get(u) || u).join(", ")}</span>
                {t.projectId && <span className="pill">Project: {projectMap.get(t.projectId) || t.projectId}</span>}
                {t.recurringInterval && t.recurringInterval !== "none" && <span className="pill">{t.recurringInterval}</span>}
                {t.dueAt?.toDate && <span className="muted">Due: {t.dueAt.toDate().toLocaleDateString()}</span>}
              </div>
              <div style={{ height: 7, background: "#edf0f5", borderRadius: 9, overflow: "hidden", marginTop: 10 }}>
                <div style={{ height: "100%", width: `${t.progress}%`, background: "#4263eb" }} />
              </div>

              {Array.isArray(t.evidence) && t.evidence.length > 0 && (
                <div className="row" style={{ marginTop: 10, justifyContent: "flex-start", flexWrap: "wrap" }}>
                  <span className="muted" style={{ fontSize: 12 }}>Media reports:</span>
                  {t.evidence.map((ev: any, idx: number) => (
                    <a key={idx} href={ev.url} target="_blank" rel="noreferrer" className="pill" style={{ textDecoration: "none" }}>
                      {ev.fileName || `Attachment ${idx + 1}`}
                    </a>
                  ))}
                </div>
              )}

              {["open", "in_progress"].includes(t.status) && (
                <div style={{ marginTop: 14, display: "grid", gridTemplateColumns: "minmax(110px,140px) 1fr 1fr auto", gap: 10, alignItems: "end" }}>
                  <div className="field" style={{ margin: 0 }}>
                    <label>Progress</label>
                    <select value={progress[t.id] ?? t.progress} onChange={(e) => setProgress((x) => ({ ...x, [t.id]: Number(e.target.value) }))}>
                      {progressValues.map((v) => <option key={v} value={v}>{v}%</option>)}
                    </select>
                  </div>
                  <div className="field" style={{ margin: 0 }}>
                    <label>Progress note (required)</label>
                    <input value={notes[t.id] || ""} onChange={(e) => setNotes((x) => ({ ...x, [t.id]: e.target.value }))} placeholder="What changed?" />
                  </div>
                  <div className="field" style={{ margin: 0 }}>
                    <label>Media / file reports (up to 5)</label>
                    <input type="file" multiple accept="image/*,.pdf,.doc,.docx,.xls,.xlsx,.csv,.txt" onChange={(e) => setEvidenceFiles((x) => ({ ...x, [t.id]: e.target.files }))} />
                  </div>
                  <button className="btn" disabled={busy || !(notes[t.id] || "").trim()} onClick={() => saveProgress(t.id)}>Update</button>
                </div>
              )}

              {t.status === "in_review" && (
                <div style={{ marginTop: 14 }}>
                  <strong>Awaiting approval</strong>
                  <div className="field">
                    <label>Review note (required if rejecting)</label>
                    <input value={reviewNotes[t.id] || ""} onChange={(e) => setReviewNotes((x) => ({ ...x, [t.id]: e.target.value }))} placeholder="Explain changes required if rejecting" />
                  </div>
                  <div className="row" style={{ justifyContent: "flex-start" }}>
                    <button className="btn" disabled={busy} onClick={() => decide(t.id, "approve")}>Approve & complete</button>
                    <button className="btn secondary" disabled={busy || !(reviewNotes[t.id] || "").trim()} onClick={() => decide(t.id, "reject")}>Reject for rework</button>
                  </div>
                </div>
              )}

              <div className="row" style={{ marginTop: 12, flexWrap: "wrap" }}>
                <div className="row" style={{ justifyContent: "flex-start", flexWrap: "wrap" }}>
                  <select value={reassignTarget[t.id] || ""} onChange={(e) => setReassignTarget((x) => ({ ...x, [t.id]: e.target.value }))} style={{ border: "1px solid #dce1ea", borderRadius: 8, padding: "6px 9px", background: "white" }}>
                    <option value="">Reassign to…</option>
                    {members.map((m) => <option key={m.uid} value={m.uid}>{m.displayName || m.email}</option>)}
                  </select>
                  <button className="btn secondary" disabled={busy || !reassignTarget[t.id]} onClick={() => handleReassign(t.id)}>Reassign</button>
                  {isManager && (
                    <div className="row" style={{ justifyContent: "flex-start", gap: 6 }}>
                      <input
                        type="number"
                        min={0}
                        max={1000}
                        aria-label={`Points for ${t.title}`}
                        value={pointsEdits[t.id] ?? String(getTaskPoints(t))}
                        onChange={(e) => setPointsEdits((x) => ({ ...x, [t.id]: e.target.value }))}
                        style={{ width: 72, border: "1px solid #dce1ea", borderRadius: 8, padding: "6px 8px" }}
                      />
                      <button
                        type="button"
                        className="btn secondary"
                        disabled={busy}
                        onClick={() => handleSavePoints(t.id, getTaskPoints(t))}
                      >
                        Set pts
                      </button>
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  className="btn secondary"
                  onClick={() => {
                    const next = expandedTaskId === t.id ? "" : t.id;
                    setExpandedTaskId(next);
                    if (next) loadTaskDetails(orgId, next).catch(() => {});
                  }}
                >
                  {expandedTaskId === t.id ? "Hide comments & log" : "Comments & activity"}
                </button>
              </div>

              {expandedTaskId === t.id && (
                <div style={{ marginTop: 14, paddingTop: 14, borderTop: "1px solid var(--line)" }}>
                  <form onSubmit={handleComment} className="row">
                    <input
                      required
                      value={commentBody}
                      onChange={(e) => setCommentBody(e.target.value)}
                      placeholder="Write a task comment…"
                      style={{ flex: 1, border: "1px solid #dce1ea", borderRadius: 10, padding: "10px 12px" }}
                    />
                    <button className="btn" disabled={busy}>Post</button>
                  </form>
                  <div className="grid" style={{ gridTemplateColumns: "1fr 1fr", marginTop: 12 }}>
                    <div>
                      <strong style={{ fontSize: 13 }}>Comments ({taskComments.length})</strong>
                      {taskComments.map((c) => (
                        <div key={c.id} style={{ padding: "8px 0", borderBottom: "1px solid var(--line)", fontSize: 13 }}>
                          <b>{c.authorName}</b>: {c.body}
                        </div>
                      ))}
                    </div>
                    <div>
                      <strong style={{ fontSize: 13 }}>Activity ({taskActivity.length})</strong>
                      {taskActivity.map((a) => (
                        <div key={a.id} style={{ padding: "8px 0", borderBottom: "1px solid var(--line)", fontSize: 13 }}>
                          <b>{a.type}</b> — <span className="muted">{a.note}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </article>
          ))}
        </div>

        {totalPages > 1 && (
          <div className="row" style={{ marginTop: 16 }}>
            <button className="btn secondary" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Previous</button>
            <span className="muted">Page {page} of {totalPages}</span>
            <button className="btn secondary" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>Next</button>
          </div>
        )}
      </section>
    </main>
  );
}
