export type PeriodKey = "Q1" | "Q2" | "Q3" | "Q4" | "YEAR";

export const DEFAULT_PRIORITY_POINTS: Record<string, number> = {
  low: 10,
  normal: 25,
  high: 50,
  urgent: 100,
};

export const PERIOD_OPTIONS: Array<{ key: PeriodKey; label: string }> = [
  { key: "Q1", label: "Q1 (Jan–Mar)" },
  { key: "Q2", label: "Q2 (Apr–Jun)" },
  { key: "Q3", label: "Q3 (Jul–Sep)" },
  { key: "Q4", label: "Q4 (Oct–Dec)" },
  { key: "YEAR", label: "Full Year Wrap" },
];

export function toDateValue(val: unknown): Date | null {
  if (!val) return null;
  if (val instanceof Date) return Number.isNaN(val.getTime()) ? null : val;
  if (typeof (val as { toDate?: () => Date }).toDate === "function") {
    const d = (val as { toDate: () => Date }).toDate();
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (typeof val === "string" || typeof val === "number") {
    const d = new Date(val);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (typeof (val as { seconds?: number }).seconds === "number") {
    const d = new Date((val as { seconds: number }).seconds * 1000);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
}

export function getPeriodRange(year: number, period: PeriodKey): { start: Date; end: Date; label: string } {
  if (period === "Q1") {
    return { start: new Date(Date.UTC(year, 0, 1, 0, 0, 0)), end: new Date(Date.UTC(year, 3, 1, 0, 0, 0)), label: `Q1 ${year}` };
  }
  if (period === "Q2") {
    return { start: new Date(Date.UTC(year, 3, 1, 0, 0, 0)), end: new Date(Date.UTC(year, 6, 1, 0, 0, 0)), label: `Q2 ${year}` };
  }
  if (period === "Q3") {
    return { start: new Date(Date.UTC(year, 6, 1, 0, 0, 0)), end: new Date(Date.UTC(year, 9, 1, 0, 0, 0)), label: `Q3 ${year}` };
  }
  if (period === "Q4") {
    return { start: new Date(Date.UTC(year, 9, 1, 0, 0, 0)), end: new Date(Date.UTC(year + 1, 0, 1, 0, 0, 0)), label: `Q4 ${year}` };
  }
  return { start: new Date(Date.UTC(year, 0, 1, 0, 0, 0)), end: new Date(Date.UTC(year + 1, 0, 1, 0, 0, 0)), label: `${year} Year Wrap` };
}

export function inRange(d: Date | null, start: Date, end: Date): boolean {
  if (!d) return false;
  const t = d.getTime();
  return t >= start.getTime() && t < end.getTime();
}

export function getTaskPoints(task: { points?: unknown; priority?: unknown }): number {
  const n = Number(task?.points);
  if (Number.isFinite(n) && n >= 0) return Math.round(n);
  const p = String(task?.priority || "normal").toLowerCase();
  return DEFAULT_PRIORITY_POINTS[p] ?? 25;
}

export function getTaskReferenceDate(task: Record<string, any>): Date | null {
  if (task.status === "completed") {
    return toDateValue(task.reviewedAt) || toDateValue(task.submittedForReviewAt) || toDateValue(task.updatedAt) || toDateValue(task.createdAt);
  }
  return toDateValue(task.dueAt) || toDateValue(task.createdAt) || toDateValue(task.updatedAt);
}

export interface LeaderboardEntry {
  rank: number;
  uid: string;
  name: string;
  email: string;
  photoURL?: string;
  role: string;
  jobTitle?: string;
  departmentId: string | null;
  departmentName: string;
  pointsEarned: number;
  pointsPossible: number;
  completedTasks: number;
  totalTasks: number;
  openTasks: number;
  inReviewTasks: number;
  overdueTasks: number;
  onTimeCompleted: number;
  onTimeRate: number;
  completionRate: number;
  shiftCount: number;
  hoursWorked: number;
  leaveDays: number;
  approvedExpenses: number;
  productivityScore: number;
}

export interface DepartmentPeriodStats {
  id: string;
  name: string;
  headcount: number;
  totalTasks: number;
  completedTasks: number;
  overdueTasks: number;
  pointsEarned: number;
  completionRate: number;
  hoursWorked: number;
  spend: number;
}

export interface QuarterOverview {
  period: Exclude<PeriodKey, "YEAR">;
  label: string;
  totalTasks: number;
  completedTasks: number;
  completionRate: number;
  pointsEarned: number;
  hoursWorked: number;
  overdueTasks: number;
  onTimeRate: number;
}

export interface PeriodProductivityResult {
  year: number;
  period: PeriodKey;
  label: string;
  summary: {
    activeStaff: number;
    totalTasks: number;
    completedTasks: number;
    overdueTasks: number;
    completionRate: number;
    onTimeRate: number;
    totalPointsEarned: number;
    totalPointsPossible: number;
    shiftCount: number;
    totalHoursWorked: number;
    leaveDaysApproved: number;
    approvedExpenses: number;
    projectsCompleted: number;
    projectsTotal: number;
    topPerformer: LeaderboardEntry | null;
  };
  leaderboard: LeaderboardEntry[];
  departments: DepartmentPeriodStats[];
  quarters: QuarterOverview[];
}

export function computePeriodProductivity(input: {
  year: number;
  period: PeriodKey;
  members: Array<Record<string, any>>;
  departments: Array<Record<string, any>>;
  tasks: Array<Record<string, any>>;
  attendance?: Array<Record<string, any>>;
  leaves?: Array<Record<string, any>>;
  expenses?: Array<Record<string, any>>;
  projects?: Array<Record<string, any>>;
  now?: Date;
}): PeriodProductivityResult {
  const {
    year,
    period,
    members,
    departments,
    tasks,
    attendance = [],
    leaves = [],
    expenses = [],
    projects = [],
    now = new Date(),
  } = input;

  const { start, end, label } = getPeriodRange(year, period);
  const nowMs = now.getTime();
  const deptMap = new Map(departments.map((d) => [d.id, String(d.name || d.id)]));

  const periodTasks = tasks.filter((t) => inRange(getTaskReferenceDate(t), start, end));
  const periodAttendance = attendance.filter((a) =>
    inRange(toDateValue(a.clockInAt) || toDateValue(a.createdAt), start, end)
  );
  const periodLeaves = leaves.filter(
    (l) => l.status === "approved" && inRange(toDateValue(l.startDate) || toDateValue(l.createdAt), start, end)
  );
  const periodExpenses = expenses.filter(
    (ex) => ex.status === "approved" && inRange(toDateValue(ex.reviewedAt) || toDateValue(ex.createdAt), start, end)
  );
  const periodProjects = projects.filter((p) =>
    inRange(toDateValue(p.targetDate) || toDateValue(p.updatedAt) || toDateValue(p.createdAt), start, end)
  );

  const isTaskOverdue = (t: Record<string, any>) => {
    if (["completed", "cancelled"].includes(t.status)) return false;
    const due = toDateValue(t.dueAt);
    return Boolean(due && due.getTime() < nowMs);
  };

  const isTaskOnTime = (t: Record<string, any>) => {
    if (t.status !== "completed") return false;
    const due = toDateValue(t.dueAt);
    if (!due) return true;
    const completedAt =
      toDateValue(t.reviewedAt) || toDateValue(t.submittedForReviewAt) || toDateValue(t.updatedAt);
    return Boolean(completedAt && completedAt.getTime() <= due.getTime() + 86_400_000);
  };

  const activeMembers = members.filter((m) => m.status === "active");

  const rawRows: LeaderboardEntry[] = activeMembers.map((m) => {
    const uid = String(m.uid || m.id || "");
    const assigned = periodTasks.filter(
      (t) => Array.isArray(t.assigneeUids) && t.assigneeUids.includes(uid)
    );
    const completed = assigned.filter((t) => t.status === "completed");
    const open = assigned.filter((t) => ["open", "in_progress"].includes(t.status));
    const inReview = assigned.filter((t) => t.status === "in_review");
    const overdue = assigned.filter(isTaskOverdue);
    const onTime = completed.filter(isTaskOnTime);

    const pointsEarned = completed.reduce((s, t) => s + getTaskPoints(t), 0);
    const pointsPossible = assigned.reduce((s, t) => s + getTaskPoints(t), 0);
    const completionRate = assigned.length ? Math.round((completed.length / assigned.length) * 100) : 0;
    const onTimeRate = completed.length ? Math.round((onTime.length / completed.length) * 100) : 0;

    const myShifts = periodAttendance.filter((a) => a.uid === uid);
    const minutes = myShifts.reduce((s, a) => s + (Number(a.durationMinutes) || 0), 0);
    const hoursWorked = Math.round((minutes / 60) * 10) / 10;

    const leaveDays = periodLeaves
      .filter((l) => l.uid === uid)
      .reduce((s, l) => s + (Number(l.days) || 0), 0);

    const approvedExpenses = periodExpenses
      .filter((ex) => ex.uid === uid)
      .reduce((s, ex) => s + (Number(ex.amount) || 0), 0);

    // Composite productivity score: earned points + quality/timeliness bonus - overdue penalty
    const qualityBonus = Math.round(completionRate * 0.25 + onTimeRate * 0.25);
    const penalty = overdue.length * 5;
    const productivityScore = Math.max(0, pointsEarned + qualityBonus - penalty);

    return {
      rank: 0,
      uid,
      name: String(m.displayName || m.email || "Member"),
      email: String(m.email || ""),
      photoURL: typeof m.photoURL === "string" ? m.photoURL : undefined,
      role: String(m.role || "staff"),
      jobTitle: typeof m.jobTitle === "string" ? m.jobTitle : undefined,
      departmentId: m.departmentId ? String(m.departmentId) : null,
      departmentName: m.departmentId ? deptMap.get(m.departmentId) || "Unassigned" : "Unassigned",
      pointsEarned,
      pointsPossible,
      completedTasks: completed.length,
      totalTasks: assigned.length,
      openTasks: open.length,
      inReviewTasks: inReview.length,
      overdueTasks: overdue.length,
      onTimeCompleted: onTime.length,
      onTimeRate,
      completionRate,
      shiftCount: myShifts.length,
      hoursWorked,
      leaveDays,
      approvedExpenses,
      productivityScore,
    };
  });

  rawRows.sort((a, b) => {
    if (b.pointsEarned !== a.pointsEarned) return b.pointsEarned - a.pointsEarned;
    if (b.completedTasks !== a.completedTasks) return b.completedTasks - a.completedTasks;
    if (b.onTimeRate !== a.onTimeRate) return b.onTimeRate - a.onTimeRate;
    if (b.hoursWorked !== a.hoursWorked) return b.hoursWorked - a.hoursWorked;
    return a.name.localeCompare(b.name);
  });

  const leaderboard = rawRows.map((row, idx) => ({ ...row, rank: idx + 1 }));

  const completedTasksList = periodTasks.filter((t) => t.status === "completed");
  const overdueTasksList = periodTasks.filter(isTaskOverdue);
  const onTimeCompletedList = completedTasksList.filter(isTaskOnTime);
  const totalPointsEarned = completedTasksList.reduce((s, t) => s + getTaskPoints(t), 0);
  const totalPointsPossible = periodTasks.reduce((s, t) => s + getTaskPoints(t), 0);
  const totalMinutes = periodAttendance.reduce((s, a) => s + (Number(a.durationMinutes) || 0), 0);
  const totalHoursWorked = Math.round((totalMinutes / 60) * 10) / 10;
  const leaveDaysApproved = periodLeaves.reduce((s, l) => s + (Number(l.days) || 0), 0);
  const approvedExpensesTotal = periodExpenses.reduce((s, ex) => s + (Number(ex.amount) || 0), 0);
  const projectsCompleted = periodProjects.filter((p) => p.status === "completed").length;

  const departmentStats: DepartmentPeriodStats[] = departments.map((dept) => {
    const deptMembers = activeMembers.filter((m) => m.departmentId === dept.id);
    const deptMemberIds = new Set(deptMembers.map((m) => m.uid));
    const deptTasks = periodTasks.filter((t) => t.departmentId === dept.id);
    const done = deptTasks.filter((t) => t.status === "completed");
    const overdue = deptTasks.filter(isTaskOverdue);
    const pointsEarned = done.reduce((s, t) => s + getTaskPoints(t), 0);
    const deptMinutes = periodAttendance
      .filter((a) => deptMemberIds.has(a.uid))
      .reduce((s, a) => s + (Number(a.durationMinutes) || 0), 0);
    const spend = periodExpenses
      .filter((ex) => ex.departmentId === dept.id)
      .reduce((s, ex) => s + (Number(ex.amount) || 0), 0);

    return {
      id: dept.id,
      name: String(dept.name || dept.id),
      headcount: deptMembers.length,
      totalTasks: deptTasks.length,
      completedTasks: done.length,
      overdueTasks: overdue.length,
      pointsEarned,
      completionRate: deptTasks.length ? Math.round((done.length / deptTasks.length) * 100) : 0,
      hoursWorked: Math.round((deptMinutes / 60) * 10) / 10,
      spend,
    };
  });

  departmentStats.sort((a, b) => b.pointsEarned - a.pointsEarned || b.completionRate - a.completionRate);

  const quarters: QuarterOverview[] = (["Q1", "Q2", "Q3", "Q4"] as const).map((q) => {
    const qr = getPeriodRange(year, q);
    const qt = tasks.filter((t) => inRange(getTaskReferenceDate(t), qr.start, qr.end));
    const qDone = qt.filter((t) => t.status === "completed");
    const qOnTime = qDone.filter(isTaskOnTime);
    const qOverdue = qt.filter(isTaskOverdue);
    const qa = attendance.filter((a) =>
      inRange(toDateValue(a.clockInAt) || toDateValue(a.createdAt), qr.start, qr.end)
    );
    const qMin = qa.reduce((s, a) => s + (Number(a.durationMinutes) || 0), 0);

    return {
      period: q,
      label: q,
      totalTasks: qt.length,
      completedTasks: qDone.length,
      completionRate: qt.length ? Math.round((qDone.length / qt.length) * 100) : 0,
      pointsEarned: qDone.reduce((s, t) => s + getTaskPoints(t), 0),
      hoursWorked: Math.round((qMin / 60) * 10) / 10,
      overdueTasks: qOverdue.length,
      onTimeRate: qDone.length ? Math.round((qOnTime.length / qDone.length) * 100) : 0,
    };
  });

  return {
    year,
    period,
    label,
    summary: {
      activeStaff: activeMembers.length,
      totalTasks: periodTasks.length,
      completedTasks: completedTasksList.length,
      overdueTasks: overdueTasksList.length,
      completionRate: periodTasks.length ? Math.round((completedTasksList.length / periodTasks.length) * 100) : 0,
      onTimeRate: completedTasksList.length
        ? Math.round((onTimeCompletedList.length / completedTasksList.length) * 100)
        : 0,
      totalPointsEarned,
      totalPointsPossible,
      shiftCount: periodAttendance.length,
      totalHoursWorked,
      leaveDaysApproved,
      approvedExpenses: approvedExpensesTotal,
      projectsCompleted,
      projectsTotal: periodProjects.length,
      topPerformer: leaderboard.length && (leaderboard[0].pointsEarned > 0 || leaderboard[0].completedTasks > 0)
        ? leaderboard[0]
        : null,
    },
    leaderboard,
    departments: departmentStats,
    quarters,
  };
}
