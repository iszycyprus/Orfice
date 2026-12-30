import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { getAdminDb } from "./firebase-admin";
import { ActionError, clean, cleanOptional, member, requireRole, verifyMediaUrl, type ActionContext } from "./action-utils";
import { dispatchOrgNotification } from "./notify";

const leaveCategories = ["annual", "sick", "personal", "parental", "unpaid"];
const reportDatasets = ["tasks", "workforce", "projects", "departments", "expenses", "attendance", "leave"];
const reportFrequencies = ["daily", "weekly", "monthly"];

export const operationsActionHandlers: Record<string, (ctx: ActionContext) => Promise<unknown>> = {
  async clockIn({ uid, token, data }) {
    const db = getAdminDb();
    const orgId = clean(data?.organizationId, 128);
    const actor = await member(orgId, uid, token);
    const openSnap = await db
      .collection(`organizations/${orgId}/attendance`)
      .where("uid", "==", uid)
      .where("status", "==", "clocked_in")
      .limit(1)
      .get();
    if (!openSnap.empty) {
      throw new ActionError("failed-precondition", "You are already clocked in. Clock out before starting a new shift.");
    }
    const location = cleanOptional(data?.location, 160) || "Workspace";
    const note = cleanOptional(data?.note, 300);
    const ref = db.collection(`organizations/${orgId}/attendance`).doc();
    await ref.create({
      uid,
      email: actor.email || token.email || "",
      displayName: token.name || actor.email || "Member",
      location,
      note,
      status: "clocked_in",
      clockInAt: FieldValue.serverTimestamp(),
      clockOutAt: null,
      durationMinutes: 0,
      createdAt: FieldValue.serverTimestamp(),
    });
    return { attendanceId: ref.id };
  },

  async clockOut({ uid, token, data }) {
    const db = getAdminDb();
    const orgId = clean(data?.organizationId, 128);
    await member(orgId, uid, token);
    const openSnap = await db
      .collection(`organizations/${orgId}/attendance`)
      .where("uid", "==", uid)
      .where("status", "==", "clocked_in")
      .limit(1)
      .get();
    if (openSnap.empty) {
      throw new ActionError("failed-precondition", "No active clock-in session found.");
    }
    const docSnap = openSnap.docs[0];
    const clockInTs = docSnap.get("clockInAt") as Timestamp | undefined;
    const durationMinutes = clockInTs?.toDate
      ? Math.max(1, Math.round((Date.now() - clockInTs.toDate().getTime()) / 60000))
      : 0;
    await docSnap.ref.update({
      status: "clocked_out",
      clockOutAt: FieldValue.serverTimestamp(),
      durationMinutes,
    });
    return { attendanceId: docSnap.id, durationMinutes };
  },

  async createLeaveRequest({ uid, token, data }) {
    const db = getAdminDb();
    const orgId = clean(data?.organizationId, 128);
    const actor = await member(orgId, uid, token);
    const category = leaveCategories.includes(data?.category) ? data.category : "annual";
    const startDate = new Date(data?.startDate);
    const endDate = new Date(data?.endDate);
    if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime()) || endDate < startDate) {
      throw new ActionError("invalid-argument", "Choose valid start and end dates.");
    }
    const days = Math.max(1, Math.round((endDate.getTime() - startDate.getTime()) / (24 * 60 * 60 * 1000)) + 1);
    const reason = clean(data?.reason, 600);
    const ref = db.collection(`organizations/${orgId}/leaveRequests`).doc();
    await ref.create({
      uid,
      email: actor.email || token.email || "",
      displayName: token.name || actor.email || "Member",
      departmentId: actor.departmentId || null,
      category,
      startDate: Timestamp.fromDate(startDate),
      endDate: Timestamp.fromDate(endDate),
      days,
      reason,
      status: "pending",
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
    await db.collection(`organizations/${orgId}/auditLogs`).add({
      actorUid: uid,
      action: "leave.requested",
      targetId: ref.id,
      createdAt: FieldValue.serverTimestamp(),
    });
    return { leaveId: ref.id };
  },

  async reviewLeaveRequest({ uid, token, data }) {
    const db = getAdminDb();
    const orgId = clean(data?.organizationId, 128);
    const leaveId = clean(data?.leaveId, 128);
    await requireRole(orgId, uid, ["owner", "executive", "hr_admin", "department_head"], token);
    const decision = data?.decision;
    if (decision !== "approve" && decision !== "reject") {
      throw new ActionError("invalid-argument", "Choose approve or reject.");
    }
    const note = cleanOptional(data?.note, 500);
    const ref = db.doc(`organizations/${orgId}/leaveRequests/${leaveId}`);
    const snap = await ref.get();
    if (!snap.exists) throw new ActionError("not-found", "Leave request not found.");
    if (snap.get("status") !== "pending") {
      throw new ActionError("failed-precondition", "Leave request has already been reviewed.");
    }
    const status = decision === "approve" ? "approved" : "rejected";
    await ref.update({
      status,
      reviewNote: note,
      reviewedBy: uid,
      reviewedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
    const requesterUid = snap.get("uid") as string | undefined;
    if (requesterUid && requesterUid !== uid) {
      await dispatchOrgNotification({
        orgId,
        recipientUid: requesterUid,
        recipientEmail: (snap.get("email") as string) || "",
        title: `Leave request ${status}`,
        message: `Your ${snap.get("category") || ""} leave request (${snap.get("days") || ""} day(s)) was ${status}.${note ? ` Note: ${note}` : ""}`,
        type: `leave_${status}`,
        relatedId: leaveId,
        link: "/app/operations",
        createdBy: uid,
        createdByName: token.name || token.email || "Approver",
      });
    }
    await db.collection(`organizations/${orgId}/auditLogs`).add({
      actorUid: uid,
      action: `leave.${status}`,
      targetId: leaveId,
      createdAt: FieldValue.serverTimestamp(),
    });
    return { status };
  },

  async submitExpenseClaim({ uid, token, data }) {
    const db = getAdminDb();
    const orgId = clean(data?.organizationId, 128);
    const actor = await member(orgId, uid, token);
    const title = clean(data?.title, 140);
    const category = cleanOptional(data?.category, 60) || "operations";
    const amount = Number(data?.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new ActionError("invalid-argument", "Enter a valid positive expense amount.");
    }
    const projectId = typeof data?.projectId === "string" && data.projectId ? data.projectId : null;
    const departmentId =
      typeof data?.departmentId === "string" && data.departmentId ? data.departmentId : actor.departmentId || null;
    const description = cleanOptional(data?.description, 1000);
    const receiptPublicId = cleanOptional(data?.receiptPublicId, 240);
    const receiptUrl =
      typeof data?.receiptUrl === "string" && data.receiptUrl.trim()
        ? verifyMediaUrl(data.receiptUrl, receiptPublicId || undefined)
        : "";
    const receiptFileName = cleanOptional(data?.receiptFileName, 180);
    const ref = db.collection(`organizations/${orgId}/expenses`).doc();
    await ref.create({
      uid,
      email: actor.email || token.email || "",
      displayName: token.name || actor.email || "Member",
      title,
      category,
      amount,
      projectId,
      departmentId,
      description,
      ...(receiptUrl ? { receiptUrl, receiptPublicId, receiptFileName } : {}),
      status: "pending",
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
    await db.collection(`organizations/${orgId}/auditLogs`).add({
      actorUid: uid,
      action: "expense.submitted",
      targetId: ref.id,
      createdAt: FieldValue.serverTimestamp(),
    });
    return { expenseId: ref.id };
  },

  async reviewExpenseClaim({ uid, token, data }) {
    const db = getAdminDb();
    const orgId = clean(data?.organizationId, 128);
    const expenseId = clean(data?.expenseId, 128);
    await requireRole(orgId, uid, ["owner", "executive", "hr_admin", "project_manager"], token);
    const decision = data?.decision;
    if (decision !== "approve" && decision !== "reject") {
      throw new ActionError("invalid-argument", "Choose approve or reject.");
    }
    const note = cleanOptional(data?.note, 500);
    const ref = db.doc(`organizations/${orgId}/expenses/${expenseId}`);
    const snap = await ref.get();
    if (!snap.exists) throw new ActionError("not-found", "Expense claim not found.");
    if (snap.get("status") !== "pending") {
      throw new ActionError("failed-precondition", "Expense claim has already been reviewed.");
    }
    const status = decision === "approve" ? "approved" : "rejected";
    await ref.update({
      status,
      reviewNote: note,
      reviewedBy: uid,
      reviewedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
    const projectId = snap.get("projectId") as string | null;
    const amount = Number(snap.get("amount")) || 0;
    if (status === "approved" && projectId && amount > 0) {
      await db.doc(`organizations/${orgId}/projects/${projectId}`).update({
        spent: FieldValue.increment(amount),
        updatedAt: FieldValue.serverTimestamp(),
      });
    }
    const requesterUid = snap.get("uid") as string | undefined;
    if (requesterUid && requesterUid !== uid) {
      await dispatchOrgNotification({
        orgId,
        recipientUid: requesterUid,
        recipientEmail: (snap.get("email") as string) || "",
        title: `Expense claim ${status}`,
        message: `Your expense claim "${snap.get("title") || "Expense"}" (${amount.toLocaleString()}) was ${status}.${note ? ` Note: ${note}` : ""}`,
        type: `expense_${status}`,
        relatedId: expenseId,
        link: "/app/operations",
        createdBy: uid,
        createdByName: token.name || token.email || "Approver",
      });
    }
    await db.collection(`organizations/${orgId}/auditLogs`).add({
      actorUid: uid,
      action: `expense.${status}`,
      targetId: expenseId,
      createdAt: FieldValue.serverTimestamp(),
    });
    return { status };
  },

  async createReportSchedule({ uid, token, data }) {
    const db = getAdminDb();
    const orgId = clean(data?.organizationId, 128);
    await requireRole(orgId, uid, ["owner", "executive", "hr_admin", "department_head", "project_manager"], token);
    const name = clean(data?.name, 120);
    const dataset = reportDatasets.includes(data?.dataset) ? data.dataset : "tasks";
    const frequency = reportFrequencies.includes(data?.frequency) ? data.frequency : "weekly";
    const format = ["csv", "excel", "pdf"].includes(data?.format) ? data.format : "csv";
    const recipientEmail = clean(data?.recipientEmail, 254).toLowerCase();
    const ref = db.collection(`organizations/${orgId}/reportSchedules`).doc();
    await ref.create({
      name,
      dataset,
      frequency,
      format,
      recipientEmail,
      createdBy: uid,
      status: "active",
      createdAt: FieldValue.serverTimestamp(),
    });
    return { scheduleId: ref.id };
  },

  async deleteReportSchedule({ uid, token, data }) {
    const db = getAdminDb();
    const orgId = clean(data?.organizationId, 128);
    const scheduleId = clean(data?.scheduleId, 128);
    await requireRole(orgId, uid, ["owner", "executive", "hr_admin"], token);
    await db.doc(`organizations/${orgId}/reportSchedules/${scheduleId}`).delete();
    return { success: true };
  },
};
