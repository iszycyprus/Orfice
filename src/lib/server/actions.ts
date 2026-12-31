import { createHash, randomBytes } from "node:crypto";
import type { DecodedIdToken, UserRecord } from "firebase-admin/auth";
import {
  FieldValue,
  Timestamp,
  type DocumentSnapshot,
  type QueryDocumentSnapshot,
  type Transaction,
} from "firebase-admin/firestore";
import { getAdminAuth, getAdminDb } from "./firebase-admin";
import { ActionError, cleanOptional, verifyMediaUrl, type ActionContext, type Role } from "./action-utils";
import { workforceActionHandlers } from "./actions-workforce";
import { taskActionHandlers } from "./actions-tasks";
import { projectActionHandlers } from "./actions-projects";
import { operationsActionHandlers } from "./actions-operations";
import { moduleActionHandlers } from "./actions-modules";
import { payrollActionHandlers } from "./actions-payroll";
import { suggestionActionHandlers } from "./actions-suggestions";
import { billingActionHandlers } from "./actions-billing";
import { getPaymentGatewayConfig, maskGatewaySecret } from "./billing";
import { getPlanSpec, TRIAL_DAYS } from "../plans";

export { ActionError, type ActionContext, type Role };

const validRoles: Role[] = [
  "executive",
  "department_head",
  "team_lead",
  "project_manager",
  "hr_admin",
  "staff",
  "external_collaborator",
];
const allowedProgress = [0, 10, 25, 50, 75, 90, 100];

function isSuperAdmin(token: DecodedIdToken): boolean {
  return token.super_admin === true;
}

function clean(value: unknown, max = 120): string {
  if (typeof value !== "string") throw new ActionError("invalid-argument", "A required text field is missing.");
  const result = value.trim();
  if (!result || result.length > max) throw new ActionError("invalid-argument", "Please provide valid text.");
  return result;
}

function hashToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

function requireSuperAdmin(token: DecodedIdToken) {
  if (!isSuperAdmin(token)) {
    throw new ActionError("permission-denied", "Only a Super Admin can perform this platform action.");
  }
}

async function member(orgId: string, uid: string, token: DecodedIdToken) {
  if (isSuperAdmin(token)) {
    return {
      role: "owner" as Role,
      status: "active",
      email: token.email || "",
      departmentId: null as string | null,
      superAdmin: true,
    };
  }
  const db = getAdminDb();
  const [orgSnap, snap] = await Promise.all([
    db.doc(`organizations/${orgId}`).get(),
    db.doc(`organizations/${orgId}/members/${uid}`).get(),
  ]);
  if (!orgSnap.exists || orgSnap.get("status") === "disabled") {
    throw new ActionError("permission-denied", "This organisation workspace is currently disabled.");
  }
  if (!snap.exists || snap.get("status") !== "active") {
    throw new ActionError("permission-denied", "You are not an active member of this organisation.");
  }
  return {
    ...(snap.data() as { role: Role; status: string; email: string; departmentId?: string | null }),
    superAdmin: false,
  };
}

async function requireRole(orgId: string, uid: string, roles: Role[], token: DecodedIdToken) {
  const m = await member(orgId, uid, token);
  if (!m.superAdmin && !roles.includes(m.role)) {
    throw new ActionError("permission-denied", "Your role cannot perform this action.");
  }
  return m;
}

async function requireTaskAccess(orgId: string, uid: string, taskData: any, token: DecodedIdToken) {
  const m = await member(orgId, uid, token);
  const assigned = Array.isArray(taskData.assigneeUids) && taskData.assigneeUids.includes(uid);
  const manager =
    m.superAdmin || ["owner", "executive", "department_head", "team_lead", "project_manager"].includes(m.role);
  if (!assigned && !manager) {
    throw new ActionError("permission-denied", "You are not authorised to access this task.");
  }
  return m;
}

async function assertNotActiveMember(orgId: string, email: string) {
  const existing = await getAdminDb()
    .collection(`organizations/${orgId}/members`)
    .where("email", "==", email)
    .where("status", "==", "active")
    .limit(1)
    .get();
  if (!existing.empty) {
    throw new ActionError("already-exists", `${email} is already an active member of this organisation.`);
  }
}

async function assertSeatAvailable(orgId: string, includePending = false) {
  const db = getAdminDb();
  const [orgSnap, activeCountSnap, pendingCountSnap] = await Promise.all([
    db.doc(`organizations/${orgId}`).get(),
    db.collection(`organizations/${orgId}/members`).where("status", "==", "active").count().get(),
    includePending
      ? db.collection("invitations").where("organizationId", "==", orgId).where("status", "==", "pending").count().get()
      : Promise.resolve(null),
  ]);
  if (!orgSnap.exists) throw new ActionError("not-found", "Organisation not found.");
  const plan = (orgSnap.get("plan") as string) || "starter";
  const seatLimit = Number(orgSnap.get("seatLimit")) || getPlanSpec(plan).seatLimit;
  const activeCount = activeCountSnap.data().count;
  const pendingCount = pendingCountSnap ? pendingCountSnap.data().count : 0;
  if (activeCount + pendingCount >= seatLimit) {
    throw new ActionError(
      "failed-precondition",
      `Seat limit reached (${activeCount} active${pendingCount ? ` + ${pendingCount} pending` : ""} of ${seatLimit} seats). Upgrade your plan in Billing to add more staff.`
    );
  }
}

