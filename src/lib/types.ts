export type OrgRole =
  | "owner" | "executive" | "department_head" | "team_lead"
  | "project_manager" | "hr_admin" | "staff" | "external_collaborator";

export type MemberStatus = "active" | "invited" | "suspended" | "offboarded";

export type ProjectStatus = "planning" | "active" | "on_hold" | "completed" | "cancelled";
export type ProjectHealth = "on_track" | "at_risk" | "off_track";
export type MilestoneStatus = "open" | "in_progress" | "completed";
export type RiskSeverity = "low" | "medium" | "high" | "critical";

export interface UserProfile {
  uid: string;
  displayName: string;
  email: string;
  photoURL?: string;
  phone?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type OrgStatus = "active" | "disabled";

export interface Organization {
  id: string;
  name: string;
  slug: string;
  status?: OrgStatus;
  industry?: string;
  size?: string;
  country: string;
  timezone: string;
  currency: string;
  ownerUid: string;
  plan?: "starter" | "growth" | "enterprise";
  seatLimit?: number;
  billingStatus?: "trial" | "active" | "past_due";
  billingCurrency?: "NGN" | "USD";
  billingProvider?: "paystack" | "stripe" | "manual";
  trialEndsAt?: unknown;
  currentPeriodEnd?: unknown;
  createdAt?: unknown;
}

export interface BillingInvoice {
  id: string;
  plan: "starter" | "growth" | "enterprise";
  interval: "monthly" | "annual";
  currency: "NGN" | "USD";
  amount: number;
  provider: "paystack" | "stripe" | "manual";
  reference: string;
  status: "paid" | "pending" | "failed";
  paidByEmail?: string;
  createdAt?: unknown;
}

export interface PlatformBillingAccount {
  ngnBankName: string;
  ngnAccountNumber: string;
  ngnAccountName: string;
  usdBankName?: string;
  usdAccountNumber?: string;
  usdAccountName?: string;
  usdRoutingInfo?: string;
  instructions?: string;
  updatedAt?: unknown;
}

export interface ManualPaymentSubmission {
  id: string;
  organizationId: string;
  organizationName: string;
  plan: "starter" | "growth" | "enterprise";
  interval: "monthly" | "annual";
  currency: "NGN" | "USD";
  amount: number;
  reference?: string;
  senderName?: string;
  receiptUrl: string;
  receiptPublicId?: string;
  receiptFileName?: string;
  status: "pending" | "confirmed" | "rejected";
  rejectionReason?: string;
  submittedByUid: string;
  submittedByEmail: string;
  expiresAt?: unknown;
  confirmedAt?: unknown;
  createdAt?: unknown;
}

export interface Member {
  uid: string;
  email: string;
  displayName: string;
  role: OrgRole;
  status: MemberStatus;
  departmentId?: string | null;
  branchId?: string | null;
  managerUid?: string | null;
  jobTitle?: string;
  canPaySalaries?: boolean;
  hasBankDetails?: boolean;
  bankNameSummary?: string;
  photoURL?: string;
  joinedAt?: unknown;
}

export interface BankAccountDetails {
  uid: string;
  bankName: string;
  accountNumber: string;
  accountName: string;
  bankCode?: string;
  taxId?: string;
  notes?: string;
  proofUrl?: string;
  proofPublicId?: string;
  proofFileName?: string;
  updatedAt?: unknown;
}

export type HrDocumentKind =
  | "appointment_letter"
  | "query"
  | "payslip"
  | "confirmation"
  | "warning"
  | "other";

export type HrDocumentStatus = "draft" | "issued" | "acknowledged" | "responded";

export interface HrDocumentRecord {
  id: string;
  kind: HrDocumentKind;
  title: string;
  status: HrDocumentStatus;
  recipientUid: string;
  recipientName: string;
  recipientEmail: string;
  recipientJobTitle?: string;
  recipientDepartment?: string;
  recipientBranch?: string;
  issuedBy: string;
  issuedByName: string;
  payPeriod?: string;
  currency?: string;
  basicSalary?: number;
  allowances?: number;
  deductions?: number;
  netPay?: number;
  effectiveDate?: string;
  responseDeadline?: string;
  body: string;
  fields?: Record<string, string>;
  attachmentUrl?: string;
  attachmentPublicId?: string;
  attachmentFileName?: string;
  recipientResponse?: string;
  respondedAt?: unknown;
  issuedAt?: unknown;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SalaryPaymentRecord {
  id: string;
  month: string;
  memberUid: string;
  memberName: string;
  memberEmail: string;
  amount: number;
  currency: string;
  reference?: string;
  note?: string;
  bankName?: string;
  accountNumberMasked?: string;
  accountName?: string;
  paidByUid: string;
  paidByName: string;
  notifiedAt?: unknown;
  createdAt?: unknown;
}

export interface OrgNotification {
  id: string;
  title: string;
  message: string;
  type: string;
  recipientUid?: string | null;
  relatedId?: string;
  link?: string;
  readBy?: string[];
  createdBy?: string;
  createdByName?: string;
  createdAt?: unknown;
}

export interface Department {
  id: string;
  name: string;
  code?: string;
  headUid?: string | null;
  description?: string;
  createdAt?: unknown;
}

export interface CompanyCharter {
  vision: string;
  mission: string;
  coreValues: string;
  managementPolicy: string;
  goals: string;
  plans: string;
  policyUrl?: string;
  policyPublicId?: string;
  policyFileName?: string;
  updatedByName?: string;
  updatedAt?: unknown;
}
