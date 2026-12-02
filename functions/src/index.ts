import { initializeApp } from "firebase-admin/app";
import { getFirestore, FieldValue, Timestamp } from "firebase-admin/firestore";
import { getAuth } from "firebase-admin/auth";
import { onCall, HttpsError } from "firebase-functions/v2/https";
import { defineSecret } from "firebase-functions/params";
import { createHash, randomBytes } from "node:crypto";

initializeApp();
const db = getFirestore();
const resendKey = defineSecret("RESEND_API_KEY");

type Role = "owner" | "executive" | "department_head" | "team_lead" | "project_manager" | "hr_admin" | "staff" | "external_collaborator";
const privileged: Role[] = ["owner", "executive", "hr_admin"];
const validRoles: Role[] = ["executive","department_head","team_lead","project_manager","hr_admin","staff","external_collaborator"];

function isSuperAdmin(request: any): boolean {
  return request.auth?.token?.super_admin === true;
}
function requireAuth(request: any): string {
  if (!request.auth?.uid) throw new HttpsError("unauthenticated", "Sign in is required.");
  return request.auth.uid as string;
}
function clean(value: unknown, max = 120): string {
  if (typeof value !== "string") throw new HttpsError("invalid-argument", "A required text field is missing.");
  const result = value.trim();
  if (!result || result.length > max) throw new HttpsError("invalid-argument", "Please provide valid text.");
  return result;
}
async function member(orgId: string, uid: string, request?: any) {
  if (request && isSuperAdmin(request)) {
    return { role: "owner" as Role, status: "active", email: (request.auth?.token?.email as string) || "", departmentId: null, superAdmin: true };
  }
  const [orgSnap, snap] = await Promise.all([
    db.doc(`organizations/${orgId}`).get(),
    db.doc(`organizations/${orgId}/members/${uid}`).get(),
  ]);
  if (!orgSnap.exists || orgSnap.get("status") === "disabled") throw new HttpsError("permission-denied", "This organisation workspace is currently disabled.");
  if (!snap.exists || snap.get("status") !== "active") throw new HttpsError("permission-denied", "You are not an active member of this organisation.");
  return { ...(snap.data() as { role: Role; status: string; email: string; departmentId?: string | null }), superAdmin: false };
}
async function requireRole(orgId: string, uid: string, roles: Role[], request?: any) {
  const m = await member(orgId, uid, request);
  if (!m.superAdmin && !roles.includes(m.role)) throw new HttpsError("permission-denied", "Your role cannot perform this action.");
  return m;
}
function slugify(value: string) { return value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""); }
function hashToken(token: string) { return createHash("sha256").update(token).digest("hex"); }

export const createOrganization = onCall(async (request) => {
  const uid = requireAuth(request);
  const name = clean(request.data?.name, 100);
  const slug = clean(request.data?.slug, 60);
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) throw new HttpsError("invalid-argument", "Workspace address is invalid.");
  const email = request.auth?.token.email;
  if (!email) throw new HttpsError("failed-precondition", "Your account needs an email address.");
  const orgRef = db.collection("organizations").doc();
  const slugRef = db.doc(`organizationSlugs/${slug}`);
  const userRef = db.doc(`users/${uid}`);
  await db.runTransaction(async tx => {
    const existing = await tx.get(slugRef);
    if (existing.exists) throw new HttpsError("already-exists", "That workspace address is already in use.");
    tx.create(orgRef, {
      name, slug, status: "active", industry: typeof request.data?.industry === "string" ? request.data.industry.slice(0,100) : "",
      size: typeof request.data?.size === "string" ? request.data.size : "",
      country: "Nigeria", timezone: "Africa/Lagos", currency: "NGN",
      ownerUid: uid, createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp()
    });
    tx.create(slugRef, { organizationId: orgRef.id, createdAt: FieldValue.serverTimestamp() });
    tx.set(orgRef.collection("members").doc(uid), {
      uid, email, displayName: request.auth?.token.name || email.split("@")[0],
      role: "owner", status: "active", joinedAt: FieldValue.serverTimestamp()
    });
    tx.set(userRef, {
      uid, email, displayName: request.auth?.token.name || email.split("@")[0],
      updatedAt: FieldValue.serverTimestamp()
    }, { merge: true });
    tx.set(userRef.collection("memberships").doc(orgRef.id), {
      organizationId: orgRef.id, organizationName: name, role: "owner", status: "active",
      createdAt: FieldValue.serverTimestamp()
    });
    tx.create(orgRef.collection("auditLogs").doc(), {
      actorUid: uid, action: "organization.created", targetId: orgRef.id,
      createdAt: FieldValue.serverTimestamp()
    });
  });
  return { organizationId: orgRef.id };
});

