"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { collection, doc, getDoc, getDocs, query, where } from "firebase/firestore";
import { Award, Trophy } from "lucide-react";
import { auth, db } from "@/lib/firebase/client";
import { resolveActiveOrganization } from "@/lib/firebase/workspace";
import {
  computePeriodProductivity,
  PERIOD_OPTIONS,
  type PeriodKey,
} from "@/lib/productivity";
import { Avatar } from "@/components/avatar";
import { EmptyWorkspace } from "@/components/empty-workspace";

function getCurrentQuarter(): PeriodKey {
  const m = new Date().getMonth();
  if (m < 3) return "Q1";
  if (m < 6) return "Q2";
  if (m < 9) return "Q3";
  return "Q4";
}

export default function LeaderboardPage() {
  const currentYear = new Date().getFullYear();
  const [year, setYear] = useState(currentYear);
  const [period, setPeriod] = useState<PeriodKey>(getCurrentQuarter());
  const [orgId, setOrgId] = useState("");
  const [orgName, setOrgName] = useState("Your Organisation");
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");

  const [members, setMembers] = useState<any[]>([]);
  const [departments, setDepartments] = useState<any[]>([]);
  const [tasks, setTasks] = useState<any[]>([]);
  const [attendance, setAttendance] = useState<any[]>([]);
  const [leaves, setLeaves] = useState<any[]>([]);
  const [expenses, setExpenses] = useState<any[]>([]);
  const [projects, setProjects] = useState<any[]>([]);

  const load = useCallback(async () => {
    if (!db || !auth?.currentUser) return;
    const { orgId: id, isSuperAdmin } = await resolveActiveOrganization();
    if (!id) {
      setLoaded(true);
      return;
    }
    setOrgId(id);
    const uid = auth.currentUser.uid;
    const [orgSnap, myMemberSnap, mSnap, dSnap, tSnap, aSnap, pSnap] = await Promise.all([
      getDoc(doc(db, "organizations", id)),
      getDoc(doc(db, "organizations", id, "members", uid)),
      getDocs(collection(db, "organizations", id, "members")),
      getDocs(collection(db, "organizations", id, "departments")),
      getDocs(collection(db, "organizations", id, "tasks")),
      getDocs(collection(db, "organizations", id, "attendance")).catch(() => null),
      getDocs(collection(db, "organizations", id, "projects")).catch(() => null),
    ]);

    if (orgSnap.exists()) setOrgName(String(orgSnap.get("name") || "Your Organisation"));
    setMembers(mSnap.docs.map((x) => ({ uid: x.id, ...x.data() })));
    setDepartments(dSnap.docs.map((x) => ({ id: x.id, ...x.data() })));
    setTasks(tSnap.docs.map((x) => ({ id: x.id, ...x.data() })));
    setAttendance(aSnap ? aSnap.docs.map((x) => ({ id: x.id, ...x.data() })) : []);
    setProjects(pSnap ? pSnap.docs.map((x) => ({ id: x.id, ...x.data() })) : []);

    const role = myMemberSnap.exists() ? String(myMemberSnap.get("role") || "staff") : "staff";
    const canSeeAllLeaves = isSuperAdmin || ["owner", "executive", "hr_admin", "department_head"].includes(role);
    const canSeeAllExpenses =
      canSeeAllLeaves || role === "project_manager" || Boolean(myMemberSnap.get("canPaySalaries"));

    const [lSnap, eSnap] = await Promise.all([
      canSeeAllLeaves
        ? getDocs(collection(db, "organizations", id, "leaveRequests")).catch(() => null)
        : getDocs(query(collection(db, "organizations", id, "leaveRequests"), where("uid", "==", uid))).catch(() => null),
      canSeeAllExpenses
        ? getDocs(collection(db, "organizations", id, "expenses")).catch(() => null)
        : getDocs(query(collection(db, "organizations", id, "expenses"), where("uid", "==", uid))).catch(() => null),
    ]);
    setLeaves(lSnap ? lSnap.docs.map((x) => ({ id: x.id, ...x.data() })) : []);
    setExpenses(eSnap ? eSnap.docs.map((x) => ({ id: x.id, ...x.data() })) : []);
    setLoaded(true);
  }, []);

  useEffect(() => {
    load().catch((e) => setError(e.message || "Could not load leaderboard."));
  }, [load]);

  const analytics = useMemo(
    () =>
      computePeriodProductivity({
        year,
        period,
        members,
        departments,
        tasks,
        attendance,
        leaves,
        expenses,
        projects,
      }),
    [year, period, members, departments, tasks, attendance, leaves, expenses, projects]
  );

  const myUid = auth?.currentUser?.uid || "";
  const myRow = analytics.leaderboard.find((r) => r.uid === myUid);
  const podium = analytics.leaderboard.slice(0, 3);
  const yearChoices = [currentYear - 2, currentYear - 1, currentYear, currentYear + 1];

  function exportCsv() {
    const headers = [
      "Rank",
      "Staff",
      "Email",
      "Department",
      "Points Earned",
      "Completed Tasks",
      "Total Tasks",
      "Completion %",
      "On-Time %",
      "Overdue",
      "Hours Worked",
      "Productivity Score",
    ];
    const rows = analytics.leaderboard.map((r) => [
      r.rank,
      r.name,
      r.email,
      r.departmentName,
      r.pointsEarned,
      r.completedTasks,
      r.totalTasks,
      r.completionRate,
      r.onTimeRate,
      r.overdueTasks,
      r.hoursWorked,
      r.productivityScore,
    ]);
    const csv = [headers, ...rows]
      .map((r) => r.map((v) => `"${String(v).replaceAll('"', '""')}"`).join(","))
      .join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `orfice-leaderboard-${period}-${year}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <main className="container">
      <div className="section-head">
        <div>
          <p className="muted" style={{ margin: 0 }}>PRODUCTIVITY & RECOGNITION</p>
          <h1>Company Leaderboard — {analytics.label}</h1>
          <p className="muted">
            Everyone in {orgName} can track Q1–Q4 performance, year-in-review wrap, and top contributors ranked by task points.
          </p>
        </div>
        <div className="row no-print" style={{ flexWrap: "wrap" }}>
          <select
            aria-label="Select year"
            value={year}
            onChange={(e) => setYear(Number(e.target.value))}
            style={{ border: "1px solid #dce1ea", borderRadius: 10, padding: "9px 12px", background: "white" }}
          >
            {yearChoices.map((y) => (
              <option key={y} value={y}>{y}</option>
            ))}
          </select>
          <button type="button" className="btn secondary" disabled={!analytics.leaderboard.length} onClick={exportCsv}>
            Export CSV
          </button>
          <button type="button" className="btn secondary" onClick={() => window.print()}>
            Print / PDF
          </button>
        </div>
      </div>

      <div className="nav no-print" style={{ marginBottom: 18 }}>
        {PERIOD_OPTIONS.map((opt) => (
          <button
            key={opt.key}
            type="button"
            className={period === opt.key ? "btn" : "btn secondary"}
            onClick={() => setPeriod(opt.key)}
          >
            {opt.label}
          </button>
        ))}
      </div>

      <EmptyWorkspace visible={loaded && !orgId} />
      {error && <p className="error">{error}</p>}

      {myRow && (
        <section className="panel" style={{ marginBottom: 18, background: "#f7f9ff", borderColor: "#cdd7ff" }}>
          <div className="row" style={{ flexWrap: "wrap" }}>
            <div className="row" style={{ justifyContent: "flex-start" }}>
              <Avatar name={myRow.name} email={myRow.email} photoURL={myRow.photoURL} size={42} />
              <div>
                <div style={{ fontSize: 12, fontWeight: 700, color: "#4263eb" }}>YOUR STANDING · {analytics.label}</div>
                <strong style={{ fontSize: 19 }}>
                  Rank #{myRow.rank} of {analytics.leaderboard.length}
                </strong>
                <div className="muted" style={{ fontSize: 13 }}>
                  {myRow.pointsEarned} pts earned · {myRow.completedTasks}/{myRow.totalTasks} tasks completed · {myRow.onTimeRate}% on time · {myRow.hoursWorked} hrs logged
                </div>
              </div>
            </div>
            <Link href="/app/tasks" className="btn secondary no-print">
              Open Tasks to earn points →
            </Link>
          </div>
        </section>
      )}

      <div className="grid" style={{ gridTemplateColumns: "repeat(4, minmax(0, 1fr))", marginBottom: 18 }}>
        <div className="stat">
          <span className="muted">Total points earned</span>
          <strong>{analytics.summary.totalPointsEarned.toLocaleString()}</strong>
          <span className="muted" style={{ fontSize: 12 }}>of {analytics.summary.totalPointsPossible.toLocaleString()} pts assigned</span>
        </div>
        <div className="stat">
          <span className="muted">Tasks completed</span>
          <strong>{analytics.summary.completedTasks}/{analytics.summary.totalTasks}</strong>
          <span className="muted" style={{ fontSize: 12 }}>{analytics.summary.completionRate}% completion · {analytics.summary.onTimeRate}% on time</span>
        </div>
        <div className="stat">
          <span className="muted">Hours worked</span>
          <strong>{analytics.summary.totalHoursWorked}</strong>
          <span className="muted" style={{ fontSize: 12 }}>{analytics.summary.shiftCount} recorded shift(s)</span>
        </div>
        <div className="stat">
          <span className="muted">Projects completed</span>
          <strong>{analytics.summary.projectsCompleted}/{analytics.summary.projectsTotal}</strong>
          <span className="muted" style={{ fontSize: 12 }}>{analytics.summary.overdueTasks} overdue task(s)</span>
        </div>
      </div>

      {podium.length > 0 && (
        <section className="panel" style={{ marginBottom: 20 }}>
          <div className="row" style={{ marginBottom: 14 }}>
            <h2 style={{ margin: 0, display: "inline-flex", alignItems: "center", gap: 8 }}>
              <Trophy size={20} color="#b54708" />
              Top Performers — {analytics.label}
            </h2>
          </div>
          <div className="grid">
            {podium.map((entry) => {
              const badgeStyles =
                entry.rank === 1
                  ? { bg: "#fff8eb", color: "#b54708", border: "#fedf89", medal: "1st Place" }
                  : entry.rank === 2
                  ? { bg: "#f4f6f9", color: "#344054", border: "#d0d5dd", medal: "2nd Place" }
                  : { bg: "#fdf2ee", color: "#9c4221", border: "#f5c2a8", medal: "3rd Place" };
              return (
                <div
                  key={entry.uid}
                  style={{
                    border: `1px solid ${badgeStyles.border}`,
                    background: badgeStyles.bg,
                    borderRadius: 16,
                    padding: 18,
                  }}
                >
                  <div className="row" style={{ marginBottom: 10 }}>
                    <span className="pill" style={{ background: "white", color: badgeStyles.color, border: `1px solid ${badgeStyles.border}` }}>
                      <Award size={12} style={{ marginRight: 4 }} />
                      {badgeStyles.medal}
                    </span>
                    <strong style={{ color: badgeStyles.color, fontSize: 18 }}>★ {entry.pointsEarned} pts</strong>
                  </div>
                  <div className="row" style={{ justifyContent: "flex-start" }}>
                    <Avatar name={entry.name} email={entry.email} photoURL={entry.photoURL} size={44} />
                    <div>
                      <b style={{ fontSize: 16 }}>{entry.name}</b>
                      <div className="muted" style={{ fontSize: 12 }}>{entry.jobTitle || entry.role.replaceAll("_", " ")} · {entry.departmentName}</div>
                    </div>
                  </div>
                  <div className="muted" style={{ fontSize: 12.5, marginTop: 10 }}>
                    {entry.completedTasks} task(s) done · {entry.completionRate}% completion · {entry.onTimeRate}% on time · {entry.hoursWorked} hrs
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      <section className="panel" style={{ marginBottom: 20 }}>
        <h2 style={{ marginTop: 0 }}>{year} Quarterly Wrap (Q1 – Q4 Comparison)</h2>
        <div className="grid" style={{ gridTemplateColumns: "repeat(4, minmax(0, 1fr))" }}>
          {analytics.quarters.map((q) => (
            <button
              key={q.period}
              type="button"
              onClick={() => setPeriod(q.period)}
              style={{
                textAlign: "left",
                border: period === q.period ? "2px solid #4263eb" : "1px solid var(--line)",
                background: period === q.period ? "#f4f7ff" : "white",
                borderRadius: 14,
                padding: 16,
              }}
            >
              <div className="row">
                <strong>{q.label} {year}</strong>
                <span className="pill">★ {q.pointsEarned} pts</span>
              </div>
              <div className="muted" style={{ fontSize: 12.5, marginTop: 8 }}>
                {q.completedTasks}/{q.totalTasks} tasks ({q.completionRate}%)
              </div>
              <div className="muted" style={{ fontSize: 12.5 }}>
                {q.onTimeRate}% on time · {q.hoursWorked} hrs
              </div>
              <div style={{ height: 6, background: "#edf0f5", borderRadius: 9, overflow: "hidden", marginTop: 8 }}>
                <div style={{ height: "100%", width: `${q.completionRate}%`, background: "#4263eb" }} />
              </div>
            </button>
          ))}
        </div>
      </section>

      <div className="grid" style={{ gridTemplateColumns: "minmax(0,1.4fr) minmax(0,1fr)" }}>
        <section className="panel">
          <h2 style={{ marginTop: 0 }}>Full Staff Leaderboard ({analytics.leaderboard.length})</h2>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Rank</th>
                  <th>Employee</th>
                  <th>Points</th>
                  <th>Done</th>
                  <th>On Time</th>
                  <th>Hours</th>
                  <th>Score</th>
                </tr>
              </thead>
              <tbody>
                {analytics.leaderboard.map((row) => (
                  <tr
                    key={row.uid}
                    style={row.uid === myUid ? { background: "#f4f7ff" } : undefined}
                  >
                    <td><b>#{row.rank}</b></td>
                    <td>
                      <div className="row" style={{ justifyContent: "flex-start" }}>
                        <Avatar name={row.name} email={row.email} photoURL={row.photoURL} size={30} />
                        <div>
                          <b>{row.name}</b>{row.uid === myUid ? " (You)" : ""}
                          <div className="muted" style={{ fontSize: 12 }}>{row.departmentName}</div>
                        </div>
                      </div>
                    </td>
                    <td><strong style={{ color: "#b54708" }}>★ {row.pointsEarned}</strong></td>
                    <td>{row.completedTasks}/{row.totalTasks}</td>
                    <td>{row.onTimeRate}%</td>
                    <td>{row.hoursWorked}</td>
                    <td><span className="pill">{row.productivityScore}</span></td>
                  </tr>
                ))}
                {!analytics.leaderboard.length && (
                  <tr><td colSpan={7} className="muted">No active staff found for this period.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </section>

        <section className="panel">
          <h2 style={{ marginTop: 0 }}>Department Rankings</h2>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Dept</th>
                  <th>Points</th>
                  <th>Done</th>
                  <th>Hours</th>
                </tr>
              </thead>
              <tbody>
                {analytics.departments.map((d) => (
                  <tr key={d.id}>
                    <td>
                      <b>{d.name}</b>
                      <div className="muted" style={{ fontSize: 12 }}>{d.headcount} staff · {d.completionRate}%</div>
                    </td>
                    <td><strong style={{ color: "#b54708" }}>★ {d.pointsEarned}</strong></td>
                    <td>{d.completedTasks}/{d.totalTasks}</td>
                    <td>{d.hoursWorked}</td>
                  </tr>
                ))}
                {!analytics.departments.length && (
                  <tr><td colSpan={4} className="muted">No departments created yet.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </main>
  );
}
