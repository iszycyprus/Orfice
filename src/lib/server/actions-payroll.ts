import { FieldValue, type DocumentSnapshot, type QueryDocumentSnapshot } from "firebase-admin/firestore";
import { getAdminDb } from "./firebase-admin";
import {
  ActionError,
  clean,
  cleanOptional,
  member,
  requireRole,
  verifyMediaUrl,
  type ActionContext,
} from "./action-utils";
import { dispatchOrgNotification } from "./notify";
import { hashSubscriptionEndpoint } from "./push";

const HR_DOC_KINDS = [
  "appointment_letter",
  "query",
  "payslip",
  "confirmation",
  "warning",
  "other",
] as const;

const SUPERVISOR_ROLES = new Set([
  "owner",
  "executive",
  "hr_admin",
  "department_head",
  "team_lead",
  "project_manager",
]);

const HR_DOC_LABELS: Record<string, string> = {
  appointment_letter: "Appointment Letter",
  query: "Query",
  payslip: "Payslip",
  confirmation: "Confirmation / Promotion Letter",
  warning: "Warning Letter",
  other: "HR Notice",
};

function maskAccountNumber(accountNumber: string): string {
  const cleanNum = accountNumber.replace(/\s+/g, "");
  if (cleanNum.length <= 4) return cleanNum;
  return `${"•".repeat(Math.max(4, cleanNum.length - 4))}${cleanNum.slice(-4)}`;
}

function formatMonthLabel(month: string): string {
  const match = month.match(/^(\d{4})-(\d{2})$/);
  if (!match) return month;
  const year = Number(match[1]);
  const mon = Number(match[2]) - 1;
  const dt = new Date(Date.UTC(year, mon, 1));
  return Number.isNaN(dt.getTime())
    ? month
    : dt.toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
}

function isPayrollAuthorized(
  actor: { role: string; superAdmin: boolean },
  memberDoc?: DocumentSnapshot
): boolean {
  if (actor.superAdmin) return true;
  if (["owner", "executive"].includes(actor.role)) return true;
  if (memberDoc?.exists && memberDoc.get("canPaySalaries") === true) return true;
  const jobTitle = String(memberDoc?.get("jobTitle") || "");
  return /\bcfo\b|chief financial officer/i.test(jobTitle);
}

