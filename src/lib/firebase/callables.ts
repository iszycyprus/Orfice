import { httpsCallable } from "firebase/functions";
import { auth, functions } from "./client";

function callable<T, R>(name: string) {
  if (process.env.NEXT_PUBLIC_BACKEND_MODE === "functions") {
    if (!functions) throw new Error("Firebase Functions is not configured.");
    const fn = httpsCallable<T, R>(functions, name);
    return async (input: T) => (await fn(input)).data;
  }

  return async (input: T): Promise<R> => {
    const user = auth?.currentUser;
    if (!user) throw new Error("Sign in is required.");
    const idToken = await user.getIdToken();
    const res = await fetch(`/api/actions/${name}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify(input ?? {}),
    });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(payload?.error?.message || "Request failed.");
    }
    return payload.data as R;
  };
}

export async function createOrganization(input: {
  name: string; slug: string; industry?: string; size?: string; ownerEmail?: string;
}) {
  return callable<typeof input, { organizationId: string; ownerEmail?: string; setupLink?: string }>("createOrganization")(input);
}

export async function createDepartment(input: {
  organizationId: string; name: string; code?: string; description?: string;
}) {
  return callable<typeof input, { departmentId: string }>("createDepartment")(input);
}

export async function inviteMember(input: {
  organizationId: string; email: string; role: string; departmentId?: string; jobTitle?: string;
}) {
  return callable<typeof input, { invitationId: string; inviteUrl?: string; emailSent?: boolean }>("inviteMember")(input);
}

export async function listOrganizationInvitations(input: { organizationId: string }) {
  return callable<typeof input, {
    invitations: Array<{ id: string; email: string; role: string; jobTitle: string; departmentId: string | null }>;
  }>("listOrganizationInvitations")(input);
}

export async function provisionMember(input: {
  organizationId: string;
  email: string;
  displayName: string;
  role: string;
  departmentId?: string;
  jobTitle?: string;
  temporaryPassword?: string;
}) {
  return callable<typeof input, { uid: string; email: string; createdNewAuthUser: boolean; setupLink?: string }>(
    "provisionMember"
  )(input);
}

export async function acceptInvitation(input: { token: string }) {
  return callable<typeof input, { organizationId: string }>("acceptInvitation")(input);
}


export async function manageMember(input: { organizationId: string; memberUid: string; action: "suspend" | "reinstate" | "change_role" | "assign_department"; role?: string; departmentId?: string | null }) {
  return callable<typeof input, { success: boolean }>("manageMember")(input);
}
export async function revokeInvitation(input: { organizationId: string; invitationId: string }) {
  return callable<typeof input, { success: boolean }>("revokeInvitation")(input);
}
export async function updateMyProfile(input: {
  displayName: string; phone?: string; photoURL?: string; photoPublicId?: string;
}) {
  return callable<typeof input, { success: boolean; photoURL?: string }>("updateMyProfile")(input);
}
export async function updateMemberPhoto(input: {
  organizationId: string; memberUid: string; photoURL: string; photoPublicId?: string;
}) {
  return callable<typeof input, { photoURL: string }>("updateMemberPhoto")(input);
}


export type TaskPriority = "low" | "normal" | "high" | "urgent";
export async function createTask(input: {
  organizationId: string; title: string; description?: string;
  assigneeUids: string[]; departmentId?: string; projectId?: string;
  milestoneId?: string; recurringInterval?: "none" | "daily" | "weekly" | "monthly";
  dueAt?: string; priority: TaskPriority; points?: number;
}) {
  return callable<typeof input, { taskId: string }>("createTask")(input);
}
export async function updateTaskPoints(input: { organizationId: string; taskId: string; points: number }) {
  return callable<typeof input, { taskId: string; points: number }>("updateTaskPoints")(input);
}
export async function reassignTask(input: { organizationId: string; taskId: string; assigneeUids: string[] }) {
  return callable<typeof input, { success: boolean }>("reassignTask")(input);
}
export async function addTaskComment(input: { organizationId: string; taskId: string; body: string }) {
  return callable<typeof input, { commentId: string }>("addTaskComment")(input);
}
export async function createBranch(input: {
  organizationId: string; name: string; location: string; address?: string; isHeadquarters?: boolean;
}) {
  return callable<typeof input, { branchId: string }>("createBranch")(input);
}
export async function updateMemberEmployment(input: {
  organizationId: string; memberUid: string; branchId?: string | null;
  managerUid?: string | null; employmentType?: string; jobTitle?: string; note?: string;
}) {
  return callable<typeof input, { success: boolean }>("updateMemberEmployment")(input);
}
export async function offboardMember(input: {
  organizationId: string; memberUid: string; exitReason: string; exitDate?: string;
}) {
  return callable<typeof input, { success: boolean }>("offboardMember")(input);
}
export async function addMemberDocument(input: {
  organizationId: string; memberUid: string; title: string; category?: string; url: string; publicId?: string;
}) {
  return callable<typeof input, { documentId: string }>("addMemberDocument")(input);
}
export async function createProject(input: {
  organizationId: string; name: string; description?: string; managerUid?: string;
  departmentId?: string; memberUids?: string[]; status?: string; health?: string;
  startDate?: string; targetDate?: string; budget?: number;
}) {
  return callable<typeof input, { projectId: string }>("createProject")(input);
}
export async function updateProject(input: {
  organizationId: string; projectId: string; name?: string; description?: string;
  status?: string; health?: string; managerUid?: string; memberUids?: string[];
  budget?: number; spent?: number;
}) {
  return callable<typeof input, { success: boolean }>("updateProject")(input);
}
export async function createMilestone(input: {
  organizationId: string; projectId: string; title: string; description?: string; dueAt?: string;
}) {
  return callable<typeof input, { milestoneId: string }>("createMilestone")(input);
}
export async function updateMilestone(input: {
  organizationId: string; projectId: string; milestoneId: string; status: "open" | "in_progress" | "completed";
}) {
  return callable<typeof input, { success: boolean }>("updateMilestone")(input);
}
export async function addProjectRisk(input: {
  organizationId: string; projectId: string; title: string; severity?: string; mitigation?: string;
}) {
  return callable<typeof input, { riskId: string }>("addProjectRisk")(input);
}
export async function addProjectComment(input: { organizationId: string; projectId: string; body: string }) {
  return callable<typeof input, { commentId: string }>("addProjectComment")(input);
}
export async function clockIn(input: { organizationId: string; location?: string; note?: string }) {
  return callable<typeof input, { attendanceId: string }>("clockIn")(input);
}
export async function clockOut(input: { organizationId: string }) {
  return callable<typeof input, { attendanceId: string; durationMinutes: number }>("clockOut")(input);
}
export async function createLeaveRequest(input: {
  organizationId: string; category: string; startDate: string; endDate: string; reason: string;
}) {
  return callable<typeof input, { leaveId: string }>("createLeaveRequest")(input);
}
export async function reviewLeaveRequest(input: {
  organizationId: string; leaveId: string; decision: "approve" | "reject"; note?: string;
}) {
  return callable<typeof input, { status: string }>("reviewLeaveRequest")(input);
}
export async function submitExpenseClaim(input: {
  organizationId: string; title: string; category?: string; amount: number;
  projectId?: string; departmentId?: string; description?: string;
  receiptUrl?: string; receiptPublicId?: string; receiptFileName?: string;
}) {
  return callable<typeof input, { expenseId: string }>("submitExpenseClaim")(input);
}
export async function reviewExpenseClaim(input: {
  organizationId: string; expenseId: string; decision: "approve" | "reject"; note?: string;
}) {
  return callable<typeof input, { status: string }>("reviewExpenseClaim")(input);
}
export async function createReportSchedule(input: {
  organizationId: string; name: string; dataset: string; frequency: string; format: string; recipientEmail: string;
}) {
  return callable<typeof input, { scheduleId: string }>("createReportSchedule")(input);
}
export async function deleteReportSchedule(input: { organizationId: string; scheduleId: string }) {
  return callable<typeof input, { success: boolean }>("deleteReportSchedule")(input);
}
export async function createModuleRecord(input: {
  organizationId: string; kind: string; record: Record<string, unknown>;
}) {
  return callable<typeof input, { id: string }>("createModuleRecord")(input);
}
export async function updateModuleRecordStatus(input: {
  organizationId: string; kind: string; recordId: string; patch: Record<string, unknown>;
}) {
  return callable<typeof input, { success: boolean }>("updateModuleRecordStatus")(input);
}
export async function createOrgDocument(input: {
  organizationId: string; title: string; category?: string; url: string; publicId?: string;
}) {
  return callable<typeof input, { documentId: string }>("createOrgDocument")(input);
}
export async function addOrgDocumentVersion(input: {
  organizationId: string; documentId: string; url: string; publicId?: string; note?: string;
}) {
  return callable<typeof input, { version: number }>("addOrgDocumentVersion")(input);
}
export async function upsertInventoryItem(input: {
  organizationId: string; sku: string; name: string; warehouse?: string; quantity: number; reorderLevel: number;
}) {
  return callable<typeof input, { itemId: string }>("upsertInventoryItem")(input);
}
export async function adjustInventoryStock(input: {
  organizationId: string; itemId: string; delta: number; reason?: string;
}) {
  return callable<typeof input, { quantity: number }>("adjustInventoryStock")(input);
}
export async function runAutomationRules(input: { organizationId: string }) {
  return callable<typeof input, {
    executed: number; overdueCount: number; lowStockCount: number; pendingApprovals: number;
  }>("runAutomationRules")(input);
}
export async function updateOrganizationPlan(input: {
  organizationId: string; plan: "starter" | "growth" | "enterprise"; seatLimit: number; billingStatus: "trial" | "active" | "past_due";
}) {
  return callable<typeof input, { plan: string; seatLimit: number; billingStatus: string }>("updateOrganizationPlan")(input);
}
export async function askOrgAssistant(input: { organizationId: string; question: string }) {
  return callable<typeof input, { answer: string }>("askOrgAssistant")(input);
}
export async function updateTaskProgress(input: {
  organizationId: string; taskId: string; progress: number; note: string;
  evidence?: Array<{ url: string; publicId: string; fileName: string }>;
}) {
  return callable<typeof input, { status: string }>("updateTaskProgress")(input);
}
export async function reviewTask(input: {
  organizationId: string; taskId: string; decision: "approve" | "reject"; note?: string;
}) {
  return callable<typeof input, { status: string }>("reviewTask")(input);
}
export async function setSuperAdmin(input: { email: string; enabled?: boolean }) {
  return callable<typeof input, { uid: string; email: string; superAdmin: boolean }>("setSuperAdmin")(input);
}

export interface AdminTenantSummary {
  id: string;
  name: string;
  slug: string;
  status: "active" | "disabled";
  disabledReason: string;
  industry: string;
  size: string;
  ownerUid: string;
  ownerEmail: string;
  memberCount: number;
  departmentCount: number;
  taskCount: number;
}

export interface AdminPlatformUser {
  uid: string;
  email: string;
  displayName: string;
  photoURL?: string;
  superAdmin: boolean;
  disabled: boolean;
}

export interface AdminPendingInvitation {
  id: string;
  organizationId: string;
  organizationName: string;
  email: string;
  role: string;
  jobTitle: string;
}

export interface AdminPaymentRequest {
  id: string;
  organizationId: string;
  organizationName: string;
  plan: string;
  interval: string;
  currency: string;
  amount: number;
  reference: string;
  senderName: string;
  receiptUrl: string;
  receiptFileName: string;
  status: string;
  submittedByEmail: string;
}

export interface GatewayStatus {
  paystackConfigured: boolean;
  paystackMasked: string;
  stripeConfigured: boolean;
  stripeMasked: string;
  stripeWebhookConfigured: boolean;
  stripeWebhookMasked: string;
}

export async function getAdminDashboardData() {
  return callable<Record<string, never>, {
    organizations: AdminTenantSummary[];
    users: AdminPlatformUser[];
    invitations: AdminPendingInvitation[];
    billingAccount: Record<string, string> | null;
    paymentRequests: AdminPaymentRequest[];
    gatewayStatus?: GatewayStatus;
  }>("getAdminDashboardData")({});
}

export async function setOrganizationStatus(input: {
  organizationId: string; status: "active" | "disabled"; reason?: string;
}) {
  return callable<typeof input, { organizationId: string; status: "active" | "disabled" }>("setOrganizationStatus")(input);
}

export async function updateOrganizationDetails(input: {
  organizationId: string; name: string; industry?: string; size?: string;
}) {
  return callable<typeof input, { organizationId: string; name: string }>("updateOrganizationDetails")(input);
}

export async function setUserDisabled(input: { targetUid: string; disabled: boolean }) {
  return callable<typeof input, { uid: string; disabled: boolean }>("setUserDisabled")(input);
}

export async function upsertMyBankDetails(input: {
  organizationId: string;
  memberUid?: string;
  bankName: string;
  accountNumber: string;
  accountName: string;
  bankCode?: string;
  taxId?: string;
  notes?: string;
  proofUrl?: string;
  proofPublicId?: string;
  proofFileName?: string;
}) {
  return callable<typeof input, { uid: string; bankNameSummary: string }>("upsertMyBankDetails")(input);
}

export async function saveHrDocument(input: {
  organizationId: string;
  documentId?: string;
  kind: "appointment_letter" | "query" | "payslip" | "confirmation" | "warning" | "other";
  mode: "draft" | "issued";
  recipientUid: string;
  assignedToUid?: string;
  title: string;
  body: string;
  payPeriod?: string;
  currency?: string;
  basicSalary?: number;
  allowances?: number;
  deductions?: number;
  netPay?: number;
  effectiveDate?: string;
  responseDeadline?: string;
  fields?: Record<string, string>;
  attachmentUrl?: string;
  attachmentPublicId?: string;
  attachmentFileName?: string;
}) {
  return callable<typeof input, { documentId: string; status: string }>("saveHrDocument")(input);
}

export async function respondToHrDocument(input: {
  organizationId: string;
  documentId: string;
  response?: string;
}) {
  return callable<typeof input, { status: string }>("respondToHrDocument")(input);
}

export async function setPayrollOfficer(input: {
  organizationId: string;
  memberUid: string;
  enabled: boolean;
}) {
  return callable<typeof input, { memberUid: string; canPaySalaries: boolean }>("setPayrollOfficer")(input);
}

export async function markSalaryPaid(input: {
  organizationId: string;
  memberUid: string;
  month: string;
  amount?: number;
  currency?: string;
  reference?: string;
  note?: string;
}) {
  return callable<typeof input, { paymentId: string; month: string; memberUid: string }>("markSalaryPaid")(input);
}

export async function markNotificationRead(input: {
  organizationId: string;
  notificationId?: string;
  markAll?: boolean;
}) {
  return callable<typeof input, { success?: boolean; updated?: number }>("markNotificationRead")(input);
}

export async function savePushSubscription(input: {
  endpoint: string;
  keys: { p256dh: string; auth: string };
  userAgent?: string;
}) {
  return callable<typeof input, { subscriptionId: string }>("savePushSubscription")(input);
}

export async function removePushSubscription(input: { endpoint: string }) {
  return callable<typeof input, { removed: boolean }>("removePushSubscription")(input);
}

export async function submitAnonymousSuggestion(input: {
  organizationId: string;
  category: string;
  title?: string;
  message: string;
}) {
  return callable<typeof input, { suggestionId: string; submitted: boolean }>("submitAnonymousSuggestion")(input);
}

export async function updateSuggestionStatus(input: {
  organizationId: string;
  suggestionId: string;
  status: "new" | "reviewing" | "planned" | "implemented" | "declined";
  managementResponse?: string;
}) {
  return callable<typeof input, { suggestionId: string; status: string }>("updateSuggestionStatus")(input);
}

export async function updateCompanyCharter(input: {
  organizationId: string;
  vision: string;
  mission: string;
  coreValues: string;
  managementPolicy: string;
  goals: string;
  plans: string;
  policyUrl?: string;
  policyPublicId?: string;
  policyFileName?: string;
}) {
  return callable<typeof input, { success: boolean }>("updateCompanyCharter")(input);
}

export async function updatePlatformBillingAccount(input: {
  ngnBankName: string;
  ngnAccountNumber: string;
  ngnAccountName: string;
  usdBankName?: string;
  usdAccountNumber?: string;
  usdAccountName?: string;
  usdRoutingInfo?: string;
  instructions?: string;
}) {
  return callable<typeof input, { success: boolean }>("updatePlatformBillingAccount")(input);
}

export async function submitManualPaymentProof(input: {
  organizationId: string;
  plan: "starter" | "growth" | "enterprise";
  interval: "monthly" | "annual";
  currency: "NGN" | "USD";
  receiptUrl: string;
  receiptPublicId?: string;
  receiptFileName?: string;
  reference?: string;
  senderName?: string;
}) {
  return callable<typeof input, { submissionId: string; expiresAtMillis: number }>("submitManualPaymentProof")(input);
}

export async function confirmManualPayment(input: {
  organizationId: string;
  submissionId: string;
  decision: "confirm" | "reject";
  reason?: string;
}) {
  return callable<typeof input, { status: string; plan?: string; seatLimit?: number }>("confirmManualPayment")(input);
}

export async function updatePaymentGatewayKeys(input: {
  paystackSecretKey?: string;
  stripeSecretKey?: string;
  stripeWebhookSecret?: string;
  clearPaystack?: boolean;
  clearStripe?: boolean;
  clearStripeWebhook?: boolean;
}) {
  return callable<typeof input, GatewayStatus>("updatePaymentGatewayKeys")(input);
}