export const createDepartment = onCall(async (request) => {
  const uid = requireAuth(request);
  const orgId = clean(request.data?.organizationId, 128);
  await requireRole(orgId, uid, ["owner","executive","hr_admin"], request);
  const name = clean(request.data?.name, 80);
  const code = typeof request.data?.code === "string" ? request.data.code.trim().slice(0,12) : "";
  const description = typeof request.data?.description === "string" ? request.data.description.trim().slice(0,500) : "";
  const ref = db.collection(`organizations/${orgId}/departments`).doc();
  await ref.create({ name, code, description, headUid: null, createdBy: uid, createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
  await db.collection(`organizations/${orgId}/auditLogs`).add({ actorUid: uid, action: "department.created", targetId: ref.id, createdAt: FieldValue.serverTimestamp() });
  return { departmentId: ref.id };
});

export const inviteMember = onCall({ secrets: [resendKey] }, async (request) => {
  const uid = requireAuth(request);
  const orgId = clean(request.data?.organizationId, 128);
  const actor = await requireRole(orgId, uid, ["owner","executive","hr_admin"], request);
  const email = clean(request.data?.email, 254).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpsError("invalid-argument", "Enter a valid email address.");
  const role = request.data?.role as Role;
  if (!validRoles.includes(role)) throw new HttpsError("invalid-argument", "The selected role cannot be assigned.");
  if (role === "executive" && !actor.superAdmin && actor.role !== "owner") throw new HttpsError("permission-denied", "Only the Organisation Owner can invite an Executive.");
  const departmentId = typeof request.data?.departmentId === "string" ? request.data.departmentId : null;
  if (departmentId) {
    const d = await db.doc(`organizations/${orgId}/departments/${departmentId}`).get();
    if (!d.exists) throw new HttpsError("not-found", "The selected department does not exist.");
  }
  const token = randomBytes(32).toString("hex");
  const tokenHash = hashToken(token);
  const invitationRef = db.collection("invitations").doc();
  const orgSnap = await db.doc(`organizations/${orgId}`).get();
  if (!orgSnap.exists) throw new HttpsError("not-found", "Organisation not found.");
  const orgName = orgSnap.get("name") as string;
  const appUrl = process.env.ORFICE_APP_URL || "https://orfice.ucomp.online";
  const inviteUrl = `${appUrl}/accept-invitation?token=${token}`;
  await invitationRef.create({
    organizationId: orgId, organizationName: orgName, email, role, departmentId,
    jobTitle: typeof request.data?.jobTitle === "string" ? request.data.jobTitle.slice(0,100) : "",
    tokenHash, status: "pending", invitedBy: uid,
    expiresAt: Timestamp.fromDate(new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)),
    createdAt: FieldValue.serverTimestamp()
  });
  const key = resendKey.value();
  if (!key) {
    await invitationRef.delete();
    throw new HttpsError("failed-precondition", "Invitation email is not configured. Set the RESEND_API_KEY secret before inviting staff.");
  }
  const from = process.env.ORFICE_FROM_EMAIL || "ORFFICE <noreply@orfice.ucomp.online>";
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from, to: [email], subject: `You are invited to ${orgName} on ORFFICE`,
      html: `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto"><h2>Join ${orgName} on ORFFICE</h2><p>You have been invited to join your organisation's workspace as <b>${role.replaceAll("_"," ")}</b>.</p><p><a href="${inviteUrl}" style="background:#4263eb;color:#fff;padding:12px 18px;border-radius:8px;text-decoration:none">Accept invitation</a></p><p>This link expires in 7 days and can only be used once.</p></div>`
    })
  });
  if (!response.ok) {
    await invitationRef.delete();
    throw new HttpsError("internal", "The invitation email could not be sent. Check your email provider configuration.");
  }
  await db.collection(`organizations/${orgId}/auditLogs`).add({ actorUid: uid, action: "member.invited", targetId: invitationRef.id, targetEmail: email, createdAt: FieldValue.serverTimestamp() });
  return { invitationId: invitationRef.id };
});

