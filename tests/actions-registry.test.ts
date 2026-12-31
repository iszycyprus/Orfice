import test from "node:test";
import assert from "node:assert/strict";
import type { DecodedIdToken } from "firebase-admin/auth";
import { ActionError, clean, cleanOptional, hashToken, isSuperAdmin, requireSuperAdmin, verifyMediaUrl } from "../src/lib/server/action-utils";
import { actionHandlers } from "../src/lib/server/actions";
import { buildPartlyFilledHrTemplate } from "../src/lib/hr-templates";
import { matchGuideTopic, TOUR_STEPS } from "../src/lib/tour-steps";
import { checkRateLimit } from "../src/lib/server/rate-limit";
import { hashSubscriptionEndpoint } from "../src/lib/server/push";
import { computePeriodProductivity, getPeriodRange, getTaskPoints } from "../src/lib/productivity";
import { sanitizeCloudinaryFolder, timingSafeMatches } from "../src/lib/server/security";
import { getPlanPrice, getPlanSpec, getTrialDaysRemaining, hasPlanFeature } from "../src/lib/plans";
import { decryptGatewaySecret, encryptGatewaySecret, maskGatewaySecret, verifyPaystackSignature, verifyStripeSignature } from "../src/lib/server/billing";
import { createHmac } from "node:crypto";

function mockToken(overrides: Partial<DecodedIdToken> = {}): DecodedIdToken {
  return {
    aud: "orfice-83bfb",
    auth_time: 1,
    exp: 9999999999,
    firebase: { identities: {}, sign_in_provider: "password" },
    iat: 1,
    iss: "https://securetoken.google.com/orfice-83bfb",
    sub: "user-1",
    uid: "user-1",
    email: "user@example.com",
    ...overrides,
  };
}

test("ActionError maps codes to expected HTTP status codes", () => {
  assert.equal(new ActionError("unauthenticated", "x").status, 401);
  assert.equal(new ActionError("permission-denied", "x").status, 403);
  assert.equal(new ActionError("not-found", "x").status, 404);
  assert.equal(new ActionError("already-exists", "x").status, 409);
  assert.equal(new ActionError("invalid-argument", "x").status, 400);
  assert.equal(new ActionError("deadline-exceeded", "x").status, 408);
  assert.equal(new ActionError("internal", "x").status, 500);
});

test("clean validates required text and enforces max length", () => {
  assert.equal(clean("  hello  ", 20), "hello");
  assert.throws(() => clean("   ", 20), ActionError);
  assert.throws(() => clean(123, 20), ActionError);
  assert.throws(() => clean("a".repeat(21), 20), ActionError);
  assert.equal(cleanOptional("  abc  ", 2), "ab");
  assert.equal(cleanOptional(null, 10), "");
});

test("super_admin checks enforce token claim strictly", () => {
  assert.equal(isSuperAdmin(mockToken()), false);
  assert.equal(isSuperAdmin(mockToken({ super_admin: false })), false);
  assert.equal(isSuperAdmin(mockToken({ super_admin: true })), true);
  assert.throws(() => requireSuperAdmin(mockToken()), (err: unknown) => err instanceof ActionError && err.status === 403);
  assert.doesNotThrow(() => requireSuperAdmin(mockToken({ super_admin: true })));
});

test("hashToken produces SHA-256 hex digest without leaking raw token", () => {
  const raw = "secret-invite-token-123";
  const digest = hashToken(raw);
  assert.equal(digest.length, 64);
  assert.notEqual(digest, raw);
  assert.equal(digest, hashToken(raw));
});

