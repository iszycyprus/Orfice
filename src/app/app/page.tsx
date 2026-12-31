"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { collection, doc, getDoc, getDocs, query, where } from "firebase/firestore";
import { auth, db } from "@/lib/firebase/client";
import { resolveActiveOrganization } from "@/lib/firebase/workspace";
import type { CompanyCharter, HrDocumentRecord, Member, OrgNotification, SalaryPaymentRecord } from "@/lib/types";

export default function Dashboard() {
  const [org, setOrg] = useState<any>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [departmentsCount, setDepartmentsCount] = useState(0);
  const [myTasks, setMyTasks] = useState<any[]>([]);
  const [inReviewTasksCount, setInReviewTasksCount] = useState(0);
  const [pendingLeavesCount, setPendingLeavesCount] = useState(0);
  const [pendingExpensesCount, setPendingExpensesCount] = useState(0);
  const [activeShift, setActiveShift] = useState<any>(null);
  const [hasBankDetails, setHasBankDetails] = useState(false);
  const [unreadNotifications, setUnreadNotifications] = useState<OrgNotification[]>([]);
  const [recentHrDocs, setRecentHrDocs] = useState<HrDocumentRecord[]>([]);
  const [latestSalary, setLatestSalary] = useState<SalaryPaymentRecord | null>(null);
  const [charter, setCharter] = useState<CompanyCharter | null>(null);
  const [superAdmin, setSuperAdmin] = useState(false);
  const [error, setError] = useState("");
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    async function load() {
      if (!db || !auth?.currentUser) return;
      try {
        const uid = auth.currentUser.uid;
        const { orgId, isSuperAdmin } = await resolveActiveOrganization();
        setSuperAdmin(isSuperAdmin);
        if (!orgId) {
          setError(
            isSuperAdmin
              ? "Super Admin mode active, but no organisations exist yet. Create your first workspace to continue."
              : "No organisation workspace is linked to this account yet. Complete onboarding to continue."
          );
          setLoaded(true);
          return;
        }

        const [snap, myMemberSnap, mSnap, dSnap, tasksSnap, attSnap, bankSnap, notifSnap, hrSnap, salarySnap, charterSnap] =
          await Promise.all([
            getDoc(doc(db, "organizations", orgId)),
            getDoc(doc(db, "organizations", orgId, "members", uid)),
            getDocs(collection(db, "organizations", orgId, "members")),
            getDocs(collection(db, "organizations", orgId, "departments")),
            getDocs(collection(db, "organizations", orgId, "tasks")).catch(() => null),
            getDocs(query(collection(db, "organizations", orgId, "attendance"), where("uid", "==", uid))).catch(
              () => null
            ),
            getDoc(doc(db, "organizations", orgId, "bankAccounts", uid)).catch(() => null),
            getDocs(
              query(collection(db, "organizations", orgId, "notifications"), where("recipientUid", "in", [uid, "__all__"]))
            ).catch(() => null),
            getDocs(query(collection(db, "organizations", orgId, "hrDocuments"), where("recipientUid", "==", uid))).catch(
              () => null
            ),
            getDocs(query(collection(db, "organizations", orgId, "salaryPayments"), where("memberUid", "==", uid))).catch(
              () => null
            ),
            getDoc(doc(db, "organizations", orgId, "settings", "charter")).catch(() => null),
          ]);

        if (snap.exists()) setOrg({ id: orgId, ...snap.data() });
        if (charterSnap?.exists()) setCharter(charterSnap.data() as CompanyCharter);

        const memberRows: Member[] = mSnap.docs.map((x) => ({
          uid: x.id,
          ...(x.data() as Omit<Member, "uid">),
        }));
        setMembers(memberRows);
        setDepartmentsCount(dSnap.size);

        const role = myMemberSnap.exists() ? (myMemberSnap.get("role") as string) : "staff";
        const isSupervisor =
          isSuperAdmin ||
          ["owner", "executive", "hr_admin", "department_head", "team_lead", "project_manager"].includes(role);

        if (tasksSnap) {
          const allTasks = tasksSnap.docs.map((x) => ({ id: x.id, ...(x.data() as any) }));
          setMyTasks(
            allTasks.filter(
              (t) =>
                Array.isArray(t.assigneeUids) &&
                t.assigneeUids.includes(uid) &&
                !["completed", "cancelled"].includes(t.status)
            )
          );
          setInReviewTasksCount(allTasks.filter((t) => t.status === "in_review").length);
        }

        if (isSupervisor) {
          const [lSnap, eSnap] = await Promise.all([
            getDocs(
              query(collection(db, "organizations", orgId, "leaveRequests"), where("status", "==", "pending"))
            ).catch(() => null),
            getDocs(
              query(collection(db, "organizations", orgId, "expenses"), where("status", "==", "pending"))
            ).catch(() => null),
          ]);
          setPendingLeavesCount(lSnap ? lSnap.size : 0);
          setPendingExpensesCount(eSnap ? eSnap.size : 0);
        }

        if (attSnap) {
          const active = attSnap.docs
            .map((x) => ({ id: x.id, ...(x.data() as any) }))
            .find((a) => a.status === "clocked_in");
          setActiveShift(active || null);
        }

        setHasBankDetails(Boolean(bankSnap?.exists() || (myMemberSnap.exists() && myMemberSnap.get("hasBankDetails"))));

        if (notifSnap) {
          const unread = notifSnap.docs
            .map((x) => ({ id: x.id, ...(x.data() as Omit<OrgNotification, "id">) }))
            .filter((n) => !Array.isArray(n.readBy) || !n.readBy.includes(uid))
            .sort((a: any, b: any) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
          setUnreadNotifications(unread);
        }

        if (hrSnap) {
          const issued = hrSnap.docs
            .map((x) => ({ id: x.id, ...(x.data() as Omit<HrDocumentRecord, "id">) }))
            .filter((d) => d.status !== "draft")
            .sort((a: any, b: any) => (b.updatedAt?.toMillis?.() || 0) - (a.updatedAt?.toMillis?.() || 0));
          setRecentHrDocs(issued);
        }

        if (salarySnap && !salarySnap.empty) {
          const sorted = salarySnap.docs
            .map((x) => ({ id: x.id, ...(x.data() as Omit<SalaryPaymentRecord, "id">) }))
            .sort((a, b) => (b.month || "").localeCompare(a.month || ""));
          setLatestSalary(sorted[0] || null);
        }
      } catch (e: any) {
        setError(e.message || "Could not load workspace.");
      } finally {
        setLoaded(true);
      }
    }
    load();
  }, []);

  const uid = auth?.currentUser?.uid || "";
  const me = members.find((m) => m.uid === uid);
  const myRole = me?.role || "staff";
  const isLeader =
    superAdmin ||
    ["owner", "executive", "hr_admin", "department_head", "team_lead", "project_manager"].includes(myRole) ||
    Boolean(me?.canPaySalaries);

  const activeMembers = members.filter((m) => m.status === "active");
  const bankReadyCount = activeMembers.filter((m) => m.hasBankDetails).length;
  const totalApprovalsWaiting = inReviewTasksCount + pendingLeavesCount + pendingExpensesCount;

  return (
    <main className="container">
      <div className="section-head">
        <div>
          <p className="muted" style={{ margin: "0 0 6px" }}>
            {isLeader ? "WORKPLACE COMMAND OVERVIEW" : "MY WORKPLACE OVERVIEW"}
          </p>
          <h1>{org?.name || "Your workspace"}</h1>
          <p className="muted">
            {isLeader
              ? "Live view of approvals, staff readiness, execution, and organisation activity."
              : "Your tasks, attendance status, HR letters, bank setup, and unread alerts."}
          </p>
        </div>
        <div className="row" style={{ flexWrap: "wrap" }}>
          {superAdmin && (
            <Link className="btn secondary" href="/app/admin">
              Admin Portal
            </Link>
          )}
          <Link className="btn secondary" href="/app/operations">
            {activeShift ? "Clocked in ✓" : "Clock in / Leave"}
          </Link>
          <Link className="btn" href="/app/payroll">
            {isLeader ? "Payroll & HR" : "Bank & HR Inbox"}
          </Link>
        </div>
      </div>

      {org?.status === "disabled" && (
        <p className="error">
          This tenant is currently <b>disabled</b>
          {org.disabledReason ? ` (${org.disabledReason})` : ""}. Regular members cannot access it until re-enabled in
          the Admin Portal.
        </p>
      )}
      {error && (
        <p className="error">
          {error} <Link href="/onboarding">Set up organisation</Link>
        </p>
      )}

      {(charter?.vision || charter?.mission) && (
        <section className="panel" style={{ marginBottom: 18, background: "#f7f9ff", borderColor: "#d6e0ff" }}>
          <div className="row" style={{ marginBottom: 8, flexWrap: "wrap" }}>
            <span className="pill">COMPANY VISION & MISSION</span>
            <Link href="/app/culture" style={{ fontSize: 13, fontWeight: 700, color: "#4263eb", textDecoration: "none" }}>
              View Core Values, Policy, Goals & Plans →
            </Link>
          </div>
          <div className="grid" style={{ gridTemplateColumns: "1fr 1fr" }}>
            {charter.vision && (
              <div>
                <strong style={{ fontSize: 12, color: "#4d5870" }}>VISION</strong>
                <p style={{ margin: "4px 0 0", fontSize: 14, lineHeight: 1.5 }}>{charter.vision}</p>
              </div>
            )}
            {charter.mission && (
              <div>
                <strong style={{ fontSize: 12, color: "#4d5870" }}>MISSION</strong>
                <p style={{ margin: "4px 0 0", fontSize: 14, lineHeight: 1.5 }}>{charter.mission}</p>
              </div>
            )}
          </div>
        </section>
      )}

      <div className="grid" style={{ gridTemplateColumns: "repeat(4, minmax(0, 1fr))" }}>
        <div className="stat">
          <span className="muted">My open tasks</span>
          <strong>{myTasks.length}</strong>
          <Link href="/app/tasks" style={{ fontSize: 13, color: "#4263eb", textDecoration: "none", fontWeight: 700 }}>
            Open Tasks →
          </Link>
        </div>

        <div className="stat">
          <span className="muted">Unread alerts</span>
          <strong>{unreadNotifications.length}</strong>
          <Link href="/app/payroll" style={{ fontSize: 13, color: "#4263eb", textDecoration: "none", fontWeight: 700 }}>
            View Notifications →
          </Link>
        </div>

        {isLeader ? (
          <div className="stat">
            <span className="muted">Pending approvals</span>
            <strong>{totalApprovalsWaiting}</strong>
            <Link
              href="/app/intelligence"
              style={{ fontSize: 13, color: "#4263eb", textDecoration: "none", fontWeight: 700 }}
            >
              Clear Queue →
            </Link>
          </div>
        ) : (
          <div className="stat">
            <span className="muted">Bank account details</span>
            <strong style={{ fontSize: 20 }}>{hasBankDetails ? "Uploaded ✓" : "Required"}</strong>
            <Link href="/app/payroll" style={{ fontSize: 13, color: "#4263eb", textDecoration: "none", fontWeight: 700 }}>
              {hasBankDetails ? "Update Details →" : "Upload Now →"}
            </Link>
          </div>
        )}

        {isLeader ? (
          <div className="stat">
            <span className="muted">Workforce & bank readiness</span>
            <strong>
              {bankReadyCount}/{activeMembers.length}
            </strong>
            <span className="muted" style={{ fontSize: 12 }}>
              {departmentsCount} department(s)
            </span>
          </div>
        ) : (
          <div className="stat">
            <span className="muted">Latest salary</span>
            <strong style={{ fontSize: 20 }}>
              {latestSalary ? `${latestSalary.month} · Paid` : "None yet"}
            </strong>
            <span className="muted" style={{ fontSize: 12 }}>
              {latestSalary
                ? `${latestSalary.currency} ${Number(latestSalary.amount || 0).toLocaleString()}`
                : "Awaiting monthly payout"}
            </span>
          </div>
        )}
      </div>

      <div className="grid" style={{ gridTemplateColumns: "minmax(0,1fr) minmax(0,1fr)", marginTop: 22 }}>
        <section className="panel">
          <div className="row" style={{ marginBottom: 10 }}>
            <h2 style={{ margin: 0 }}>My active tasks ({myTasks.length})</h2>
            <Link href="/app/tasks" style={{ fontSize: 13, fontWeight: 700, color: "#4263eb", textDecoration: "none" }}>
              Manage all →
            </Link>
          </div>
          {myTasks.slice(0, 5).map((t) => (
            <div key={t.id} style={{ padding: "9px 0", borderBottom: "1px solid var(--line)" }}>
              <div className="row">
                <b>{t.title}</b>
                <span className="pill">
                  {t.status} · {t.progress || 0}%
                </span>
              </div>
            </div>
          ))}
          {loaded && !myTasks.length && (
            <p className="muted" style={{ marginBottom: 0 }}>
              No active tasks assigned to you right now.
            </p>
          )}
        </section>

        <section className="panel">
          <div className="row" style={{ marginBottom: 10 }}>
            <h2 style={{ margin: 0 }}>HR Letters, Queries & Alerts</h2>
            <Link href="/app/payroll" style={{ fontSize: 13, fontWeight: 700, color: "#4263eb", textDecoration: "none" }}>
              Open Payroll & HR →
            </Link>
          </div>
          {recentHrDocs.slice(0, 4).map((d) => (
            <div key={d.id} style={{ padding: "9px 0", borderBottom: "1px solid var(--line)" }}>
              <div className="row">
                <b>{d.title}</b>
                <span className="pill">{d.status}</span>
              </div>
              <div className="muted" style={{ fontSize: 12 }}>
                {d.kind.replaceAll("_", " ")} · Issued by {d.issuedByName}
              </div>
            </div>
          ))}
          {loaded && !recentHrDocs.length && (
            <p className="muted">No appointment letters, queries, or payslips issued yet.</p>
          )}
          <div className="row" style={{ justifyContent: "flex-start", flexWrap: "wrap", marginTop: 14 }}>
            <Link className="btn secondary" href="/app/workforce">
              Workforce ({activeMembers.length})
            </Link>
            <Link className="btn secondary" href="/app/projects">
              Projects
            </Link>
            <Link className="btn secondary" href="/app/suite">
              Enterprise Suite
            </Link>
          </div>
        </section>
      </div>
    </main>
  );
}
