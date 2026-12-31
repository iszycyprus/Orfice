import { FieldValue, type DocumentSnapshot } from "firebase-admin/firestore";
import { getAdminDb } from "./firebase-admin";
import { ActionError, clean, member, requireRole, type ActionContext } from "./action-utils";

export const taskActionHandlers: Record<string, (ctx: ActionContext) => Promise<unknown>> = {
  async reassignTask({ uid, token, data }) {
    const db = getAdminDb();
    const orgId = clean(data?.organizationId, 128);
    const taskId = clean(data?.taskId, 128);
    await requireRole(orgId, uid, ["owner", "executive", "department_head", "team_lead", "project_manager"], token);

    const assigneeUids = Array.isArray(data?.assigneeUids)
      ? Array.from(new Set((data.assigneeUids as unknown[]).map((x) => clean(x, 128))))
      : [];
    if (!assigneeUids.length || assigneeUids.length > 30) {
      throw new ActionError("invalid-argument", "Select between 1 and 30 active assignees.");
    }
    const snaps = await Promise.all(
      assigneeUids.map((id: string) => db.doc(`organizations/${orgId}/members/${id}`).get())
    );
    if (snaps.some((s: DocumentSnapshot) => !s.exists || s.get("status") !== "active")) {
      throw new ActionError("invalid-argument", "Every assignee must be an active member.");
    }
    const ref = db.doc(`organizations/${orgId}/tasks/${taskId}`);
    const taskSnap = await ref.get();
    if (!taskSnap.exists) throw new ActionError("not-found", "Task not found.");

    await ref.update({
      assigneeUids,
      updatedAt: FieldValue.serverTimestamp(),
    });
    await ref.collection("activity").add({
      actorUid: uid,
      type: "task.reassigned",
      note: `Reassigned to ${assigneeUids.length} member(s)`,
      createdAt: FieldValue.serverTimestamp(),
    });
    await db.collection(`organizations/${orgId}/auditLogs`).add({
      actorUid: uid,
      action: "task.reassigned",
      targetId: taskId,
      createdAt: FieldValue.serverTimestamp(),
    });
    return { success: true };
  },

  async addTaskComment({ uid, token, data }) {
    const db = getAdminDb();
    const orgId = clean(data?.organizationId, 128);
    const taskId = clean(data?.taskId, 128);
    const body = clean(data?.body, 2000);
    const ref = db.doc(`organizations/${orgId}/tasks/${taskId}`);
    const snap = await ref.get();
    if (!snap.exists) throw new ActionError("not-found", "Task not found.");
    const taskData = snap.data()!;
    const actor = await member(orgId, uid, token);
    const assigned = Array.isArray(taskData.assigneeUids) && taskData.assigneeUids.includes(uid);
    const manager =
      actor.superAdmin || ["owner", "executive", "department_head", "team_lead", "project_manager"].includes(actor.role);
    if (!assigned && !manager) {
      throw new ActionError("permission-denied", "You cannot comment on this task.");
    }

    const commentRef = ref.collection("comments").doc();
    await commentRef.create({
      authorUid: uid,
      authorEmail: actor.email || token.email || "",
      authorName: token.name || actor.email || "Member",
      body,
      createdAt: FieldValue.serverTimestamp(),
    });
    await ref.collection("activity").add({
      actorUid: uid,
      type: "task.commented",
      note: body.slice(0, 140),
      createdAt: FieldValue.serverTimestamp(),
    });
    return { commentId: commentRef.id };
  },

  async updateTaskPoints({ uid, token, data }) {
    const db = getAdminDb();
    const orgId = clean(data?.organizationId, 128);
    const taskId = clean(data?.taskId, 128);
    await requireRole(orgId, uid, ["owner", "executive", "department_head", "team_lead", "project_manager"], token);

    const rawPoints = Number(data?.points);
    if (!Number.isFinite(rawPoints) || rawPoints < 0 || rawPoints > 1000) {
      throw new ActionError("invalid-argument", "Task points must be a number between 0 and 1000.");
    }
    const points = Math.round(rawPoints);

    const ref = db.doc(`organizations/${orgId}/tasks/${taskId}`);
    const snap = await ref.get();
    if (!snap.exists) throw new ActionError("not-found", "Task not found.");

    await ref.update({
      points,
      updatedAt: FieldValue.serverTimestamp(),
    });
    await ref.collection("activity").add({
      actorUid: uid,
      type: "task.points_updated",
      note: `Task points set to ${points} pts`,
      createdAt: FieldValue.serverTimestamp(),
    });
    await db.collection(`organizations/${orgId}/auditLogs`).add({
      actorUid: uid,
      action: "task.points_updated",
      targetId: taskId,
      reason: `${points} pts`,
      createdAt: FieldValue.serverTimestamp(),
    });
    return { taskId, points };
  },
};
