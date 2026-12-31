export interface TourStep {
  id: string;
  route: string;
  label: string;
  title: string;
  audience: string;
  summary: string;
  capabilities: string[];
  keywords: string[];
}

export const TOUR_STEPS: TourStep[] = [
  {
    id: "overview",
    route: "/app",
    label: "Overview",
    title: "Workspace Overview",
    audience: "Everyone",
    summary: "Your command home for checking organisation health, active headcount, departments, and status at a glance.",
    capabilities: [
      "Check total organisation members and operating departments",
      "Verify active workspace status and switch tenants if you belong to multiple organisations",
      "Jump quickly to Workforce or Departments setup",
    ],
    keywords: ["overview", "home", "dashboard", "workspace", "status", "start"],
  },
  {
    id: "culture",
    route: "/app/culture",
    label: "Vision & Policy",
    title: "Company Vision, Mission & Policies",
    audience: "Everyone",
    summary: "Always-visible company charter containing vision, mission, core values, management policy, goals, and strategic plans.",
    capabilities: [
      "All staff can read vision, mission, core values, goals, and download the management policy handbook",
      "Owners, Executives, and HR Admins can publish or update the charter anytime",
    ],
    keywords: ["vision", "mission", "core values", "values", "charter", "management policy", "goals", "plans", "handbook"],
  },
  {
    id: "intelligence",
    route: "/app/intelligence",
    label: "Intelligence",
    title: "Executive Intelligence & Reports",
    audience: "Executives, Department Heads & Managers",
    summary: "Monitor live completion rates, clear pending approvals, compare department KPIs, and build/schedule exports.",
    capabilities: [
      "Approve or reject submitted tasks, leave requests, and expense claims in one queue",
      "Compare department headcount, overdue tasks, and approved spend",
      "Build filtered custom reports, print PDF summaries, or schedule recurring reports",
    ],
    keywords: ["intelligence", "report", "csv", "analytics", "kpi", "approval", "overdue", "schedule", "metric"],
  },
  {
    id: "leaderboard",
    route: "/app/leaderboard",
    label: "Leaderboard",
    title: "Company Leaderboard & Year Wrap",
    audience: "Everyone",
    summary: "Track Q1, Q2, Q3, Q4, and Full Year Wrap productivity rankings based on task points, on-time delivery, and hours worked.",
    capabilities: [
      "Everyone can see the company podium, their personal rank, and department standings",
      "Filter by Q1, Q2, Q3, Q4, or Full Year Wrap across years",
      "Export period standings as CSV or print PDF summaries",
    ],
    keywords: ["leaderboard", "rank", "points", "quarter", "q1", "q2", "q3", "q4", "year wrap", "productive", "top staff", "winner"],
  },
  {
    id: "tasks",
    route: "/app/tasks",
    label: "Tasks",
    title: "Tasks & Deliverable Reviews",
    audience: "All Staff & Supervisors",
    summary: "Assign work to individuals or departments, update progress with media evidence, and run manager sign-off.",
    capabilities: [
      "Create one-off or recurring tasks with priority, deadlines, and project links",
      "Submit progress updates (0–100%) and attach Cloudinary photos/documents as proof",
      "Approve or reject 100% completed submissions and collaborate in task comments",
    ],
    keywords: ["task", "todo", "assign", "progress", "evidence", "review", "deliverable", "comment"],
  },
  {
    id: "projects",
    route: "/app/projects",
    label: "Projects",
    title: "Projects, Milestones & Risks",
    audience: "Project Managers, Leads & Teams",
    summary: "Manage multi-step initiatives with budgets, tracked spend, delivery milestones, and risk mitigation.",
    capabilities: [
      "Track project status, health (on track / at risk / off track), budget, and spend",
      "Create and update milestones linked to execution",
      "Log project risks with severity/mitigation plans and team updates",
    ],
    keywords: ["project", "milestone", "risk", "budget", "spent", "timeline"],
  },
  {
    id: "operations",
    route: "/app/operations",
    label: "Operations",
    title: "Attendance, Leave & Expenses",
    audience: "All Staff & Approvers",
    summary: "Daily operational essentials: clock in/out for shifts, request time off, and file expense claims with receipts.",
    capabilities: [
      "Clock in and clock out with automatic shift duration tracking",
      "Submit annual, sick, personal, parental, or unpaid leave requests",
      "Submit expense claims with Cloudinary receipt uploads linked to projects or departments",
    ],
    keywords: ["operations", "clock", "attendance", "shift", "leave", "expense", "receipt", "reimbursement"],
  },
  {
    id: "payroll",
    route: "/app/payroll",
    label: "Payroll & HR",
    title: "Bank Details, HR Letters & Monthly Salary Payouts",
    audience: "All Staff, Supervisors, HR & CFO / Salary Payers",
    summary: "Upload staff bank accounts securely, issue partly-filled letters/queries/payslips with alerts, and notify paid salaries.",
    capabilities: [
      "Staff: Upload bank account details & receive salary paid alerts and HR documents",
      "Supervisors: Fill partly pre-filled Appointment Letters, Queries, or Payslips (draft or issue immediately)",
      "CFO / Assigned Payer: Review bank accounts and click Notify Salary Paid for each staff member every month",
    ],
    keywords: [
      "payroll",
      "salary",
      "bank",
      "account",
      "cfo",
      "payslip",
      "appointment",
      "letter",
      "query",
      "warning",
      "notification",
      "paid",
    ],
  },
  {
    id: "workforce",
    route: "/app/workforce",
    label: "Workforce",
    title: "People Directory, Onboarding & Dossiers",
    audience: "HR Admins, Executives & Managers",
    summary: "Onboard staff via invite links or direct provisioning, manage roles/supervisors/branches, and store staff files.",
    capabilities: [
      "Send invitation links or directly add staff with temporary passwords / reset links",
      "Assign roles, departments, branches, supervisors, and upload staff profile pictures",
      "Maintain employee document dossiers, view employment history, offboard staff, or export CSV",
    ],
    keywords: ["workforce", "staff", "invite", "onboard", "employee", "dossier", "branch", "photo", "profile", "offboard"],
  },
  {
    id: "departments",
    route: "/app/departments",
    label: "Departments",
    title: "Departments & Team Structure",
    audience: "Owner, Executive & HR Admin",
    summary: "Organise your company into clear operating departments with team codes and descriptions.",
    capabilities: [
      "Create departments (e.g. Engineering, Finance, Operations) with short codes",
      "Group staff and assign department-wide tasks or expense tracking",
    ],
    keywords: ["department", "team", "structure", "division", "unit"],
  },
  {
    id: "suggestions",
    route: "/app/suggestions",
    label: "Suggestions",
    title: "Anonymous Suggestion Box",
    audience: "All Staff & Management",
    summary: "Submit honest workplace feedback 100% anonymously. Management is automatically notified without ever seeing who sent it.",
    capabilities: [
      "Staff: Submit anonymous suggestions with zero identity metadata stored",
      "Management: Receive instant bell, email, and push alerts when new anonymous suggestions arrive",
      "Management: Review, categorize, and track status from New to Implemented",
    ],
    keywords: ["suggestion", "anonymous", "feedback", "box", "speak up", "complaint", "whistleblow", "idea"],
  },
  {
    id: "billing",
    route: "/app/billing",
    label: "Billing",
    title: "Tenant Plans, Trial & Billing",
    audience: "Owner & Executives",
    summary: "Manage your 7-day trial, flat Starter/Growth/Enterprise tiers, seat limits, and pay in NGN (Paystack) or USD (Stripe).",
    capabilities: [
      "View current plan, active seat usage, and remaining trial days",
      "Upgrade anytime via Paystack (NGN) or Stripe (USD) with monthly or annual billing",
      "Download and review verified subscription invoices",
    ],
    keywords: ["billing", "plan", "payment", "paystack", "stripe", "upgrade", "trial", "seats", "invoice", "subscription"],
  },
  {
    id: "suite",
    route: "/app/suite",
    label: "Suite",
    title: "Enterprise Suite & AI Assistant",
    audience: "All Teams, Operations & Leadership",
    summary: "Full business suite covering announcements, team chat, versioned docs, KB, CRM, inventory, automation, and AI.",
    capabilities: [
      "Post company announcements, chat in team channels, and manage versioned documents & SOPs",
      "Track KPIs, performance reviews, CRM sales pipeline, suppliers, purchase orders, inventory & assets",
      "Run automation rules, publish company policies, and query the live AI Assistant",
    ],
    keywords: ["suite", "announcement", "chat", "message", "document", "kb", "crm", "deal", "inventory", "stock", "asset", "policy", "automation"],
  },
];

export function matchGuideTopic(question: string): {
  step: TourStep;
  stepIndex: number;
  quickTip: string;
} {
  const q = question.toLowerCase();
  let bestIdx = 0;
  let bestScore = -1;

  TOUR_STEPS.forEach((step, idx) => {
    let score = 0;
    for (const kw of step.keywords) {
      if (q.includes(kw)) {
        score += kw.length > 4 ? 3 : 2;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      bestIdx = idx;
    }
  });

  const matched = bestScore > 0 ? TOUR_STEPS[bestIdx] : TOUR_STEPS[0];
  const resolvedIdx = bestScore > 0 ? bestIdx : 0;

  return {
    step: matched,
    stepIndex: resolvedIdx,
    quickTip: `${matched.title} (${matched.route}) — ${matched.summary}`,
  };
}
