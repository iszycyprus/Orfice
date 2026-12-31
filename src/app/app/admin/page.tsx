"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { collection, getDocs, limit, orderBy, query } from "firebase/firestore";
import { auth, db } from "@/lib/firebase/client";
import { isCurrentUserSuperAdmin } from "@/lib/firebase/workspace";
import { Avatar } from "@/components/avatar";
import {
  confirmManualPayment,
  createOrganization,
  getAdminDashboardData,
  revokeInvitation,
  setOrganizationStatus,
  setSuperAdmin,
  setUserDisabled,
  updateOrganizationDetails,
  updatePaymentGatewayKeys,
  updatePlatformBillingAccount,
  type AdminPaymentRequest,
  type AdminPendingInvitation,
  type AdminPlatformUser,
  type AdminTenantSummary,
  type GatewayStatus,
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

  // Platform manual transfer bank account & receipt queue
  const [paymentRequests, setPaymentRequests] = useState<AdminPaymentRequest[]>([]);
  const [ngnBankName, setNgnBankName] = useState("");
  const [ngnAccountNumber, setNgnAccountNumber] = useState("");
  const [ngnAccountName, setNgnAccountName] = useState("");
  const [usdBankName, setUsdBankName] = useState("");
  const [usdAccountNumber, setUsdAccountNumber] = useState("");
  const [usdAccountName, setUsdAccountName] = useState("");
  const [usdRoutingInfo, setUsdRoutingInfo] = useState("");
  const [billingInstructions, setBillingInstructions] = useState("");
  const [gatewayStatus, setGatewayStatus] = useState<GatewayStatus | null>(null);
  const [paystackKeyInput, setPaystackKeyInput] = useState("");
  const [stripeKeyInput, setStripeKeyInput] = useState("");
  const [stripeWebhookInput, setStripeWebhookInput] = useState("");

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
    setPaymentRequests(data.paymentRequests || []);
    setGatewayStatus(data.gatewayStatus || null);
    if (data.billingAccount) {
      setNgnBankName(data.billingAccount.ngnBankName || "");
      setNgnAccountNumber(data.billingAccount.ngnAccountNumber || "");
      setNgnAccountName(data.billingAccount.ngnAccountName || "");
      setUsdBankName(data.billingAccount.usdBankName || "");
      setUsdAccountNumber(data.billingAccount.usdAccountNumber || "");
      setUsdAccountName(data.billingAccount.usdAccountName || "");
      setUsdRoutingInfo(data.billingAccount.usdRoutingInfo || "");
      setBillingInstructions(data.billingAccount.instructions || "");
    }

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

  async function handleSaveBillingAccount(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await updatePlatformBillingAccount({
        ngnBankName,
        ngnAccountNumber,
        ngnAccountName,
        usdBankName,
        usdAccountNumber,
        usdAccountName,
        usdRoutingInfo,
        instructions: billingInstructions,
      });
      setNotice("ORFFICE receiving bank account details saved for tenant transfers.");
      await loadDashboard();
    } catch (err: any) {
      setError(err?.message || "Could not save bank account details.");
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmPayment(req: AdminPaymentRequest, decision: "confirm" | "reject") {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await confirmManualPayment({
        organizationId: req.organizationId,
        submissionId: req.id,
        decision,
      });
      setNotice(
        decision === "confirm"
          ? `Confirmed ${req.organizationName}'s payment and sent congratulatory activation alert.`
          : `Rejected payment receipt from ${req.organizationName}.`
      );
      await loadDashboard();
    } catch (err: any) {
      setError(err?.message || "Could not process payment confirmation.");
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveGatewayKeys(e: React.FormEvent) {
    e.preventDefault();
    if (!paystackKeyInput.trim() && !stripeKeyInput.trim() && !stripeWebhookInput.trim()) {
      setError("Enter at least one Paystack or Stripe key to save.");
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const updated = await updatePaymentGatewayKeys({
        paystackSecretKey: paystackKeyInput.trim() || undefined,
        stripeSecretKey: stripeKeyInput.trim() || undefined,
        stripeWebhookSecret: stripeWebhookInput.trim() || undefined,
      });
      setGatewayStatus(updated);
      setPaystackKeyInput("");
      setStripeKeyInput("");
      setStripeWebhookInput("");
      setNotice("Payment gateway keys encrypted and saved securely on the server.");
    } catch (err: any) {
      setError(err?.message || "Could not save payment gateway keys.");
    } finally {
      setBusy(false);
    }
  }

  async function handleClearGatewayKey(target: "paystack" | "stripe" | "stripeWebhook") {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const updated = await updatePaymentGatewayKeys({
        clearPaystack: target === "paystack",
        clearStripe: target === "stripe",
        clearStripeWebhook: target === "stripeWebhook",
      });
      setGatewayStatus(updated);
      setNotice("Gateway key removed from server storage.");
    } catch (err: any) {
      setError(err?.message || "Could not remove gateway key.");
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
          <div>
            <h2 style={{ margin: 0 }}>Manual Transfer Confirmations ({paymentRequests.filter((p) => p.status === "pending").length} pending)</h2>
            <p className="muted" style={{ margin: "4px 0 0", fontSize: 13 }}>
              Verify uploaded tenant receipts within the 15-minute window to activate their workspace and send a congratulatory alert.
            </p>
          </div>
        </div>
        <div className="table-wrap" style={{ marginBottom: 22 }}>
          <table className="table">
            <thead>
              <tr><th>Organisation</th><th>Plan & Amount</th><th>Sender / Ref</th><th>Receipt</th><th>Status</th><th>Action</th></tr>
            </thead>
            <tbody>
              {paymentRequests.map((req) => (
                <tr key={req.id}>
                  <td>
                    <b>{req.organizationName}</b>
                    <div className="muted" style={{ fontSize: 12 }}>{req.submittedByEmail}</div>
                  </td>
                  <td>
                    <b>{req.plan}</b> ({req.interval})
                    <div className="muted" style={{ fontSize: 12 }}>{req.currency} {Number(req.amount || 0).toLocaleString()}</div>
                  </td>
                  <td className="muted" style={{ fontSize: 12 }}>
                    {req.senderName || "—"} {req.reference ? `· Ref: ${req.reference}` : ""}
                  </td>
                  <td>
                    <a href={req.receiptUrl} target="_blank" rel="noreferrer" className="btn secondary" style={{ padding: "5px 9px", fontSize: 12 }}>
                      View Receipt
                    </a>
                  </td>
                  <td>
                    <span
                      className="pill"
                      style={
                        req.status === "confirmed"
                          ? { background: "#ecfdf3", color: "#067647" }
                          : req.status === "rejected"
                          ? { background: "#fff1f0", color: "#b42318" }
                          : { background: "#fff8eb", color: "#b54708" }
                      }
                    >
                      {req.status}
                    </span>
                  </td>
                  <td>
                    {req.status === "pending" && (
                      <div className="row" style={{ justifyContent: "flex-start", gap: 6 }}>
                        <button className="btn" disabled={busy} onClick={() => handleConfirmPayment(req, "confirm")}>
                          Confirm & Activate
                        </button>
                        <button className="btn secondary" disabled={busy} onClick={() => handleConfirmPayment(req, "reject")}>
                          Reject
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
              {!paymentRequests.length && (
                <tr><td colSpan={6} className="muted">No manual bank transfer receipts submitted yet.</td></tr>
              )}
            </tbody>
          </table>
        </div>

        <h3 style={{ marginTop: 0 }}>ORFFICE Receiving Bank Accounts (Shown to Tenants)</h3>
        <form onSubmit={handleSaveBillingAccount}>
          <div className="grid">
            <div className="field"><label>NGN Bank Name *</label><input required value={ngnBankName} onChange={(e) => setNgnBankName(e.target.value)} placeholder="e.g. GTBank / Zenith / Moniepoint" /></div>
            <div className="field"><label>NGN Account Number *</label><input required value={ngnAccountNumber} onChange={(e) => setNgnAccountNumber(e.target.value)} placeholder="0123456789" /></div>
            <div className="field"><label>NGN Account Name *</label><input required value={ngnAccountName} onChange={(e) => setNgnAccountName(e.target.value)} placeholder="ORFFICE Technologies Ltd" /></div>
          </div>
          <div className="grid">
            <div className="field"><label>USD Bank Name (optional)</label><input value={usdBankName} onChange={(e) => setUsdBankName(e.target.value)} placeholder="e.g. Mercury / Wise / Access USD" /></div>
            <div className="field"><label>USD Account / IBAN (optional)</label><input value={usdAccountNumber} onChange={(e) => setUsdAccountNumber(e.target.value)} placeholder="Account or IBAN" /></div>
            <div className="field"><label>USD Account Name (optional)</label><input value={usdAccountName} onChange={(e) => setUsdAccountName(e.target.value)} placeholder="Beneficiary name" /></div>
          </div>
          <div className="grid" style={{ gridTemplateColumns: "1fr 1fr" }}>
            <div className="field"><label>USD Routing / SWIFT (optional)</label><input value={usdRoutingInfo} onChange={(e) => setUsdRoutingInfo(e.target.value)} placeholder="Routing / SWIFT / Sort code" /></div>
            <div className="field"><label>Transfer Instructions (optional)</label><input value={billingInstructions} onChange={(e) => setBillingInstructions(e.target.value)} placeholder="Include your company name as transfer narration" /></div>
          </div>
          <button className="btn" disabled={busy}>Save ORFFICE Bank Accounts</button>
        </form>
      </section>

      <section className="panel" style={{ marginTop: 20 }}>
        <div className="section-head" style={{ marginBottom: 12 }}>
          <div>
            <h2 style={{ margin: 0 }}>Payment Gateway Keys (Paystack &amp; Stripe)</h2>
            <p className="muted" style={{ margin: "4px 0 0" }}>
              Enter or rotate your live/test Paystack &amp; Stripe keys directly here without touching code or environment files. Keys are AES-256-GCM encrypted server-side and never returned unmasked.
            </p>
          </div>
        </div>

        <div className="grid-3" style={{ marginBottom: 14 }}>
          <div className="panel" style={{ padding: 12 }}>
            <div className="muted" style={{ fontSize: 12 }}>Paystack Secret Key</div>
            <div style={{ fontWeight: 700, marginTop: 4 }}>
              {gatewayStatus?.paystackConfigured ? `Configured (${gatewayStatus.paystackMasked})` : "Not configured"}
            </div>
            {gatewayStatus?.paystackConfigured && (
              <button
                type="button"
                className="btn ghost"
                style={{ marginTop: 8, padding: "4px 10px", fontSize: 12 }}
                disabled={busy}
                onClick={() => handleClearGatewayKey("paystack")}
              >
                Clear key
              </button>
            )}
          </div>
          <div className="panel" style={{ padding: 12 }}>
            <div className="muted" style={{ fontSize: 12 }}>Stripe Secret Key</div>
            <div style={{ fontWeight: 700, marginTop: 4 }}>
              {gatewayStatus?.stripeConfigured ? `Configured (${gatewayStatus.stripeMasked})` : "Not configured"}
            </div>
            {gatewayStatus?.stripeConfigured && (
              <button
                type="button"
                className="btn ghost"
                style={{ marginTop: 8, padding: "4px 10px", fontSize: 12 }}
                disabled={busy}
                onClick={() => handleClearGatewayKey("stripe")}
              >
                Clear key
              </button>
            )}
          </div>
          <div className="panel" style={{ padding: 12 }}>
            <div className="muted" style={{ fontSize: 12 }}>Stripe Webhook Secret</div>
            <div style={{ fontWeight: 700, marginTop: 4 }}>
              {gatewayStatus?.stripeWebhookConfigured ? `Configured (${gatewayStatus.stripeWebhookMasked})` : "Not configured"}
            </div>
            {gatewayStatus?.stripeWebhookConfigured && (
              <button
                type="button"
                className="btn ghost"
                style={{ marginTop: 8, padding: "4px 10px", fontSize: 12 }}
                disabled={busy}
                onClick={() => handleClearGatewayKey("stripeWebhook")}
              >
                Clear key
              </button>
            )}
          </div>
        </div>

        <form onSubmit={handleSaveGatewayKeys} className="stack">
          <div className="grid-3">
            <label className="field">
              <span>New Paystack Secret Key</span>
              <input
                type="password"
                autoComplete="new-password"
                value={paystackKeyInput}
                onChange={(e) => setPaystackKeyInput(e.target.value)}
                placeholder="sk_live_... or sk_test_..."
              />
            </label>
            <label className="field">
              <span>New Stripe Secret Key</span>
              <input
                type="password"
                autoComplete="new-password"
                value={stripeKeyInput}
                onChange={(e) => setStripeKeyInput(e.target.value)}
                placeholder="sk_live_... or rk_live_..."
              />
            </label>
            <label className="field">
              <span>New Stripe Webhook Secret</span>
              <input
                type="password"
                autoComplete="new-password"
                value={stripeWebhookInput}
                onChange={(e) => setStripeWebhookInput(e.target.value)}
                placeholder="whsec_..."
              />
            </label>
          </div>
          <div>
            <button className="btn" disabled={busy}>
              Save Encrypted Gateway Keys
            </button>
          </div>
        </form>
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
