import test from "node:test";
import assert from "node:assert/strict";
import type { DecodedIdToken } from "firebase-admin/auth";
import { ActionError, clean, cleanOptional, hashToken, isSuperAdmin, requireSuperAdmin, verifyMediaUrl } from "../src/lib/server/action-utils";
import { actionHandlers } from "../src/lib/server/actions";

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