test("actionHandlers registers all expected ORFICE platform and module actions", () => {
  const expectedActions = [
    "createOrganization",
    "setOrganizationStatus",
    "updateOrganizationDetails",
    "createDepartment",
    "inviteMember",
    "listOrganizationInvitations",
    "provisionMember",
    "acceptInvitation",
    "manageMember",
    "revokeInvitation",
    "updateMyProfile",
    "createTask",
    "updateTaskProgress",
    "reviewTask",
    "reassignTask",
    "addTaskComment",
    "createBranch",
    "updateMemberEmployment",
    "offboardMember",
    "addMemberDocument",
    "updateMemberPhoto",
    "createProject",
    "updateProject",
    "createMilestone",
    "updateMilestone",
    "addProjectRisk",
    "addProjectComment",
    "clockIn",
    "clockOut",
    "createLeaveRequest",
    "reviewLeaveRequest",
    "submitExpenseClaim",
    "reviewExpenseClaim",
    "createReportSchedule",
    "deleteReportSchedule",
    "createModuleRecord",
    "updateModuleRecordStatus",
    "createOrgDocument",
    "addOrgDocumentVersion",
    "upsertInventoryItem",
    "adjustInventoryStock",
    "runAutomationRules",
    "updateOrganizationPlan",
    "askOrgAssistant",
    "setSuperAdmin",
    "setUserDisabled",
    "getAdminDashboardData",
    "upsertMyBankDetails",
    "saveHrDocument",
    "respondToHrDocument",
    "setPayrollOfficer",
    "markSalaryPaid",
    "markNotificationRead",
    "savePushSubscription",
    "removePushSubscription",
    "updateTaskPoints",
    "submitAnonymousSuggestion",
    "updateSuggestionStatus",
    "updateCompanyCharter",
    "updatePlatformBillingAccount",
    "submitManualPaymentProof",
    "confirmManualPayment",
    "updatePaymentGatewayKeys",
  ];

  for (const name of expectedActions) {
    assert.equal(typeof actionHandlers[name], "function", `Missing handler: ${name}`);
  }
});

test("Super Admin only actions reject non-super-admin callers immediately", async () => {
  const token = mockToken();
  for (const fn of ["setSuperAdmin", "setOrganizationStatus", "setUserDisabled", "getAdminDashboardData", "updateOrganizationPlan"]) {
    await assert.rejects(
      () => actionHandlers[fn]({ uid: token.uid, token, data: {} }),
      (err: unknown) => err instanceof ActionError && err.status === 403
    );
  }
});

test("verifyMediaUrl enforces HTTPS and Cloudinary origin when configured", () => {
  assert.throws(() => verifyMediaUrl("http://example.com/file.png"), ActionError);
  assert.equal(verifyMediaUrl("https://res.cloudinary.com/demo/image/upload/v1/a.png"), "https://res.cloudinary.com/demo/image/upload/v1/a.png");
});

test("buildPartlyFilledHrTemplate pre-fills appointment letter, query, and payslip templates", () => {
  const staff = {
    uid: "u-1",
    email: "ada@orfice.ucomp.online",
    displayName: "Ada Lovelace",
    role: "staff" as const,
    status: "active" as const,
    jobTitle: "Operations Analyst",
    bankNameSummary: "GTBank (••••6789)",
  };

  const letter = buildPartlyFilledHrTemplate({
    kind: "appointment_letter",
    orgName: "ORFFICE Ltd",
    currency: "NGN",
    staff,
    departmentName: "Operations",
    branchName: "Lagos HQ",
    supervisorName: "Grace Hopper",
    payPeriod: "2026-12",
    effectiveDate: "2027-01-05",
    responseDeadline: "",
    basicSalary: 0,
    allowances: 0,
    deductions: 0,
  });
  assert.match(letter.title, /Appointment Letter — Ada Lovelace/);
  assert.match(letter.body, /ORFFICE Ltd/);
  assert.match(letter.body, /Operations Analyst/);
  assert.match(letter.body, /2027-01-05/);

  const queryDoc = buildPartlyFilledHrTemplate({
    kind: "query",
    orgName: "ORFFICE Ltd",
    currency: "NGN",
    staff,
    departmentName: "Operations",
    branchName: "Lagos HQ",
    supervisorName: "Grace Hopper",
    payPeriod: "2026-12",
    effectiveDate: "",
    responseDeadline: "2026-12-31",
    basicSalary: 0,
    allowances: 0,
    deductions: 0,
  });
  assert.match(queryDoc.title, /Official Query — Ada Lovelace/);
  assert.match(queryDoc.body, /2026-12-31/);

  const payslip = buildPartlyFilledHrTemplate({
    kind: "payslip",
    orgName: "ORFFICE Ltd",
    currency: "NGN",
    staff,
    departmentName: "Operations",
    branchName: "Lagos HQ",
    supervisorName: "Grace Hopper",
    payPeriod: "2026-12",
    effectiveDate: "",
    responseDeadline: "",
    basicSalary: 500000,
    allowances: 50000,
    deductions: 25000,
  });
  assert.match(payslip.title, /Payslip \(2026-12\) — Ada Lovelace/);
  assert.match(payslip.body, /GTBank \(••••6789\)/);
  assert.match(payslip.body, /Net Pay: NGN 525,000/);
});

