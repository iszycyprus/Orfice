import { FieldValue, type QueryDocumentSnapshot } from "firebase-admin/firestore";
import { getAdminDb } from "./firebase-admin";
import { ActionError, clean, cleanOptional, member, requireRole, type ActionContext } from "./action-utils";
import { dispatchOrgNotification } from "./notify";

const VALID_CATEGORIES = ["workplace", "operations", "welfare", "leadership", "safety", "product", "other"] as const;
const VALID_STATUSES = ["new", "reviewing", "planned", "implemented", "declined"] as const;
const MANAGEMENT_ROLES = ["owner", "executive", "hr_admin", "department_head"];

export const suggestionActionHandlers: Record<string, (ctx: ActionContext) => Promise<unknown>> = {
  /**
   * Submits a strictly anonymous suggestion for the organisation.
   * Caller membership is verified, but NO uid, email, displayName, or department is ever stored.
   */
  async submitAnonymousSuggestion({ uid, token, data }) {
    const db = getAdminDb();
    const orgId = clean(data?.organizationId, 128);
    // Verify the caller is an active member so external users cannot spam the box.
    await member(orgId, uid, token);

    const rawCategory = cleanOptional(data?.category, 40).toLowerCase() || "workplace";
    const category = VALID_CATEGORIES.includes(rawCategory as (typeof VALID_CATEGORIES)[number])
      ? rawCategory
      : "other";
    const title = cleanOptional(data?.title, 140) || "Anonymous Suggestion";
    const message = clean(data?.message, 4000);

    const ref = db.collection(`organizations/${orgId}/suggestions`).doc();
    await ref.create({
      category,
      title,
      message,
      status: "new",
      managementResponse: "",
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });

    // Notify all active management members without revealing who submitted it.
    const mgmtSnap = await db
      .collection(`organizations/${orgId}/members`)
      .where("status", "==", "active")
      .get();

    const managers = mgmtSnap.docs.filter((d: QueryDocumentSnapshot) =>
      MANAGEMENT_ROLES.includes(String(d.get("role") || ""))
    );

    const snippet = message.length > 140 ? `${message.slice(0, 140)}…` : message;
    await Promise.all(
      managers.map((mgr: QueryDocumentSnapshot) =>
        dispatchOrgNotification({
          orgId,
          recipientUid: mgr.id,
          recipientEmail: String(mgr.get("email") || ""),
          title: `New Anonymous Suggestion (${category})`,
          message: `"${title}" — ${snippet}`,
          type: "suggestion_submitted",
          relatedId: ref.id,
          link: "/app/suggestions",
          createdBy: "anonymous",
          createdByName: "Anonymous Staff",
        })
      )
    );

    // Record an anonymized audit entry with no actorUid or identifying metadata.
    await db.collection(`organizations/${orgId}/auditLogs`).add({
      actorUid: "anonymous",
      action: "suggestion.submitted",
      targetId: ref.id,
      createdAt: FieldValue.serverTimestamp(),
    });

    return { suggestionId: ref.id, submitted: true };
  },

  /** Allows management to review and update the status/notes on an anonymous suggestion. */
  async updateSuggestionStatus({ uid, token, data }) {
    const db = getAdminDb();
    const orgId = clean(data?.organizationId, 128);
    const suggestionId = clean(data?.suggestionId, 128);
    await requireRole(orgId, uid, ["owner", "executive", "hr_admin", "department_head"], token);

    const status = clean(data?.status, 30).toLowerCase();
    if (!VALID_STATUSES.includes(status as (typeof VALID_STATUSES)[number])) {
      throw new ActionError("invalid-argument", "Invalid suggestion status.");
    }
    const managementResponse = cleanOptional(data?.managementResponse, 2000);

    const ref = db.doc(`organizations/${orgId}/suggestions/${suggestionId}`);
    const snap = await ref.get();
    if (!snap.exists) {
      throw new ActionError("not-found", "Suggestion not found.");
    }

    await ref.update({
      status,
      managementResponse,
      reviewedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });

    await db.collection(`organizations/${orgId}/auditLogs`).add({
      actorUid: uid,
      action: `suggestion.${status}`,
      targetId: suggestionId,
      createdAt: FieldValue.serverTimestamp(),
    });

    return { suggestionId, status };
  },
};