export const acceptInvitation = onCall(async (request) => {
  const uid = requireAuth(request);
  const token = clean(request.data?.token, 128);
  const email = request.auth?.token.email?.toLowerCase();
  if (!email) throw new HttpsError("failed-precondition", "Your account needs a verified email address.");
  const tokenHash = hashToken(token);
  const matches = await db.collection("invitations").where("tokenHash", "==", tokenHash).limit(1).get();
  if (matches.empty) throw new HttpsError("not-found", "This invitation is invalid or has already been used.");
  const invRef = matches.docs[0].ref;
  let orgId = "";
  await db.runTransaction(async tx => {
    const invSnap = await tx.get(invRef);
    if (!invSnap.exists || invSnap.get("status") !== "pending") throw new HttpsError("failed-precondition", "This invitation is no longer active.");
    const inv = invSnap.data()!;
    if (inv.email !== email) throw new HttpsError("permission-denied", "Sign in using the email address the invitation was sent to.");
    if (!(inv.expiresAt as Timestamp).toDate || (inv.expiresAt as Timestamp).toDate().getTime() < Date.now()) throw new HttpsError("deadline-exceeded", "This invitation has expired.");
    orgId = inv.organizationId;
    const memberRef = db.doc(`organizations/${orgId}/members/${uid}`);
    const userRef = db.doc(`users/${uid}`);
    tx.set(memberRef, {
      uid, email, displayName: request.auth?.token.name || email.split("@")[0],
      role: inv.role, status: "active", departmentId: inv.departmentId || null,
      jobTitle: inv.jobTitle || "", joinedAt: FieldValue.serverTimestamp()
    });
    tx.set(userRef.collection("memberships").doc(orgId), {
      organizationId: orgId, organizationName: inv.organizationName, role: inv.role,
      status: "active", createdAt: FieldValue.serverTimestamp()
    });
    tx.update(invRef, { status: "accepted", acceptedBy: uid, acceptedAt: FieldValue.serverTimestamp(), tokenHash: FieldValue.delete() });
    tx.create(db.collection(`organizations/${orgId}/auditLogs`).doc(), {
      actorUid: uid, action: "member.joined", targetId: uid, createdAt: FieldValue.serverTimestamp()
    });
  });
  return { organizationId: orgId };
});


export const manageMember = onCall(async (request) => {
  const actorUid = requireAuth(request);
  const orgId = clean(request.data?.organizationId, 128);
  const targetUid = clean(request.data?.memberUid, 128);
  const action = clean(request.data?.action, 40);
  const actor = await member(orgId, actorUid, request);
  const targetRef = db.doc(`organizations/${orgId}/members/${targetUid}`);
  const targetSnap = await targetRef.get();
  if (!targetSnap.exists || !["active", "suspended"].includes(targetSnap.get("status"))) throw new HttpsError("not-found", "Organisation member not found.");
  if (action !== "reinstate" && targetSnap.get("status") === "suspended") throw new HttpsError("failed-precondition", "This member is already suspended.");
  if (targetSnap.get("role") === "owner" && !actor.superAdmin) throw new HttpsError("failed-precondition", "The Organisation Owner cannot be modified through workforce administration.");
  if (targetUid === actorUid) throw new HttpsError("failed-precondition", "You cannot change your own workforce access.");
  const updates: Record<string, unknown> = { updatedAt: FieldValue.serverTimestamp() };
  if (action === "change_role") {
    if (!actor.superAdmin && actor.role !== "owner") throw new HttpsError("permission-denied", "Only the Organisation Owner can change member roles.");
    const nextRole = request.data?.role as Role;
    if (!validRoles.includes(nextRole)) throw new HttpsError("invalid-argument", "Invalid role.");
    updates.role = nextRole;
  } else if (action === "suspend" || action === "reinstate") {
    await requireRole(orgId, actorUid, ["owner", "executive", "hr_admin"], request);
    updates.status = action === "suspend" ? "suspended" : "active";
  } else if (action === "assign_department") {
    await requireRole(orgId, actorUid, ["owner", "executive", "hr_admin", "department_head"], request);
    const departmentId = request.data?.departmentId;
    if (departmentId) {
      const d = await db.doc(`organizations/${orgId}/departments/${departmentId}`).get();
      if (!d.exists) throw new HttpsError("not-found", "Department not found.");
      updates.departmentId = departmentId;
    } else updates.departmentId = null;
  } else throw new HttpsError("invalid-argument", "Unsupported workforce action.");
  await targetRef.update(updates);
  const membershipUpdate: Record<string, unknown> = { updatedAt: FieldValue.serverTimestamp() };
  for (const key of ["status", "role", "departmentId"]) if (Object.prototype.hasOwnProperty.call(updates, key)) membershipUpdate[key] = updates[key];
  await db.doc(`users/${targetUid}/memberships/${orgId}`).set(membershipUpdate, { merge: true });
  await db.collection(`organizations/${orgId}/auditLogs`).add({ actorUid, action: `member.${action}`, targetId: targetUid, createdAt: FieldValue.serverTimestamp() });
  return { success: true };
});

