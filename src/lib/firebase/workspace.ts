import { collection, doc, getDoc, getDocs } from "firebase/firestore";
import { auth, db } from "./client";

export interface WorkspaceOption {
  id: string;
  name: string;
  status: "active" | "disabled";
}

/** Checks whether the current signed-in user carries the platform super_admin claim. */
export async function isCurrentUserSuperAdmin(forceRefresh = false): Promise<boolean> {
  if (!auth?.currentUser) return false;
  const tokenResult = await auth.currentUser.getIdTokenResult(forceRefresh);
  return tokenResult.claims.super_admin === true;
}

/** Lists all organisations visible to the signed-in user (all orgs for super admins). */
export async function getAccessibleOrganizations(): Promise<{
  organizations: WorkspaceOption[];
  isSuperAdmin: boolean;
}> {
  if (!auth?.currentUser || !db) {
    return { organizations: [], isSuperAdmin: false };
  }

  const superAdmin = await isCurrentUserSuperAdmin();
  if (superAdmin) {
    const allOrgs = await getDocs(collection(db, "organizations"));
    const organizations = allOrgs.docs.map((d) => ({
      id: d.id,
      name: (d.get("name") as string) || d.id,
      status: d.get("status") === "disabled" ? ("disabled" as const) : ("active" as const),
    }));
    return { organizations, isSuperAdmin: true };
  }

  const memberships = await getDocs(collection(db, "users", auth.currentUser.uid, "memberships"));
  const organizations: WorkspaceOption[] = [];
  for (const m of memberships.docs) {
    if (m.get("status") !== "active") continue;
    try {
      const orgSnap = await getDoc(doc(db, "organizations", m.id));
      if (orgSnap.exists() && orgSnap.get("status") !== "disabled") {
        organizations.push({
          id: m.id,
          name: (orgSnap.get("name") as string) || m.id,
          status: "active",
        });
      }
    } catch {
      /* Disabled tenants fail Firestore read rule for non-super-admins; skip cleanly */
    }
  }
  return { organizations, isSuperAdmin: false };
}

/** Resolves the active organisation ID from localStorage or the first accessible workspace. */
export async function resolveActiveOrganization(): Promise<{
  orgId: string;
  organizations: WorkspaceOption[];
  isSuperAdmin: boolean;
}> {
  const { organizations, isSuperAdmin } = await getAccessibleOrganizations();
  if (!organizations.length) {
    return { orgId: "", organizations, isSuperAdmin };
  }
  const saved = typeof window !== "undefined" ? window.localStorage.getItem("orfice.activeOrgId") : null;
  const orgId = organizations.some((o) => o.id === saved) ? saved! : organizations[0].id;
  if (typeof window !== "undefined") {
    window.localStorage.setItem("orfice.activeOrgId", orgId);
  }
  return { orgId, organizations, isSuperAdmin };
}