test("TOUR_STEPS covers core workspace routes and matchGuideTopic resolves intent", () => {
  assert.equal(TOUR_STEPS.length, 13);
  assert.ok(TOUR_STEPS.some((s) => s.route === "/app/payroll"));
  assert.ok(TOUR_STEPS.some((s) => s.route === "/app/leaderboard"));
  assert.ok(TOUR_STEPS.some((s) => s.route === "/app/suggestions"));
  assert.ok(TOUR_STEPS.some((s) => s.route === "/app/culture"));
  assert.ok(TOUR_STEPS.some((s) => s.route === "/app/billing"));
  assert.equal(matchGuideTopic("how do i upload my bank account and pay salaries").step.route, "/app/payroll");
  assert.equal(matchGuideTopic("how to clock in and apply for leave").step.route, "/app/operations");
  assert.equal(matchGuideTopic("where do I review tasks and submit evidence").step.route, "/app/tasks");
  assert.equal(matchGuideTopic("show q1 leaderboard points ranking").step.route, "/app/leaderboard");
  assert.equal(matchGuideTopic("send anonymous suggestion feedback box").step.route, "/app/suggestions");
});

test("checkRateLimit enforces sliding-window caps and resets after window", () => {
  const key = "unit-test-ip-1";
  const t0 = 1_000_000;
  assert.equal(checkRateLimit(key, 2, 60_000, t0).allowed, true);
  assert.equal(checkRateLimit(key, 2, 60_000, t0 + 100).allowed, true);
  const blocked = checkRateLimit(key, 2, 60_000, t0 + 200);
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterSeconds >= 1);
  assert.equal(checkRateLimit(key, 2, 60_000, t0 + 60_500).allowed, true);
});

test("hashSubscriptionEndpoint produces deterministic fixed-length document IDs", () => {
  const h1 = hashSubscriptionEndpoint("https://fcm.googleapis.com/fcm/send/abc123");
  const h2 = hashSubscriptionEndpoint("https://fcm.googleapis.com/fcm/send/abc123");
  assert.equal(h1, h2);
  assert.equal(h1.length, 40);
});

test("productivity engine ranks staff by task points across Q1-Q4 and Year Wrap", () => {
  const q1 = getPeriodRange(2026, "Q1");
  assert.equal(q1.label, "Q1 2026");
  assert.equal(getTaskPoints({ priority: "urgent" }), 100);
  assert.equal(getTaskPoints({ priority: "low", points: 40 }), 40);

  const result = computePeriodProductivity({
    year: 2026,
    period: "YEAR",
    members: [
      { uid: "u1", displayName: "Ada", email: "ada@co.com", role: "staff", status: "active", departmentId: "d1" },
      { uid: "u2", displayName: "Ben", email: "ben@co.com", role: "staff", status: "active", departmentId: "d1" },
    ],
    departments: [{ id: "d1", name: "Operations" }],
    tasks: [
      {
        id: "t1",
        status: "completed",
        priority: "normal",
        points: 80,
        departmentId: "d1",
        assigneeUids: ["u1"],
        dueAt: "2026-02-15T00:00:00Z",
        reviewedAt: "2026-02-10T00:00:00Z",
      },
      {
        id: "t2",
        status: "completed",
        priority: "normal",
        points: 30,
        departmentId: "d1",
        assigneeUids: ["u2"],
        dueAt: "2026-05-15T00:00:00Z",
        reviewedAt: "2026-05-12T00:00:00Z",
      },
    ],
    attendance: [
      { uid: "u1", clockInAt: "2026-02-02T09:00:00Z", durationMinutes: 480 },
      { uid: "u2", clockInAt: "2026-05-02T09:00:00Z", durationMinutes: 300 },
    ],
    now: new Date("2026-12-31T00:00:00Z"),
  });

  assert.equal(result.summary.totalPointsEarned, 110);
  assert.equal(result.summary.completedTasks, 2);
  assert.equal(result.summary.onTimeRate, 100);
  assert.equal(result.leaderboard[0].uid, "u1");
  assert.equal(result.leaderboard[0].rank, 1);
  assert.equal(result.leaderboard[0].pointsEarned, 80);
  assert.equal(result.leaderboard[1].uid, "u2");
  assert.equal(result.quarters[0].pointsEarned, 80); // Q1
  assert.equal(result.quarters[1].pointsEarned, 30); // Q2
});