export const revokeInvitation = onCall(async (request) => {
  const uid = requireAuth(request);
  const orgId = clean(request.data?.organizationId, 128);
  const invitationId = clean(request.data?.invitationId, 128);
  await requireRole(orgId, uid, ["owner", "executive", "hr_admin"], request);
  const ref = db.doc(`invitations/${invitationId}`);
  const snap = await ref.get();
  if (!snap.exists || snap.get("organizationId") !== orgId || snap.get("status") !== "pending") throw new HttpsError("not-found", "Pending invitation not found.");
  await ref.update({ status: "revoked", tokenHash: FieldValue.delete(), revokedAt: FieldValue.serverTimestamp(), revokedBy: uid });
  await db.collection(`organizations/${orgId}/auditLogs`).add({ actorUid: uid, action: "invitation.revoked", targetId: invitationId, createdAt: FieldValue.serverTimestamp() });
  return { success: true };
});

export const updateMyProfile = onCall(async (request) => {
  const uid = requireAuth(request);
  const displayName = clean(request.data?.displayName, 80);
  const phone = typeof request.data?.phone === "string" ? request.data.phone.trim().slice(0, 30) : "";
  await db.doc(`users/${uid}`).set({ displayName, phone, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  const memberships = await db.collectionGroup("members").where("uid", "==", uid).get();
  const batch = db.batch();
  memberships.docs.filter(d => d.get("status") === "active").forEach(d => batch.update(d.ref, { displayName, updatedAt: FieldValue.serverTimestamp() }));
  await batch.commit();
  try { await getAuth().updateUser(uid, { displayName }); } catch { /* best-effort Auth profile sync */ }
  return { success: true };
});


const allowedProgress = [0, 10, 25, 50, 75, 90, 100];

async function requireTaskAccess(orgId: string, uid: string, taskData: any, request?: any) {
  const m = await member(orgId, uid, request);
  const assigned = Array.isArray(taskData.assigneeUids) && taskData.assigneeUids.includes(uid);
  const manager = m.superAdmin || ["owner", "executive", "department_head", "team_lead", "project_manager"].includes(m.role);
  if (!assigned && !manager) throw new HttpsError("permission-denied", "You are not authorised to access this task.");
  return m;
}

export const createTask = onCall(async (request) => {
  const uid = requireAuth(request);
  const orgId = clean(request.data?.organizationId, 128);
  await requireRole(orgId, uid, ["owner", "executive", "department_head", "team_lead", "project_manager"], request);
  const title = clean(request.data?.title, 160);
  const description = typeof request.data?.description === "string" ? request.data.description.trim().slice(0, 5000) : "";
  let assigneeUids: string[] = Array.isArray(request.data?.assigneeUids)
    ? Array.from(new Set((request.data.assigneeUids as unknown[]).map((x) => clean(x, 128))))
    : [];
  const priority = request.data?.priority;
  if (!["low", "normal", "high", "urgent"].includes(priority)) throw new HttpsError("invalid-argument", "Invalid task priority.");
  const departmentId = typeof request.data?.departmentId === "string" && request.data.departmentId ? request.data.departmentId : null;
  if (departmentId) {
    const department = await db.doc(`organizations/${orgId}/departments/${departmentId}`).get();
    if (!department.exists) throw new HttpsError("not-found", "Department not found.");
    if (!assigneeUids.length) {
      const departmentMembers = await db.collection(`organizations/${orgId}/members`)
        .where("departmentId", "==", departmentId).where("status", "==", "active").limit(31).get();
      assigneeUids = departmentMembers.docs.map(d => d.id);
    }
  }
  if (!assigneeUids.length || assigneeUids.length > 30) throw new HttpsError("invalid-argument", "Assign the task to 1–30 employees, or choose a department with 1–30 active employees.");
  const memberSnaps = await Promise.all(assigneeUids.map((id: string) => db.doc(`organizations/${orgId}/members/${id}`).get()));
  if (memberSnaps.some(s => !s.exists || s.get("status") !== "active")) throw new HttpsError("invalid-argument", "Every assignee must be an active member of this organisation.");
  const dueAt = request.data?.dueAt ? new Date(request.data.dueAt) : null;
  if (dueAt && Number.isNaN(dueAt.getTime())) throw new HttpsError("invalid-argument", "Invalid due date.");
  const ref = db.collection(`organizations/${orgId}/tasks`).doc();
  await ref.create({
    title, description, assigneeUids, departmentId, priority,
    createdBy: uid, progress: 0, status: "open",
    dueAt: dueAt ? Timestamp.fromDate(dueAt) : null,
    createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp()
  });
  await ref.collection("activity").add({
    actorUid: uid, type: "task.created", note: "Task created",
    createdAt: FieldValue.serverTimestamp()
  });
  await db.collection(`organizations/${orgId}/auditLogs`).add({
    actorUid: uid, action: "task.created", targetId: ref.id,
    createdAt: FieldValue.serverTimestamp()
  });
  return { taskId: ref.id };
});

export const updateTaskProgress = onCall(async (request) => {
  const uid = requireAuth(request);
  const orgId = clean(request.data?.organizationId, 128);
  const taskId = clean(request.data?.taskId, 128);
  const progress = request.data?.progress;
  if (!allowedProgress.includes(progress)) throw new HttpsError("invalid-argument", "Choose one of the permitted progress values.");
  const note = clean(request.data?.note, 1500);
  const ref = db.doc(`organizations/${orgId}/tasks/${taskId}`);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError("not-found", "Task not found.");
  const data = snap.data()!;
  const actor = await requireTaskAccess(orgId, uid, data, request);
  if (["completed", "cancelled"].includes(data.status)) throw new HttpsError("failed-precondition", "This task is closed.");
  if (data.status === "in_review") throw new HttpsError("failed-precondition", "This task is awaiting review.");
  const evidence = Array.isArray(request.data?.evidence) ? request.data.evidence.slice(0, 5) : [];
  for (const item of evidence) {
    if (!item || typeof item.url !== "string" || typeof item.publicId !== "string" || typeof item.fileName !== "string") {
      throw new HttpsError("invalid-argument", "Invalid evidence metadata.");
    }
  }
  const nextStatus = progress === 100 ? "in_review" : progress > 0 ? "in_progress" : "open";
  await ref.update({
    progress, status: nextStatus, updatedAt: FieldValue.serverTimestamp(),
    ...(progress === 100 ? { submittedForReviewAt: FieldValue.serverTimestamp(), submittedBy: uid } : {})
  });
  await ref.collection("activity").add({
    actorUid: uid, type: "task.progress_updated", progress, note, evidence,
    createdAt: FieldValue.serverTimestamp()
  });
  await db.collection(`organizations/${orgId}/auditLogs`).add({
    actorUid: uid, action: "task.progress_updated", targetId: taskId, createdAt: FieldValue.serverTimestamp()
  });
  return { status: nextStatus };
});

export const reviewTask = onCall(async (request) => {
  const uid = requireAuth(request);
  const orgId = clean(request.data?.organizationId, 128);
  const taskId = clean(request.data?.taskId, 128);
  const decision = request.data?.decision;
  if (!["approve", "reject"].includes(decision)) throw new HttpsError("invalid-argument", "Choose approve or reject.");
  const note = typeof request.data?.note === "string" ? request.data.note.trim().slice(0, 1500) : "";
  const ref = db.doc(`organizations/${orgId}/tasks/${taskId}`);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError("not-found", "Task not found.");
  const data = snap.data()!;
  const actor = await member(orgId, uid, request);
  const privilegedReviewer = actor.superAdmin || ["owner", "executive", "department_head", "team_lead"].includes(actor.role);
  const departmentReviewer = !actor.superAdmin && (actor.role === "department_head" || actor.role === "team_lead");
  if (!privilegedReviewer || (departmentReviewer && actor.departmentId && data.departmentId !== actor.departmentId)) {
    throw new HttpsError("permission-denied", "You are not authorised to review this task.");
  }
  if (data.status !== "in_review" || data.progress !== 100) throw new HttpsError("failed-precondition", "Only submitted tasks can be reviewed.");
  if (decision === "reject" && !note) throw new HttpsError("invalid-argument", "Add a review note explaining the changes required.");
  const nextStatus = decision === "approve" ? "completed" : "in_progress";
  const nextProgress = decision === "approve" ? 100 : 90;
  await ref.update({
    status: nextStatus, progress: nextProgress,
    reviewedBy: uid, reviewedAt: FieldValue.serverTimestamp(),
    reviewNote: note, updatedAt: FieldValue.serverTimestamp()
  });
  await ref.collection("activity").add({
    actorUid: uid, type: decision === "approve" ? "task.approved" : "task.rejected",
    note: note || "Task approved", createdAt: FieldValue.serverTimestamp()
  });
  await db.collection(`organizations/${orgId}/auditLogs`).add({
    actorUid: uid, action: `task.${decision}d`, targetId: taskId, createdAt: FieldValue.serverTimestamp()
  });
  return { status: nextStatus };
});

export const setSuperAdmin = onCall(async (request) => {
  requireAuth(request);
  if (!isSuperAdmin(request)) {
    throw new HttpsError("permission-denied", "Only a Super Admin can manage platform admin access.");
  }
  const email = clean(request.data?.email, 254).toLowerCase();
  const enabled = request.data?.enabled !== false;
  const user = await getAuth().getUserByEmail(email);
  const existing = user.customClaims || {};
  const nextClaims: Record<string, unknown> = { ...existing };
  if (enabled) nextClaims.super_admin = true;
  else delete nextClaims.super_admin;
  await getAuth().setCustomUserClaims(user.uid, nextClaims);
  await db.doc(`users/${user.uid}`).set(
    { platformRole: enabled ? "super_admin" : FieldValue.delete(), updatedAt: FieldValue.serverTimestamp() },
    { merge: true }
  );
  return { uid: user.uid, email: user.email || email, superAdmin: enabled };
});

export const setOrganizationStatus = onCall(async (request) => {
  const uid = requireAuth(request);
  if (!isSuperAdmin(request)) throw new HttpsError("permission-denied", "Only a Super Admin can change tenant status.");
  const orgId = clean(request.data?.organizationId, 128);
  const status = request.data?.status;
  if (status !== "active" && status !== "disabled") throw new HttpsError("invalid-argument", "Status must be active or disabled.");
  const reason = typeof request.data?.reason === "string" ? request.data.reason.trim().slice(0, 300) : "";
  const orgRef = db.doc(`organizations/${orgId}`);
  const orgSnap = await orgRef.get();
  if (!orgSnap.exists) throw new HttpsError("not-found", "Organisation not found.");
  await orgRef.update({
    status,
    disabledReason: status === "disabled" ? reason : FieldValue.delete(),
    disabledAt: status === "disabled" ? FieldValue.serverTimestamp() : FieldValue.delete(),
    disabledBy: status === "disabled" ? uid : FieldValue.delete(),
    updatedAt: FieldValue.serverTimestamp()
  });
  await db.collection(`organizations/${orgId}/auditLogs`).add({
    actorUid: uid, action: status === "disabled" ? "organization.disabled" : "organization.enabled", targetId: orgId, reason, createdAt: FieldValue.serverTimestamp()
  });
  return { organizationId: orgId, status };
});
