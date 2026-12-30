"use client";

import { useCallback, useEffect, useState } from "react";
import { collection, doc, getDoc, getDocs, orderBy, query, where } from "firebase/firestore";
import { auth, db } from "@/lib/firebase/client";
import {
  clockIn,
  clockOut,
  createLeaveRequest,
  reviewExpenseClaim,
  reviewLeaveRequest,
  submitExpenseClaim,
} from "@/lib/firebase/callables";
import { resolveActiveOrganization } from "@/lib/firebase/workspace";
import { uploadMediaToCloudinary } from "@/lib/firebase/uploads";
import { EmptyWorkspace } from "@/components/empty-workspace";

export default function OperationsPage() {
  const [orgId, setOrgId] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [attendance, setAttendance] = useState<any[]>([]);
  const [leaves, setLeaves] = useState<any[]>([]);
  const [expenses, setExpenses] = useState<any[]>([]);
  const [projects, setProjects] = useState<any[]>([]);
  const [departments, setDepartments] = useState<any[]>([]);

  // Clock-in form
  const [location, setLocation] = useState("HQ / Office");
  const [shiftNote, setShiftNote] = useState("");

  // Leave form
  const [leaveCategory, setLeaveCategory] = useState("annual");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [leaveReason, setLeaveReason] = useState("");

  // Expense form
  const [expTitle, setExpTitle] = useState("");
  const [expCategory, setExpCategory] = useState("operations");
  const [expAmount, setExpAmount] = useState("");
  const [expProjectId, setExpProjectId] = useState("");
  const [expDeptId, setExpDeptId] = useState("");
  const [expDesc, setExpDesc] = useState("");
  const [expFile, setExpFile] = useState<File | null>(null);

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
      canSeeAllLeaves ||
      role === "project_manager" ||
      Boolean(myMemberSnap.get("canPaySalaries"));

    const sortByTime = (rows: any[]) =>
      rows.sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));

    const [aSnap, lSnap, eSnap, pSnap, dSnap] = await Promise.all([
      getDocs(query(collection(db, "organizations", id, "attendance"), orderBy("createdAt", "desc"))),
      canSeeAllLeaves
        ? getDocs(query(collection(db, "organizations", id, "leaveRequests"), orderBy("createdAt", "desc")))
        : getDocs(query(collection(db, "organizations", id, "leaveRequests"), where("uid", "==", uid))),
      canSeeAllExpenses
        ? getDocs(query(collection(db, "organizations", id, "expenses"), orderBy("createdAt", "desc")))
        : getDocs(query(collection(db, "organizations", id, "expenses"), where("uid", "==", uid))),
      getDocs(collection(db, "organizations", id, "projects")),
      getDocs(collection(db, "organizations", id, "departments")),
    ]);
    setAttendance(aSnap.docs.map((x) => ({ id: x.id, ...x.data() })));
    setLeaves(sortByTime(lSnap.docs.map((x) => ({ id: x.id, ...x.data() }))));
    setExpenses(sortByTime(eSnap.docs.map((x) => ({ id: x.id, ...x.data() }))));
    setProjects(pSnap.docs.map((x) => ({ id: x.id, ...x.data() })));
    setDepartments(dSnap.docs.map((x) => ({ id: x.id, ...x.data() })));
    setLoaded(true);
  }, []);

  useEffect(() => {
    load().catch((e) => setError(e.message));
  }, [load]);

  const myUid = auth?.currentUser?.uid || "";
  const activeShift = attendance.find((a) => a.uid === myUid && a.status === "clocked_in");

  async function handleClockIn(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await clockIn({ organizationId: orgId, location, note: shiftNote });
      setShiftNote("");
      setNotice("Clocked in.");
      await load();
    } catch (e: any) {
      setError(e.message || "Could not clock in.");
    } finally {
      setBusy(false);
    }
  }

  async function handleClockOut() {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await clockOut({ organizationId: orgId });
      setNotice(`Clocked out (${res.durationMinutes} min recorded).`);
      await load();
    } catch (e: any) {
      setError(e.message || "Could not clock out.");
    } finally {
      setBusy(false);
    }
  }

  async function handleLeaveSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await createLeaveRequest({
        organizationId: orgId,
        category: leaveCategory,
        startDate,
        endDate,
        reason: leaveReason,
      });
      setStartDate("");
      setEndDate("");
      setLeaveReason("");
      setNotice("Leave request submitted.");
      await load();
    } catch (e: any) {
      setError(e.message || "Could not submit leave request.");
    } finally {
      setBusy(false);
    }
  }

  async function handleExpenseSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      let receipt: { url: string; publicId: string; fileName: string } | null = null;
      if (expFile) {
        receipt = await uploadMediaToCloudinary(expFile, `orfice/${orgId}/expenses`);
      }
      await submitExpenseClaim({
        organizationId: orgId,
        title: expTitle,
        category: expCategory,
        amount: Number(expAmount),
        projectId: expProjectId || undefined,
        departmentId: expDeptId || undefined,
        description: expDesc,
        ...(receipt
          ? { receiptUrl: receipt.url, receiptPublicId: receipt.publicId, receiptFileName: receipt.fileName }
          : {}),
      });
      setExpTitle("");
      setExpAmount("");
      setExpDesc("");
      setExpFile(null);
      setNotice("Expense claim submitted.");
      await load();
    } catch (e: any) {
      setError(e.message || "Could not submit expense.");
    } finally {
      setBusy(false);
    }
  }

  async function decideLeave(leaveId: string, decision: "approve" | "reject") {
    setBusy(true);
    setError("");
    try {
      await reviewLeaveRequest({ organizationId: orgId, leaveId, decision });
      setNotice(`Leave request ${decision}d.`);
      await load();
    } catch (e: any) {
      setError(e.message || "Could not review leave.");
    } finally {
      setBusy(false);
    }
  }

  async function decideExpense(expenseId: string, decision: "approve" | "reject") {
    setBusy(true);
    setError("");
    try {
      await reviewExpenseClaim({ organizationId: orgId, expenseId, decision });
      setNotice(`Expense claim ${decision}d.`);
      await load();
    } catch (e: any) {
      setError(e.message || "Could not review expense.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="container">
      <div className="section-head">
        <div>
          <p className="muted" style={{ margin: 0 }}>DAILY OPERATIONS</p>
          <h1>Attendance, Leave & Expenses</h1>
          <p className="muted">Track real shift attendance, leave requests, and expense approvals.</p>
        </div>
        <span className="pill">{activeShift ? "Currently clocked in" : "Off shift"}</span>
      </div>

      <EmptyWorkspace visible={loaded && !orgId} />
      {error && <p className="error">{error}</p>}
      {notice && <p className="success">{notice}</p>}

      <div className="grid">
        <section className="panel">
          <h2 style={{ marginTop: 0 }}>Time & attendance</h2>
          {activeShift ? (
            <div>
              <p className="muted">
                Active shift at <b>{activeShift.location}</b>
              </p>
              <button className="btn" style={{ background: "#b42318", width: "100%" }} disabled={busy} onClick={handleClockOut}>
                Clock out
              </button>
            </div>
          ) : (
            <form onSubmit={handleClockIn}>
              <div className="field"><label>Location / branch</label><input required value={location} onChange={(e) => setLocation(e.target.value)} /></div>
              <div className="field"><label>Shift note (optional)</label><input value={shiftNote} onChange={(e) => setShiftNote(e.target.value)} placeholder="Remote / HQ" /></div>
              <button className="btn" style={{ width: "100%" }} disabled={busy || !orgId}>Clock in</button>
            </form>
          )}
        </section>

        <section className="panel">
          <h2 style={{ marginTop: 0 }}>Request leave</h2>
          <form onSubmit={handleLeaveSubmit}>
            <div className="field"><label>Category</label><select value={leaveCategory} onChange={(e) => setLeaveCategory(e.target.value)}><option value="annual">Annual</option><option value="sick">Sick</option><option value="personal">Personal</option><option value="parental">Parental</option><option value="unpaid">Unpaid</option></select></div>
            <div className="grid" style={{ gridTemplateColumns: "1fr 1fr" }}>
              <div className="field"><label>Start</label><input type="date" required value={startDate} onChange={(e) => setStartDate(e.target.value)} /></div>
              <div className="field"><label>End</label><input type="date" required value={endDate} onChange={(e) => setEndDate(e.target.value)} /></div>
            </div>
            <div className="field"><label>Reason</label><input required value={leaveReason} onChange={(e) => setLeaveReason(e.target.value)} placeholder="Reason for leave" /></div>
            <button className="btn" style={{ width: "100%" }} disabled={busy || !orgId}>Submit leave request</button>
          </form>
        </section>

        <section className="panel">
          <h2 style={{ marginTop: 0 }}>Submit expense claim</h2>
          <form onSubmit={handleExpenseSubmit}>
            <div className="field"><label>Title</label><input required value={expTitle} onChange={(e) => setExpTitle(e.target.value)} placeholder="Software license / travel" /></div>
            <div className="grid" style={{ gridTemplateColumns: "1fr 1fr" }}>
              <div className="field"><label>Amount</label><input type="number" min={1} step="0.01" required value={expAmount} onChange={(e) => setExpAmount(e.target.value)} /></div>
              <div className="field"><label>Category</label><select value={expCategory} onChange={(e) => setExpCategory(e.target.value)}><option value="operations">Operations</option><option value="travel">Travel</option><option value="software">Software</option><option value="equipment">Equipment</option></select></div>
            </div>
            <div className="grid" style={{ gridTemplateColumns: "1fr 1fr" }}>
              <div className="field"><label>Project (optional)</label><select value={expProjectId} onChange={(e) => setExpProjectId(e.target.value)}><option value="">None</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>
              <div className="field"><label>Department (optional)</label><select value={expDeptId} onChange={(e) => setExpDeptId(e.target.value)}><option value="">None</option>{departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></div>
            </div>
            <div className="field"><label>Notes</label><input value={expDesc} onChange={(e) => setExpDesc(e.target.value)} /></div>
            <div className="field"><label>Receipt / media file (optional, Cloudinary)</label><input type="file" accept="image/*,.pdf" onChange={(e) => setExpFile(e.target.files?.[0] || null)} /></div>
            <button className="btn" style={{ width: "100%" }} disabled={busy || !orgId}>Submit claim</button>
          </form>
        </section>
      </div>

      <div className="grid" style={{ gridTemplateColumns: "minmax(0,1fr) minmax(0,1fr)", marginTop: 20 }}>
        <section className="panel">
          <h2 style={{ marginTop: 0 }}>Leave register ({leaves.length})</h2>
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Employee</th><th>Category</th><th>Days</th><th>Status</th><th>Action</th></tr></thead>
              <tbody>
                {leaves.map((l) => (
                  <tr key={l.id}>
                    <td><b>{l.displayName || l.email}</b><div className="muted" style={{ fontSize: 12 }}>{l.reason}</div></td>
                    <td>{l.category}</td>
                    <td>{l.days}</td>
                    <td><span className="pill">{l.status}</span></td>
                    <td>
                      {l.status === "pending" && (
                        <div className="row" style={{ justifyContent: "flex-start" }}>
                          <button className="btn secondary" disabled={busy} onClick={() => decideLeave(l.id, "approve")}>Approve</button>
                          <button className="btn secondary" disabled={busy} onClick={() => decideLeave(l.id, "reject")}>Reject</button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
                {!leaves.length && <tr><td colSpan={5} className="muted">No leave requests yet.</td></tr>}
              </tbody>
            </table>
          </div>
        </section>

        <section className="panel">
          <h2 style={{ marginTop: 0 }}>Expense claims ({expenses.length})</h2>
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Claim</th><th>Amount</th><th>Status</th><th>Action</th></tr></thead>
              <tbody>
                {expenses.map((ex) => (
                  <tr key={ex.id}>
                    <td>
                      <b>{ex.title}</b>
                      <div className="muted" style={{ fontSize: 12 }}>{ex.displayName} · {ex.category}</div>
                      {ex.receiptUrl && <a href={ex.receiptUrl} target="_blank" rel="noreferrer" style={{ fontSize: 12 }}>View receipt</a>}
                    </td>
                    <td>{Number(ex.amount || 0).toLocaleString()}</td>
                    <td><span className="pill">{ex.status}</span></td>
                    <td>
                      {ex.status === "pending" && (
                        <div className="row" style={{ justifyContent: "flex-start" }}>
                          <button className="btn secondary" disabled={busy} onClick={() => decideExpense(ex.id, "approve")}>Approve</button>
                          <button className="btn secondary" disabled={busy} onClick={() => decideExpense(ex.id, "reject")}>Reject</button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
                {!expenses.length && <tr><td colSpan={4} className="muted">No expense claims yet.</td></tr>}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      <section className="panel" style={{ marginTop: 20 }}>
        <h2 style={{ marginTop: 0 }}>Recent attendance logs ({attendance.length})</h2>
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Employee</th><th>Location</th><th>Status</th><th>Duration (min)</th></tr></thead>
            <tbody>
              {attendance.slice(0, 20).map((a) => (
                <tr key={a.id}>
                  <td><b>{a.displayName || a.email}</b></td>
                  <td>{a.location}</td>
                  <td><span className="pill">{a.status}</span></td>
                  <td>{a.durationMinutes || "—"}</td>
                </tr>
              ))}
              {!attendance.length && <tr><td colSpan={4} className="muted">No attendance records yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>
    </main>
  );
}