test("security helpers enforce timing-safe comparison and block folder traversal", () => {
  assert.equal(timingSafeMatches("secret-abc", "secret-abc"), true);
  assert.equal(timingSafeMatches("secret-abc", "secret-abd"), false);
  assert.equal(timingSafeMatches("", "secret-abc"), false);
  assert.equal(sanitizeCloudinaryFolder("orfice/org1/tasks/t1"), "orfice/org1/tasks/t1");
  assert.throws(() => sanitizeCloudinaryFolder("orfice/../secret"));
  assert.throws(() => sanitizeCloudinaryFolder("orfice/org1&type=upload"));
});

test("tenant plans, 7-day trial, and payment webhook signatures behave accurately", () => {
  assert.equal(getPlanSpec("starter").seatLimit, 25);
  assert.equal(getPlanSpec("growth").seatLimit, 100);
  assert.equal(getPlanSpec("enterprise").seatLimit, 500);
  assert.equal(getPlanPrice("starter", "NGN", "monthly"), 12500);
  assert.equal(getPlanPrice("growth", "NGN", "monthly"), 37500);
  assert.equal(getPlanPrice("growth", "USD", "annual"), 375);
  assert.equal(getPlanPrice("enterprise", "NGN", "monthly"), 90000);

  const now = Date.UTC(2026, 0, 1);
  const trialOrg = {
    plan: "starter",
    billingStatus: "trial",
    trialEndsAt: new Date(now + 5 * 86_400_000),
  };
  assert.equal(getTrialDaysRemaining(trialOrg, now), 5);
  assert.equal(hasPlanFeature(trialOrg, "ai_assistant", now), true);

  const expiredStarter = {
    plan: "starter",
    billingStatus: "active",
  };
  assert.equal(hasPlanFeature(expiredStarter, "core_workspace", now), true);
  assert.equal(hasPlanFeature(expiredStarter, "payroll", now), false);

  const payload = JSON.stringify({ event: "charge.success" });
  const paystackSig = createHmac("sha512", "sk_test_123").update(payload).digest("hex");
  assert.equal(verifyPaystackSignature(payload, paystackSig, "sk_test_123"), true);
  assert.equal(verifyPaystackSignature(payload, "bad", "sk_test_123"), false);

  const ts = Math.floor(Date.now() / 1000);
  const stripeSig = createHmac("sha256", "whsec_123").update(`${ts}.${payload}`).digest("hex");
  assert.equal(verifyStripeSignature(payload, `t=${ts},v1=${stripeSig}`, "whsec_123"), true);
  assert.equal(verifyStripeSignature(payload, `t=${ts},v1=deadbeef`, "whsec_123"), false);

  const rawKey = "sk_test_example_secret_123456";
  const encrypted = encryptGatewaySecret(rawKey);
  assert.notEqual(encrypted, rawKey);
  assert.equal(decryptGatewaySecret(encrypted), rawKey);
  assert.equal(maskGatewaySecret(rawKey), "sk_t••••3456");
  assert.equal(maskGatewaySecret(""), "");
});