export const actionHandlers: Record<string, (ctx: ActionContext) => Promise<unknown>> = {
  async createOrganization({ uid, token, data }) {
    const db = getAdminDb();
    const auth = getAdminAuth();
    const name = clean(data?.name, 100);
    const slug = clean(data?.slug, 60);
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
      throw new ActionError("invalid-argument", "Workspace address is invalid.");
    }
    const callerEmail = token.email;
    if (!callerEmail) throw new ActionError("failed-precondition", "Your account needs an email address.");

    const requestedOwnerEmail =
      typeof data?.ownerEmail === "string" ? data.ownerEmail.trim().toLowerCase() : "";
    let ownerUid = uid;
    let ownerEmail = callerEmail;
    let ownerDisplayName = token.name || callerEmail.split("@")[0];
    let setupLink = "";

    if (requestedOwnerEmail && requestedOwnerEmail !== callerEmail.toLowerCase()) {
      requireSuperAdmin(token);
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(requestedOwnerEmail)) {
        throw new ActionError("invalid-argument", "Enter a valid owner email address.");
      }
      try {
        const existingUser = await auth.getUserByEmail(requestedOwnerEmail);
        ownerUid = existingUser.uid;
        ownerEmail = existingUser.email || requestedOwnerEmail;
        ownerDisplayName = existingUser.displayName || requestedOwnerEmail.split("@")[0];
      } catch (err: any) {
        if (err?.code !== "auth/user-not-found") throw err;
        const created = await auth.createUser({
          email: requestedOwnerEmail,
          displayName: requestedOwnerEmail.split("@")[0],
        });
        ownerUid = created.uid;
        ownerEmail = created.email || requestedOwnerEmail;
        ownerDisplayName = created.displayName || requestedOwnerEmail.split("@")[0];
        try {
          setupLink = await auth.generatePasswordResetLink(ownerEmail);
        } catch {
          /* Best-effort setup link */
        }
      }
    }

    const orgRef = db.collection("organizations").doc();
    const slugRef = db.doc(`organizationSlugs/${slug}`);
    const userRef = db.doc(`users/${ownerUid}`);
    await db.runTransaction(async (tx: Transaction) => {
      const existing = await tx.get(slugRef);
      if (existing.exists) throw new ActionError("already-exists", "That workspace address is already in use.");
      tx.create(orgRef, {
        name,
        slug,
        status: "active",
        industry: typeof data?.industry === "string" ? data.industry.slice(0, 100) : "",
        size: typeof data?.size === "string" ? data.size : "",
        country: "Nigeria",
        timezone: "Africa/Lagos",
        currency: "NGN",
        plan: "starter",
        seatLimit: getPlanSpec("starter").seatLimit,
        billingStatus: "trial",
        trialEndsAt: Timestamp.fromDate(new Date(Date.now() + TRIAL_DAYS * 24 * 60 * 60 * 1000)),
        ownerUid,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });
      tx.create(slugRef, { organizationId: orgRef.id, createdAt: FieldValue.serverTimestamp() });
      tx.set(orgRef.collection("members").doc(ownerUid), {
        uid: ownerUid,
        email: ownerEmail,
        displayName: ownerDisplayName,
        role: "owner",
        status: "active",
        joinedAt: FieldValue.serverTimestamp(),
      });
      tx.set(
        userRef,
        {
          uid: ownerUid,
          email: ownerEmail,
          displayName: ownerDisplayName,
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
      tx.set(userRef.collection("memberships").doc(orgRef.id), {
        organizationId: orgRef.id,
        organizationName: name,
        role: "owner",
        status: "active",
        createdAt: FieldValue.serverTimestamp(),
      });
      tx.create(orgRef.collection("auditLogs").doc(), {
        actorUid: uid,
        action: "organization.created",
        targetId: orgRef.id,
        createdAt: FieldValue.serverTimestamp(),
      });
    });
    return { organizationId: orgRef.id, ownerEmail, ...(setupLink ? { setupLink } : {}) };
  },

  async createDepartment({ uid, token, data }) {
    const db = getAdminDb();
    const orgId = clean(data?.organizationId, 128);
    await requireRole(orgId, uid, ["owner", "executive", "hr_admin"], token);
    const name = clean(data?.name, 80);
    const code = typeof data?.code === "string" ? data.code.trim().slice(0, 12) : "";
    const description = typeof data?.description === "string" ? data.description.trim().slice(0, 500) : "";
    const ref = db.collection(`organizations/${orgId}/departments`).doc();
    await ref.create({
      name,
      code,
      description,
      headUid: null,
      createdBy: uid,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
    await db.collection(`organizations/${orgId}/auditLogs`).add({
      actorUid: uid,
      action: "department.created",
      targetId: ref.id,
      createdAt: FieldValue.serverTimestamp(),
    });
    return { departmentId: ref.id };
  },

  async inviteMember({ uid, token, data, origin }) {
    const db = getAdminDb();
    const orgId = clean(data?.organizationId, 128);
    const actor = await requireRole(orgId, uid, ["owner", "executive", "hr_admin"], token);
    const email = clean(data?.email, 254).toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new ActionError("invalid-argument", "Enter a valid email address.");
    }
    await assertNotActiveMember(orgId, email);
    await assertSeatAvailable(orgId, true);
    const role = data?.role as Role;
    if (!validRoles.includes(role)) {
      throw new ActionError("invalid-argument", "The selected role cannot be assigned.");
    }
    if (role === "executive" && !actor.superAdmin && actor.role !== "owner") {
      throw new ActionError("permission-denied", "Only the Organisation Owner can invite an Executive.");
    }
    const departmentId = typeof data?.departmentId === "string" && data.departmentId ? data.departmentId : null;
    if (departmentId) {
      const d = await db.doc(`organizations/${orgId}/departments/${departmentId}`).get();
      if (!d.exists) throw new ActionError("not-found", "The selected department does not exist.");
    }
    const inviteToken = randomBytes(32).toString("hex");
    const tokenHash = hashToken(inviteToken);
    const invitationRef = db.collection("invitations").doc();
    const orgSnap = await db.doc(`organizations/${orgId}`).get();
    if (!orgSnap.exists) throw new ActionError("not-found", "Organisation not found.");
    const orgName = orgSnap.get("name") as string;
    const appUrl = origin || process.env.ORFICE_APP_URL || "https://orfice.ucomp.online";
    const inviteUrl = `${appUrl}/accept-invitation?token=${inviteToken}`;
    await invitationRef.create({
      organizationId: orgId,
      organizationName: orgName,
      email,
      role,
      departmentId,
      jobTitle: typeof data?.jobTitle === "string" ? data.jobTitle.slice(0, 100) : "",
      tokenHash,
      status: "pending",
      invitedBy: uid,
      expiresAt: Timestamp.fromDate(new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)),
      createdAt: FieldValue.serverTimestamp(),
    });

    let emailSent = false;
    const key = process.env.RESEND_API_KEY?.trim();
    if (key) {
      const from = process.env.ORFICE_FROM_EMAIL || "ORFFICE <noreply@orfice.ucomp.online>";
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          from,
          to: [email],
          subject: `You are invited to ${orgName} on ORFFICE`,
          html: `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto"><h2>Join ${orgName} on ORFFICE</h2><p>You have been invited to join your organisation's workspace as <b>${role.replaceAll("_", " ")}</b>.</p><p><a href="${inviteUrl}" style="background:#4263eb;color:#fff;padding:12px 18px;border-radius:8px;text-decoration:none">Accept invitation</a></p><p>This link expires in 7 days and can only be used once.</p></div>`,
        }),
      });
      emailSent = response.ok;
    }

    await db.collection(`organizations/${orgId}/auditLogs`).add({
      actorUid: uid,
      action: "member.invited",
      targetId: invitationRef.id,
      targetEmail: email,
      createdAt: FieldValue.serverTimestamp(),
    });
    return { invitationId: invitationRef.id, inviteUrl, emailSent };
  },

  async listOrganizationInvitations({ uid, token, data }) {
    const db = getAdminDb();
    const orgId = clean(data?.organizationId, 128);
    await requireRole(orgId, uid, ["owner", "executive", "hr_admin"], token);
    const snap = await db
      .collection("invitations")
      .where("organizationId", "==", orgId)
      .where("status", "==", "pending")
      .get();
    return {
      invitations: snap.docs.map((d: QueryDocumentSnapshot) => {
        const row = d.data();
        return {
          id: d.id,
          email: (row.email as string) || "",
          role: (row.role as string) || "staff",
          jobTitle: (row.jobTitle as string) || "",
          departmentId: (row.departmentId as string | null) || null,
        };
      }),
    };
  },

  async provisionMember({ uid, token, data }) {
    const db = getAdminDb();
    const auth = getAdminAuth();
    const orgId = clean(data?.organizationId, 128);
    const actor = await requireRole(orgId, uid, ["owner", "executive", "hr_admin"], token);
    const email = clean(data?.email, 254).toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new ActionError("invalid-argument", "Enter a valid email address.");
    }
    await assertNotActiveMember(orgId, email);
    await assertSeatAvailable(orgId, false);
    const displayName = clean(data?.displayName, 80);
    const role = data?.role as Role;
    if (!validRoles.includes(role)) {
      throw new ActionError("invalid-argument", "The selected role cannot be assigned.");
    }
    if (role === "executive" && !actor.superAdmin && actor.role !== "owner") {
      throw new ActionError("permission-denied", "Only the Organisation Owner can add an Executive.");
    }
    const departmentId = typeof data?.departmentId === "string" && data.departmentId ? data.departmentId : null;
    if (departmentId) {
      const d = await db.doc(`organizations/${orgId}/departments/${departmentId}`).get();
      if (!d.exists) throw new ActionError("not-found", "The selected department does not exist.");
    }
    const orgSnap = await db.doc(`organizations/${orgId}`).get();
    if (!orgSnap.exists) throw new ActionError("not-found", "Organisation not found.");
    const orgName = (orgSnap.get("name") as string) || orgId;

    const temporaryPassword =
      typeof data?.temporaryPassword === "string" ? data.temporaryPassword : "";
    if (temporaryPassword && temporaryPassword.length < 8) {
      throw new ActionError("invalid-argument", "Temporary password must be at least 8 characters.");
    }

    let targetUid = "";
    let createdNewAuthUser = false;
    let setupLink = "";
    try {
      const existing = await auth.getUserByEmail(email);
      targetUid = existing.uid;
    } catch (err: any) {
      if (err?.code !== "auth/user-not-found") throw err;
      const created = await auth.createUser({
        email,
        displayName,
        ...(temporaryPassword ? { password: temporaryPassword } : {}),
      });
      targetUid = created.uid;
      createdNewAuthUser = true;
      if (!temporaryPassword) {
        try {
          setupLink = await auth.generatePasswordResetLink(email);
        } catch {
          /* Best-effort password setup link */
        }
      }
    }

    const jobTitle = typeof data?.jobTitle === "string" ? data.jobTitle.trim().slice(0, 100) : "";
    const batch = db.batch();
    batch.set(
      db.doc(`organizations/${orgId}/members/${targetUid}`),
      {
        uid: targetUid,
        email,
        displayName,
        role,
        status: "active",
        departmentId,
        jobTitle,
        joinedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
    batch.set(
      db.doc(`users/${targetUid}`),
      {
        uid: targetUid,
        email,
        displayName,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
    batch.set(
      db.doc(`users/${targetUid}/memberships/${orgId}`),
      {
        organizationId: orgId,
        organizationName: orgName,
        role,
        status: "active",
        departmentId,
        createdAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
    batch.create(db.collection(`organizations/${orgId}/auditLogs`).doc(), {
      actorUid: uid,
      action: "member.provisioned",
      targetId: targetUid,
      targetEmail: email,
      createdAt: FieldValue.serverTimestamp(),
    });
    await batch.commit();
    return { uid: targetUid, email, createdNewAuthUser, ...(setupLink ? { setupLink } : {}) };
  },

  async acceptInvitation({ uid, token, data }) {
    const db = getAdminDb();
    const rawToken = clean(data?.token, 128);
    const email = token.email?.toLowerCase();
    if (!email) throw new ActionError("failed-precondition", "Your account needs a verified email address.");
    const tokenHash = hashToken(rawToken);
    const matches = await db.collection("invitations").where("tokenHash", "==", tokenHash).limit(1).get();
    if (matches.empty) throw new ActionError("not-found", "This invitation is invalid or has already been used.");
    const invRef = matches.docs[0].ref;
    const preOrgId = matches.docs[0].get("organizationId") as string | undefined;
    if (preOrgId) {
      await assertSeatAvailable(preOrgId, false);
    }
    let orgId = "";
    await db.runTransaction(async (tx: Transaction) => {
      const invSnap = await tx.get(invRef);
      if (!invSnap.exists || invSnap.get("status") !== "pending") {
        throw new ActionError("failed-precondition", "This invitation is no longer active.");
      }
      const inv = invSnap.data()!;
      if (inv.email !== email) {
        throw new ActionError("permission-denied", "Sign in using the email address the invitation was sent to.");
      }
      if (!(inv.expiresAt as Timestamp).toDate || (inv.expiresAt as Timestamp).toDate().getTime() < Date.now()) {
        throw new ActionError("deadline-exceeded", "This invitation has expired.");
      }
      orgId = inv.organizationId;
      const memberRef = db.doc(`organizations/${orgId}/members/${uid}`);
      const userRef = db.doc(`users/${uid}`);
      tx.set(memberRef, {
        uid,
        email,
        displayName: token.name || email.split("@")[0],
        role: inv.role,
        status: "active",
        departmentId: inv.departmentId || null,
        jobTitle: inv.jobTitle || "",
        joinedAt: FieldValue.serverTimestamp(),
      });
      tx.set(userRef.collection("memberships").doc(orgId), {
        organizationId: orgId,
        organizationName: inv.organizationName,
        role: inv.role,
        status: "active",
        createdAt: FieldValue.serverTimestamp(),
      });
      tx.update(invRef, {
        status: "accepted",
        acceptedBy: uid,
        acceptedAt: FieldValue.serverTimestamp(),
        tokenHash: FieldValue.delete(),
      });
      tx.create(db.collection(`organizations/${orgId}/auditLogs`).doc(), {
        actorUid: uid,
        action: "member.joined",
        targetId: uid,
        createdAt: FieldValue.serverTimestamp(),
      });
    });
    return { organizationId: orgId };
  },

  async manageMember({ uid: actorUid, token, data }) {
    const db = getAdminDb();
    const orgId = clean(data?.organizationId, 128);
    const targetUid = clean(data?.memberUid, 128);
    const action = clean(data?.action, 40);
    const actor = await member(orgId, actorUid, token);
    const targetRef = db.doc(`organizations/${orgId}/members/${targetUid}`);
    const targetSnap = await targetRef.get();
    if (!targetSnap.exists || !["active", "suspended"].includes(targetSnap.get("status"))) {
      throw new ActionError("not-found", "Organisation member not found.");
    }
    if (action !== "reinstate" && targetSnap.get("status") === "suspended") {
      throw new ActionError("failed-precondition", "This member is already suspended.");
    }
    if (targetSnap.get("role") === "owner" && !actor.superAdmin) {
      throw new ActionError("failed-precondition", "The Organisation Owner cannot be modified through workforce administration.");
    }
    if (targetUid === actorUid) {
      throw new ActionError("failed-precondition", "You cannot change your own workforce access.");
    }
    const updates: Record<string, unknown> = { updatedAt: FieldValue.serverTimestamp() };
    if (action === "change_role") {
      if (!actor.superAdmin && actor.role !== "owner") {
        throw new ActionError("permission-denied", "Only the Organisation Owner can change member roles.");
      }
      const nextRole = data?.role as Role;
      if (!validRoles.includes(nextRole)) throw new ActionError("invalid-argument", "Invalid role.");
      updates.role = nextRole;
    } else if (action === "suspend" || action === "reinstate") {
      await requireRole(orgId, actorUid, ["owner", "executive", "hr_admin"], token);
      updates.status = action === "suspend" ? "suspended" : "active";
    } else if (action === "assign_department") {
      await requireRole(orgId, actorUid, ["owner", "executive", "hr_admin", "department_head"], token);
      const departmentId = data?.departmentId;
      if (departmentId) {
        const d = await db.doc(`organizations/${orgId}/departments/${departmentId}`).get();
        if (!d.exists) throw new ActionError("not-found", "Department not found.");
        updates.departmentId = departmentId;
      } else {
        updates.departmentId = null;
      }
    } else {
      throw new ActionError("invalid-argument", "Unsupported workforce action.");
    }
    await targetRef.update(updates);
    const membershipUpdate: Record<string, unknown> = { updatedAt: FieldValue.serverTimestamp() };
    for (const key of ["status", "role", "departmentId"]) {
      if (Object.prototype.hasOwnProperty.call(updates, key)) membershipUpdate[key] = updates[key];
    }
    await db.doc(`users/${targetUid}/memberships/${orgId}`).set(membershipUpdate, { merge: true });
    await db.collection(`organizations/${orgId}/auditLogs`).add({
      actorUid,
      action: `member.${action}`,
      targetId: targetUid,
      createdAt: FieldValue.serverTimestamp(),
    });
    return { success: true };
  },

  async revokeInvitation({ uid, token, data }) {
    const db = getAdminDb();
    const orgId = clean(data?.organizationId, 128);
    const invitationId = clean(data?.invitationId, 128);
    await requireRole(orgId, uid, ["owner", "executive", "hr_admin"], token);
    const ref = db.doc(`invitations/${invitationId}`);
    const snap = await ref.get();
    if (!snap.exists || snap.get("organizationId") !== orgId || snap.get("status") !== "pending") {
      throw new ActionError("not-found", "Pending invitation not found.");
    }
    await ref.update({
      status: "revoked",
      tokenHash: FieldValue.delete(),
      revokedAt: FieldValue.serverTimestamp(),
      revokedBy: uid,
    });
    await db.collection(`organizations/${orgId}/auditLogs`).add({
      actorUid: uid,
      action: "invitation.revoked",
      targetId: invitationId,
      createdAt: FieldValue.serverTimestamp(),
    });
    return { success: true };
  },

  async updateMyProfile({ uid, data }) {
    const db = getAdminDb();
    const auth = getAdminAuth();
    const displayName = clean(data?.displayName, 80);
    const phone = typeof data?.phone === "string" ? data.phone.trim().slice(0, 30) : "";
    const rawPhoto = typeof data?.photoURL === "string" ? data.photoURL.trim() : "";
    const photoURL = rawPhoto ? verifyMediaUrl(rawPhoto, cleanOptional(data?.photoPublicId, 240) || undefined) : "";

    const userUpdate: Record<string, unknown> = {
      displayName,
      phone,
      updatedAt: FieldValue.serverTimestamp(),
    };
    if (photoURL) userUpdate.photoURL = photoURL;

    await db.doc(`users/${uid}`).set(userUpdate, { merge: true });
    const memberships = await db.collectionGroup("members").where("uid", "==", uid).get();
    const batch = db.batch();
    memberships.docs
      .filter((d: QueryDocumentSnapshot) => d.get("status") === "active")
      .forEach((d: QueryDocumentSnapshot) =>
        batch.update(d.ref, {
          displayName,
          ...(photoURL ? { photoURL } : {}),
          updatedAt: FieldValue.serverTimestamp(),
        })
      );
    await batch.commit();
    try {
      await auth.updateUser(uid, { displayName, ...(photoURL ? { photoURL } : {}) });
    } catch {
      /* best-effort Auth profile sync */
    }
    return { success: true, ...(photoURL ? { photoURL } : {}) };
  },

  async createTask({ uid, token, data }) {
    const db = getAdminDb();
    const orgId = clean(data?.organizationId, 128);
    await requireRole(orgId, uid, ["owner", "executive", "department_head", "team_lead", "project_manager"], token);
    const title = clean(data?.title, 160);
    const description = typeof data?.description === "string" ? data.description.trim().slice(0, 5000) : "";
    let assigneeUids: string[] = Array.isArray(data?.assigneeUids)
      ? Array.from(new Set((data.assigneeUids as unknown[]).map((x) => clean(x, 128))))
      : [];
    const priority = data?.priority;
    if (!["low", "normal", "high", "urgent"].includes(priority)) {
      throw new ActionError("invalid-argument", "Invalid task priority.");
    }
    const departmentId = typeof data?.departmentId === "string" && data.departmentId ? data.departmentId : null;
    if (departmentId) {
      const department = await db.doc(`organizations/${orgId}/departments/${departmentId}`).get();
      if (!department.exists) throw new ActionError("not-found", "Department not found.");
      if (!assigneeUids.length) {
        const departmentMembers = await db
          .collection(`organizations/${orgId}/members`)
          .where("departmentId", "==", departmentId)
          .where("status", "==", "active")
          .limit(31)
          .get();
        assigneeUids = departmentMembers.docs.map((d: QueryDocumentSnapshot) => d.id);
      }
    }
    if (!assigneeUids.length || assigneeUids.length > 30) {
      throw new ActionError(
        "invalid-argument",
        "Assign the task to 1–30 employees, or choose a department with 1–30 active employees."
      );
    }
    const memberSnaps = await Promise.all(
      assigneeUids.map((id: string) => db.doc(`organizations/${orgId}/members/${id}`).get())
    );
    if (memberSnaps.some((s: DocumentSnapshot) => !s.exists || s.get("status") !== "active")) {
      throw new ActionError("invalid-argument", "Every assignee must be an active member of this organisation.");
    }
    const dueAt = data?.dueAt ? new Date(data.dueAt) : null;
    if (dueAt && Number.isNaN(dueAt.getTime())) throw new ActionError("invalid-argument", "Invalid due date.");
    const projectId = typeof data?.projectId === "string" && data.projectId ? data.projectId : null;
    if (projectId) {
      const project = await db.doc(`organizations/${orgId}/projects/${projectId}`).get();
      if (!project.exists) throw new ActionError("not-found", "Project not found.");
    }
    const milestoneId = typeof data?.milestoneId === "string" && data.milestoneId ? data.milestoneId : null;
    const recurringInterval = ["none", "daily", "weekly", "monthly"].includes(data?.recurringInterval)
      ? data.recurringInterval
      : "none";
    const defaultPointsByPriority: Record<string, number> = { low: 10, normal: 25, high: 50, urgent: 100 };
    const rawPoints = data?.points !== undefined && data?.points !== "" ? Number(data.points) : NaN;
    const points = Number.isFinite(rawPoints)
      ? Math.max(0, Math.min(1000, Math.round(rawPoints)))
      : defaultPointsByPriority[priority] ?? 25;
    const ref = db.collection(`organizations/${orgId}/tasks`).doc();
    await ref.create({
      title,
      description,
      assigneeUids,
      departmentId,
      projectId,
      milestoneId,
      recurringInterval,
      priority,
      points,
      createdBy: uid,
      progress: 0,
      status: "open",
      dueAt: dueAt ? Timestamp.fromDate(dueAt) : null,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
    await ref.collection("activity").add({
      actorUid: uid,
      type: "task.created",
      note: "Task created",
      createdAt: FieldValue.serverTimestamp(),
    });
    await db.collection(`organizations/${orgId}/auditLogs`).add({
      actorUid: uid,
      action: "task.created",
      targetId: ref.id,
      createdAt: FieldValue.serverTimestamp(),
    });
    return { taskId: ref.id };
  },

  async updateTaskProgress({ uid, token, data }) {
    const db = getAdminDb();
    const orgId = clean(data?.organizationId, 128);
    const taskId = clean(data?.taskId, 128);
    const progress = data?.progress;
    if (!allowedProgress.includes(progress)) {
      throw new ActionError("invalid-argument", "Choose one of the permitted progress values.");
    }
    const note = clean(data?.note, 1500);
    const ref = db.doc(`organizations/${orgId}/tasks/${taskId}`);
    const snap = await ref.get();
    if (!snap.exists) throw new ActionError("not-found", "Task not found.");
    const taskData = snap.data()!;
    await requireTaskAccess(orgId, uid, taskData, token);
    if (["completed", "cancelled"].includes(taskData.status)) {
      throw new ActionError("failed-precondition", "This task is closed.");
    }
    if (taskData.status === "in_review") {
      throw new ActionError("failed-precondition", "This task is awaiting review.");
    }
    const rawEvidence = Array.isArray(data?.evidence) ? data.evidence.slice(0, 5) : [];
    const evidence: Array<{ url: string; publicId: string; fileName: string; resourceType?: string }> = [];
    for (const item of rawEvidence) {
      if (!item || typeof item.url !== "string" || typeof item.publicId !== "string" || typeof item.fileName !== "string") {
        throw new ActionError("invalid-argument", "Invalid evidence metadata.");
      }
      evidence.push({
        url: verifyMediaUrl(item.url, item.publicId),
        publicId: clean(item.publicId, 240),
        fileName: clean(item.fileName, 180),
        ...(typeof item.resourceType === "string" ? { resourceType: item.resourceType.slice(0, 30) } : {}),
      });
    }
    const existingEvidence = Array.isArray(taskData.evidence) ? taskData.evidence : [];
    const nextEvidence = evidence.length ? [...existingEvidence, ...evidence].slice(-15) : existingEvidence;
    const nextStatus = progress === 100 ? "in_review" : progress > 0 ? "in_progress" : "open";
    await ref.update({
      progress,
      status: nextStatus,
      evidence: nextEvidence,
      updatedAt: FieldValue.serverTimestamp(),
      ...(progress === 100 ? { submittedForReviewAt: FieldValue.serverTimestamp(), submittedBy: uid } : {}),
    });
    await ref.collection("activity").add({
      actorUid: uid,
      type: "task.progress_updated",
      progress,
      note,
      evidence,
      createdAt: FieldValue.serverTimestamp(),
    });
    await db.collection(`organizations/${orgId}/auditLogs`).add({
      actorUid: uid,
      action: "task.progress_updated",
      targetId: taskId,
      createdAt: FieldValue.serverTimestamp(),
    });
    return { status: nextStatus };
  },

  async reviewTask({ uid, token, data }) {
    const db = getAdminDb();
    const orgId = clean(data?.organizationId, 128);
    const taskId = clean(data?.taskId, 128);
    const decision = data?.decision;
    if (!["approve", "reject"].includes(decision)) {
      throw new ActionError("invalid-argument", "Choose approve or reject.");
    }
    const note = typeof data?.note === "string" ? data.note.trim().slice(0, 1500) : "";
    const ref = db.doc(`organizations/${orgId}/tasks/${taskId}`);
    const snap = await ref.get();
    if (!snap.exists) throw new ActionError("not-found", "Task not found.");
    const taskData = snap.data()!;
    const actor = await member(orgId, uid, token);
    const privilegedReviewer =
      actor.superAdmin || ["owner", "executive", "department_head", "team_lead"].includes(actor.role);
    const departmentReviewer =
      !actor.superAdmin && (actor.role === "department_head" || actor.role === "team_lead");
    if (!privilegedReviewer || (departmentReviewer && actor.departmentId && taskData.departmentId !== actor.departmentId)) {
      throw new ActionError("permission-denied", "You are not authorised to review this task.");
    }
    if (taskData.status !== "in_review" || taskData.progress !== 100) {
      throw new ActionError("failed-precondition", "Only submitted tasks can be reviewed.");
    }
    if (decision === "reject" && !note) {
      throw new ActionError("invalid-argument", "Add a review note explaining the changes required.");
    }
    const nextStatus = decision === "approve" ? "completed" : "in_progress";
    const nextProgress = decision === "approve" ? 100 : 90;
    await ref.update({
      status: nextStatus,
      progress: nextProgress,
      reviewedBy: uid,
      reviewedAt: FieldValue.serverTimestamp(),
      reviewNote: note,
      updatedAt: FieldValue.serverTimestamp(),
    });
    await ref.collection("activity").add({
      actorUid: uid,
      type: decision === "approve" ? "task.approved" : "task.rejected",
      note: note || "Task approved",
      createdAt: FieldValue.serverTimestamp(),
    });
    await db.collection(`organizations/${orgId}/auditLogs`).add({
      actorUid: uid,
      action: `task.${decision}d`,
      targetId: taskId,
      createdAt: FieldValue.serverTimestamp(),
    });

    let nextTaskId: string | null = null;
    const interval = taskData.recurringInterval as string | undefined;
    if (decision === "approve" && interval && ["daily", "weekly", "monthly"].includes(interval)) {
      const baseDate =
        taskData.dueAt && typeof (taskData.dueAt as Timestamp).toDate === "function"
          ? (taskData.dueAt as Timestamp).toDate()
          : new Date();
      const nextDue = new Date(baseDate.getTime());
      if (interval === "daily") nextDue.setDate(nextDue.getDate() + 1);
      else if (interval === "weekly") nextDue.setDate(nextDue.getDate() + 7);
      else if (interval === "monthly") nextDue.setMonth(nextDue.getMonth() + 1);

      const nextRef = db.collection(`organizations/${orgId}/tasks`).doc();
      await nextRef.create({
        title: taskData.title,
        description: taskData.description || "",
        assigneeUids: Array.isArray(taskData.assigneeUids) ? taskData.assigneeUids : [],
        departmentId: taskData.departmentId || null,
        projectId: taskData.projectId || null,
        milestoneId: taskData.milestoneId || null,
        recurringInterval: interval,
        priority: taskData.priority || "normal",
        points: typeof taskData.points === "number" ? taskData.points : 25,
        createdBy: taskData.createdBy || uid,
        previousTaskId: taskId,
        progress: 0,
        status: "open",
        dueAt: Timestamp.fromDate(nextDue),
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });
      await nextRef.collection("activity").add({
        actorUid: uid,
        type: "task.recurring_spawned",
        note: `Automatically created next ${interval} occurrence`,
        createdAt: FieldValue.serverTimestamp(),
      });
      nextTaskId = nextRef.id;
    }

    return { status: nextStatus, ...(nextTaskId ? { nextTaskId } : {}) };
  },

  async setSuperAdmin({ token, data }) {
    requireSuperAdmin(token);
    const auth = getAdminAuth();
    const db = getAdminDb();
    const email = clean(data?.email, 254).toLowerCase();
    const enabled = data?.enabled !== false;
    const user = await auth.getUserByEmail(email);
    const existing = user.customClaims || {};
    const nextClaims: Record<string, unknown> = { ...existing };
    if (enabled) nextClaims.super_admin = true;
    else delete nextClaims.super_admin;
    await auth.setCustomUserClaims(user.uid, nextClaims);
    await db.doc(`users/${user.uid}`).set(
      {
        platformRole: enabled ? "super_admin" : FieldValue.delete(),
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
    return { uid: user.uid, email: user.email || email, superAdmin: enabled };
  },

  async setOrganizationStatus({ uid, token, data }) {
    requireSuperAdmin(token);
    const db = getAdminDb();
    const orgId = clean(data?.organizationId, 128);
    const status = data?.status;
    if (status !== "active" && status !== "disabled") {
      throw new ActionError("invalid-argument", "Status must be active or disabled.");
    }
    const reason = typeof data?.reason === "string" ? data.reason.trim().slice(0, 300) : "";
    const orgRef = db.doc(`organizations/${orgId}`);
    const orgSnap = await orgRef.get();
    if (!orgSnap.exists) throw new ActionError("not-found", "Organisation not found.");

    await orgRef.update({
      status,
      disabledReason: status === "disabled" ? reason : FieldValue.delete(),
      disabledAt: status === "disabled" ? FieldValue.serverTimestamp() : FieldValue.delete(),
      disabledBy: status === "disabled" ? uid : FieldValue.delete(),
      updatedAt: FieldValue.serverTimestamp(),
    });
    await db.collection(`organizations/${orgId}/auditLogs`).add({
      actorUid: uid,
      action: status === "disabled" ? "organization.disabled" : "organization.enabled",
      targetId: orgId,
      reason,
      createdAt: FieldValue.serverTimestamp(),
    });
    return { organizationId: orgId, status };
  },

  async updateOrganizationDetails({ uid, token, data }) {
    const db = getAdminDb();
    const orgId = clean(data?.organizationId, 128);
    await requireRole(orgId, uid, ["owner", "executive"], token);
    const name = clean(data?.name, 100);
    const industry = typeof data?.industry === "string" ? data.industry.trim().slice(0, 100) : "";
    const size = typeof data?.size === "string" ? data.size.trim().slice(0, 40) : "";
    const orgRef = db.doc(`organizations/${orgId}`);
    const orgSnap = await orgRef.get();
    if (!orgSnap.exists) throw new ActionError("not-found", "Organisation not found.");

    await orgRef.update({
      name,
      industry,
      size,
      updatedAt: FieldValue.serverTimestamp(),
    });
    const members = await orgRef.collection("members").get();
    const batch = db.batch();
    members.docs.forEach((m: QueryDocumentSnapshot) => {
      batch.set(
        db.doc(`users/${m.id}/memberships/${orgId}`),
        { organizationName: name, updatedAt: FieldValue.serverTimestamp() },
        { merge: true }
      );
    });
    await batch.commit();
    await orgRef.collection("auditLogs").add({
      actorUid: uid,
      action: "organization.updated",
      targetId: orgId,
      createdAt: FieldValue.serverTimestamp(),
    });
    return { organizationId: orgId, name };
  },

  async setUserDisabled({ uid: actorUid, token, data }) {
    requireSuperAdmin(token);
    const auth = getAdminAuth();
    const db = getAdminDb();
    const targetUid = clean(data?.targetUid, 128);
    if (targetUid === actorUid) {
      throw new ActionError("failed-precondition", "You cannot disable your own Super Admin account.");
    }
    const disabled = Boolean(data?.disabled);
    await auth.updateUser(targetUid, { disabled });
    await db.doc(`users/${targetUid}`).set(
      {
        disabled,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
    return { uid: targetUid, disabled };
  },

  async getAdminDashboardData({ token }) {
    requireSuperAdmin(token);
    const auth = getAdminAuth();
    const db = getAdminDb();

    const [orgsSnap, usersSnap, invitesSnap, authList, billingAccountSnap, paymentQueueSnap, gatewayCfg] =
      await Promise.all([
        db.collection("organizations").get(),
        db.collection("users").get(),
        db.collection("invitations").where("status", "==", "pending").get(),
        auth.listUsers(1000),
        db.doc("platformSettings/billing").get(),
        db.collection("platformPaymentRequests").orderBy("createdAt", "desc").limit(50).get(),
        getPaymentGatewayConfig(),
      ]);

    const organizations = await Promise.all(
      orgsSnap.docs.map(async (orgDoc: QueryDocumentSnapshot) => {
        const d = orgDoc.data();
        const [membersCount, deptCount, taskCount, ownerDoc] = await Promise.all([
          orgDoc.ref.collection("members").count().get(),
          orgDoc.ref.collection("departments").count().get(),
          orgDoc.ref.collection("tasks").count().get(),
          d.ownerUid ? orgDoc.ref.collection("members").doc(d.ownerUid).get() : Promise.resolve(null),
        ]);
        return {
          id: orgDoc.id,
          name: (d.name as string) || orgDoc.id,
          slug: (d.slug as string) || "",
          status: d.status === "disabled" ? "disabled" : "active",
          disabledReason: (d.disabledReason as string) || "",
          industry: (d.industry as string) || "",
          size: (d.size as string) || "",
          ownerUid: (d.ownerUid as string) || "",
          ownerEmail: ownerDoc?.exists ? ((ownerDoc.get("email") as string) || "") : "",
          memberCount: membersCount.data().count,
          departmentCount: deptCount.data().count,
          taskCount: taskCount.data().count,
        };
      })
    );

    const userDocsMap = new Map<string, Record<string, unknown>>(
      usersSnap.docs.map((u: QueryDocumentSnapshot) => [u.id, u.data()])
    );
    const users = authList.users.map((u: UserRecord) => {
      const profile = userDocsMap.get(u.uid);
      return {
        uid: u.uid,
        email: u.email || (profile?.email as string) || "",
        displayName: u.displayName || (profile?.displayName as string) || "",
        photoURL: u.photoURL || (profile?.photoURL as string) || "",
        superAdmin: u.customClaims?.super_admin === true,
        disabled: u.disabled,
      };
    });

    const invitations = invitesSnap.docs.map((inv: QueryDocumentSnapshot) => {
      const d = inv.data();
      return {
        id: inv.id,
        organizationId: (d.organizationId as string) || "",
        organizationName: (d.organizationName as string) || "",
        email: (d.email as string) || "",
        role: (d.role as string) || "staff",
        jobTitle: (d.jobTitle as string) || "",
      };
    });

    const paymentRequests = paymentQueueSnap.docs.map((p: QueryDocumentSnapshot) => {
      const d = p.data();
      return {
        id: p.id,
        organizationId: (d.organizationId as string) || "",
        organizationName: (d.organizationName as string) || "",
        plan: (d.plan as string) || "starter",
        interval: (d.interval as string) || "monthly",
        currency: (d.currency as string) || "NGN",
        amount: Number(d.amount || 0),
        reference: (d.reference as string) || "",
        senderName: (d.senderName as string) || "",
        receiptUrl: (d.receiptUrl as string) || "",
        receiptFileName: (d.receiptFileName as string) || "",
        status: (d.status as string) || "pending",
        submittedByEmail: (d.submittedByEmail as string) || "",
      };
    });

    return {
      organizations,
      users,
      invitations,
      billingAccount: billingAccountSnap.exists ? billingAccountSnap.data() : null,
      paymentRequests,
      gatewayStatus: {
        paystackConfigured: Boolean(gatewayCfg.paystackSecretKey),
        paystackMasked: maskGatewaySecret(gatewayCfg.paystackSecretKey),
        stripeConfigured: Boolean(gatewayCfg.stripeSecretKey),
        stripeMasked: maskGatewaySecret(gatewayCfg.stripeSecretKey),
        stripeWebhookConfigured: Boolean(gatewayCfg.stripeWebhookSecret),
        stripeWebhookMasked: maskGatewaySecret(gatewayCfg.stripeWebhookSecret),
      },
    };
  },
  ...workforceActionHandlers,
  ...taskActionHandlers,
  ...projectActionHandlers,
  ...operationsActionHandlers,
  ...moduleActionHandlers,
  ...payrollActionHandlers,
  ...suggestionActionHandlers,
  ...billingActionHandlers,
};
