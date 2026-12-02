export type OrgRole =
  | "owner" | "executive" | "department_head" | "team_lead"
  | "project_manager" | "hr_admin" | "staff" | "external_collaborator";

export type MemberStatus = "active" | "invited" | "suspended" | "offboarded";

export type ProjectStatus = "planning" | "active" | "on_hold" | "completed" | "cancelled";
export type ProjectHealth = "on_track" | "at_risk" | "off_track";
export type MilestoneStatus = "open" | "in_progress" | "completed";
export type RiskSeverity = "low" | "medium" | "high" | "critical";

export interface UserProfile {
  uid: string;
  displayName: string;
  email: string;
  photoURL?: string;
  phone?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type OrgStatus = "active" | "disabled";

export interface Organization {
  id: string;
  name: string;
  slug: string;
  status?: OrgStatus;
  industry?: string;
  size?: string;
  country: string;
  timezone: string;
  currency: string;
  ownerUid: string;
  createdAt?: unknown;
}

export interface Member {
  uid: string;
  email: string;
  displayName: string;
  role: OrgRole;
  status: MemberStatus;
  departmentId?: string | null;
  jobTitle?: string;
  joinedAt?: unknown;
}

export interface Department {
  id: string;
  name: string;
  code?: string;
  headUid?: string | null;
  description?: string;
  createdAt?: unknown;
}
