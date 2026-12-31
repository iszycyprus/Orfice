export type PlanId = "starter" | "growth" | "enterprise";
export type BillingCurrency = "NGN" | "USD";
export type BillingInterval = "monthly" | "annual";
export type BillingStatus = "trial" | "active" | "past_due";

export type PlanFeatureKey =
  | "core_workspace"
  | "payroll"
  | "leaderboard"
  | "intelligence"
  | "crm_supply"
  | "automation"
  | "ai_assistant";

export interface PlanSpec {
  id: PlanId;
  name: string;
  tagline: string;
  seatLimit: number;
  priceNGNMonthly: number;
  priceNGNAnnual: number;
  priceUSDMonthly: number;
  priceUSDAnnual: number;
  features: string[];
  entitlements: Record<PlanFeatureKey, boolean>;
}

export const TRIAL_DAYS = 7;

export const PLANS: Record<PlanId, PlanSpec> = {
  starter: {
    id: "starter",
    name: "Starter",
    tagline: "Essential team execution, tasks, and company alignment",
    seatLimit: 25,
    priceNGNMonthly: 12500,
    priceNGNAnnual: 125000,
    priceUSDMonthly: 12.5,
    priceUSDAnnual: 125,
    features: [
      "Up to 25 staff seats",
      "Tasks, Task Points & Recurring Tasks",
      "Projects, Milestones & Risk Tracking",
      "Attendance Clock-In, Leave & Expense Claims",
      "Company Vision, Mission, Policy & Anonymous Suggestion Box",
    ],
    entitlements: {
      core_workspace: true,
      payroll: false,
      leaderboard: false,
      intelligence: false,
      crm_supply: false,
      automation: false,
      ai_assistant: false,
    },
  },
  growth: {
    id: "growth",
    name: "Growth",
    tagline: "Full HR, Payroll notifications, Leaderboard & Executive Reports",
    seatLimit: 100,
    priceNGNMonthly: 37500,
    priceNGNAnnual: 375000,
    priceUSDMonthly: 37.5,
    priceUSDAnnual: 375,
    features: [
      "Up to 100 staff seats",
      "Everything in Starter",
      "Payroll & HR: Staff Bank Details, Letters, Queries, Payslips & Salary Paid Alerts",
      "Company Leaderboard, Q1–Q4 & Full Year Wrap Analytics",
      "Executive Intelligence Centre, Custom Reports & CRM/Inventory",
    ],
    entitlements: {
      core_workspace: true,
      payroll: true,
      leaderboard: true,
      intelligence: true,
      crm_supply: true,
      automation: false,
      ai_assistant: false,
    },
  },
  enterprise: {
    id: "enterprise",
    name: "Enterprise",
    tagline: "Scale multi-branch operations with Automation & AI Assistant",
    seatLimit: 500,
    priceNGNMonthly: 90000,
    priceNGNAnnual: 900000,
    priceUSDMonthly: 90,
    priceUSDAnnual: 900,
    features: [
      "Up to 500 staff seats",
      "Everything in Growth",
      "Automation Rules & Scheduled Report Delivery",
      "AI Organisational Assistant (Gemini / OpenAI)",
      "Governance Policies, Full JSON Backups & Priority Alerts",
    ],
    entitlements: {
      core_workspace: true,
      payroll: true,
      leaderboard: true,
      intelligence: true,
      crm_supply: true,
      automation: true,
      ai_assistant: true,
    },
  },
};

export const PLAN_LIST: PlanSpec[] = [PLANS.starter, PLANS.growth, PLANS.enterprise];

export function getPlanSpec(plan?: string | null): PlanSpec {
  if (plan === "growth") return PLANS.growth;
  if (plan === "enterprise") return PLANS.enterprise;
  return PLANS.starter;
}

export function getPlanPrice(plan: PlanId, currency: BillingCurrency, interval: BillingInterval): number {
  const spec = PLANS[plan];
  if (currency === "NGN") {
    return interval === "annual" ? spec.priceNGNAnnual : spec.priceNGNMonthly;
  }
  return interval === "annual" ? spec.priceUSDAnnual : spec.priceUSDMonthly;
}

export function toMillis(value: unknown): number | null {
  if (!value) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.getTime();
  if (typeof (value as { toDate?: () => Date }).toDate === "function") {
    const d = (value as { toDate: () => Date }).toDate();
    return Number.isNaN(d.getTime()) ? null : d.getTime();
  }
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : d.getTime();
  }
  if (typeof (value as { seconds?: number }).seconds === "number") {
    return (value as { seconds: number }).seconds * 1000;
  }
  return null;
}

export function getTrialDaysRemaining(org: { billingStatus?: unknown; trialEndsAt?: unknown } | null, nowMs = Date.now()): number {
  if (!org || org.billingStatus !== "trial") return 0;
  const endMs = toMillis(org.trialEndsAt);
  if (!endMs) return 0;
  const diff = endMs - nowMs;
  if (diff <= 0) return 0;
  return Math.ceil(diff / (24 * 60 * 60 * 1000));
}

export function hasPlanFeature(
  org: { plan?: unknown; billingStatus?: unknown; trialEndsAt?: unknown } | null,
  feature: PlanFeatureKey,
  nowMs = Date.now()
): boolean {
  if (!org) return true;
  if (org.billingStatus === "trial" && getTrialDaysRemaining(org, nowMs) > 0) {
    return true; // Full access during active 7-day trial
  }
  return getPlanSpec(typeof org.plan === "string" ? org.plan : "starter").entitlements[feature];
}
