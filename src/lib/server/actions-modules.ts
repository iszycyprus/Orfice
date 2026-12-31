import { FieldValue, type QueryDocumentSnapshot, type Transaction } from "firebase-admin/firestore";
import { getAdminDb } from "./firebase-admin";
import {
  ActionError,
  clean,
  cleanOptional,
  member,
  requireRole,
  requireSuperAdmin,
  verifyMediaUrl,
  type ActionContext,
  type Role,
} from "./action-utils";
import { getPlanSpec } from "../plans";

interface ModuleSpec {
  collection: string;
  writeRoles: Role[] | "member";
  fields: Array<{
    key: string;
    type: "string" | "number" | "boolean";
    required?: boolean;
    max?: number;
    defaultValue?: string | number | boolean;
    enumValues?: string[];
  }>;
  auditAction: string;
}

const MODULE_SPECS: Record<string, ModuleSpec> = {
  kpi: {
    collection: "kpis",
    writeRoles: ["owner", "executive", "department_head", "hr_admin"],
    auditAction: "kpi.created",
    fields: [
      { key: "title", type: "string", required: true, max: 140 },
      { key: "targetValue", type: "number", defaultValue: 100 },
      { key: "currentValue", type: "number", defaultValue: 0 },
      { key: "unit", type: "string", max: 30, defaultValue: "%" },
      { key: "ownerUid", type: "string", max: 128, defaultValue: "" },
    ],
  },
  performanceReview: {
    collection: "performanceReviews",
    writeRoles: ["owner", "executive", "department_head", "hr_admin", "team_lead"],
    auditAction: "performance.reviewed",
    fields: [
      { key: "employeeUid", type: "string", required: true, max: 128 },
      { key: "period", type: "string", required: true, max: 60 },
      { key: "rating", type: "number", defaultValue: 3 },
      { key: "summary", type: "string", required: true, max: 2000 },
      { key: "improvementPlan", type: "string", max: 2000, defaultValue: "" },
    ],
  },
  workflow: {
    collection: "workflows",
    writeRoles: ["owner", "executive", "hr_admin"],
    auditAction: "workflow.created",
    fields: [
      { key: "name", type: "string", required: true, max: 120 },
      { key: "module", type: "string", required: true, max: 40, enumValues: ["expenses", "leave", "procurement", "tasks"] },
      { key: "approvalLevels", type: "number", defaultValue: 1 },
      { key: "thresholdAmount", type: "number", defaultValue: 0 },
      { key: "approverRole", type: "string", max: 40, defaultValue: "executive" },
    ],
  },
  announcement: {
    collection: "announcements",
    writeRoles: ["owner", "executive", "hr_admin", "department_head"],
    auditAction: "announcement.posted",
    fields: [
      { key: "title", type: "string", required: true, max: 160 },
      { key: "body", type: "string", required: true, max: 4000 },
      { key: "priority", type: "string", max: 20, defaultValue: "normal", enumValues: ["normal", "important", "urgent"] },
    ],
  },
  message: {
    collection: "messages",
    writeRoles: "member",
    auditAction: "message.sent",
    fields: [
      { key: "channel", type: "string", max: 60, defaultValue: "general" },
      { key: "body", type: "string", required: true, max: 2000 },
    ],
  },
  kbArticle: {
    collection: "kbArticles",
    writeRoles: ["owner", "executive", "hr_admin", "department_head", "team_lead", "project_manager"],
    auditAction: "kb.published",
    fields: [
      { key: "title", type: "string", required: true, max: 160 },
      { key: "category", type: "string", max: 60, defaultValue: "SOP" },
      { key: "content", type: "string", required: true, max: 10000 },
    ],
  },
  crmDeal: {
    collection: "crmDeals",
    writeRoles: "member",
    auditAction: "crm.deal_created",
    fields: [
      { key: "customerName", type: "string", required: true, max: 140 },
      { key: "contactEmail", type: "string", max: 200, defaultValue: "" },
      { key: "title", type: "string", required: true, max: 160 },
      { key: "stage", type: "string", max: 40, defaultValue: "lead", enumValues: ["lead", "qualified", "proposal", "negotiation", "won", "lost"] },
      { key: "value", type: "number", defaultValue: 0 },
      { key: "nextFollowUp", type: "string", max: 40, defaultValue: "" },
    ],
  },
  supplier: {
    collection: "suppliers",
    writeRoles: ["owner", "executive", "hr_admin", "project_manager"],
    auditAction: "supplier.added",
    fields: [
      { key: "name", type: "string", required: true, max: 140 },
      { key: "contactEmail", type: "string", max: 200, defaultValue: "" },
      { key: "category", type: "string", max: 60, defaultValue: "General" },
    ],
  },
  purchaseOrder: {
    collection: "purchaseOrders",
    writeRoles: ["owner", "executive", "hr_admin", "project_manager", "department_head"],
    auditAction: "procurement.po_created",
    fields: [
      { key: "title", type: "string", required: true, max: 160 },
      { key: "supplierName", type: "string", required: true, max: 140 },
      { key: "amount", type: "number", defaultValue: 0 },
      { key: "status", type: "string", max: 30, defaultValue: "requested", enumValues: ["requested", "approved", "ordered", "received", "rejected"] },
    ],
  },
  asset: {
    collection: "assets",
    writeRoles: ["owner", "executive", "hr_admin"],
    auditAction: "asset.registered",
    fields: [
      { key: "name", type: "string", required: true, max: 140 },
      { key: "assetTag", type: "string", required: true, max: 60 },
      { key: "category", type: "string", max: 60, defaultValue: "Hardware" },
      { key: "assignedToUid", type: "string", max: 128, defaultValue: "" },
      { key: "status", type: "string", max: 30, defaultValue: "available", enumValues: ["available", "allocated", "maintenance", "retired"] },
    ],
  },
  automationRule: {
    collection: "automationRules",
    writeRoles: ["owner", "executive", "hr_admin"],
    auditAction: "automation.rule_created",
    fields: [
      { key: "name", type: "string", required: true, max: 140 },
      { key: "trigger", type: "string", required: true, max: 60, enumValues: ["overdue_tasks", "low_inventory", "pending_approvals"] },
      { key: "actionType", type: "string", required: true, max: 60, enumValues: ["post_announcement", "create_notification", "escalate"] },
      { key: "enabled", type: "boolean", defaultValue: true },
    ],
  },
  policy: {
    collection: "policies",
    writeRoles: ["owner", "executive", "hr_admin"],
    auditAction: "governance.policy_created",
    fields: [
      { key: "title", type: "string", required: true, max: 160 },
      { key: "category", type: "string", max: 60, defaultValue: "Security" },
      { key: "summary", type: "string", required: true, max: 4000 },
      { key: "status", type: "string", max: 30, defaultValue: "active", enumValues: ["draft", "active", "archived"] },
    ],
  },
};

