"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { collection, doc, getDoc, getDocs, query, where } from "firebase/firestore";
import { auth, db } from "@/lib/firebase/client";
import {
  createReportSchedule,
  deleteReportSchedule,
  reviewExpenseClaim,
  reviewLeaveRequest,
  reviewTask,
} from "@/lib/firebase/callables";
import { resolveActiveOrganization } from "@/lib/firebase/workspace";
import {
  computePeriodProductivity,
  PERIOD_OPTIONS,
  type PeriodKey,
} from "@/lib/productivity";
import { EmptyWorkspace } from "@/components/empty-workspace";

type DatasetKey = "tasks" | "workforce" | "projects" | "departments" | "expenses" | "attendance" | "leave";

export default function IntelligenceCentrePage() {
  const [orgId, setOrgId] = useState("");
  const [members, setMembers] = useState<any[]>([]);
  const [departments, setDepartments] = useState<any[]>([]);
  const [tasks, setTasks] = useState<any[]>([]);
  const [projects, setProjects] = useState<any[]>([]);
  const [attendance, setAttendance] = useState<any[]>([]);
  const [leaves, setLeaves] = useState<any[]>([]);
  const [expenses, setExpenses] = useState<any[]>([]);
  const [schedules, setSchedules] = useState<any[]>([]);

  // Custom report builder
  const [dataset, setDataset] = useState<DatasetKey>("tasks");
  const [statusFilter, setStatusFilter] = useState("all");
  const [deptFilter, setDeptFilter] = useState("all");

  // Quarterly & Year Wrap selector
  const currentYear = new Date().getFullYear();
  const [reviewYear, setReviewYear] = useState(currentYear);
  const [reviewPeriod, setReviewPeriod] = useState<PeriodKey>("YEAR");

  // Schedule form
  const [schedName, setSchedName] = useState("");
  const [schedFreq, setSchedFreq] = useState("weekly");
  const [schedFormat, setSchedFormat] = useState("csv");
  const [schedEmail, setSchedEmail] = useState("");

  const [loaded, setLoaded] = useState(false);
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
    const myMemberSnap = await getDoc(doc(db, "organizations", id, "members", uid));
    const role = myMemberSnap.exists() ? (myMemberSnap.get("role") as string) : "staff";
    const canSeeAllLeaves =
      isSuperAdmin || ["owner", "executive", "hr_admin", "department_head"].includes(role);
    const canSeeAllExpenses =
      canSeeAllLeaves || role === "project_manager" || Boolean(myMemberSnap.get("canPaySalaries"));

    const [m, d, t, p, a, l, e, s] = await Promise.all([
      getDocs(collection(db, "organizations", id, "members")),
      getDocs(collection(db, "organizations", id, "departments")),
      getDocs(collection(db, "organizations", id, "tasks")),
      getDocs(collection(db, "organizations", id, "projects")),
      getDocs(collection(db, "organizations", id, "attendance")),
      canSeeAllLeaves
        ? getDocs(collection(db, "organizations", id, "leaveRequests"))
        : getDocs(query(collection(db, "organizations", id, "leaveRequests"), where("uid", "==", uid))),
      canSeeAllExpenses
        ? getDocs(collection(db, "organizations", id, "expenses"))
        : getDocs(query(collection(db, "organizations", id, "expenses"), where("uid", "==", uid))),
      getDocs(collection(db, "organizations", id, "reportSchedules")),
    ]);
    setMembers(m.docs.map((x) => ({ uid: x.id, ...x.data() })));
    setDepartments(d.docs.map((x) => ({ id: x.id, ...x.data() })));
    setTasks(t.docs.map((x) => ({ id: x.id, ...x.data() })));
    setProjects(p.docs.map((x) => ({ id: x.id, ...x.data() })));
    setAttendance(a.docs.map((x) => ({ id: x.id, ...x.data() })));
    setLeaves(l.docs.map((x) => ({ id: x.id, ...x.data() })));
    setExpenses(e.docs.map((x) => ({ id: x.id, ...x.data() })));
    setSchedules(s.docs.map((x) => ({ id: x.id, ...x.data() })));
    setSchedEmail((prev) => prev || auth?.currentUser?.email || "");
    setLoaded(true);
  }, []);

  useEffect(() => {
    load().catch((e) => setError(e.message));
  }, [load]);

  const isOverdue = useCallback(
    (t: any) => !["completed", "cancelled"].includes(t.status) && t.dueAt?.toDate && t.dueAt.toDate().getTime() < Date.now(),
    []
  );

  // Company-wide metrics (100% real records)
  const periodAnalytics = useMemo(
    () =>
      computePeriodProductivity({
        year: reviewYear,
        period: reviewPeriod,
        members,
        departments,
        tasks,
        attendance,
        leaves,
        expenses,
        projects,
      }),
    [reviewYear, reviewPeriod, members, departments, tasks, attendance, leaves, expenses, projects]
  );

  const activeMembers = members.filter((m) => m.status === "active");
  const completedTasks = tasks.filter((t) => t.status === "completed");
  const overdueTasks = useMemo(() => tasks.filter(isOverdue), [tasks, isOverdue]);
  const inReviewTasks = tasks.filter((t) => t.status === "in_review");
  const pendingLeaves = leaves.filter((l) => l.status === "pending");
  const pendingExpenses = expenses.filter((ex) => ex.status === "pending");
  const totalPendingApprovals = inReviewTasks.length + pendingLeaves.length + pendingExpenses.length;
  const completionRate = tasks.length ? Math.round((completedTasks.length / tasks.length) * 100) : 0;

  const totalBudget = projects.reduce((s, p) => s + (Number(p.budget) || 0), 0);
  const totalSpent = projects.reduce((s, p) => s + (Number(p.spent) || 0), 0);
  const approvedExpenseTotal = expenses
    .filter((ex) => ex.status === "approved")
    .reduce((s, ex) => s + (Number(ex.amount) || 0), 0);
  const completedShifts = attendance.filter((a) => a.durationMinutes > 0);
  const avgShiftMinutes = completedShifts.length
    ? Math.round(completedShifts.reduce((s, a) => s + Number(a.durationMinutes), 0) / completedShifts.length)
    : 0;

  // Department performance
  const departmentPerf = useMemo(() => {
    return departments.map((dept) => {
      const deptMembers = activeMembers.filter((m) => m.departmentId === dept.id);
      const deptTasks = tasks.filter((t) => t.departmentId === dept.id);
      const done = deptTasks.filter((t) => t.status === "completed").length;
      const overdue = deptTasks.filter(isOverdue).length;
      const spend = expenses
        .filter((ex) => ex.departmentId === dept.id && ex.status === "approved")
        .reduce((s, ex) => s + (Number(ex.amount) || 0), 0);
      return {
        id: dept.id,
        name: dept.name,
        headcount: deptMembers.length,
        taskCount: deptTasks.length,
        completionPct: deptTasks.length ? Math.round((done / deptTasks.length) * 100) : 0,
        overdue,
        spend,
      };
    });
  }, [departments, activeMembers, tasks, expenses, isOverdue]);

  // Employee workload
  const workloadRows = useMemo(() => {
    return activeMembers.map((m) => {
      const assigned = tasks.filter((t) => Array.isArray(t.assigneeUids) && t.assigneeUids.includes(m.uid));
      const open = assigned.filter((t) => ["open", "in_progress"].includes(t.status)).length;
      const review = assigned.filter((t) => t.status === "in_review").length;
      const done = assigned.filter((t) => t.status === "completed").length;
      const overdue = assigned.filter(isOverdue).length;
      return { uid: m.uid, name: m.displayName || m.email, role: m.role, open, review, done, overdue };
    });
  }, [activeMembers, tasks, isOverdue]);

  // Custom report builder rows
  const reportData = useMemo(() => {
    let rows: Array<Record<string, string | number>> = [];
    if (dataset === "tasks") {
      rows = tasks
        .filter((t) => (statusFilter === "all" || t.status === statusFilter) && (deptFilter === "all" || t.departmentId === deptFilter))
        .map((t) => ({ Title: t.title, Status: t.status, Priority: t.priority, Progress: `${t.progress}%`, Assignees: (t.assigneeUids || []).length }));
    } else if (dataset === "workforce") {
      rows = members
        .filter((m) => (statusFilter === "all" || m.status === statusFilter) && (deptFilter === "all" || m.departmentId === deptFilter))
        .map((m) => ({ Name: m.displayName || "", Email: m.email || "", Role: m.role, Status: m.status, Title: m.jobTitle || "" }));
    } else if (dataset === "projects") {
      rows = projects
        .filter((p) => (statusFilter === "all" || p.status === statusFilter) && (deptFilter === "all" || p.departmentId === deptFilter))
        .map((p) => ({ Name: p.name, Status: p.status, Health: p.health, Budget: Number(p.budget || 0), Spent: Number(p.spent || 0) }));
    } else if (dataset === "departments") {
      rows = departmentPerf.map((d) => ({
        Department: d.name,
        Headcount: d.headcount,
        Tasks: d.taskCount,
        Completion: `${d.completionPct}%`,
        Overdue: d.overdue,
        ApprovedSpend: d.spend,
      }));
    } else if (dataset === "expenses") {
      rows = expenses
        .filter((ex) => (statusFilter === "all" || ex.status === statusFilter) && (deptFilter === "all" || ex.departmentId === deptFilter))
        .map((ex) => ({ Title: ex.title, Category: ex.category, Amount: Number(ex.amount || 0), Status: ex.status, SubmittedBy: ex.displayName || ex.email }));
    } else if (dataset === "attendance") {
      rows = attendance
        .filter((a) => statusFilter === "all" || a.status === statusFilter)
        .map((a) => ({ Employee: a.displayName || a.email, Location: a.location, Status: a.status, DurationMin: Number(a.durationMinutes || 0) }));
    } else if (dataset === "leave") {
      rows = leaves
        .filter((l) => statusFilter === "all" || l.status === statusFilter)
        .map((l) => ({ Employee: l.displayName || l.email, Category: l.category, Days: Number(l.days || 0), Status: l.status, Reason: l.reason }));
    }
    const headers = rows.length ? Object.keys(rows[0]) : [];
    return { headers, rows };
  }, [dataset, statusFilter, deptFilter, tasks, members, projects, departmentPerf, expenses, attendance, leaves]);

  function exportReport(format: "csv" | "excel" | "pdf") {
    if (format === "pdf") {
      window.print();
      return;
    }
    if (!reportData.rows.length) return;
    const { headers, rows } = reportData;
    if (format === "csv") {
      const csv = [headers, ...rows.map((r) => headers.map((h) => r[h]))]
        .map((r) => r.map((v) => `"${String(v).replaceAll('"', '""')}"`).join(","))
        .join("\n");
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `orfice-${dataset}-report.csv`;
      a.click();
      URL.revokeObjectURL(url);
      return;
    }
    // Excel-compatible HTML table (.xls)
    const tableHtml = `<table><thead><tr>${headers.map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody>${rows
      .map((r) => `<tr>${headers.map((h) => `<td>${String(r[h]).replaceAll("<", "&lt;")}</td>`).join("")}</tr>`)
      .join("")}</tbody></table>`;
    const blob = new Blob([`<html><head><meta charset="utf-8" /></head><body>${tableHtml}</body></html>`], {
      type: "application/vnd.ms-excel",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `orfice-${dataset}-report.xls`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function approveTask(taskId: string) {
    setBusy(true);
    setError("");
    try {
      await reviewTask({ organizationId: orgId, taskId, decision: "approve", note: "Approved from Executive Intelligence Centre" });
      setNotice("Task approved.");
      await load();
    } catch (e: any) {
      setError(e.message || "Could not approve task.");
    } finally {
      setBusy(false);
    }
  }

  async function handleSchedule(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await createReportSchedule({
        organizationId: orgId,
        name: schedName,
        dataset,
        frequency: schedFreq,
        format: schedFormat,
        recipientEmail: schedEmail,
      });
      setSchedName("");
      setNotice("Report schedule saved.");
      await load();
    } catch (e: any) {
      setError(e.message || "Could not save schedule.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="container">
      <div className="section-head">
        <div>
          <p className="muted" style={{ margin: 0 }}>EXECUTIVE INTELLIGENCE CENTRE</p>
          <h1>Organisation Intelligence</h1>
          <p className="muted">Live metrics, bottlenecks, approvals, budgets, and exportable reports from real records.</p>
        </div>
        <div className="row no-print">
          <button className="btn secondary" onClick={() => exportReport("csv")} disabled={!reportData.rows.length}>Export CSV</button>
          <button className="btn secondary" onClick={() => exportReport("excel")} disabled={!reportData.rows.length}>Export Excel</button>
          <button className="btn" onClick={() => exportReport("pdf")}>Print / PDF</button>
        </div>
      </div>

      <EmptyWorkspace visible={loaded && !orgId} />
      {error && <p className="error">{error}</p>}
      {notice && <p className="success">{notice}</p>}

      <div className="grid" style={{ gridTemplateColumns: "repeat(4, minmax(0, 1fr))" }}>
        <div className="stat"><span className="muted">Workforce</span><strong>{activeMembers.length}</strong><span className="muted">{departments.length} departments</span></div>
        <div className="stat"><span className="muted">Task completion</span><strong>{completionRate}%</strong><span className="muted">{completedTasks.length}/{tasks.length} completed · {overdueTasks.length} overdue</span></div>
        <div className="stat"><span className="muted">Pending approvals</span><strong>{totalPendingApprovals}</strong><span className="muted">{inReviewTasks.length} tasks · {pendingLeaves.length} leave · {pendingExpenses.length} expenses</span></div>
        <div className="stat"><span className="muted">Budget & spend</span><strong>{totalSpent.toLocaleString()}</strong><span className="muted">Budget: {totalBudget.toLocaleString()} · Expenses: {approvedExpenseTotal.toLocaleString()}</span></div>
      </div>

      <section className="panel" style={{ marginTop: 20 }}>
        <div className="section-head" style={{ flexWrap: "wrap", marginBottom: 14 }}>
          <div>
            <p className="muted" style={{ margin: 0, fontSize: 12 }}>QUARTERLY & YEAR-IN-REVIEW</p>
            <h2 style={{ margin: "4px 0 0" }}>Workforce Productivity — {periodAnalytics.label}</h2>
          </div>
          <div className="row no-print" style={{ flexWrap: "wrap" }}>
            <select
              aria-label="Productivity review year"
              value={reviewYear}
              onChange={(e) => setReviewYear(Number(e.target.value))}
              style={{ border: "1px solid #dce1ea", borderRadius: 10, padding: "8px 11px", background: "white" }}
            >
              {[currentYear - 2, currentYear - 1, currentYear, currentYear + 1].map((y) => (
                <option key={y} value={y}>{y}</option>
              ))}
            </select>
            {PERIOD_OPTIONS.map((opt) => (
              <button
                key={opt.key}
                type="button"
                className={reviewPeriod === opt.key ? "btn" : "btn secondary"}
                style={{ padding: "8px 11px", fontSize: 12.5 }}
                onClick={() => setReviewPeriod(opt.key)}
              >
                {opt.key === "YEAR" ? "Year Wrap" : opt.key}
              </button>
            ))}
            <Link href="/app/leaderboard" className="btn secondary" style={{ padding: "8px 11px", fontSize: 12.5 }}>
              Full Leaderboard →
            </Link>
          </div>
        </div>

        <div className="grid" style={{ gridTemplateColumns: "repeat(4, minmax(0, 1fr))", marginBottom: 14 }}>
          <div className="stat">
            <span className="muted">Points earned</span>
            <strong>{periodAnalytics.summary.totalPointsEarned.toLocaleString()}</strong>
            <span className="muted" style={{ fontSize: 12 }}>of {periodAnalytics.summary.totalPointsPossible.toLocaleString()} pts</span>
          </div>
          <div className="stat">
            <span className="muted">On-time delivery</span>
            <strong>{periodAnalytics.summary.onTimeRate}%</strong>
            <span className="muted" style={{ fontSize: 12 }}>{periodAnalytics.summary.completedTasks}/{periodAnalytics.summary.totalTasks} tasks done</span>
          </div>
          <div className="stat">
            <span className="muted">Hours & leave</span>
            <strong>{periodAnalytics.summary.totalHoursWorked} hrs</strong>
            <span className="muted" style={{ fontSize: 12 }}>{periodAnalytics.summary.shiftCount} shifts · {periodAnalytics.summary.leaveDaysApproved} leave day(s)</span>
          </div>
          <div className="stat">
            <span className="muted">Top contributor</span>
            <strong style={{ fontSize: 19 }}>{periodAnalytics.summary.topPerformer?.name || "—"}</strong>
            <span className="muted" style={{ fontSize: 12 }}>
              {periodAnalytics.summary.topPerformer
                ? `★ ${periodAnalytics.summary.topPerformer.pointsEarned} pts · ${periodAnalytics.summary.topPerformer.completedTasks} task(s)`
                : "Complete scored tasks to rank"}
            </span>
          </div>
        </div>

        <div className="grid" style={{ gridTemplateColumns: "repeat(4, minmax(0, 1fr))" }}>
          {periodAnalytics.quarters.map((q) => (
            <div
              key={q.period}
              style={{
                border: reviewPeriod === q.period ? "2px solid #4263eb" : "1px solid var(--line)",
                borderRadius: 12,
                padding: 12,
                background: reviewPeriod === q.period ? "#f4f7ff" : "white",
              }}
            >
              <div className="row">
                <b>{q.label} {reviewYear}</b>
                <span className="pill" style={{ background: "#fff8eb", color: "#b54708" }}>★ {q.pointsEarned}</span>
              </div>
              <div className="muted" style={{ fontSize: 12, marginTop: 6 }}>
                {q.completedTasks}/{q.totalTasks} done ({q.completionRate}%) · {q.onTimeRate}% on time · {q.hoursWorked} hrs
              </div>
            </div>
          ))}
        </div>
      </section>

      <div className="grid" style={{ gridTemplateColumns: "minmax(0,1fr) minmax(0,1fr)", marginTop: 20 }}>
        <section className="panel">
          <h2 style={{ marginTop: 0 }}>Department performance</h2>
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Department</th><th>Staff</th><th>Tasks</th><th>Done</th><th>Overdue</th><th>Spend</th></tr></thead>
              <tbody>
                {departmentPerf.map((d) => (
                  <tr key={d.id}>
                    <td><b>{d.name}</b></td>
                    <td>{d.headcount}</td>
                    <td>{d.taskCount}</td>
                    <td>{d.completionPct}%</td>
                    <td>{d.overdue}</td>
                    <td>{d.spend.toLocaleString()}</td>
                  </tr>
                ))}
                {!departmentPerf.length && <tr><td colSpan={6} className="muted">No departments created yet.</td></tr>}
              </tbody>
            </table>
          </div>
        </section>

        <section className="panel">
          <h2 style={{ marginTop: 0 }}>Employee workload</h2>
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Employee</th><th>Open</th><th>In review</th><th>Done</th><th>Overdue</th></tr></thead>
              <tbody>
                {workloadRows.map((w) => (
                  <tr key={w.uid}>
                    <td><b>{w.name}</b><div className="muted" style={{ fontSize: 12 }}>{String(w.role).replaceAll("_", " ")}</div></td>
                    <td>{w.open}</td>
                    <td>{w.review}</td>
                    <td>{w.done}</td>
                    <td>{w.overdue}</td>
                  </tr>
                ))}
                {!workloadRows.length && <tr><td colSpan={5} className="muted">No active employees yet.</td></tr>}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      <div className="grid" style={{ gridTemplateColumns: "minmax(0,1fr) minmax(0,1fr)", marginTop: 20 }}>
        <section className="panel">
          <h2 style={{ marginTop: 0 }}>Overdue & bottlenecks ({overdueTasks.length})</h2>
          {overdueTasks.map((t) => (
            <div key={t.id} className="row" style={{ padding: "8px 0", borderBottom: "1px solid var(--line)" }}>
              <div><b>{t.title}</b><div className="muted" style={{ fontSize: 12 }}>Due: {t.dueAt.toDate().toLocaleDateString()} · {t.priority}</div></div>
              <span className="pill" style={{ background: "#fff1f0", color: "#b42318" }}>{t.progress}%</span>
            </div>
          ))}
          {!overdueTasks.length && <p className="muted">No overdue tasks right now.</p>}

          <h3 style={{ marginTop: 18 }}>Attendance & leave analytics</h3>
          <p className="muted" style={{ fontSize: 14 }}>
            Clock-in records: <b>{attendance.length}</b> ({attendance.filter((a) => a.status === "clocked_in").length} active now) ·
            Avg shift: <b>{avgShiftMinutes} min</b> ·
            Leave requests: <b>{leaves.length}</b> ({leaves.filter((l) => l.status === "approved").length} approved)
          </p>
        </section>

        <section className="panel">
          <h2 style={{ marginTop: 0 }}>Pending approvals ({totalPendingApprovals})</h2>
          {inReviewTasks.map((t) => (
            <div key={t.id} className="row" style={{ padding: "8px 0", borderBottom: "1px solid var(--line)" }}>
              <div><b>Task: {t.title}</b><div className="muted" style={{ fontSize: 12 }}>Submitted at 100%</div></div>
              <button className="btn secondary" disabled={busy} onClick={() => approveTask(t.id)}>Approve</button>
            </div>
          ))}
          {pendingLeaves.map((l) => (
            <div key={l.id} className="row" style={{ padding: "8px 0", borderBottom: "1px solid var(--line)" }}>
              <div><b>Leave: {l.displayName}</b><div className="muted" style={{ fontSize: 12 }}>{l.category} · {l.days} day(s)</div></div>
              <button className="btn secondary" disabled={busy} onClick={() => reviewLeaveRequest({ organizationId: orgId, leaveId: l.id, decision: "approve" }).then(load)}>Approve</button>
            </div>
          ))}
          {pendingExpenses.map((ex) => (
            <div key={ex.id} className="row" style={{ padding: "8px 0", borderBottom: "1px solid var(--line)" }}>
              <div><b>Expense: {ex.title}</b><div className="muted" style={{ fontSize: 12 }}>{Number(ex.amount).toLocaleString()} · {ex.displayName}</div></div>
              <button className="btn secondary" disabled={busy} onClick={() => reviewExpenseClaim({ organizationId: orgId, expenseId: ex.id, decision: "approve" }).then(load)}>Approve</button>
            </div>
          ))}
          {totalPendingApprovals === 0 && <p className="muted">No items awaiting approval.</p>}
        </section>
      </div>

      <section className="panel" style={{ marginTop: 20 }}>
        <div className="section-head" style={{ flexWrap: "wrap" }}>
          <div>
            <h2 style={{ margin: 0 }}>Custom report builder</h2>
            <p className="muted" style={{ margin: "4px 0 0" }}>Build filtered reports and export to CSV, Excel, or PDF.</p>
          </div>
          <div className="row no-print" style={{ flexWrap: "wrap" }}>
            <select value={dataset} onChange={(e) => { setDataset(e.target.value as DatasetKey); setStatusFilter("all"); }} style={{ border: "1px solid #dce1ea", borderRadius: 10, padding: "8px 11px", background: "white" }}>
              <option value="tasks">Tasks</option>
              <option value="workforce">Workforce</option>
              <option value="projects">Projects</option>
              <option value="departments">Departments</option>
              <option value="expenses">Expenses</option>
              <option value="attendance">Attendance</option>
              <option value="leave">Leave requests</option>
            </select>
            <input placeholder="Filter status (or all)" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} style={{ border: "1px solid #dce1ea", borderRadius: 10, padding: "8px 11px", width: 150 }} />
            <select value={deptFilter} onChange={(e) => setDeptFilter(e.target.value)} style={{ border: "1px solid #dce1ea", borderRadius: 10, padding: "8px 11px", background: "white" }}>
              <option value="all">All departments</option>
              {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </div>
        </div>

        <div className="table-wrap">
          {reportData.rows.length > 0 ? (
            <table className="table">
              <thead><tr>{reportData.headers.map((h) => <th key={h}>{h}</th>)}</tr></thead>
              <tbody>
                {reportData.rows.slice(0, 50).map((row, idx) => (
                  <tr key={idx}>{reportData.headers.map((h) => <td key={h}>{String(row[h])}</td>)}</tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="muted">No records match the selected report filters.</p>
          )}
        </div>
      </section>

      <section className="panel no-print" style={{ marginTop: 20 }}>
        <h2 style={{ marginTop: 0 }}>Scheduled management reports ({schedules.length})</h2>
        <form onSubmit={handleSchedule} className="row" style={{ flexWrap: "wrap", marginBottom: 14 }}>
          <input required value={schedName} onChange={(e) => setSchedName(e.target.value)} placeholder="Weekly Executive Digest" style={{ flex: 1, minWidth: 180, border: "1px solid #dce1ea", borderRadius: 10, padding: "9px 12px" }} />
          <select value={schedFreq} onChange={(e) => setSchedFreq(e.target.value)} style={{ border: "1px solid #dce1ea", borderRadius: 10, padding: "9px 12px", background: "white" }}>
            <option value="daily">Daily</option><option value="weekly">Weekly</option><option value="monthly">Monthly</option>
          </select>
          <select value={schedFormat} onChange={(e) => setSchedFormat(e.target.value)} style={{ border: "1px solid #dce1ea", borderRadius: 10, padding: "9px 12px", background: "white" }}>
            <option value="csv">CSV</option><option value="excel">Excel</option><option value="pdf">PDF</option>
          </select>
          <input type="email" required value={schedEmail} onChange={(e) => setSchedEmail(e.target.value)} placeholder="exec@company.com" style={{ minWidth: 200, border: "1px solid #dce1ea", borderRadius: 10, padding: "9px 12px" }} />
          <button className="btn" disabled={busy || !orgId}>Save schedule</button>
        </form>
        {schedules.map((s) => (
          <div key={s.id} className="row" style={{ padding: "8px 0", borderBottom: "1px solid var(--line)" }}>
            <div><b>{s.name}</b> <span className="muted">· {s.dataset} · {s.frequency} · {s.format.toUpperCase()} → {s.recipientEmail}</span></div>
            <button className="btn secondary" disabled={busy} onClick={() => deleteReportSchedule({ organizationId: orgId, scheduleId: s.id }).then(load)}>Remove</button>
          </div>
        ))}
      </section>
    </main>
  );
}
