import { createHash } from "node:crypto";
import type { DecodedIdToken } from "firebase-admin/auth";
import { getAdminDb } from "./firebase-admin";

export type Role =
  | "owner"
  | "executive"
  | "department_head"
  | "team_lead"
  | "project_manager"
  | "hr_admin"
  | "staff"
  | "external_collaborator";

export interface ActionContext {
  uid: string;
  token: DecodedIdToken;
  data: Record<string, any>;
  origin?: string;
}

const STATUS_MAP: Record<string, number> = {
  unauthenticated: 401,
  "permission-denied": 403,
  "not-found": 404,
  "already-exists": 409,
  "invalid-argument": 400,
  "failed-precondition": 400,
  "deadline-exceeded": 408,
  internal: 500,
};

export class ActionError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string) {
    super(message);
    this.code = code;
    this.status = STATUS_MAP[code] ?? 400;
  }
}

export function isSuperAdmin(token: DecodedIdToken): boolean {
  return token.super_admin === true;
}

export function requireSuperAdmin(token: DecodedIdToken) {
  if (!isSuperAdmin(token)) {
    throw new ActionError("permission-denied", "Only a Super Admin can perform this platform action.");
  }
}

export function clean(value: unknown, max = 120): string {
  if (typeof value !== "string") throw new ActionError("invalid-argument", "A required text field is missing.");
  const result = value.trim();
  if (!result || result.length > max) throw new ActionError("invalid-argument", "Please provide valid text.");
  return result;
}

export function cleanOptional(value: unknown, max = 500): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

/** Validates HTTPS media URLs and enforces configured Cloudinary origin when publicId is given. */
export function verifyMediaUrl(url: string, publicId?: string): string {
  const trimmed = url.trim();
  if (!/^https:\/\//i.test(trimmed) && !/^http:\/\/localhost/i.test(trimmed)) {
    throw new ActionError("invalid-argument", "Media URL must use HTTPS.");
  }
  const cloudName = process.env.CLOUDINARY_CLOUD_NAME?.trim();
  if (cloudName && publicId) {
    const expectedPrefix = `https://res.cloudinary.com/${cloudName}/`;
    if (!trimmed.startsWith(expectedPrefix)) {
      throw new ActionError("invalid-argument", "Media URL does not match the configured Cloudinary account.");
    }
  }
  return trimmed;
}

export function hashToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

export async function member(orgId: string, uid: string, token: DecodedIdToken) {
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

export async function requireRole(orgId: string, uid: string, roles: Role[], token: DecodedIdToken) {
  const m = await member(orgId, uid, token);
  if (!m.superAdmin && !roles.includes(m.role)) {
    throw new ActionError("permission-denied", "Your role cannot perform this action.");
  }
  return m;
}