export const moduleActionHandlers: Record<string, (ctx: ActionContext) => Promise<unknown>> = {
  async createModuleRecord({ uid, token, data }) {
    const db = getAdminDb();
    const orgId = clean(data?.organizationId, 128);
    const kind = clean(data?.kind, 60);
    const spec = MODULE_SPECS[kind];
    if (!spec) throw new ActionError("invalid-argument", `Unsupported module kind: ${kind}`);

    const actor =
      spec.writeRoles === "member"
        ? await member(orgId, uid, token)
        : await requireRole(orgId, uid, spec.writeRoles, token);

    const payload: Record<string, unknown> = {
      createdBy: uid,
      createdByName: token.name || actor.email || "Member",
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    };

    for (const f of spec.fields) {
      const raw = data?.record?.[f.key];
      if (f.type === "string") {
        const val = f.required ? clean(raw, f.max || 200) : cleanOptional(raw, f.max || 200) || (f.defaultValue as string) || "";
        if (f.enumValues && val && !f.enumValues.includes(val)) {
          throw new ActionError("invalid-argument", `Invalid value for ${f.key}.`);
        }
        payload[f.key] = val;
      } else if (f.type === "number") {
        const num = raw !== undefined && raw !== "" ? Number(raw) : Number(f.defaultValue ?? 0);
        if (!Number.isFinite(num)) throw new ActionError("invalid-argument", `Invalid number for ${f.key}.`);
        payload[f.key] = num;
      } else if (f.type === "boolean") {
        payload[f.key] = raw !== undefined ? Boolean(raw) : Boolean(f.defaultValue);
      }
    }

    const ref = db.collection(`organizations/${orgId}/${spec.collection}`).doc();
    await ref.create(payload);
    await db.collection(`organizations/${orgId}/auditLogs`).add({
      actorUid: uid,
      action: spec.auditAction,
      targetId: ref.id,
      createdAt: FieldValue.serverTimestamp(),
    });
    return { id: ref.id };
  },

  async updateModuleRecordStatus({ uid, token, data }) {
    const db = getAdminDb();
    const orgId = clean(data?.organizationId, 128);
    const kind = clean(data?.kind, 60);
    const recordId = clean(data?.recordId, 128);
    const spec = MODULE_SPECS[kind];
    if (!spec) throw new ActionError("invalid-argument", `Unsupported module kind: ${kind}`);

    if (spec.writeRoles === "member") await member(orgId, uid, token);
    else await requireRole(orgId, uid, spec.writeRoles, token);

    const ref = db.doc(`organizations/${orgId}/${spec.collection}/${recordId}`);
    if (!(await ref.get()).exists) throw new ActionError("not-found", "Record not found.");

    const updates: Record<string, unknown> = { updatedAt: FieldValue.serverTimestamp() };
    for (const key of ["status", "stage", "currentValue", "enabled", "assignedToUid"]) {
      if (data?.patch?.[key] !== undefined) updates[key] = data.patch[key];
    }
    await ref.update(updates);
    return { success: true };
  },

  async createOrgDocument({ uid, token, data }) {
    const db = getAdminDb();
    const orgId = clean(data?.organizationId, 128);
    await member(orgId, uid, token);
    const title = clean(data?.title, 160);
    const category = cleanOptional(data?.category, 60) || "General";
    const publicId = cleanOptional(data?.publicId, 240);
    const url = verifyMediaUrl(clean(data?.url, 1000), publicId || undefined);

    const ref = db.collection(`organizations/${orgId}/documents`).doc();
    await ref.create({
      title,
      category,
      url,
      publicId,
      version: 1,
      createdBy: uid,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
    await ref.collection("versions").add({ version: 1, url, publicId, uploadedBy: uid, note: "Initial version", createdAt: FieldValue.serverTimestamp() });
    return { documentId: ref.id };
  },

  async addOrgDocumentVersion({ uid, token, data }) {
    const db = getAdminDb();
    const orgId = clean(data?.organizationId, 128);
    const documentId = clean(data?.documentId, 128);
    await member(orgId, uid, token);
    const publicId = cleanOptional(data?.publicId, 240);
    const url = verifyMediaUrl(clean(data?.url, 1000), publicId || undefined);
    const note = cleanOptional(data?.note, 300) || "Updated version";

    const ref = db.doc(`organizations/${orgId}/documents/${documentId}`);
    let nextVersion = 1;
    await db.runTransaction(async (tx: Transaction) => {
      const snap = await tx.get(ref);
      if (!snap.exists) throw new ActionError("not-found", "Document not found.");
      nextVersion = (Number(snap.get("version")) || 1) + 1;
      tx.update(ref, { url, publicId, version: nextVersion, updatedAt: FieldValue.serverTimestamp() });
      tx.create(ref.collection("versions").doc(), {
        version: nextVersion,
        url,
        publicId,
        note,
        uploadedBy: uid,
        createdAt: FieldValue.serverTimestamp(),
      });
    });
    return { version: nextVersion };
  },

  async upsertInventoryItem({ uid, token, data }) {
    const db = getAdminDb();
    const orgId = clean(data?.organizationId, 128);
    await requireRole(orgId, uid, ["owner", "executive", "hr_admin", "project_manager"], token);
    const sku = clean(data?.sku, 60).toUpperCase();
    const name = clean(data?.name, 140);
    const warehouse = cleanOptional(data?.warehouse, 80) || "Main Warehouse";
    const quantity = Number(data?.quantity ?? 0);
    const reorderLevel = Number(data?.reorderLevel ?? 5);
    if (!Number.isFinite(quantity) || quantity < 0 || !Number.isFinite(reorderLevel) || reorderLevel < 0) {
      throw new ActionError("invalid-argument", "Invalid quantity or reorder level.");
    }
    const ref = db.collection(`organizations/${orgId}/inventory`).doc();
    await ref.create({
      sku,
      name,
      warehouse,
      quantity,
      reorderLevel,
      createdBy: uid,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
    await db.collection(`organizations/${orgId}/stockMovements`).add({
      itemId: ref.id,
      sku,
      delta: quantity,
      reason: "Initial stock",
      actorUid: uid,
      createdAt: FieldValue.serverTimestamp(),
    });
    return { itemId: ref.id };
  },

  async adjustInventoryStock({ uid, token, data }) {
    const db = getAdminDb();
    const orgId = clean(data?.organizationId, 128);
    const itemId = clean(data?.itemId, 128);
    await requireRole(orgId, uid, ["owner", "executive", "hr_admin", "project_manager", "department_head"], token);
    const delta = Number(data?.delta);
    if (!Number.isFinite(delta) || delta === 0) throw new ActionError("invalid-argument", "Enter a non-zero quantity change.");
    const reason = cleanOptional(data?.reason, 200) || "Stock adjustment";

    const ref = db.doc(`organizations/${orgId}/inventory/${itemId}`);
    let nextQty = 0;
    await db.runTransaction(async (tx: Transaction) => {
      const snap = await tx.get(ref);
      if (!snap.exists) throw new ActionError("not-found", "Inventory item not found.");
      nextQty = (Number(snap.get("quantity")) || 0) + delta;
      if (nextQty < 0) throw new ActionError("failed-precondition", "Stock cannot drop below zero.");
      tx.update(ref, { quantity: nextQty, updatedAt: FieldValue.serverTimestamp() });
      tx.create(db.collection(`organizations/${orgId}/stockMovements`).doc(), {
        itemId,
        sku: snap.get("sku") || "",
        delta,
        reason,
        actorUid: uid,
        createdAt: FieldValue.serverTimestamp(),
      });
    });
    return { quantity: nextQty };
  },

  async runAutomationRules({ uid, token, data }) {
    const db = getAdminDb();
    const orgId = clean(data?.organizationId, 128);
    await requireRole(orgId, uid, ["owner", "executive", "hr_admin"], token);

    const [rulesSnap, tasksSnap, invSnap, leavesSnap, expSnap] = await Promise.all([
      db.collection(`organizations/${orgId}/automationRules`).where("enabled", "==", true).get(),
      db.collection(`organizations/${orgId}/tasks`).get(),
      db.collection(`organizations/${orgId}/inventory`).get(),
      db.collection(`organizations/${orgId}/leaveRequests`).where("status", "==", "pending").get(),
      db.collection(`organizations/${orgId}/expenses`).where("status", "==", "pending").get(),
    ]);

    const nowMs = Date.now();
    const overdueCount = tasksSnap.docs.filter((d: QueryDocumentSnapshot) => {
      const s = d.get("status");
      const due = d.get("dueAt");
      return !["completed", "cancelled"].includes(s) && due?.toDate && due.toDate().getTime() < nowMs;
    }).length;
    const lowStockCount = invSnap.docs.filter(
      (d: QueryDocumentSnapshot) => (Number(d.get("quantity")) || 0) <= (Number(d.get("reorderLevel")) || 0)
    ).length;
    const pendingApprovals = leavesSnap.size + expSnap.size;

    let executed = 0;
    for (const rule of rulesSnap.docs) {
      const trigger = rule.get("trigger") as string;
      const actionType = rule.get("actionType") as string;
      const ruleName = rule.get("name") as string;
      let summary = "";
      if (trigger === "overdue_tasks" && overdueCount > 0) summary = `${overdueCount} overdue task(s) detected.`;
      if (trigger === "low_inventory" && lowStockCount > 0) summary = `${lowStockCount} inventory item(s) at or below reorder level.`;
      if (trigger === "pending_approvals" && pendingApprovals > 0) summary = `${pendingApprovals} pending leave/expense approval(s) waiting.`;
      if (!summary) continue;

      executed++;
      if (actionType === "post_announcement") {
        await db.collection(`organizations/${orgId}/announcements`).add({
          title: `Automation Alert: ${ruleName}`,
          body: summary,
          priority: "important",
          createdBy: uid,
          createdByName: "ORFFICE Automation",
          createdAt: FieldValue.serverTimestamp(),
        });
      } else {
        await db.collection(`organizations/${orgId}/notifications`).add({
          recipientUid: "__all__",
          title: ruleName,
          message: summary,
          type: actionType,
          link: "/app/intelligence",
          readBy: [],
          createdBy: uid,
          createdAt: FieldValue.serverTimestamp(),
        });
      }
    }
    return { executed, overdueCount, lowStockCount, pendingApprovals };
  },

  async updateOrganizationPlan({ uid, token, data }) {
    requireSuperAdmin(token);
    const db = getAdminDb();
    const orgId = clean(data?.organizationId, 128);
    const plan = ["starter", "growth", "enterprise"].includes(data?.plan) ? data.plan : "starter";
    const defaultSeats = getPlanSpec(plan).seatLimit;
    const seatLimit = Math.max(1, Number(data?.seatLimit ?? defaultSeats));
    const billingStatus = ["trial", "active", "past_due"].includes(data?.billingStatus) ? data.billingStatus : "active";

    const ref = db.doc(`organizations/${orgId}`);
    if (!(await ref.get()).exists) throw new ActionError("not-found", "Organisation not found.");
    await ref.update({
      plan,
      seatLimit,
      billingStatus,
      updatedAt: FieldValue.serverTimestamp(),
    });
    await db.collection(`organizations/${orgId}/auditLogs`).add({
      actorUid: uid,
      action: "saas.plan_updated",
      targetId: orgId,
      reason: `${plan} (${seatLimit} seats, ${billingStatus})`,
      createdAt: FieldValue.serverTimestamp(),
    });
    return { plan, seatLimit, billingStatus };
  },

  async askOrgAssistant({ uid, token, data }) {
    const db = getAdminDb();
    const orgId = clean(data?.organizationId, 128);
    await member(orgId, uid, token);
    const question = clean(data?.question, 1000);

    const [orgSnap, membersSnap, tasksSnap, projectsSnap, leavesSnap, expSnap, invSnap, dealsSnap, hrDocsSnap, bankSnap] =
      await Promise.all([
        db.doc(`organizations/${orgId}`).get(),
        db.collection(`organizations/${orgId}/members`).get(),
        db.collection(`organizations/${orgId}/tasks`).get(),
        db.collection(`organizations/${orgId}/projects`).get(),
        db.collection(`organizations/${orgId}/leaveRequests`).get(),
        db.collection(`organizations/${orgId}/expenses`).get(),
        db.collection(`organizations/${orgId}/inventory`).get(),
        db.collection(`organizations/${orgId}/crmDeals`).get(),
        db.collection(`organizations/${orgId}/hrDocuments`).get(),
        db.collection(`organizations/${orgId}/bankAccounts`).get(),
      ]);

    const orgName = (orgSnap.get("name") as string) || "Your organisation";
    const activeMembers = membersSnap.docs.filter((d: QueryDocumentSnapshot) => d.get("status") === "active").length;
    const nowMs = Date.now();
    const openTasks = tasksSnap.docs.filter((d: QueryDocumentSnapshot) => ["open", "in_progress"].includes(d.get("status"))).length;
    const reviewTasks = tasksSnap.docs.filter((d: QueryDocumentSnapshot) => d.get("status") === "in_review").length;
    const overdueTasks = tasksSnap.docs.filter((d: QueryDocumentSnapshot) => {
      const s = d.get("status");
      const due = d.get("dueAt");
      return !["completed", "cancelled"].includes(s) && due?.toDate && due.toDate().getTime() < nowMs;
    });
    const atRiskProjects = projectsSnap.docs
      .filter((d: QueryDocumentSnapshot) => d.get("health") !== "on_track")
      .map((d: QueryDocumentSnapshot) => d.get("name"));
    const pendingLeaves = leavesSnap.docs.filter((d: QueryDocumentSnapshot) => d.get("status") === "pending").length;
    const pendingExpenses = expSnap.docs.filter((d: QueryDocumentSnapshot) => d.get("status") === "pending");
    const approvedSpend = expSnap.docs
      .filter((d: QueryDocumentSnapshot) => d.get("status") === "approved")
      .reduce((s: number, d: QueryDocumentSnapshot) => s + (Number(d.get("amount")) || 0), 0);
    const lowStock = invSnap.docs
      .filter((d: QueryDocumentSnapshot) => (Number(d.get("quantity")) || 0) <= (Number(d.get("reorderLevel")) || 0))
      .map((d: QueryDocumentSnapshot) => `${d.get("name")} (${d.get("quantity")} left)`);
    const pipelineValue = dealsSnap.docs
      .filter((d: QueryDocumentSnapshot) => d.get("stage") !== "lost")
      .reduce((s: number, d: QueryDocumentSnapshot) => s + (Number(d.get("value")) || 0), 0);
    const draftHrDocs = hrDocsSnap.docs.filter((d: QueryDocumentSnapshot) => d.get("status") === "draft").length;
    const issuedHrDocs = hrDocsSnap.docs.filter((d: QueryDocumentSnapshot) => d.get("status") !== "draft").length;

    const q = question.toLowerCase();
    const isHowTo = /\b(how|where|can i|upload|create|assign|send|issue|notify|find|start|tutorial|help)\b/.test(q);
    const lines: string[] = [];

    if (isHowTo) {
      lines.push(`ORFFICE Guide for ${orgName}:`);
      if (q.includes("bank") || q.includes("account detail") || q.includes("salary") || q.includes("pay") || q.includes("cfo")) {
        lines.push("• Staff Bank Account Details: Open Payroll & HR → My Account & HR Inbox, fill in your bank name, account number, account name (plus optional proof upload), and click Upload account details.");
        lines.push("• Monthly Salary Notifications: Owners, Executives/CFOs, or assigned Salary Payers open Payroll & HR → Monthly Salary Payouts, choose the month, review bank details, and click Notify Salary Paid on each staff row.");
        lines.push(`• Current status: ${bankSnap.size}/${activeMembers} active staff have uploaded bank details.`);
      } else if (q.includes("letter") || q.includes("appointment") || q.includes("query") || q.includes("payslip") || q.includes("warning")) {
        lines.push("• HR Forms & Letters: Supervisors open Payroll & HR → Supervisor HR Forms, pick a staff member and template (Appointment Letter, Query, Payslip, etc.) to pre-fill details, finish editing or save a draft, and click Issue & notify staff.");
        lines.push(`• Current HR forms: ${draftHrDocs} draft(s), ${issuedHrDocs} issued letter(s)/payslip(s)/queries.`);
      } else if (q.includes("invite") || q.includes("onboard") || q.includes("staff") || q.includes("photo") || q.includes("role") || q.includes("department")) {
        lines.push("• Workforce & Onboarding: Open Workforce to invite staff by email/link or add directly, change roles, assign departments, branches, supervisors, upload staff photos, or manage employee dossiers.");
        lines.push("• Departments: Open Departments to create teams with department codes.");
      } else if (q.includes("leave") || q.includes("clock") || q.includes("attendance") || q.includes("expense") || q.includes("receipt")) {
        lines.push("• Daily Operations: Open Operations to clock in/out for shifts, submit leave requests, or submit expense claims with Cloudinary receipt uploads.");
      } else if (q.includes("task") || q.includes("project") || q.includes("milestone")) {
        lines.push("• Tasks & Projects: Use Tasks to assign work, submit progress (0–100%) with media evidence, and review completed submissions. Use Projects to manage budgets, milestones, and risks.");
      } else {
        lines.push("• Navigation: Overview (/app) for stats, Intelligence (/app/intelligence) for approvals & reports, Tasks & Projects for delivery, Operations for shifts/leave/expenses, Payroll & HR for bank details/letters/salary payouts, Workforce & Departments for people, and Suite for CRM/inventory/documents.");
      }
    } else if (q.includes("salary") || q.includes("payroll") || q.includes("bank") || q.includes("payslip") || q.includes("query") || q.includes("appointment")) {
      lines.push(`Payroll & HR snapshot for ${orgName}:`);
      lines.push(`• Bank account details uploaded: ${bankSnap.size} of ${activeMembers} active staff.`);
      lines.push(`• HR documents: ${issuedHrDocs} issued, ${draftHrDocs} partly filled draft(s).`);
    } else if (q.includes("overdue") || q.includes("bottleneck") || q.includes("task") || q.includes("risk")) {
      lines.push(`Live summary for ${orgName}:`);
      lines.push(`• Tasks: ${openTasks} open/in-progress, ${reviewTasks} awaiting review, ${overdueTasks.length} overdue.`);
      if (overdueTasks.length) {
        lines.push(`• Overdue items: ${overdueTasks.slice(0, 5).map((d: QueryDocumentSnapshot) => d.get("title")).join(", ")}.`);
      }
      lines.push(`• Projects at risk/off-track: ${atRiskProjects.length ? atRiskProjects.join(", ") : "none"}.`);
    } else if (q.includes("expense") || q.includes("budget") || q.includes("spend") || q.includes("finance")) {
      lines.push(`Live summary for ${orgName}:`);
      lines.push(`• Approved expenses: ${approvedSpend.toLocaleString()} across ${expSnap.size} total claims.`);
      lines.push(`• Pending expense approvals: ${pendingExpenses.length}.`);
      lines.push(`• Bank details on file: ${bankSnap.size}/${activeMembers} active staff.`);
    } else if (q.includes("stock") || q.includes("inventory") || q.includes("crm") || q.includes("sales")) {
      lines.push(`Live summary for ${orgName}:`);
      lines.push(`• Low-stock alerts: ${lowStock.length ? lowStock.join(", ") : "none"}.`);
      lines.push(`• Active CRM pipeline value: ${pipelineValue.toLocaleString()} across ${dealsSnap.size} deals.`);
    } else {
      lines.push(`Live summary for ${orgName}:`);
      lines.push(`• Workforce: ${activeMembers} active members (${bankSnap.size} with bank details uploaded).`);
      lines.push(`• Execution: ${openTasks} active tasks, ${reviewTasks} in review, ${overdueTasks.length} overdue across ${projectsSnap.size} projects.`);
      lines.push(`• Approvals waiting: ${reviewTasks} tasks, ${pendingLeaves} leave requests, ${pendingExpenses.length} expense claims.`);
      lines.push(`• Finance & Stock: ${approvedSpend.toLocaleString()} approved spend; ${lowStock.length} low-stock item(s); ${pipelineValue.toLocaleString()} CRM pipeline.`);
    }

    const recommendations: string[] = [];
    if (overdueTasks.length > 0) recommendations.push(`Review or reassign the ${overdueTasks.length} overdue task(s).`);
    if (reviewTasks + pendingLeaves + pendingExpenses.length > 0) {
      recommendations.push("Clear pending approvals in the Executive Intelligence Centre.");
    }
    if (lowStock.length > 0) recommendations.push(`Reorder low-stock items: ${lowStock.join(", ")}.`);
    if (!recommendations.length) recommendations.push("All monitored operational queues look healthy.");

    const fallbackAnswer = `${lines.join("\n")}\n\nRecommendations:\n• ${recommendations.join("\n• ")}`;

    const liveContext = [
      `Organisation: ${orgName}`,
      `Active members: ${activeMembers}, Bank details uploaded: ${bankSnap.size}/${activeMembers}`,
      `Tasks: ${openTasks} open/in-progress, ${reviewTasks} in review, ${overdueTasks.length} overdue`,
      `Projects: ${projectsSnap.size} total, at-risk/off-track: ${atRiskProjects.join(", ") || "none"}`,
      `Approvals pending: ${pendingLeaves} leave, ${pendingExpenses.length} expense claims`,
      `Approved expense spend: ${approvedSpend.toLocaleString()}`,
      `Low-stock inventory: ${lowStock.join(", ") || "none"}`,
      `CRM pipeline: ${pipelineValue.toLocaleString()} across ${dealsSnap.size} deals`,
      `HR documents: ${issuedHrDocs} issued, ${draftHrDocs} drafts`,
    ].join("\n");

    const systemInstruction =
      "You are the ORFFICE Workplace AI Assistant. Answer concisely using ONLY the live workspace metrics below and ORFFICE's actual routes: " +
      "Overview (/app), Intelligence (/app/intelligence), Tasks (/app/tasks), Projects (/app/projects), Operations (/app/operations for clock-in/leave/expenses), " +
      "Payroll & HR (/app/payroll for staff bank details, supervisor letters/queries/payslips, and CFO/payer monthly salary notifications), " +
      "Workforce (/app/workforce for onboarding/roles/dossiers/photos), Departments (/app/departments), Suite (/app/suite for announcements/chat/CRM/inventory/policies). " +
      "Do not invent metrics or features.\n\nLIVE WORKSPACE METRICS:\n" +
      liveContext;

    const geminiKey = process.env.GEMINI_API_KEY?.trim();
    if (geminiKey) {
      try {
        const res = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(geminiKey)}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              systemInstruction: { parts: [{ text: systemInstruction }] },
              contents: [{ role: "user", parts: [{ text: question }] }],
              generationConfig: { temperature: 0.2, maxOutputTokens: 500 },
            }),
            signal: AbortSignal.timeout(10000),
          }
        );
        if (res.ok) {
          const json = (await res.json()) as {
            candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
          };
          const text = json.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
          if (text) return { answer: text, source: "gemini" };
        }
      } catch {
        /* fallback below */
      }
    }

    const openaiKey = process.env.OPENAI_API_KEY?.trim();
    if (openaiKey) {
      try {
        const res = await fetch("https://api.openai.com/v1/chat/completions", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${openaiKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            model: "gpt-4o-mini",
            messages: [
              { role: "system", content: systemInstruction },
              { role: "user", content: question },
            ],
            temperature: 0.2,
            max_tokens: 500,
          }),
          signal: AbortSignal.timeout(10000),
        });
        if (res.ok) {
          const json = (await res.json()) as {
            choices?: Array<{ message?: { content?: string } }>;
          };
          const text = json.choices?.[0]?.message?.content?.trim();
          if (text) return { answer: text, source: "openai" };
        }
      } catch {
        /* fallback below */
      }
    }

    return {
      answer: fallbackAnswer,
      source: "rules",
    };
  },

  /** Saves company Vision, Mission, Core Values, Management Policy, Goals & Plans readable by all staff. */
  async updateCompanyCharter({ uid, token, data }) {
    const db = getAdminDb();
    const orgId = clean(data?.organizationId, 128);
    const actor = await requireRole(orgId, uid, ["owner", "executive", "hr_admin"], token);

    const vision = cleanOptional(data?.vision, 2000);
    const mission = cleanOptional(data?.mission, 2000);
    const coreValues = cleanOptional(data?.coreValues, 4000);
    const managementPolicy = cleanOptional(data?.managementPolicy, 8000);
    const goals = cleanOptional(data?.goals, 4000);
    const plans = cleanOptional(data?.plans, 6000);

    const policyPublicId = cleanOptional(data?.policyPublicId, 240);
    const policyUrl =
      typeof data?.policyUrl === "string" && data.policyUrl.trim()
        ? verifyMediaUrl(data.policyUrl, policyPublicId || undefined)
        : "";
    const policyFileName = cleanOptional(data?.policyFileName, 180);

    const ref = db.doc(`organizations/${orgId}/settings/charter`);
    const payload: Record<string, unknown> = {
      vision,
      mission,
      coreValues,
      managementPolicy,
      goals,
      plans,
      updatedBy: uid,
      updatedByName: token.name || actor.email || "Management",
      updatedAt: FieldValue.serverTimestamp(),
    };
    if (policyUrl) {
      payload.policyUrl = policyUrl;
      payload.policyPublicId = policyPublicId;
      payload.policyFileName = policyFileName;
    }

    await ref.set(payload, { merge: true });
    await db.collection(`organizations/${orgId}/auditLogs`).add({
      actorUid: uid,
      action: "organization.charter_updated",
      targetId: "charter",
      createdAt: FieldValue.serverTimestamp(),
    });
    return { success: true };
  },
};
