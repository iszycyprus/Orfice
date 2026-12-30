"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { collection, getDocs, orderBy, query } from "firebase/firestore";
import { auth, db } from "@/lib/firebase/client";
import {
  addMemberDocument,
  createBranch,
  inviteMember,
  listOrganizationInvitations,
  manageMember,
  offboardMember,
  provisionMember,
  revokeInvitation,
  updateMemberEmployment,
  updateMemberPhoto,
  updateMyProfile,
} from "@/lib/firebase/callables";
import { uploadMediaToCloudinary } from "@/lib/firebase/uploads";
import { resolveActiveOrganization } from "@/lib/firebase/workspace";
import { PasswordInput } from "@/components/password-input";
import { Avatar } from "@/components/avatar";
import { EmptyWorkspace } from "@/components/empty-workspace";

const assignableRoles = [
  "executive",
  "department_head",
  "team_lead",
  "project_manager",
  "hr_admin",
  "staff",
  "external_collaborator",
];

export default function WorkforcePage() {
  const [orgId, setOrgId] = useState("");
  const [superAdmin, setSuperAdmin] = useState(false);
  const [members, setMembers] = useState<any[]>([]);
  const [departments, setDepartments] = useState<any[]>([]);
  const [branches, setBranches] = useState<any[]>([]);
  const [pendingInvites, setPendingInvites] = useState<
    Array<{ id: string; email: string; role: string; jobTitle: string; departmentId: string | null }>
  >([]);

  const [onboardingMode, setOnboardingMode] = useState<"invite" | "provision">("invite");
  const [email, setEmail] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [role, setRole] = useState("staff");
  const [title, setTitle] = useState("");
  const [departmentId, setDepartmentId] = useState("");
  const [temporaryPassword, setTemporaryPassword] = useState("");
  const [generatedLink, setGeneratedLink] = useState("");
  const [generatedLinkLabel, setGeneratedLinkLabel] = useState("");

  // Branch form
  const [branchName, setBranchName] = useState("");
  const [branchLocation, setBranchLocation] = useState("");
  const [branchAddress, setBranchAddress] = useState("");

  // Selected member dossier (documents, history, employment, offboarding)
  const [selectedUid, setSelectedUid] = useState("");
  const [memberHistory, setMemberHistory] = useState<any[]>([]);
  const [memberDocs, setMemberDocs] = useState<any[]>([]);
  const [docTitle, setDocTitle] = useState("");
  const [docCategory, setDocCategory] = useState("contract");
  const [docUrl, setDocUrl] = useState("");
  const [docFile, setDocFile] = useState<File | null>(null);
  const [exitReason, setExitReason] = useState("");

  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [myPhotoUrl, setMyPhotoUrl] = useState("");
  const [myPhotoFile, setMyPhotoFile] = useState<File | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const loadDossier = useCallback(async (id: string, memberUid: string) => {
    if (!db || !id || !memberUid) return;
    const [h, docsSnap] = await Promise.all([
      getDocs(query(collection(db, "organizations", id, "members", memberUid, "history"), orderBy("createdAt", "desc"))),
      getDocs(query(collection(db, "organizations", id, "members", memberUid, "documents"), orderBy("createdAt", "desc"))),
    ]);
    setMemberHistory(h.docs.map((x) => ({ id: x.id, ...x.data() })));
    setMemberDocs(docsSnap.docs.map((x) => ({ id: x.id, ...x.data() })));
  }, []);

  const load = useCallback(async () => {
    if (!db || !auth?.currentUser) return;
    const { orgId: id, isSuperAdmin } = await resolveActiveOrganization();
    setSuperAdmin(isSuperAdmin);
    if (!id) {
      setLoaded(true);
      return;
    }
    setOrgId(id);
    const [m, d, b, invRes] = await Promise.all([
      getDocs(collection(db, "organizations", id, "members")),
      getDocs(collection(db, "organizations", id, "departments")),
      getDocs(collection(db, "organizations", id, "branches")),
      listOrganizationInvitations({ organizationId: id }).catch(() => ({ invitations: [] })),
    ]);
    setMembers(m.docs.map((x) => ({ uid: x.id, ...x.data() })));
    setDepartments(d.docs.map((x) => ({ id: x.id, ...x.data() })));
    setBranches(b.docs.map((x) => ({ id: x.id, ...x.data() })));
    setPendingInvites(invRes.invitations);
    setName(auth.currentUser.displayName || "");
    setMyPhotoUrl(auth.currentUser.photoURL || "");
    setLoaded(true);
  }, []);

  useEffect(() => {
    load().catch((e) => setError(e.message));
  }, [load]);

  async function submitOnboarding(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    setGeneratedLink("");
    setGeneratedLinkLabel("");
    try {
      if (onboardingMode === "invite") {
        const res = await inviteMember({
          organizationId: orgId,
          email,
          role,
          jobTitle: title,
          departmentId: departmentId || undefined,
        });
        setNotice(
          res.emailSent
            ? "Invitation email sent. You can also share the link below."
            : "Invitation link created. Share the link below with the employee."
        );
        if (res.inviteUrl) {
          setGeneratedLink(res.inviteUrl);
          setGeneratedLinkLabel("Employee invite link");
        }
      } else {
        const res = await provisionMember({
          organizationId: orgId,
          email,
          displayName,
          role,
          jobTitle: title,
          departmentId: departmentId || undefined,
          temporaryPassword: temporaryPassword || undefined,
        });
        setNotice(`${res.email} added to the workspace.`);
        if (res.setupLink) {
          setGeneratedLink(res.setupLink);
          setGeneratedLinkLabel("Password setup link for employee");
        }
      }
      setEmail("");
      setDisplayName("");
      setTitle("");
      setTemporaryPassword("");
      await load();
    } catch (e: any) {
      setError(e.message || "Could not onboard employee.");
    } finally {
      setBusy(false);
    }
  }

  async function manage(
    uid: string,
    action: "suspend" | "reinstate" | "assign_department" | "change_role",
    extra: any = {}
  ) {
    setError("");
    setNotice("");
    try {
      await manageMember({ organizationId: orgId, memberUid: uid, action, ...extra });
      setNotice("Employee record updated.");
      await load();
    } catch (e: any) {
      setError(e.message || "Action failed.");
    }
  }

  async function updateEmployment(memberRow: any, patch: { branchId?: string | null; managerUid?: string | null }) {
    setError("");
    setNotice("");
    try {
      await updateMemberEmployment({
        organizationId: orgId,
        memberUid: memberRow.uid,
        branchId: patch.branchId !== undefined ? patch.branchId : memberRow.branchId || null,
        managerUid: patch.managerUid !== undefined ? patch.managerUid : memberRow.managerUid || null,
        employmentType: memberRow.employmentType || "full_time",
        jobTitle: memberRow.jobTitle || "",
      });
      setNotice("Reporting / branch updated.");
      await load();
    } catch (e: any) {
      setError(e.message || "Update failed.");
    }
  }

  async function handleCreateBranch(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await createBranch({ organizationId: orgId, name: branchName, location: branchLocation, address: branchAddress });
      setBranchName("");
      setBranchLocation("");
      setBranchAddress("");
      setNotice("Branch created.");
      await load();
    } catch (e: any) {
      setError(e.message || "Could not create branch.");
    } finally {
      setBusy(false);
    }
  }

  async function handleAddDoc(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedUid) return;
    setBusy(true);
    setError("");
    try {
      let url = docUrl.trim();
      let publicId = "";
      if (docFile) {
        const uploaded = await uploadMediaToCloudinary(docFile, `orfice/${orgId}/members/${selectedUid}/documents`);
        url = uploaded.url;
        publicId = uploaded.publicId;
      }
      if (!url) throw new Error("Upload a file or enter a document URL.");
      await addMemberDocument({
        organizationId: orgId,
        memberUid: selectedUid,
        title: docTitle || docFile?.name || "Document",
        category: docCategory,
        url,
        publicId: publicId || undefined,
      });
      setDocTitle("");
      setDocUrl("");
      setDocFile(null);
      setNotice("Document record saved.");
      await loadDossier(orgId, selectedUid);
    } catch (e: any) {
      setError(e.message || "Could not save document.");
    } finally {
      setBusy(false);
    }
  }

  async function handleStaffPhotoUpload(file: File | null) {
    if (!file || !selectedUid) return;
    setBusy(true);
    setError("");
    try {
      const uploaded = await uploadMediaToCloudinary(file, `orfice/profiles/${selectedUid}`);
      await updateMemberPhoto({
        organizationId: orgId,
        memberUid: selectedUid,
        photoURL: uploaded.url,
        photoPublicId: uploaded.publicId,
      });
      if (auth?.currentUser?.uid === selectedUid) {
        await auth.currentUser.reload();
        window.dispatchEvent(new Event("orfice:profile-updated"));
      }
      setNotice("Staff profile picture updated.");
      await load();
    } catch (e: any) {
      setError(e.message || "Could not upload staff profile picture.");
    } finally {
      setBusy(false);
    }
  }

  async function handleOffboard(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedUid) return;
    setBusy(true);
    setError("");
    try {
      await offboardMember({ organizationId: orgId, memberUid: selectedUid, exitReason });
      setExitReason("");
      setNotice("Employee offboarded.");
      await load();
    } catch (e: any) {
      setError(e.message || "Offboarding failed.");
    } finally {
      setBusy(false);
    }
  }

  async function revoke(invitationId: string) {
    setError("");
    setNotice("");
    try {
      await revokeInvitation({ organizationId: orgId, invitationId });
      setNotice("Invitation revoked.");
      await load();
    } catch (e: any) {
      setError(e.message || "Could not revoke invitation.");
    }
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      let photoURL = myPhotoUrl;
      let photoPublicId = "";
      if (myPhotoFile && auth?.currentUser) {
        const uploaded = await uploadMediaToCloudinary(myPhotoFile, `orfice/profiles/${auth.currentUser.uid}`);
        photoURL = uploaded.url;
        photoPublicId = uploaded.publicId;
      }
      await updateMyProfile({
        displayName: name,
        phone,
        ...(photoURL ? { photoURL, photoPublicId: photoPublicId || undefined } : {}),
      });
      await auth?.currentUser?.reload();
      window.dispatchEvent(new Event("orfice:profile-updated"));
      if (photoURL) setMyPhotoUrl(photoURL);
      setMyPhotoFile(null);
      setNotice("Profile updated.");
      await load();
    } catch (e: any) {
      setError(e.message || "Could not update profile.");
    } finally {
      setBusy(false);
    }
  }

  function exportCsv() {
    const headers = ["UID", "Name", "Email", "Role", "Status", "Job Title", "Department", "Branch", "Supervisor"];
    const deptMap = new Map(departments.map((d) => [d.id, d.name]));
    const branchMap = new Map(branches.map((b) => [b.id, b.name]));
    const memberMap = new Map(members.map((m) => [m.uid, m.displayName || m.email]));
    const rows = members.map((m) => [
      m.uid,
      m.displayName || "",
      m.email || "",
      m.role || "",
      m.status || "",
      m.jobTitle || "",
      deptMap.get(m.departmentId) || "",
      branchMap.get(m.branchId) || "",
      memberMap.get(m.managerUid) || "",
    ]);
    const csv = [headers, ...rows]
      .map((r) => r.map((v) => `"${String(v).replaceAll('"', '""')}"`).join(","))
      .join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `orfice-workforce-${orgId}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const selectedMember = members.find((m) => m.uid === selectedUid);

  return (
    <main className="container">
      <div className="section-head">
        <div>
          <p className="muted">PEOPLE & ACCESS</p>
          <h1>Workforce</h1>
          <p className="muted">Onboard employees, manage branches, supervisors, documents, offboarding, and exports.</p>
        </div>
        <div className="row">
          <span className="pill">{members.length} members</span>
          <button type="button" className="btn secondary" disabled={!members.length} onClick={exportCsv}>
            Export CSV
          </button>
        </div>
      </div>

      <EmptyWorkspace visible={loaded && !orgId} />
      <section className="panel">
        <div className="section-head" style={{ marginBottom: 14 }}>
          <h2 style={{ margin: 0 }}>Onboard an employee</h2>
          <div className="row">
            <button type="button" className={onboardingMode === "invite" ? "btn" : "btn secondary"} onClick={() => setOnboardingMode("invite")}>
              Invite link / email
            </button>
            <button type="button" className={onboardingMode === "provision" ? "btn" : "btn secondary"} onClick={() => setOnboardingMode("provision")}>
              Add directly
            </button>
          </div>
        </div>

        <form onSubmit={submitOnboarding} className="grid" style={{ gridTemplateColumns: "repeat(2,minmax(0,1fr))" }}>
          {onboardingMode === "provision" && (
            <div className="field">
              <label>Full name</label>
              <input required value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder="Jane Doe" />
            </div>
          )}
          <div className="field">
            <label>Work email</label>
            <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="jane@company.com" />
          </div>
          <div className="field">
            <label>Role</label>
            <select value={role} onChange={(e) => setRole(e.target.value)}>
              <option value="staff">Staff</option>
              <option value="team_lead">Team Lead</option>
              <option value="department_head">Department Head</option>
              <option value="project_manager">Project Manager</option>
              <option value="hr_admin">HR Administrator</option>
              <option value="executive">Executive</option>
            </select>
          </div>
          <div className="field">
            <label>Job title</label>
            <input value={title} onChange={(e) => setTitle(e.target.value)} />
          </div>
          <div className="field">
            <label>Department</label>
            <select value={departmentId} onChange={(e) => setDepartmentId(e.target.value)}>
              <option value="">Unassigned</option>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>{d.name}</option>
              ))}
            </select>
          </div>
          {onboardingMode === "provision" && (
            <div className="field">
              <label>Temporary password (optional — leave blank for reset link)</label>
              <PasswordInput
                minLength={8}
                value={temporaryPassword}
                onChange={(e) => setTemporaryPassword(e.target.value)}
                placeholder="Min 8 characters, or leave empty"
                autoComplete="new-password"
              />
            </div>
          )}
          <div style={{ gridColumn: "1 / -1" }}>
            <button className="btn" disabled={busy || !orgId}>
              {busy ? "Processing…" : onboardingMode === "invite" ? "Create invitation" : "Add employee to workspace"}
            </button>
          </div>
        </form>

        {generatedLink && (
          <div className="panel" style={{ marginTop: 16, background: "#f7f9ff" }}>
            <div className="row" style={{ flexWrap: "wrap" }}>
              <div style={{ flex: 1, minWidth: 240 }}>
                <strong style={{ fontSize: 13 }}>{generatedLinkLabel}</strong>
                <div className="muted" style={{ fontSize: 12, wordBreak: "break-all", marginTop: 4 }}>{generatedLink}</div>
              </div>
              <button
                type="button"
                className="btn secondary"
                onClick={async () => {
                  await navigator.clipboard.writeText(generatedLink);
                  setNotice("Copied link to clipboard.");
                }}
              >
                Copy link
              </button>
            </div>
          </div>
        )}
      </section>

      {error && <p className="error" style={{ marginTop: 14 }}>{error}</p>}
      {notice && <p className="success" style={{ marginTop: 14 }}>{notice}</p>}

      {pendingInvites.length > 0 && (
        <section className="panel" style={{ marginTop: 18 }}>
          <h2 style={{ marginTop: 0 }}>Pending invitations ({pendingInvites.length})</h2>
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Email</th><th>Role</th><th>Job title</th><th>Action</th></tr></thead>
              <tbody>
                {pendingInvites.map((inv) => (
                  <tr key={inv.id}>
                    <td>{inv.email}</td>
                    <td>{inv.role.replaceAll("_", " ")}</td>
                    <td className="muted">{inv.jobTitle || "—"}</td>
                    <td><button className="btn secondary" onClick={() => revoke(inv.id)}>Revoke</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <section className="panel" style={{ marginTop: 18 }}>
        <h2>People directory</h2>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr><th>Employee</th><th>Role</th><th>Department & Branch</th><th>Supervisor</th><th>Status</th><th>Access</th></tr>
            </thead>
            <tbody>
              {members.map((m) => (
                <tr key={m.uid}>
                  <td>
                    <div className="row" style={{ justifyContent: "flex-start" }}>
                      <Avatar name={m.displayName} email={m.email} photoURL={m.photoURL} size={36} />
                      <div>
                        <b>{m.displayName || "Member"}</b>
                        <div className="muted">{m.email}</div>
                        <small>{m.jobTitle || ""}</small>
                      </div>
                    </div>
                  </td>
                  <td>
                    {m.role === "owner" && !superAdmin ? "owner" : (
                      <select value={m.role} onChange={(e) => manage(m.uid, "change_role", { role: e.target.value })}>
                        {m.role === "owner" && <option value="owner">owner</option>}
                        {assignableRoles.map((r) => <option key={r} value={r}>{r.replaceAll("_", " ")}</option>)}
                      </select>
                    )}
                  </td>
                  <td>
                    <div style={{ display: "grid", gap: 6 }}>
                      <select value={m.departmentId || ""} onChange={(e) => manage(m.uid, "assign_department", { departmentId: e.target.value || null })}>
                        <option value="">No department</option>
                        {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                      </select>
                      <select value={m.branchId || ""} onChange={(e) => updateEmployment(m, { branchId: e.target.value || null })}>
                        <option value="">No branch</option>
                        {branches.map((b) => <option key={b.id} value={b.id}>{b.name} ({b.location})</option>)}
                      </select>
                    </div>
                  </td>
                  <td>
                    <select value={m.managerUid || ""} onChange={(e) => updateEmployment(m, { managerUid: e.target.value || null })}>
                      <option value="">No supervisor</option>
                      {members.filter((x) => x.uid !== m.uid).map((x) => (
                        <option key={x.uid} value={x.uid}>{x.displayName || x.email}</option>
                      ))}
                    </select>
                  </td>
                  <td><span className="pill">{m.status}</span></td>
                  <td>
                    <div className="row" style={{ justifyContent: "flex-start" }}>
                      <button
                        className="btn secondary"
                        onClick={() => {
                          setSelectedUid(m.uid);
                          loadDossier(orgId, m.uid).catch(() => {});
                        }}
                      >
                        Dossier
                      </button>
                      {m.status === "suspended" ? (
                        <button className="btn secondary" onClick={() => manage(m.uid, "reinstate")}>Reinstate</button>
                      ) : m.status === "active" ? (
                        <button className="btn secondary" onClick={() => manage(m.uid, "suspend")}>Suspend</button>
                      ) : null}
                    </div>
                  </td>
                </tr>
              ))}
              {!members.length && <tr><td colSpan={6} className="muted">No employees yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>

      {selectedMember && (
        <section className="panel" style={{ marginTop: 18 }}>
          <div className="section-head" style={{ marginBottom: 12 }}>
            <div className="row" style={{ justifyContent: "flex-start" }}>
              <Avatar name={selectedMember.displayName} email={selectedMember.email} photoURL={selectedMember.photoURL} size={48} />
              <div>
                <h2 style={{ margin: 0 }}>Employee dossier: {selectedMember.displayName || selectedMember.email}</h2>
                <p className="muted" style={{ margin: "4px 0 0" }}>Profile photo, documents, employment history, and offboarding</p>
              </div>
            </div>
            <div className="row">
              <label className="btn secondary" style={{ cursor: "pointer" }}>
                Upload staff photo
                <input
                  type="file"
                  accept="image/*"
                  style={{ display: "none" }}
                  onChange={(e) => handleStaffPhotoUpload(e.target.files?.[0] || null)}
                />
              </label>
              <button type="button" className="btn secondary" onClick={() => setSelectedUid("")}>Close</button>
            </div>
          </div>

          <div className="grid" style={{ gridTemplateColumns: "minmax(0,1fr) minmax(0,1fr)" }}>
            <div>
              <h3>Document records ({memberDocs.length})</h3>
              <form onSubmit={handleAddDoc}>
                <div className="field"><label>Document title</label><input required={!docFile} value={docTitle} onChange={(e) => setDocTitle(e.target.value)} placeholder="Employment contract" /></div>
                <div className="field"><label>Category</label><select value={docCategory} onChange={(e) => setDocCategory(e.target.value)}><option value="contract">Contract</option><option value="id">Identity</option><option value="certificate">Certification</option><option value="general">General</option></select></div>
                <div className="field"><label>Upload file via Cloudinary (image/PDF/doc)</label><input type="file" onChange={(e) => setDocFile(e.target.files?.[0] || null)} /></div>
                <div className="field"><label>Or paste document URL</label><input type="url" required={!docFile} value={docUrl} onChange={(e) => setDocUrl(e.target.value)} placeholder="https://..." /></div>
                <button className="btn" disabled={busy}>Add document record</button>
              </form>
              <div style={{ marginTop: 14 }}>
                {memberDocs.map((doc) => (
                  <div key={doc.id} style={{ padding: "8px 0", borderBottom: "1px solid var(--line)" }}>
                    <a href={doc.url} target="_blank" rel="noreferrer"><b>{doc.title}</b></a>
                    <div className="muted" style={{ fontSize: 12 }}>{doc.category}</div>
                  </div>
                ))}
                {!memberDocs.length && <p className="muted">No documents attached yet.</p>}
              </div>
            </div>

            <div>
              <h3>Employment history ({memberHistory.length})</h3>
              {memberHistory.map((h) => (
                <div key={h.id} style={{ padding: "8px 0", borderBottom: "1px solid var(--line)" }}>
                  <b>{h.type}</b>
                  <div className="muted" style={{ fontSize: 12 }}>{h.note || ""}</div>
                </div>
              ))}
              {!memberHistory.length && <p className="muted">No history entries yet.</p>}

              {selectedMember.status !== "offboarded" && (
                <form onSubmit={handleOffboard} style={{ marginTop: 18, paddingTop: 14, borderTop: "1px solid var(--line)" }}>
                  <h3 style={{ marginTop: 0 }}>Offboard employee</h3>
                  <div className="field">
                    <label>Exit reason / notes</label>
                    <input required value={exitReason} onChange={(e) => setExitReason(e.target.value)} placeholder="Resignation / contract end" />
                  </div>
                  <button className="btn" style={{ background: "#b42318" }} disabled={busy}>Offboard employee</button>
                </form>
              )}
            </div>
          </div>
        </section>
      )}

      <div className="grid" style={{ gridTemplateColumns: "minmax(0,1fr) minmax(0,1fr)", marginTop: 18 }}>
        <section className="panel">
          <h2 style={{ marginTop: 0 }}>Branches & locations ({branches.length})</h2>
          <form onSubmit={handleCreateBranch}>
            <div className="field"><label>Branch name</label><input required value={branchName} onChange={(e) => setBranchName(e.target.value)} placeholder="Lagos HQ" /></div>
            <div className="field"><label>City / location</label><input required value={branchLocation} onChange={(e) => setBranchLocation(e.target.value)} placeholder="Lagos, Nigeria" /></div>
            <div className="field"><label>Address (optional)</label><input value={branchAddress} onChange={(e) => setBranchAddress(e.target.value)} placeholder="Victoria Island" /></div>
            <button className="btn secondary" disabled={busy || !orgId}>Add branch</button>
          </form>
          {branches.map((b) => (
            <div key={b.id} style={{ padding: "10px 0", borderBottom: "1px solid var(--line)" }}>
              <b>{b.name}</b> <span className="muted">· {b.location}</span>
            </div>
          ))}
        </section>

        <section className="panel">
          <h2 style={{ marginTop: 0 }}>My profile</h2>
          <div className="row" style={{ justifyContent: "flex-start", marginBottom: 12 }}>
            <Avatar name={name} email={auth?.currentUser?.email} photoURL={myPhotoUrl} size={52} />
            <div className="muted" style={{ fontSize: 13 }}>Upload a profile picture so both your workspace and Super Admins can see it.</div>
          </div>
          <form onSubmit={save}>
            <div className="field"><label>Profile picture (Cloudinary)</label><input type="file" accept="image/*" onChange={(e) => setMyPhotoFile(e.target.files?.[0] || null)} /></div>
            <div className="field"><label>Display name</label><input required value={name} onChange={(e) => setName(e.target.value)} /></div>
            <div className="field"><label>Phone</label><input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+234…" /></div>
            <div className="row" style={{ justifyContent: "flex-start", flexWrap: "wrap" }}>
              <button className="btn secondary" disabled={busy}>Save profile</button>
              <Link href="/app/payroll" className="btn secondary">Bank details & HR inbox</Link>
            </div>
          </form>
        </section>
      </div>
    </main>
  );
}
