import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { getAdminDb } from "./firebase-admin";
import { ActionError, clean, cleanOptional, member, requireRole, type ActionContext } from "./action-utils";

const projectStatuses = ["planning", "active", "on_hold", "completed", "cancelled"];
const projectHealths = ["on_track", "at_risk", "off_track"];
const milestoneStatuses = ["open", "in_progress", "completed"];
const riskSeverities = ["low", "medium", "high", "critical"];

export const projectActionHandlers: Record<string, (ctx: ActionContext) => Promise<unknown>> = {
  async createProject({ uid, token, data }) {
    const db = getAdminDb();
    const orgId = clean(data?.organizationId, 128);
    await requireRole(orgId, uid, ["owner", "executive", "department_head", "project_manager"], token);

    const name = clean(data?.name, 140);
    const description = cleanOptional(data?.description, 4000);
    const managerUid = cleanOptional(data?.managerUid, 128) || uid;
    const departmentId = typeof data?.departmentId === "string" && data.departmentId ? data.departmentId : null;
    const status = projectStatuses.includes(data?.status) ? data.status : "planning";
    const health = projectHealths.includes(data?.health) ? data.health : "on_track";
    const budget = typeof data?.budget === "number" && Number.isFinite(data.budget) && data.budget >= 0 ? data.budget : 0;
    const memberUids = Array.isArray(data?.memberUids)
      ? Array.from(new Set((data.memberUids as unknown[]).map((x) => clean(x, 128))))
      : [];
    const startDate = data?.startDate ? new Date(data.startDate) : null;
    const targetDate = data?.targetDate ? new Date(data.targetDate) : null;
    if ((startDate && Number.isNaN(startDate.getTime())) || (targetDate && Number.isNaN(targetDate.getTime()))) {
      throw new ActionError("invalid-argument", "Invalid project date.");
    }

    const ref = db.collection(`organizations/${orgId}/projects`).doc();
    await ref.create({
      name,
      description,
      managerUid,
      departmentId,
      memberUids,
      status,
      health,
      budget,
      spent: 0,
      startDate: startDate ? Timestamp.fromDate(startDate) : null,
      targetDate: targetDate ? Timestamp.fromDate(targetDate) : null,
      createdBy: uid,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
    await db.collection(`organizations/${orgId}/auditLogs`).add({
      actorUid: uid,
      action: "project.created",
      targetId: ref.id,
      createdAt: FieldValue.serverTimestamp(),
    });
    return { projectId: ref.id };
  },

  async updateProject({ uid, token, data }) {
    const db = getAdminDb();
    const orgId = clean(data?.organizationId, 128);
    const projectId = clean(data?.projectId, 128);
    await requireRole(orgId, uid, ["owner", "executive", "department_head", "project_manager"], token);

    const ref = db.doc(`organizations/${orgId}/projects/${projectId}`);
    const snap = await ref.get();
    if (!snap.exists) throw new ActionError("not-found", "Project not found.");

    const updates: Record<string, unknown> = { updatedAt: FieldValue.serverTimestamp() };
    if (typeof data?.name === "string" && data.name.trim()) updates.name = clean(data.name, 140);
    if (typeof data?.description === "string") updates.description = cleanOptional(data.description, 4000);
    if (projectStatuses.includes(data?.status)) updates.status = data.status;
    if (projectHealths.includes(data?.health)) updates.health = data.health;
    if (typeof data?.managerUid === "string" && data.managerUid) updates.managerUid = data.managerUid;
    if (Array.isArray(data?.memberUids)) {
      updates.memberUids = Array.from(new Set((data.memberUids as unknown[]).map((x) => clean(x, 128))));
    }
    if (typeof data?.budget === "number" && Number.isFinite(data.budget) && data.budget >= 0) updates.budget = data.budget;
    if (typeof data?.spent === "number" && Number.isFinite(data.spent) && data.spent >= 0) updates.spent = data.spent;

    await ref.update(updates);
    await db.collection(`organizations/${orgId}/auditLogs`).add({
      actorUid: uid,
      action: "project.updated",
      targetId: projectId,
      createdAt: FieldValue.serverTimestamp(),
    });
    return { success: true };
  },

  async createMilestone({ uid, token, data }) {
    const db = getAdminDb();
    const orgId = clean(data?.organizationId, 128);
    const projectId = clean(data?.projectId, 128);
    await requireRole(orgId, uid, ["owner", "executive", "department_head", "project_manager"], token);

    const projRef = db.doc(`organizations/${orgId}/projects/${projectId}`);
    if (!(await projRef.get()).exists) throw new ActionError("not-found", "Project not found.");
    const title = clean(data?.title, 140);
    const description = cleanOptional(data?.description, 1000);
    const dueAt = data?.dueAt ? new Date(data.dueAt) : null;
    if (dueAt && Number.isNaN(dueAt.getTime())) throw new ActionError("invalid-argument", "Invalid milestone date.");

    const ref = projRef.collection("milestones").doc();
    await ref.create({
      title,
      description,
      status: "open",
      dueAt: dueAt ? Timestamp.fromDate(dueAt) : null,
      createdBy: uid,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
    return { milestoneId: ref.id };
  },

  async updateMilestone({ uid, token, data }) {
    const db = getAdminDb();
    const orgId = clean(data?.organizationId, 128);
    const projectId = clean(data?.projectId, 128);
    const milestoneId = clean(data?.milestoneId, 128);
    await requireRole(orgId, uid, ["owner", "executive", "department_head", "team_lead", "project_manager"], token);

    const status = data?.status;
    if (!milestoneStatuses.includes(status)) throw new ActionError("invalid-argument", "Invalid milestone status.");
    const ref = db.doc(`organizations/${orgId}/projects/${projectId}/milestones/${milestoneId}`);
    if (!(await ref.get()).exists) throw new ActionError("not-found", "Milestone not found.");
    await ref.update({ status, updatedAt: FieldValue.serverTimestamp() });
    return { success: true };
  },

  async addProjectRisk({ uid, token, data }) {
    const db = getAdminDb();
    const orgId = clean(data?.organizationId, 128);
    const projectId = clean(data?.projectId, 128);
    await requireRole(orgId, uid, ["owner", "executive", "department_head", "project_manager", "team_lead"], token);

    const projRef = db.doc(`organizations/${orgId}/projects/${projectId}`);
    if (!(await projRef.get()).exists) throw new ActionError("not-found", "Project not found.");
    const title = clean(data?.title, 160);
    const severity = riskSeverities.includes(data?.severity) ? data.severity : "medium";
    const mitigation = cleanOptional(data?.mitigation, 1000);
    const ref = projRef.collection("risks").doc();
    await ref.create({
      title,
      severity,
      mitigation,
      status: "open",
      createdBy: uid,
      createdAt: FieldValue.serverTimestamp(),
    });
    return { riskId: ref.id };
  },

  async addProjectComment({ uid, token, data }) {
    const db = getAdminDb();
    const orgId = clean(data?.organizationId, 128);
    const projectId = clean(data?.projectId, 128);
    const actor = await member(orgId, uid, token);
    const projRef = db.doc(`organizations/${orgId}/projects/${projectId}`);
    if (!(await projRef.get()).exists) throw new ActionError("not-found", "Project not found.");
    const body = clean(data?.body, 2000);
    const ref = projRef.collection("comments").doc();
    await ref.create({
      authorUid: uid,
      authorName: token.name || actor.email || "Member",
      body,
      createdAt: FieldValue.serverTimestamp(),
    });
    return { commentId: ref.id };
  },
};
