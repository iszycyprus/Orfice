import { createHash, timingSafeEqual } from "node:crypto";
import type { DecodedIdToken } from "firebase-admin/auth";
import { getAdminDb } from "./firebase-admin";

/** Constant-time string comparison using SHA-256 digests to prevent timing side-channels. */
export function timingSafeMatches(provided: string | undefined | null, expected: string | undefined | null): boolean {
  if (!provided || !expected) return false;
  const a = createHash("sha256").update(provided).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

/** Validates and normalizes a Cloudinary folder path, blocking path traversal and parameter injection. */
export function sanitizeCloudinaryFolder(raw: unknown): string {
  const input = typeof raw === "string" ? raw.trim() : "";
  if (!input) return "orfice";
  const cleaned = input.replace(/^\/+|\/+$/g, "");
  if (cleaned.length > 120 || cleaned.includes("..") || !/^[a-zA-Z0-9_\-/]+$/.test(cleaned)) {
    throw new Error("Invalid upload folder path.");
  }
  return cleaned;
}

/**
 * Verifies a user is authorized to upload to or view a Cloudinary asset scoped under orfice/{orgId}/...
 * or orfice/profiles/{uid}/...
 */
export async function assertCanAccessMediaPath(
  pathOrPublicId: string,
  token: DecodedIdToken
): Promise<boolean> {
  if (token.super_admin === true) return true;
  const normalized = pathOrPublicId.trim().replace(/^\/+/, "");
  if (!normalized || normalized.includes("..")) return false;

  const parts = normalized.split("/");
  if (parts[0] !== "orfice") return true;

  // Profile photos: users may manage their own folder
  if (parts[1] === "profiles" && parts[2]) {
    if (parts[2] === token.uid) return true;
    return false;
  }

  // Tenant-scoped assets: orfice/{orgId}/...
  const orgId = parts[1];
  if (!orgId) return false;

  const db = getAdminDb();
  const [orgSnap, memberSnap] = await Promise.all([
    db.doc(`organizations/${orgId}`).get(),
    db.doc(`organizations/${orgId}/members/${token.uid}`).get(),
  ]);
  if (!orgSnap.exists || orgSnap.get("status") === "disabled") return false;
  return memberSnap.exists && memberSnap.get("status") === "active";
}
