"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { collection, getDocs, limit, orderBy, query } from "firebase/firestore";
import { auth, db } from "@/lib/firebase/client";
import { isCurrentUserSuperAdmin } from "@/lib/firebase/workspace";
import { Avatar } from "@/components/avatar";
import {
  createOrganization,
  getAdminDashboardData,
  revokeInvitation,
  setOrganizationStatus,
  setSuperAdmin,
  setUserDisabled,
  updateOrganizationDetails,
  type AdminPendingInvitation,
  type AdminPlatformUser,
  type AdminTenantSummary,
} from "@/lib/firebase/callables";

interface AuditEntry {
  id: string;
  action: string;
  actorUid?: string;
  targetId?: string;
  targetEmail?: string;
  reason?: string;
  createdAt?: { toDate?: () => Date };
}

export default function AdminPortalPage() {
  const router = useRouter();
  const [authorized, setAuthorized] = useState<boolean | null>(null);
  const [tenants, setTenants] = useState<AdminTenantSummary[]>([]);
  const [users, setUsers] = useState<AdminPlatformUser[]>([]);
  const [invitations, setInvitations] = useState<AdminPendingInvitation[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditEntry[]>([]);
  const [auditOrgId, setAuditOrgId] = useState("");

  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "disabled">("all");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  // Create tenant form
  const [newName, setNewName] = useState("");
  const [newSlug, setNewSlug] = useState("");
  const [newIndustry, setNewIndustry] = useState("");
  const [newSize, setNewSize] = useState("1-10");
  const [newOwnerEmail, setNewOwnerEmail] = useState("");
  const [ownerSetupLink, setOwnerSetupLink] = useState("");

  // Edit tenant inline state
  const [editingId, setEditingId] = useState("");
  const [editName, setEditName] = useState("");
  const [editIndustry, setEditIndustry] = useState("");
  const [editSize, setEditSize] = useState("1-10");

  // Disable reason state
  const [disableReasons, setDisableReasons] = useState<Record<string, string>>({});

  // Grant Super Admin form
  const [superAdminEmail, setSuperAdminEmail] = useState("");

  const loadAuditLogs = useCallback(async (orgId: string) => {
    if (!db || !orgId) {
      setAuditLogs([]);
      return;
    }
    const snap = await getDocs(
      query(collection(db, "organizations", orgId, "auditLogs"), orderBy("createdAt", "desc"), limit(25))
    );
    setAuditLogs(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AuditEntry, "id">) })));
  }, []);

  const loadDashboard = useCallback(async () => {
    const isAdmin = await isCurrentUserSuperAdmin();
    setAuthorized(isAdmin);
    if (!isAdmin) return;

    const data = await getAdminDashboardData();
    setTenants(data.organizations);
    setUsers(data.users);
    setInvitations(data.invitations);

    const saved = typeof window !== "undefined" ? window.localStorage.getItem("orfice.activeOrgId") : "";
    const nextAuditOrg = data.organizations.some((o) => o.id === saved)
      ? saved!
      : data.organizations[0]?.id || "";
    setAuditOrgId((prev) => (prev && data.organizations.some((o) => o.id === prev) ? prev : nextAuditOrg));
  }, []);

  useEffect(() => {
    loadDashboard().catch((err: any) => setError(err?.message || "Failed to load admin portal."));
  }, [loadDashboard]);

  useEffect(() => {
    if (authorized && auditOrgId) {
      loadAuditLogs(auditOrgId).catch(() => {});
    }
  }, [authorized, auditOrgId, loadAuditLogs]);

  const filteredTenants = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tenants.filter((t) => {
      if (statusFilter !== "all" && t.status !== statusFilter) return false;
      if (!q) return true;
      return (
        t.name.toLowerCase().includes(q) ||
        t.slug.toLowerCase().includes(q) ||
        t.ownerEmail.toLowerCase().includes(q)
      );
    });
  }, [tenants, search, statusFilter]);

  const activeCount = tenants.filter((t) => t.status === "active").length;
  const disabledCount = tenants.filter((t) => t.status === "disabled").length;

  function updateNewName(value: string) {
    setNewName(value);
    setNewSlug(value.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""));
  }

  async function handleCreateTenant(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    setOwnerSetupLink("");
    try {
      const res = await createOrganization({
        name: newName,
        slug: newSlug,
        industry: newIndustry,
        size: newSize,
        ownerEmail: newOwnerEmail.trim() || undefined,
      });
      window.localStorage.setItem("orfice.activeOrgId", res.organizationId);
      setNewName("");
      setNewSlug("");
      setNewIndustry("");
      setNewOwnerEmail("");
      setNotice(`Tenant workspace created (Owner: ${res.ownerEmail || "you"}).`);
      if (res.setupLink) setOwnerSetupLink(res.setupLink);
      await loadDashboard();
    } catch (err: any) {
      setError(err?.message || "Could not create tenant.");
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleTenant(tenant: AdminTenantSummary) {
    const nextStatus = tenant.status === "disabled" ? "active" : "disabled";
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await setOrganizationStatus({
        organizationId: tenant.id,
        status: nextStatus,
        reason: nextStatus === "disabled" ? disableReasons[tenant.id] || "" : "",
      });
      setNotice(
        nextStatus === "disabled"
          ? `${tenant.name} has been disabled.`
          : `${tenant.name} has been enabled.`
      );
      await loadDashboard();
    } catch (err: any) {
      setError(err?.message || "Could not update tenant status.");
    } finally {
      setBusy(false);
    }
  }

  function startEdit(tenant: AdminTenantSummary) {
    setEditingId(tenant.id);
    setEditName(tenant.name);
    setEditIndustry(tenant.industry || "");
    setEditSize(tenant.size || "1-10");
  }

  async function saveEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editingId) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await updateOrganizationDetails({
        organizationId: editingId,
        name: editName,
        industry: editIndustry,
        size: editSize,
      });
      setEditingId("");
      setNotice("Tenant details updated.");
      await loadDashboard();
    } catch (err: any) {
      setError(err?.message || "Could not update tenant.");
    } finally {
      setBusy(false);
    }
  }

  function openTenant(orgId: string, path = "/app") {
    window.localStorage.setItem("orfice.activeOrgId", orgId);
    router.push(path);
  }

  async function handleGrantSuperAdmin(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await setSuperAdmin({ email: superAdminEmail, enabled: true });
      setSuperAdminEmail("");
      setNotice(`Granted Super Admin to ${res.email}. They must sign out and back in to refresh their token.`);
      await loadDashboard();
    } catch (err: any) {
      setError(err?.message || "Could not grant Super Admin.");
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleUserSuperAdmin(user: AdminPlatformUser) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await setSuperAdmin({ email: user.email, enabled: !user.superAdmin });
      setNotice(
        !user.superAdmin
          ? `Granted Super Admin to ${user.email}.`
          : `Revoked Super Admin from ${user.email}.`
      );
      await loadDashboard();
    } catch (err: any) {
      setError(err?.message || "Could not update Super Admin claim.");
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleUserDisabled(user: AdminPlatformUser) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await setUserDisabled({ targetUid: user.uid, disabled: !user.disabled });
      setNotice(!user.disabled ? `Disabled user ${user.email}.` : `Enabled user ${user.email}.`);
      await loadDashboard();
    } catch (err: any) {
      setError(err?.message || "Could not update user status.");
    } finally {
      setBusy(false);
    }
  }

  async function handleRevokeInvitation(inv: AdminPendingInvitation) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await revokeInvitation({ organizationId: inv.organizationId, invitationId: inv.id });
      setNotice(`Revoked invitation for ${inv.email}.`);
      await loadDashboard();
    } catch (err: any) {
      setError(err?.message || "Could not revoke invitation.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDownloadBackup() {
    if (!auth?.currentUser) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const idToken = await auth.currentUser.getIdToken();
      const res = await fetch("/api/admin/backup", {
        headers: { Authorization: `Bearer ${idToken}` },
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body?.error?.message || "Could not export backup.");
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `orfice-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      setNotice("Full JSON backup downloaded.");
    } catch (err: any) {
      setError(err?.message || "Backup download failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handleRunCron() {
    if (!auth?.currentUser) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const idToken = await auth.currentUser.getIdToken();
      const res = await fetch("/api/cron/run", {
        method: "POST",
        headers: { Authorization: `Bearer ${idToken}` },
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(body?.error?.message || "Could not run scheduled tasks.");
      }
      setNotice(
        `Scanned ${body.data.organizationsScanned} org(s): triggered ${body.data.rulesTriggered} automation rule(s), sent ${body.data.reportsSent} scheduled report(s).`
      );
    } catch (err: any) {
      setError(err?.message || "Cron trigger failed.");
    } finally {
      setBusy(false);
    }
  }

  if (authorized === null) {
    return <main className="container">Loading Super Admin Portal…</main>;
  }

  if (!authorized) {
    return (
      <main className="container">
        <section className="panel">
          <h1 style={{ marginTop: 0 }}>Access denied</h1>
          <p className="muted">This Admin Portal is restricted to platform Super Admins.</p>
        </section>
      </main>
    );
  }

  const currentUid = auth?.currentUser?.uid || "";

  return (
    <main className="container">
      <div className="section-head">
        <div>
          <p className="muted" style={{ margin: "0 0 6px" }}>PLATFORM ADMINISTRATION</p>
          <h1>Super Admin Portal</h1>
          <p className="muted">Inspect all tenants, enable or disable workspaces, manage platform users, and audit activity.</p>
        </div>
        <div className="row" style={{ flexWrap: "wrap" }}>
          <button className="btn secondary" disabled={busy} onClick={handleRunCron}>
            Run automations & reports
          </button>
          <button className="btn secondary" disabled={busy} onClick={handleDownloadBackup}>
            Download backup (JSON)
          </button>
          <button className="btn secondary" disabled={busy} onClick={() => loadDashboard()}>
            Refresh data
          </button>
        </div>
      </div>

      {error && <p className="error">{error}</p>}
      {notice && <p className="success">{notice}</p>}

      <div className="grid" style={{ gridTemplateColumns: "repeat(4, minmax(0, 1fr))" }}>
        <div className="stat">
          <span className="muted">Total tenants</span>
          <strong>{tenants.length}</strong>
          <span className="muted">{activeCount} active · {disabledCount} disabled</span>
        </div>
        <div className="stat">
          <span className="muted">Platform users</span>
          <strong>{users.length}</strong>
          <span className="muted">{users.filter((u) => u.superAdmin).length} super admins</span>
        </div>
        <div className="stat">
          <span className="muted">Pending invites</span>
          <strong>{invitations.length}</strong>
          <span className="muted">Across all tenants</span>
        </div>
        <div className="stat">
          <span className="muted">Total members</span>
          <strong>{tenants.reduce((sum, t) => sum + t.memberCount, 0)}</strong>
          <span className="muted">{tenants.reduce((sum, t) => sum + t.taskCount, 0)} tasks</span>
        </div>
      </div>

      <section className="panel" style={{ marginTop: 20 }}>
        <div className="section-head" style={{ marginBottom: 12 }}>
          <h2 style={{ margin: 0 }}>All tenants</h2>
          <div className="row">
            <input
              aria-label="Search tenants"
              placeholder="Search name, slug, owner…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              style={{ border: "1px solid #dce1ea", borderRadius: 10, padding: "9px 12px", minWidth: 220 }}
            />
            <select
              aria-label="Filter status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as any)}
              style={{ border: "1px solid #dce1ea", borderRadius: 10, padding: "9px 12px", background: "white" }}
            >
              <option value="all">All statuses</option>
              <option value="active">Active only</option>
              <option value="disabled">Disabled only</option>
            </select>
          </div>
        </div>

        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Organisation</th>
                <th>Owner</th>
                <th>Usage</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredTenants.map((t) => (
                <tr key={t.id}>
                  <td>
                    <b>{t.name}</b>
                    <div className="muted" style={{ fontSize: 12 }}>
                      orfice.ucomp.online/{t.slug} {t.industry ? `· ${t.industry}` : ""} {t.size ? `· ${t.size}` : ""}
                    </div>
                  </td>
                  <td>
                    <div>{t.ownerEmail || "—"}</div>
                    <small className="muted">{t.ownerUid.slice(0, 10)}…</small>
                  </td>
                  <td>
                    <span>{t.memberCount} members</span>
                    <div className="muted" style={{ fontSize: 12 }}>
                      {t.departmentCount} depts · {t.taskCount} tasks
                    </div>
                  </td>
                  <td>
                    <span
                      className="pill"
                      style={
                        t.status === "disabled"
                          ? { background: "#fff1f0", color: "#b42318" }
                          : { background: "#ecfdf3", color: "#067647" }
                      }
                    >
                      {t.status}
                    </span>
                    {t.status === "disabled" && t.disabledReason && (
                      <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>{t.disabledReason}</div>
                    )}
                  </td>
                  <td>
                    <div className="row" style={{ justifyContent: "flex-start", flexWrap: "wrap", gap: 8 }}>
                      <button className="btn secondary" onClick={() => openTenant(t.id, "/app")}>
                        Open
                      </button>
                      <button className="btn secondary" onClick={() => openTenant(t.id, "/app/workforce")}>
                        Workforce
                      </button>
                      <button className="btn secondary" onClick={() => startEdit(t)}>
                        Edit
                      </button>
                      {t.status === "active" && (
                        <input
                          aria-label={`Disable reason for ${t.name}`}
                          placeholder="Reason (optional)"
                          value={disableReasons[t.id] || ""}
                          onChange={(e) => setDisableReasons((r) => ({ ...r, [t.id]: e.target.value }))}
                          style={{ border: "1px solid #dce1ea", borderRadius: 8, padding: "7px 9px", width: 130 }}
                        />
                      )}
                      <button
                        className="btn"
                        disabled={busy}
                        style={t.status === "active" ? { background: "#b42318" } : { background: "#067647" }}
                        onClick={() => handleToggleTenant(t)}
                      >
                        {t.status === "disabled" ? "Enable" : "Disable"}
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
              {!filteredTenants.length && (
                <tr>
                  <td colSpan={5} className="muted">No matching tenants found.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {editingId && (
          <form onSubmit={saveEdit} style={{ marginTop: 18, paddingTop: 18, borderTop: "1px solid var(--line)" }}>
            <h3 style={{ marginTop: 0 }}>Edit tenant</h3>
            <div className="grid">
              <div className="field">
                <label>Organisation name</label>
                <input required minLength={2} value={editName} onChange={(e) => setEditName(e.target.value)} />
              </div>
              <div className="field">
                <label>Industry</label>
                <input value={editIndustry} onChange={(e) => setEditIndustry(e.target.value)} />
              </div>
              <div className="field">
                <label>Size</label>
                <select value={editSize} onChange={(e) => setEditSize(e.target.value)}>
                  <option>1-10</option>
                  <option>11-50</option>
                  <option>51-200</option>
                  <option>201-500</option>
                  <option>501-1000</option>
                  <option>1000+</option>
                </select>
              </div>
            </div>
            <div className="row" style={{ justifyContent: "flex-start" }}>
              <button className="btn" disabled={busy}>Save changes</button>
              <button type="button" className="btn secondary" onClick={() => setEditingId("")}>Cancel</button>
            </div>
          </form>
        )}
      </section>

      <div className="grid" style={{ gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr)", marginTop: 20 }}>
        <section className="panel">
          <h2 style={{ marginTop: 0 }}>Create tenant workspace</h2>
          <form onSubmit={handleCreateTenant}>
            <div className="field">
              <label>Organisation name</label>
              <input required minLength={2} value={newName} onChange={(e) => updateNewName(e.target.value)} placeholder="e.g. Acme Logistics" />
            </div>
            <div className="field">
              <label>Workspace address</label>
              <input required pattern="[a-z0-9]+(-[a-z0-9]+)*" value={newSlug} onChange={(e) => setNewSlug(e.target.value.toLowerCase())} />
              <small className="muted">orfice.ucomp.online/{newSlug || "your-company"}</small>
            </div>
            <div className="grid" style={{ gridTemplateColumns: "1fr 1fr" }}>
              <div className="field">
                <label>Industry</label>
                <input value={newIndustry} onChange={(e) => setNewIndustry(e.target.value)} placeholder="Technology" />
              </div>
              <div className="field">
                <label>Size</label>
                <select value={newSize} onChange={(e) => setNewSize(e.target.value)}>
                  <option>1-10</option>
                  <option>11-50</option>
                  <option>51-200</option>
                  <option>201-500</option>
                  <option>501-1000</option>
                  <option>1000+</option>
                </select>
              </div>
            </div>
            <div className="field">
              <label>Owner email (optional — leave blank to own it yourself)</label>
              <input
                type="email"
                value={newOwnerEmail}
                onChange={(e) => setNewOwnerEmail(e.target.value)}
                placeholder="owner@company.com"
              />
            </div>
            <button className="btn" disabled={busy}>Create tenant</button>
          </form>
          {ownerSetupLink && (
            <div className="panel" style={{ marginTop: 12, background: "#f7f9ff" }}>
              <strong style={{ fontSize: 13 }}>New owner password setup link</strong>
              <div className="muted" style={{ fontSize: 12, wordBreak: "break-all", marginTop: 4 }}>
                {ownerSetupLink}
              </div>
            </div>
          )}
        </section>

        <section className="panel">
          <h2 style={{ marginTop: 0 }}>Grant Super Admin access</h2>
          <p className="muted">Promote any registered Firebase Auth account to platform Super Admin.</p>
          <form onSubmit={handleGrantSuperAdmin}>
            <div className="field">
              <label>User email address</label>
              <input
                type="email"
                required
                value={superAdminEmail}
                onChange={(e) => setSuperAdminEmail(e.target.value)}
                placeholder="colleague@orfice.ucomp.online"
              />
            </div>
            <button className="btn" disabled={busy}>Grant Super Admin</button>
          </form>

          <h3 style={{ marginTop: 26 }}>Pending invitations ({invitations.length})</h3>
          {!invitations.length && <p className="muted">No pending invitations across tenants.</p>}
          {invitations.map((inv) => (
            <div key={inv.id} className="row" style={{ padding: "10px 0", borderBottom: "1px solid var(--line)" }}>
              <div>
                <b>{inv.email}</b>
                <div className="muted" style={{ fontSize: 12 }}>
                  {inv.organizationName} · {inv.role.replaceAll("_", " ")}
                </div>
              </div>
              <button className="btn secondary" disabled={busy} onClick={() => handleRevokeInvitation(inv)}>
                Revoke
              </button>
            </div>
          ))}
        </section>
      </div>

      <section className="panel" style={{ marginTop: 20 }}>
        <h2 style={{ marginTop: 0 }}>Platform users</h2>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>User</th>
                <th>Platform role</th>
                <th>Account status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {users.map((u) => {
                const isSelf = u.uid === currentUid;
                return (
                  <tr key={u.uid}>
                    <td>
                      <div className="row" style={{ justifyContent: "flex-start" }}>
                        <Avatar name={u.displayName} email={u.email} photoURL={u.photoURL} size={34} />
                        <div>
                          <b>{u.displayName || "User"}</b>
                          <div className="muted">{u.email}</div>
                        </div>
                      </div>
                    </td>
                    <td>
                      <span className="pill">{u.superAdmin ? "Super Admin" : "Standard"}</span>
                    </td>
                    <td>
                      <span
                        className="pill"
                        style={
                          u.disabled
                            ? { background: "#fff1f0", color: "#b42318" }
                            : { background: "#ecfdf3", color: "#067647" }
                        }
                      >
                        {u.disabled ? "disabled" : "active"}
                      </span>
                    </td>
                    <td>
                      <div className="row" style={{ justifyContent: "flex-start" }}>
                        <button
                          className="btn secondary"
                          disabled={busy || (isSelf && u.superAdmin) || !u.email}
                          onClick={() => handleToggleUserSuperAdmin(u)}
                        >
                          {u.superAdmin ? "Revoke Super Admin" : "Make Super Admin"}
                        </button>
                        <button
                          className="btn secondary"
                          disabled={busy || isSelf}
                          onClick={() => handleToggleUserDisabled(u)}
                        >
                          {u.disabled ? "Enable user" : "Disable user"}
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <section className="panel" style={{ marginTop: 20 }}>
        <div className="section-head" style={{ marginBottom: 12 }}>
          <h2 style={{ margin: 0 }}>Tenant audit log</h2>
          <select
            aria-label="Select tenant audit log"
            value={auditOrgId}
            onChange={(e) => setAuditOrgId(e.target.value)}
            style={{ border: "1px solid #dce1ea", borderRadius: 10, padding: "9px 12px", background: "white" }}
          >
            {tenants.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name} ({t.status})
              </option>
            ))}
          </select>
        </div>
        {!auditLogs.length && <p className="muted">No audit events recorded for this tenant yet.</p>}
        <div className="table-wrap">
          {auditLogs.length > 0 && (
            <table className="table">
              <thead>
                <tr>
                  <th>Action</th>
                  <th>Actor UID</th>
                  <th>Target</th>
                  <th>Time</th>
                </tr>
              </thead>
              <tbody>
                {auditLogs.map((log) => (
                  <tr key={log.id}>
                    <td><b>{log.action}</b>{log.reason ? <div className="muted">{log.reason}</div> : null}</td>
                    <td className="muted">{log.actorUid || "—"}</td>
                    <td className="muted">{log.targetEmail || log.targetId || "—"}</td>
                    <td className="muted">
                      {log.createdAt?.toDate ? log.createdAt.toDate().toLocaleString() : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </section>
    </main>
  );
}
