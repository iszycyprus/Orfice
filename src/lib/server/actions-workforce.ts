import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { getAdminAuth, getAdminDb } from "./firebase-admin";
import { ActionError, clean, cleanOptional, member, requireRole, verifyMediaUrl, type ActionContext } from "./action-utils";

export const workforceActionHandlers: Record<string, (ctx: ActionContext) => Promise<unknown>> = {
  async createBranch({ uid, token, data }) {
    const db = getAdminDb();
    const orgId = clean(data?.organizationId, 128);
    await requireRole(orgId, uid, ["owner", "executive", "hr_admin"], token);
    const name = clean(data?.name, 80);
    const location = clean(data?.location, 120);
    const address = cleanOptional(data?.address, 250);
    const isHeadquarters = Boolean(data?.isHeadquarters);
    const ref = db.collection(`organizations/${orgId}/branches`).doc();
    await ref.create({
      name,
      location,
      address,
      isHeadquarters,
      createdBy: uid,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
    await db.collection(`organizations/${orgId}/auditLogs`).add({
      actorUid: uid,
      action: "branch.created",
      targetId: ref.id,
      createdAt: FieldValue.serverTimestamp(),
    });
    return { branchId: ref.id };
  },

  async updateMemberEmployment({ uid, token, data }) {
    const db = getAdminDb();
    const orgId = clean(data?.organizationId, 128);
    const targetUid = clean(data?.memberUid, 128);
    await requireRole(orgId, uid, ["owner", "executive", "hr_admin"], token);

    const targetRef = db.doc(`organizations/${orgId}/members/${targetUid}`);
    const snap = await targetRef.get();
    if (!snap.exists) throw new ActionError("not-found", "Organisation member not found.");

    const branchId = typeof data?.branchId === "string" && data.branchId ? data.branchId : null;
    if (branchId) {
      const b = await db.doc(`organizations/${orgId}/branches/${branchId}`).get();
      if (!b.exists) throw new ActionError("not-found", "Branch not found.");
    }
    const managerUid = typeof data?.managerUid === "string" && data.managerUid ? data.managerUid : null;
    if (managerUid) {
      if (managerUid === targetUid) throw new ActionError("invalid-argument", "An employee cannot report to themselves.");
      const mgr = await db.doc(`organizations/${orgId}/members/${managerUid}`).get();
      if (!mgr.exists) throw new ActionError("not-found", "Supervisor not found.");
    }
    const employmentType = cleanOptional(data?.employmentType, 40) || "full_time";
    const jobTitle = cleanOptional(data?.jobTitle, 100);
    const note = cleanOptional(data?.note, 400);

    await targetRef.update({
      branchId,
      managerUid,
      employmentType,
      jobTitle,
      updatedAt: FieldValue.serverTimestamp(),
    });
    await targetRef.collection("history").add({
      type: "employment.updated",
      actorUid: uid,
      branchId,
      managerUid,
      employmentType,
      jobTitle,
      note: note || "Employment details updated",
      createdAt: FieldValue.serverTimestamp(),
    });
    await db.collection(`organizations/${orgId}/auditLogs`).add({
      actorUid: uid,
      action: "member.employment_updated",
      targetId: targetUid,
      createdAt: FieldValue.serverTimestamp(),
    });
    return { success: true };
  },

  async offboardMember({ uid: actorUid, token, data }) {
    const db = getAdminDb();
    const orgId = clean(data?.organizationId, 128);
    const targetUid = clean(data?.memberUid, 128);
    const actor = await requireRole(orgId, actorUid, ["owner", "executive", "hr_admin"], token);
    if (targetUid === actorUid) {
      throw new ActionError("failed-precondition", "You cannot offboard your own account.");
    }
    const targetRef = db.doc(`organizations/${orgId}/members/${targetUid}`);
    const snap = await targetRef.get();
    if (!snap.exists) throw new ActionError("not-found", "Member not found.");
    if (snap.get("role") === "owner" && !actor.superAdmin) {
      throw new ActionError("failed-precondition", "The Organisation Owner cannot be offboarded.");
    }
    const exitReason = clean(data?.exitReason, 300);
    const exitDate = data?.exitDate ? new Date(data.exitDate) : new Date();
    if (Number.isNaN(exitDate.getTime())) throw new ActionError("invalid-argument", "Invalid exit date.");

    await targetRef.update({
      status: "offboarded",
      exitReason,
      offboardedAt: Timestamp.fromDate(exitDate),
      offboardedBy: actorUid,
      updatedAt: FieldValue.serverTimestamp(),
    });
    await db.doc(`users/${targetUid}/memberships/${orgId}`).set(
      { status: "offboarded", updatedAt: FieldValue.serverTimestamp() },
      { merge: true }
    );
    await targetRef.collection("history").add({
      type: "member.offboarded",
      actorUid,
      note: exitReason,
      createdAt: FieldValue.serverTimestamp(),
    });
    await db.collection(`organizations/${orgId}/auditLogs`).add({
      actorUid,
      action: "member.offboarded",
      targetId: targetUid,
      reason: exitReason,
      createdAt: FieldValue.serverTimestamp(),
    });
    return { success: true };
  },

  async addMemberDocument({ uid, token, data }) {
    const db = getAdminDb();
    const orgId = clean(data?.organizationId, 128);
    const targetUid = clean(data?.memberUid, 128);
    const actor = await member(orgId, uid, token);
    if (uid !== targetUid && !actor.superAdmin && !["owner", "executive", "hr_admin"].includes(actor.role)) {
      throw new ActionError("permission-denied", "You cannot add documents to another employee.");
    }
    const targetRef = db.doc(`organizations/${orgId}/members/${targetUid}`);
    const snap = await targetRef.get();
    if (!snap.exists) throw new ActionError("not-found", "Member not found.");

    const title = clean(data?.title, 120);
    const category = cleanOptional(data?.category, 60) || "general";
    const publicId = cleanOptional(data?.publicId, 240);
    const url = verifyMediaUrl(clean(data?.url, 1000), publicId || undefined);
    const docRef = targetRef.collection("documents").doc();
    await docRef.create({
      title,
      category,
      url,
      publicId,
      uploadedBy: uid,
      createdAt: FieldValue.serverTimestamp(),
    });
    await db.collection(`organizations/${orgId}/auditLogs`).add({
      actorUid: uid,
      action: "member.document_added",
      targetId: targetUid,
      createdAt: FieldValue.serverTimestamp(),
    });
    return { documentId: docRef.id };
  },

  async updateMemberPhoto({ uid, token, data }) {
    const db = getAdminDb();
    const auth = getAdminAuth();
    const orgId = clean(data?.organizationId, 128);
    const targetUid = clean(data?.memberUid, 128);
    const actor = await member(orgId, uid, token);
    if (uid !== targetUid && !actor.superAdmin && !["owner", "executive", "hr_admin"].includes(actor.role)) {
      throw new ActionError("permission-denied", "You cannot update another employee's profile picture.");
    }
    const targetRef = db.doc(`organizations/${orgId}/members/${targetUid}`);
    if (!(await targetRef.get()).exists) throw new ActionError("not-found", "Member not found.");

    const photoPublicId = cleanOptional(data?.photoPublicId, 240);
    const photoURL = verifyMediaUrl(clean(data?.photoURL, 1000), photoPublicId || undefined);

    await targetRef.update({ photoURL, updatedAt: FieldValue.serverTimestamp() });
    await db.doc(`users/${targetUid}`).set({ photoURL, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    try {
      await auth.updateUser(targetUid, { photoURL });
    } catch {
      /* best-effort Auth profile sync */
    }
    await db.collection(`organizations/${orgId}/auditLogs`).add({
      actorUid: uid,
      action: "member.photo_updated",
      targetId: targetUid,
      createdAt: FieldValue.serverTimestamp(),
    });
    return { photoURL };
  },
};
