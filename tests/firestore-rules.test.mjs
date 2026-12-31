import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const rulesPath = resolve(process.cwd(), "firestore.rules");
const rules = readFileSync(rulesPath, "utf8");

test("firestore.rules enforces super_admin token claim and active tenant status", () => {
  assert.match(rules, /function isSuperAdmin\(\)\{\s*return signedIn\(\) && request\.auth\.token\.super_admin == true;\s*\}/);
  assert.match(rules, /function orgActive\(orgId\)\{\s*return get\([^;]+\)\.data\.status != 'disabled';\s*\}/);
  assert.match(rules, /function isMember\(orgId\)\{[^}]*orgActive\(orgId\)/);
});

test("firestore.rules denies direct client writes on privileged collections", () => {
  const lockedCollections = [
    "memberships",
    "organizationSlugs",
    "members",
    "branches",
    "departments",
    "attendance",
    "leaveRequests",
    "expenses",
    "reportSchedules",
    "kpis",
    "performanceReviews",
    "workflows",
    "announcements",
    "messages",
    "notifications",
    "bankAccounts",
    "hrDocuments",
    "salaryPayments",
    "suggestions",
    "settings",
    "invoices",
    "paymentSubmissions",
    "platformSettings",
    "platformSecrets",
    "platformPaymentRequests",
    "documents",
    "kbArticles",
    "crmDeals",
    "suppliers",
    "purchaseOrders",
    "inventory",
    "stockMovements",
    "assets",
    "automationRules",
    "policies",
    "tasks",
    "projects",
    "auditLogs",
    "invitations",
  ];

  for (const col of lockedCollections) {
    const pattern = new RegExp(`match /${col}/\\{[^}]+\\}\\s*\\{[^}]*write:\\s*if false;`, "s");
    assert.match(rules, pattern, `Expected write: if false on collection ${col}`);
  }
});

test("firestore.rules restricts auditLogs reads to managers and denies unmatched paths", () => {
  assert.match(rules, /match \/auditLogs\/\{id\}\{\s*allow read: if canManageOrg\(orgId\);\s*allow write: if false;\s*\}/);
  assert.match(rules, /match \/leaveRequests\/\{id\}\{\s*allow read: if isSuperAdmin\(\) \|\| \(isMember\(orgId\) && \(resource\.data\.uid == request\.auth\.uid \|\| isHrSupervisor\(orgId\)\)\);/);
  assert.match(rules, /match \/bankAccounts\/\{uid\}\{\s*allow read: if isSuperAdmin\(\) \|\| \(isMember\(orgId\) && \(request\.auth\.uid == uid \|\| canPayOrgSalaries\(orgId\)\)\);/);
  assert.match(rules, /match \/pushSubscriptions\/\{subId\}\{\s*allow read: if isSuperAdmin\(\) \|\| \(signedIn\(\) && request\.auth\.uid == uid\); allow write: if false;\s*\}/);
  assert.match(rules, /match \/\{document=\*\*\}\{\s*allow read, write: if false;\s*\}/);
});