export const payrollActionHandlers: Record<string, (ctx: ActionContext) => Promise<unknown>> = {
  /** Lets any active staff member (or HR/admin on their behalf) upload their bank account details. */
  async upsertMyBankDetails({ uid, token, data }) {
    const db = getAdminDb();
    const orgId = clean(data?.organizationId, 128);
    const actor = await member(orgId, uid, token);
    const targetUid =
      typeof data?.memberUid === "string" && data.memberUid.trim() ? data.memberUid.trim() : uid;

    if (
      targetUid !== uid &&
      !actor.superAdmin &&
      !["owner", "executive", "hr_admin"].includes(actor.role)
    ) {
      throw new ActionError("permission-denied", "You can only update your own bank account details.");
    }

    const memberRef = db.doc(`organizations/${orgId}/members/${targetUid}`);
    const memberSnap = await memberRef.get();
    if (!memberSnap.exists || memberSnap.get("status") === "offboarded") {
      throw new ActionError("not-found", "Active organisation member not found.");
    }

    const bankName = clean(data?.bankName, 120);
    const accountNumber = clean(data?.accountNumber, 40);
    if (!/^[A-Za-z0-9\-\s]{4,40}$/.test(accountNumber)) {
      throw new ActionError("invalid-argument", "Enter a valid bank account number (4–40 characters).");
    }
    const accountName = clean(data?.accountName, 140);
    const bankCode = cleanOptional(data?.bankCode, 30);
    const taxId = cleanOptional(data?.taxId, 60);
    const notes = cleanOptional(data?.notes, 400);
    const proofPublicId = cleanOptional(data?.proofPublicId, 240);
    const proofUrl =
      typeof data?.proofUrl === "string" && data.proofUrl.trim()
        ? verifyMediaUrl(data.proofUrl, proofPublicId || undefined)
        : "";
    const proofFileName = cleanOptional(data?.proofFileName, 180);

    const bankRef = db.doc(`organizations/${orgId}/bankAccounts/${targetUid}`);
    await bankRef.set(
      {
        uid: targetUid,
        bankName,
        accountNumber,
        accountName,
        bankCode,
        taxId,
        notes,
        ...(proofUrl ? { proofUrl, proofPublicId, proofFileName } : {}),
        updatedBy: uid,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );

    await memberRef.update({
      hasBankDetails: true,
      bankNameSummary: `${bankName} (${maskAccountNumber(accountNumber)})`,
      bankUpdatedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });

    await db.collection(`organizations/${orgId}/auditLogs`).add({
      actorUid: uid,
      action: "payroll.bank_details_updated",
      targetId: targetUid,
      createdAt: FieldValue.serverTimestamp(),
    });

    return {
      uid: targetUid,
      bankNameSummary: `${bankName} (${maskAccountNumber(accountNumber)})`,
    };
  },

  /** Supervisors create/complete partly filled appointment letters, queries, payslips, etc. and notify staff on issue. */
  async saveHrDocument({ uid, token, data }) {
    const db = getAdminDb();
    const orgId = clean(data?.organizationId, 128);
    const actor = await member(orgId, uid, token);
    const recipientUid = clean(data?.recipientUid, 128);

    const [orgSnap, actorMemberSnap, targetSnap] = await Promise.all([
      db.doc(`organizations/${orgId}`).get(),
      db.doc(`organizations/${orgId}/members/${uid}`).get(),
      db.doc(`organizations/${orgId}/members/${recipientUid}`).get(),
    ]);

    if (!targetSnap.exists) {
      throw new ActionError("not-found", "Target staff member not found.");
    }

    const kind = clean(data?.kind, 40);
    if (!HR_DOC_KINDS.includes(kind as (typeof HR_DOC_KINDS)[number])) {
      throw new ActionError("invalid-argument", "Unsupported HR document type.");
    }

    const isDirectSupervisor = targetSnap.get("managerUid") === uid;
    const payrollAllowedForPayslip =
      kind === "payslip" && isPayrollAuthorized(actor, actorMemberSnap);
    const existingId = typeof data?.documentId === "string" && data.documentId.trim() ? data.documentId.trim() : "";

    let existingSnap: DocumentSnapshot | null = null;
    if (existingId) {
      existingSnap = await db.doc(`organizations/${orgId}/hrDocuments/${existingId}`).get();
      if (!existingSnap.exists) {
        throw new ActionError("not-found", "HR document draft not found.");
      }
    }

    const isAssignedDraftEditor = existingSnap?.get("assignedToUid") === uid;
    const canIssue =
      actor.superAdmin ||
      SUPERVISOR_ROLES.has(actor.role) ||
      isDirectSupervisor ||
      payrollAllowedForPayslip ||
      isAssignedDraftEditor;

    if (!canIssue) {
      throw new ActionError(
        "permission-denied",
        "Only supervisors, department leads, HR admins, executives, or assigned officers can issue HR forms."
      );
    }

    const mode = data?.mode === "draft" ? "draft" : "issued";
    const title = clean(data?.title, 180);
    const body = clean(data?.body, 12000);
    const payPeriod = cleanOptional(data?.payPeriod, 40);
    const currency = cleanOptional(data?.currency, 12) || (orgSnap.get("currency") as string) || "NGN";
    const basicSalary = Number(data?.basicSalary ?? 0);
    const allowances = Number(data?.allowances ?? 0);
    const deductions = Number(data?.deductions ?? 0);
    const netPay = Number(data?.netPay ?? basicSalary + allowances - deductions);

    for (const [label, num] of [
      ["Basic salary", basicSalary],
      ["Allowances", allowances],
      ["Deductions", deductions],
      ["Net pay", netPay],
    ] as const) {
      if (!Number.isFinite(num) || num < 0) {
        throw new ActionError("invalid-argument", `${label} must be a non-negative number.`);
      }
    }

    const effectiveDate = cleanOptional(data?.effectiveDate, 40);
    const responseDeadline = cleanOptional(data?.responseDeadline, 40);
    const assignedToUid = cleanOptional(data?.assignedToUid, 128);
    const attachmentPublicId = cleanOptional(data?.attachmentPublicId, 240);
    const attachmentUrl =
      typeof data?.attachmentUrl === "string" && data.attachmentUrl.trim()
        ? verifyMediaUrl(data.attachmentUrl, attachmentPublicId || undefined)
        : existingSnap?.get("attachmentUrl") || "";
    const attachmentFileName =
      cleanOptional(data?.attachmentFileName, 180) || existingSnap?.get("attachmentFileName") || "";

    const rawFields = data?.fields && typeof data.fields === "object" ? data.fields : {};
    const fields: Record<string, string> = {};
    for (const [k, v] of Object.entries(rawFields).slice(0, 20)) {
      if (typeof v === "string") {
        fields[clean(k, 60)] = v.trim().slice(0, 1000);
      }
    }

    const deptId = targetSnap.get("departmentId") as string | null | undefined;
    const branchId = targetSnap.get("branchId") as string | null | undefined;
    const [deptSnap, branchSnap] = await Promise.all([
      deptId ? db.doc(`organizations/${orgId}/departments/${deptId}`).get() : Promise.resolve(null),
      branchId ? db.doc(`organizations/${orgId}/branches/${branchId}`).get() : Promise.resolve(null),
    ]);

    const issuerName =
      (actorMemberSnap.exists ? (actorMemberSnap.get("displayName") as string) : "") ||
      token.name ||
      actor.email ||
      "Supervisor";

    const docRef = existingId
      ? db.doc(`organizations/${orgId}/hrDocuments/${existingId}`)
      : db.collection(`organizations/${orgId}/hrDocuments`).doc();

    const wasIssuedBefore =
      existingSnap?.exists && existingSnap.get("status") && existingSnap.get("status") !== "draft";

    const payload: Record<string, unknown> = {
      kind,
      title,
      status: mode,
      recipientUid,
      recipientName: (targetSnap.get("displayName") as string) || (targetSnap.get("email") as string) || "Staff",
      recipientEmail: (targetSnap.get("email") as string) || "",
      recipientJobTitle: (targetSnap.get("jobTitle") as string) || "",
      recipientDepartment: deptSnap?.exists ? (deptSnap.get("name") as string) || "" : "",
      recipientBranch: branchSnap?.exists ? (branchSnap.get("name") as string) || "" : "",
      issuedBy: uid,
      issuedByName: issuerName,
      assignedToUid: assignedToUid || null,
      payPeriod,
      currency,
      basicSalary,
      allowances,
      deductions,
      netPay,
      effectiveDate,
      responseDeadline,
      body,
      fields,
      ...(attachmentUrl ? { attachmentUrl, attachmentPublicId, attachmentFileName } : {}),
      updatedAt: FieldValue.serverTimestamp(),
    };

    if (!existingId) {
      payload.createdAt = FieldValue.serverTimestamp();
    }
    if (mode === "issued" && !wasIssuedBefore) {
      payload.issuedAt = FieldValue.serverTimestamp();
    }

    await docRef.set(payload, { merge: true });

    const label = HR_DOC_LABELS[kind] || "HR Document";

    if (mode === "issued") {
      await dispatchOrgNotification({
        orgId,
        recipientUid,
        recipientEmail: (targetSnap.get("email") as string) || "",
        title: `New ${label}: ${title}`,
        message: `${issuerName} issued a ${label.toLowerCase()} to you${payPeriod ? ` (${payPeriod})` : ""}. Open Payroll & HR to view.`,
        type: `hr_${kind}`,
        relatedId: docRef.id,
        link: `/app/payroll?doc=${docRef.id}`,
        createdBy: uid,
        createdByName: issuerName,
      });
    } else if (assignedToUid && assignedToUid !== uid) {
      const assigneeSnap = await db.doc(`organizations/${orgId}/members/${assignedToUid}`).get();
      await dispatchOrgNotification({
        orgId,
        recipientUid: assignedToUid,
        recipientEmail: assigneeSnap.exists ? (assigneeSnap.get("email") as string) || "" : "",
        title: `Draft ${label} needs completion`,
        message: `${issuerName} assigned a partly filled ${label.toLowerCase()} (${title}) for you to complete and issue.`,
        type: "hr_draft_assigned",
        relatedId: docRef.id,
        link: `/app/payroll?draft=${docRef.id}`,
        createdBy: uid,
        createdByName: issuerName,
      });
    }

    await db.collection(`organizations/${orgId}/auditLogs`).add({
      actorUid: uid,
      action: mode === "draft" ? `hr.${kind}_draft_saved` : `hr.${kind}_issued`,
      targetId: recipientUid,
      reason: title,
      createdAt: FieldValue.serverTimestamp(),
    });

    return { documentId: docRef.id, status: mode };
  },

  /** Lets the recipient staff member acknowledge or respond to an issued HR letter / query / payslip. */
  async respondToHrDocument({ uid, token, data }) {
    const db = getAdminDb();
    const orgId = clean(data?.organizationId, 128);
    const documentId = clean(data?.documentId, 128);
    const actor = await member(orgId, uid, token);

    const ref = db.doc(`organizations/${orgId}/hrDocuments/${documentId}`);
    const snap = await ref.get();
    if (!snap.exists) throw new ActionError("not-found", "HR document not found.");
    if (snap.get("recipientUid") !== uid) {
      throw new ActionError("permission-denied", "Only the recipient employee can respond to this document.");
    }
    if (snap.get("status") === "draft") {
      throw new ActionError("failed-precondition", "Draft documents have not been issued yet.");
    }

    const responseText = cleanOptional(data?.response, 4000);
    const nextStatus = responseText ? "responded" : "acknowledged";

    await ref.update({
      status: nextStatus,
      recipientResponse: responseText || "Acknowledged",
      respondedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });

    const issuerUid = snap.get("issuedBy") as string | undefined;
    const recipientName = (snap.get("recipientName") as string) || actor.email || "Employee";
    const docTitle = (snap.get("title") as string) || "HR Document";
    if (issuerUid && issuerUid !== uid) {
      const issuerSnap = await db.doc(`organizations/${orgId}/members/${issuerUid}`).get();
      await dispatchOrgNotification({
        orgId,
        recipientUid: issuerUid,
        recipientEmail: issuerSnap.exists ? (issuerSnap.get("email") as string) || "" : "",
        title: `${recipientName} ${nextStatus} "${docTitle}"`,
        message: responseText
          ? `Response submitted: ${responseText.slice(0, 140)}`
          : `${recipientName} acknowledged receipt of ${docTitle}.`,
        type: "hr_response",
        relatedId: documentId,
        link: `/app/payroll?doc=${documentId}`,
        createdBy: uid,
        createdByName: recipientName,
      });
    }

    await db.collection(`organizations/${orgId}/auditLogs`).add({
      actorUid: uid,
      action: `hr.document_${nextStatus}`,
      targetId: documentId,
      createdAt: FieldValue.serverTimestamp(),
    });

    return { status: nextStatus };
  },

  /** Assigns or removes monthly salary disbursement permission (CFO / Payroll Officer) on a staff member. */
  async setPayrollOfficer({ uid, token, data }) {
    const db = getAdminDb();
    const orgId = clean(data?.organizationId, 128);
    const targetUid = clean(data?.memberUid, 128);
    await requireRole(orgId, uid, ["owner", "executive", "hr_admin"], token);

    const enabled = Boolean(data?.enabled);
    const targetRef = db.doc(`organizations/${orgId}/members/${targetUid}`);
    const snap = await targetRef.get();
    if (!snap.exists || snap.get("status") === "offboarded") {
      throw new ActionError("not-found", "Active organisation member not found.");
    }

    await targetRef.update({
      canPaySalaries: enabled,
      updatedAt: FieldValue.serverTimestamp(),
    });

    if (enabled) {
      await dispatchOrgNotification({
        orgId,
        recipientUid: targetUid,
        recipientEmail: (snap.get("email") as string) || "",
        title: "Assigned to Payroll / Salary Disbursement",
        message:
          "You have been assigned permission to review staff bank details and notify staff when monthly salaries are paid.",
        type: "payroll_role_assigned",
        link: "/app/payroll",
        createdBy: uid,
        createdByName: token.name || token.email || "Admin",
      });
    }

    await db.collection(`organizations/${orgId}/auditLogs`).add({
      actorUid: uid,
      action: enabled ? "payroll.officer_assigned" : "payroll.officer_removed",
      targetId: targetUid,
      createdAt: FieldValue.serverTimestamp(),
    });

    return { memberUid: targetUid, canPaySalaries: enabled };
  },

  /** CFO or assigned salary payer marks an individual staff member's monthly salary paid and notifies them. */
  async markSalaryPaid({ uid, token, data }) {
    const db = getAdminDb();
    const orgId = clean(data?.organizationId, 128);
    const targetUid = clean(data?.memberUid, 128);
    const month = clean(data?.month, 20);
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
      throw new ActionError("invalid-argument", "Choose a valid salary month (YYYY-MM).");
    }

    const actor = await member(orgId, uid, token);
    const [orgSnap, actorMemberSnap, targetSnap, bankSnap] = await Promise.all([
      db.doc(`organizations/${orgId}`).get(),
      db.doc(`organizations/${orgId}/members/${uid}`).get(),
      db.doc(`organizations/${orgId}/members/${targetUid}`).get(),
      db.doc(`organizations/${orgId}/bankAccounts/${targetUid}`).get(),
    ]);

    if (!isPayrollAuthorized(actor, actorMemberSnap)) {
      throw new ActionError(
        "permission-denied",
        "Only the Owner, Executive/CFO, or an assigned Payroll Officer can mark salaries paid."
      );
    }

    if (!targetSnap.exists || targetSnap.get("status") === "offboarded") {
      throw new ActionError("not-found", "Staff member not found.");
    }

    const amount = Number(data?.amount ?? 0);
    if (!Number.isFinite(amount) || amount < 0) {
      throw new ActionError("invalid-argument", "Salary amount cannot be negative.");
    }

    const currency =
      cleanOptional(data?.currency, 12) || (orgSnap.get("currency") as string) || "NGN";
    const reference = cleanOptional(data?.reference, 120);
    const note = cleanOptional(data?.note, 500);

    const payerName =
      (actorMemberSnap.exists ? (actorMemberSnap.get("displayName") as string) : "") ||
      token.name ||
      actor.email ||
      "Finance / CFO";
    const memberName =
      (targetSnap.get("displayName") as string) ||
      (targetSnap.get("email") as string) ||
      "Staff";
    const memberEmail = (targetSnap.get("email") as string) || "";

    const bankName = bankSnap.exists ? (bankSnap.get("bankName") as string) || "" : "";
    const accountNumber = bankSnap.exists ? (bankSnap.get("accountNumber") as string) || "" : "";
    const accountName = bankSnap.exists ? (bankSnap.get("accountName") as string) || "" : "";
    const maskedAcc = accountNumber ? maskAccountNumber(accountNumber) : "";

    const paymentId = `${month}_${targetUid}`;
    const paymentRef = db.doc(`organizations/${orgId}/salaryPayments/${paymentId}`);
    await paymentRef.set({
      month,
      memberUid: targetUid,
      memberName,
      memberEmail,
      amount,
      currency,
      reference,
      note,
      bankName,
      accountNumberMasked: maskedAcc,
      accountName,
      paidByUid: uid,
      paidByName: payerName,
      notifiedAt: FieldValue.serverTimestamp(),
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });

    const monthLabel = formatMonthLabel(month);
    const bankPhrase = bankName ? ` to ${bankName}${maskedAcc ? ` (${maskedAcc})` : ""}` : "";
    const refPhrase = reference ? ` Ref: ${reference}.` : "";

    await dispatchOrgNotification({
      orgId,
      recipientUid: targetUid,
      recipientEmail: memberEmail,
      title: `Salary Paid — ${monthLabel}`,
      message: `Your salary for ${monthLabel} has been marked as paid${bankPhrase} by ${payerName}.${refPhrase} Open Payroll & HR to view details.`,
      type: "salary_paid",
      relatedId: paymentId,
      link: `/app/payroll?month=${month}`,
      createdBy: uid,
      createdByName: payerName,
    });

    await db.collection(`organizations/${orgId}/auditLogs`).add({
      actorUid: uid,
      action: "payroll.salary_paid_notified",
      targetId: targetUid,
      reason: `${month}${reference ? ` (${reference})` : ""}`,
      createdAt: FieldValue.serverTimestamp(),
    });

    return { paymentId, month, memberUid: targetUid };
  },

  /** Marks an organisation or targeted notification as read for the calling user. */
  async markNotificationRead({ uid, token, data }) {
    const db = getAdminDb();
    const orgId = clean(data?.organizationId, 128);
    await member(orgId, uid, token);

    if (data?.markAll === true) {
      const snap = await db
        .collection(`organizations/${orgId}/notifications`)
        .orderBy("createdAt", "desc")
        .limit(40)
        .get();
      const batch = db.batch();
      let updated = 0;
      snap.docs.forEach((d: QueryDocumentSnapshot) => {
        const recipientUid = d.get("recipientUid");
        const readBy = Array.isArray(d.get("readBy")) ? (d.get("readBy") as string[]) : [];
        if ((!recipientUid || recipientUid === "__all__" || recipientUid === uid) && !readBy.includes(uid)) {
          batch.update(d.ref, { readBy: FieldValue.arrayUnion(uid) });
          updated++;
        }
      });
      if (updated > 0) await batch.commit();
      return { updated };
    }

    const notificationId = clean(data?.notificationId, 128);
    const ref = db.doc(`organizations/${orgId}/notifications/${notificationId}`);
    const snap = await ref.get();
    if (!snap.exists) throw new ActionError("not-found", "Notification not found.");
    const recipientUid = snap.get("recipientUid");
    if (recipientUid && recipientUid !== "__all__" && recipientUid !== uid) {
      throw new ActionError("permission-denied", "You cannot modify another employee's notification.");
    }
    await ref.update({ readBy: FieldValue.arrayUnion(uid) });
    return { success: true };
  },

  /** Stores or updates a user's browser Web Push subscription under users/{uid}/pushSubscriptions. */
  async savePushSubscription({ uid, data }) {
    const db = getAdminDb();
    const endpoint = clean(data?.endpoint, 1000);
    if (!/^https:\/\//i.test(endpoint)) {
      throw new ActionError("invalid-argument", "Push subscription endpoint must use HTTPS.");
    }
    const p256dh = clean(data?.keys?.p256dh, 400);
    const authKey = clean(data?.keys?.auth, 400);
    const subId = hashSubscriptionEndpoint(endpoint);
    const userAgent = cleanOptional(data?.userAgent, 250);

    await db.doc(`users/${uid}/pushSubscriptions/${subId}`).set(
      {
        uid,
        endpoint,
        keys: { p256dh, auth: authKey },
        userAgent,
        updatedAt: FieldValue.serverTimestamp(),
        createdAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
    return { subscriptionId: subId };
  },

  /** Removes a user's browser Web Push subscription. */
  async removePushSubscription({ uid, data }) {
    const db = getAdminDb();
    const endpoint = clean(data?.endpoint, 1000);
    const subId = hashSubscriptionEndpoint(endpoint);
    await db.doc(`users/${uid}/pushSubscriptions/${subId}`).delete();
    return { removed: true };
  },
};
