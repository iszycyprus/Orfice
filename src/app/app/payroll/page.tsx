"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { collection, doc, getDoc, getDocs, orderBy, query, where } from "firebase/firestore";
import { auth, db } from "@/lib/firebase/client";
import {
  markNotificationRead,
  markSalaryPaid,
  respondToHrDocument,
  saveHrDocument,
  setPayrollOfficer,
  upsertMyBankDetails,
} from "@/lib/firebase/callables";
import { resolveActiveOrganization } from "@/lib/firebase/workspace";
import { uploadMediaToCloudinary } from "@/lib/firebase/uploads";
import { buildPartlyFilledHrTemplate, HR_KIND_OPTIONS } from "@/lib/hr-templates";
import { Avatar } from "@/components/avatar";
import { EmptyWorkspace } from "@/components/empty-workspace";
import type {
  BankAccountDetails,
  HrDocumentKind,
  HrDocumentRecord,
  Member,
  OrgNotification,
  SalaryPaymentRecord,
} from "@/lib/types";

type TabKey = "inbox" | "supervisor" | "payroll";

const SUPERVISOR_ROLES = new Set([
  "owner",
  "executive",
  "hr_admin",
  "department_head",
  "team_lead",
  "project_manager",
]);

function currentMonthValue(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  return `${y}-${m}`;
}

export default function PayrollAndHrPage() {
  const [tab, setTab] = useState<TabKey>("inbox");
  const [orgId, setOrgId] = useState("");
  const [orgName, setOrgName] = useState("Organisation");
  const [orgCurrency, setOrgCurrency] = useState("NGN");
  const [isSuperAdmin, setIsSuperAdmin] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const [members, setMembers] = useState<Member[]>([]);
  const [departments, setDepartments] = useState<Array<{ id: string; name: string }>>([]);
  const [branches, setBranches] = useState<Array<{ id: string; name: string; location?: string }>>([]);
  const [myBank, setMyBank] = useState<BankAccountDetails | null>(null);
  const [bankAccountsMap, setBankAccountsMap] = useState<Record<string, BankAccountDetails>>({});
  const [hrDocuments, setHrDocuments] = useState<HrDocumentRecord[]>([]);
  const [salaryPayments, setSalaryPayments] = useState<SalaryPaymentRecord[]>([]);
  const [notifications, setNotifications] = useState<OrgNotification[]>([]);

  // Staff bank account form
  const [bankName, setBankName] = useState("");
  const [accountNumber, setAccountNumber] = useState("");
  const [accountName, setAccountName] = useState("");
  const [bankCode, setBankCode] = useState("");
  const [taxId, setTaxId] = useState("");
  const [bankNotes, setBankNotes] = useState("");
  const [bankProofFile, setBankProofFile] = useState<File | null>(null);

  // Selected HR doc viewer / response
  const [activeHrDoc, setActiveHrDoc] = useState<HrDocumentRecord | null>(null);
  const [replyText, setReplyText] = useState("");

  // Supervisor partly-filled HR letter / query / payslip form
  const [editingDocId, setEditingDocId] = useState("");
  const [docKind, setDocKind] = useState<HrDocumentKind>("appointment_letter");
  const [recipientUid, setRecipientUid] = useState("");
  const [assignedToUid, setAssignedToUid] = useState("");
  const [docTitle, setDocTitle] = useState("");
  const [docBody, setDocBody] = useState("");
  const [payPeriod, setPayPeriod] = useState(currentMonthValue());
  const [basicSalary, setBasicSalary] = useState("0");
  const [allowances, setAllowances] = useState("0");
  const [deductions, setDeductions] = useState("0");
  const [effectiveDate, setEffectiveDate] = useState("");
  const [responseDeadline, setResponseDeadline] = useState("");
  const [docFile, setDocFile] = useState<File | null>(null);

  // Monthly salary disbursement (CFO / Assigned Payroll Officer)
  const [payMonth, setPayMonth] = useState(currentMonthValue());
  const [rowAmount, setRowAmount] = useState<Record<string, string>>({});
  const [rowRef, setRowRef] = useState<Record<string, string>>({});
  const [rowNote, setRowNote] = useState<Record<string, string>>({});
  const [selectedOfficerUid, setSelectedOfficerUid] = useState("");

  const myUid = auth?.currentUser?.uid || "";

  const myMember = useMemo(() => members.find((m) => m.uid === myUid), [members, myUid]);

  const canManageOfficers =
    isSuperAdmin || ["owner", "executive", "hr_admin"].includes(myMember?.role || "");

  const canPaySalaries =
    isSuperAdmin ||
    ["owner", "executive"].includes(myMember?.role || "") ||
    Boolean(myMember?.canPaySalaries) ||
    /\bcfo\b|chief financial officer/i.test(myMember?.jobTitle || "");

  const isSupervisor =
    isSuperAdmin ||
    SUPERVISOR_ROLES.has(myMember?.role || "") ||
    canPaySalaries ||
    members.some((m) => m.managerUid === myUid);

  const load = useCallback(async () => {
    if (!db || !auth?.currentUser) return;
    const { orgId: id, isSuperAdmin: sa } = await resolveActiveOrganization();
    setIsSuperAdmin(sa);
    if (!id) {
      setLoaded(true);
      return;
    }
    setOrgId(id);

    const uid = auth.currentUser.uid;
    const [orgSnap, mSnap, dSnap, bSnap, myBankSnap, notifSnap] = await Promise.all([
      getDoc(doc(db, "organizations", id)),
      getDocs(collection(db, "organizations", id, "members")),
      getDocs(collection(db, "organizations", id, "departments")),
      getDocs(collection(db, "organizations", id, "branches")),
      getDoc(doc(db, "organizations", id, "bankAccounts", uid)),
      getDocs(query(collection(db, "organizations", id, "notifications"), where("recipientUid", "in", [uid, "__all__"]))),
    ]);

    const resolvedName = orgSnap.exists() ? (orgSnap.get("name") as string) || "Organisation" : "Organisation";
    const resolvedCurrency = orgSnap.exists() ? (orgSnap.get("currency") as string) || "NGN" : "NGN";
    setOrgName(resolvedName);
    setOrgCurrency(resolvedCurrency);

    const memberRows: Member[] = mSnap.docs.map((x) => ({
      uid: x.id,
      ...(x.data() as Omit<Member, "uid">),
    }));
    setMembers(memberRows);
    setDepartments(dSnap.docs.map((x) => ({ id: x.id, name: (x.get("name") as string) || x.id })));
    setBranches(bSnap.docs.map((x) => ({ id: x.id, name: (x.get("name") as string) || x.id })));

    if (myBankSnap.exists()) {
      const b = myBankSnap.data() as BankAccountDetails;
      setMyBank(b);
      setBankName(b.bankName || "");
      setAccountNumber(b.accountNumber || "");
      setAccountName(b.accountName || "");
      setBankCode(b.bankCode || "");
      setTaxId(b.taxId || "");
      setBankNotes(b.notes || "");
    } else {
      setMyBank(null);
    }

    const notifRows = notifSnap.docs
      .map((x) => ({ id: x.id, ...(x.data() as Omit<OrgNotification, "id">) }))
      .sort((a: any, b: any) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0))
      .slice(0, 40);
    setNotifications(notifRows);

    const selfMember = memberRows.find((m) => m.uid === uid);
    const hasOrgPayrollAccess =
      sa ||
      ["owner", "executive", "hr_admin"].includes(selfMember?.role || "") ||
      Boolean(selfMember?.canPaySalaries) ||
      /\bcfo\b|chief financial officer/i.test(selfMember?.jobTitle || "");
    const hasOrgHrReadAccess =
      hasOrgPayrollAccess || selfMember?.role === "department_head";

    // Bank accounts map (for CFO / assigned salary payers / HR)
    if (hasOrgPayrollAccess) {
      const banksSnap = await getDocs(collection(db, "organizations", id, "bankAccounts")).catch(() => null);
      if (banksSnap) {
        const map: Record<string, BankAccountDetails> = {};
        banksSnap.docs.forEach((docSnap) => {
          map[docSnap.id] = docSnap.data() as BankAccountDetails;
        });
        setBankAccountsMap(map);
      }
    }

    // HR Documents
    let mergedDocs: HrDocumentRecord[] = [];
    if (hasOrgHrReadAccess) {
      const docsSnap = await getDocs(
        query(collection(db, "organizations", id, "hrDocuments"), orderBy("updatedAt", "desc"))
      ).catch(() => null);
      if (docsSnap) {
        mergedDocs = docsSnap.docs.map((x) => ({ id: x.id, ...(x.data() as Omit<HrDocumentRecord, "id">) }));
      }
    } else {
      const [recSnap, issSnap, asgSnap] = await Promise.all([
        getDocs(query(collection(db, "organizations", id, "hrDocuments"), where("recipientUid", "==", uid))),
        getDocs(query(collection(db, "organizations", id, "hrDocuments"), where("issuedBy", "==", uid))),
        getDocs(query(collection(db, "organizations", id, "hrDocuments"), where("assignedToUid", "==", uid))),
      ]);
      const byId = new Map<string, HrDocumentRecord>();
      for (const snap of [recSnap, issSnap, asgSnap]) {
        snap.docs.forEach((x) => byId.set(x.id, { id: x.id, ...(x.data() as Omit<HrDocumentRecord, "id">) }));
      }
      mergedDocs = Array.from(byId.values()).sort((a: any, b: any) => {
        const ta = a.updatedAt?.toMillis?.() || a.createdAt?.toMillis?.() || 0;
        const tb = b.updatedAt?.toMillis?.() || b.createdAt?.toMillis?.() || 0;
        return tb - ta;
      });
    }
    setHrDocuments(mergedDocs);

    // Salary payments
    let paymentRows: SalaryPaymentRecord[] = [];
    if (hasOrgPayrollAccess) {
      const pSnap = await getDocs(
        query(collection(db, "organizations", id, "salaryPayments"), where("month", "==", payMonth))
      ).catch(() => null);
      if (pSnap) {
        paymentRows = pSnap.docs.map((x) => ({ id: x.id, ...(x.data() as Omit<SalaryPaymentRecord, "id">) }));
      }
    } else {
      const pSnap = await getDocs(
        query(collection(db, "organizations", id, "salaryPayments"), where("memberUid", "==", uid))
      ).catch(() => null);
      if (pSnap) {
        paymentRows = pSnap.docs.map((x) => ({ id: x.id, ...(x.data() as Omit<SalaryPaymentRecord, "id">) }));
      }
    }
    setSalaryPayments(paymentRows);
    setLoaded(true);
  }, [payMonth]);

  useEffect(() => {
    load().catch((e) => setError(e.message || "Could not load payroll & HR workspace."));
  }, [load]);

  // Apply URL deep links (?doc=... or ?draft=... or ?month=...)
  useEffect(() => {
    if (typeof window === "undefined" || !loaded) return;
    const params = new URLSearchParams(window.location.search);
    const docId = params.get("doc");
    const draftId = params.get("draft");
    if (docId) {
      const match = hrDocuments.find((d) => d.id === docId);
      if (match) {
        setActiveHrDoc(match);
        setTab("inbox");
      }
    } else if (draftId) {
      const draft = hrDocuments.find((d) => d.id === draftId);
      if (draft) {
        loadDraftIntoEditor(draft);
        setTab("supervisor");
      }
    }
  }, [loaded, hrDocuments]);

  const deptMap = useMemo(() => new Map(departments.map((d) => [d.id, d.name])), [departments]);
  const branchMap = useMemo(() => new Map(branches.map((b) => [b.id, b.name])), [branches]);
  const memberMap = useMemo(() => new Map(members.map((m) => [m.uid, m])), [members]);

  function applyTemplate(nextKind: HrDocumentKind, nextRecipientUid: string) {
    const staff = memberMap.get(nextRecipientUid);
    if (!staff) return;
    const supervisor = staff.managerUid ? memberMap.get(staff.managerUid) : myMember;
    const generated = buildPartlyFilledHrTemplate({
      kind: nextKind,
      orgName,
      currency: orgCurrency,
      staff,
      departmentName: staff.departmentId ? deptMap.get(staff.departmentId) || "" : "",
      branchName: staff.branchId ? branchMap.get(staff.branchId) || "" : "",
      supervisorName: supervisor?.displayName || supervisor?.email || auth?.currentUser?.displayName || "Supervisor",
      payPeriod,
      effectiveDate,
      responseDeadline,
      basicSalary: Number(basicSalary) || 0,
      allowances: Number(allowances) || 0,
      deductions: Number(deductions) || 0,
    });
    setDocTitle(generated.title);
    setDocBody(generated.body);
  }

  function loadDraftIntoEditor(docRow: HrDocumentRecord) {
    setEditingDocId(docRow.id);
    setDocKind(docRow.kind);
    setRecipientUid(docRow.recipientUid);
    setAssignedToUid("");
    setDocTitle(docRow.title);
    setDocBody(docRow.body);
    setPayPeriod(docRow.payPeriod || currentMonthValue());
    setBasicSalary(String(docRow.basicSalary ?? 0));
    setAllowances(String(docRow.allowances ?? 0));
    setDeductions(String(docRow.deductions ?? 0));
    setEffectiveDate(docRow.effectiveDate || "");
    setResponseDeadline(docRow.responseDeadline || "");
    setTab("supervisor");
  }

  async function handleSaveBank(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      let proof: { url: string; publicId: string; fileName: string } | null = null;
      if (bankProofFile && myUid) {
        proof = await uploadMediaToCloudinary(bankProofFile, `orfice/${orgId}/bank-proofs/${myUid}`);
      }
      await upsertMyBankDetails({
        organizationId: orgId,
        bankName,
        accountNumber,
        accountName,
        bankCode,
        taxId,
        notes: bankNotes,
        ...(proof ? { proofUrl: proof.url, proofPublicId: proof.publicId, proofFileName: proof.fileName } : {}),
      });
      setBankProofFile(null);
      setNotice("Bank account details saved securely.");
      await load();
    } catch (e: any) {
      setError(e.message || "Could not save bank account details.");
    } finally {
      setBusy(false);
    }
  }

  async function handleSubmitHrDoc(mode: "draft" | "issued") {
    if (!recipientUid) {
      setError("Select a staff member first.");
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      let uploaded: { url: string; publicId: string; fileName: string } | null = null;
      if (docFile) {
        uploaded = await uploadMediaToCloudinary(docFile, `orfice/${orgId}/hr-documents/${recipientUid}`);
      }
      const basic = Number(basicSalary) || 0;
      const allow = Number(allowances) || 0;
      const deduct = Number(deductions) || 0;
      await saveHrDocument({
        organizationId: orgId,
        documentId: editingDocId || undefined,
        kind: docKind,
        mode,
        recipientUid,
        assignedToUid: mode === "draft" ? assignedToUid || undefined : undefined,
        title: docTitle,
        body: docBody,
        payPeriod: docKind === "payslip" ? payPeriod : "",
        currency: orgCurrency,
        basicSalary: basic,
        allowances: allow,
        deductions: deduct,
        netPay: Math.max(0, basic + allow - deduct),
        effectiveDate,
        responseDeadline,
        ...(uploaded
          ? {
              attachmentUrl: uploaded.url,
              attachmentPublicId: uploaded.publicId,
              attachmentFileName: uploaded.fileName,
            }
          : {}),
      });
      setEditingDocId("");
      setDocTitle("");
      setDocBody("");
      setDocFile(null);
      setNotice(
        mode === "issued"
          ? "Document issued and notification sent to the staff member."
          : "Partly filled draft saved. You or the assigned supervisor can complete and issue it later."
      );
      await load();
    } catch (e: any) {
      setError(e.message || "Could not save HR document.");
    } finally {
      setBusy(false);
    }
  }

  async function handleRespond(docRow: HrDocumentRecord, withText: boolean) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await respondToHrDocument({
        organizationId: orgId,
        documentId: docRow.id,
        response: withText ? replyText : "",
      });
      setReplyText("");
      setNotice(withText ? "Response submitted and supervisor notified." : "Document acknowledged.");
      await load();
      setActiveHrDoc((prev) => (prev?.id === docRow.id ? null : prev));
    } catch (e: any) {
      setError(e.message || "Could not submit response.");
    } finally {
      setBusy(false);
    }
  }

  async function handleAssignOfficer(targetUid: string, enabled: boolean) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await setPayrollOfficer({ organizationId: orgId, memberUid: targetUid, enabled });
      setSelectedOfficerUid("");
      setNotice(enabled ? "Payroll officer assigned and notified." : "Payroll permission removed.");
      await load();
    } catch (e: any) {
      setError(e.message || "Could not update payroll permission.");
    } finally {
      setBusy(false);
    }
  }

  async function handleNotifySalaryPaid(m: Member) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const amt = Number(rowAmount[m.uid] ?? 0);
      await markSalaryPaid({
        organizationId: orgId,
        memberUid: m.uid,
        month: payMonth,
        amount: Number.isFinite(amt) && amt >= 0 ? amt : 0,
        currency: orgCurrency,
        reference: rowRef[m.uid] || "",
        note: rowNote[m.uid] || "",
      });
      setNotice(`Marked ${payMonth} salary paid and notified ${m.displayName || m.email}.`);
      await load();
    } catch (e: any) {
      setError(e.message || "Could not notify salary payment.");
    } finally {
      setBusy(false);
    }
  }

  const activeMembers = useMemo(
    () => members.filter((m) => m.status === "active"),
    [members]
  );

  const myReceivedDocs = useMemo(
    () => hrDocuments.filter((d) => d.recipientUid === myUid && d.status !== "draft"),
    [hrDocuments, myUid]
  );

  const mySalaryReceipts = useMemo(
    () => salaryPayments.filter((p) => p.memberUid === myUid),
    [salaryPayments, myUid]
  );

  const paidByMemberForMonth = useMemo(() => {
    const map = new Map<string, SalaryPaymentRecord>();
    salaryPayments.forEach((p) => {
      if (p.month === payMonth) map.set(p.memberUid, p);
    });
    return map;
  }, [salaryPayments, payMonth]);

  const unreadNotifCount = notifications.filter(
    (n) => !Array.isArray(n.readBy) || !n.readBy.includes(myUid)
  ).length;

  const computedNetPay = Math.max(0, (Number(basicSalary) || 0) + (Number(allowances) || 0) - (Number(deductions) || 0));

  return (
    <main className="container">
      <div className="section-head no-print">
        <div>
          <p className="muted" style={{ margin: 0 }}>PAYROLL, ACCOUNT DETAILS & HR LETTERS</p>
          <h1>Payroll & Staff HR Desk</h1>
          <p className="muted">
            Upload bank account details, complete appointment letters, queries and payslips, and notify staff when salaries are paid.
          </p>
        </div>
        <div className="row">
          {unreadNotifCount > 0 && <span className="pill">{unreadNotifCount} unread alerts</span>}
          {canPaySalaries && <span className="pill">Salary Payer / CFO</span>}
        </div>
      </div>

      <div className="nav no-print" style={{ marginBottom: 18 }}>
        <button type="button" className={tab === "inbox" ? "btn" : "btn secondary"} onClick={() => { setTab("inbox"); setError(""); setNotice(""); }}>
          My Account & HR Inbox ({myReceivedDocs.length})
        </button>
        {isSupervisor && (
          <button type="button" className={tab === "supervisor" ? "btn" : "btn secondary"} onClick={() => { setTab("supervisor"); setError(""); setNotice(""); }}>
            Supervisor HR Forms
          </button>
        )}
        {(canPaySalaries || canManageOfficers) && (
          <button type="button" className={tab === "payroll" ? "btn" : "btn secondary"} onClick={() => { setTab("payroll"); setError(""); setNotice(""); }}>
            Monthly Salary Payouts ({payMonth})
          </button>
        )}
      </div>

      <EmptyWorkspace visible={loaded && !orgId} />
      {error && <p className="error no-print">{error}</p>}
      {notice && <p className="success no-print">{notice}</p>}

      {tab === "inbox" && (
        <div style={{ display: "grid", gap: 20 }}>
          <div className="grid no-print" style={{ gridTemplateColumns: "minmax(0,1fr) minmax(0,1fr)" }}>
            <section className="panel">
              <div className="row" style={{ marginBottom: 10 }}>
                <h2 style={{ margin: 0 }}>My Bank Account Details</h2>
                <span className="pill">{myBank ? "Uploaded" : "Not uploaded"}</span>
              </div>
              <p className="muted" style={{ fontSize: 13, marginTop: 0 }}>
                Only you, HR admins, and the assigned CFO / salary payer can view your full bank details.
              </p>
              <form onSubmit={handleSaveBank}>
                <div className="field">
                  <label>Bank name</label>
                  <input required value={bankName} onChange={(e) => setBankName(e.target.value)} placeholder="e.g. GTBank / Access Bank / Zenith" />
                </div>
                <div className="grid" style={{ gridTemplateColumns: "1fr 1fr" }}>
                  <div className="field">
                    <label>Account number</label>
                    <input required value={accountNumber} onChange={(e) => setAccountNumber(e.target.value)} placeholder="0123456789" />
                  </div>
                  <div className="field">
                    <label>Account name</label>
                    <input required value={accountName} onChange={(e) => setAccountName(e.target.value)} placeholder="Full account holder name" />
                  </div>
                </div>
                <div className="grid" style={{ gridTemplateColumns: "1fr 1fr" }}>
                  <div className="field">
                    <label>Bank / Sort / Routing code (optional)</label>
                    <input value={bankCode} onChange={(e) => setBankCode(e.target.value)} placeholder="Optional" />
                  </div>
                  <div className="field">
                    <label>Tax ID / Pension PIN (optional)</label>
                    <input value={taxId} onChange={(e) => setTaxId(e.target.value)} placeholder="Optional" />
                  </div>
                </div>
                <div className="field">
                  <label>Payment notes (optional)</label>
                  <input value={bankNotes} onChange={(e) => setBankNotes(e.target.value)} placeholder="e.g. Preferred salary account" />
                </div>
                <div className="field">
                  <label>Upload bank confirmation / account card (optional, Cloudinary)</label>
                  <input type="file" accept="image/*,.pdf" onChange={(e) => setBankProofFile(e.target.files?.[0] || null)} />
                </div>
                {myBank?.proofUrl && (
                  <p style={{ fontSize: 13 }}>
                    Current attachment: <a href={myBank.proofUrl} target="_blank" rel="noreferrer">{myBank.proofFileName || "View uploaded document"}</a>
                  </p>
                )}
                <button className="btn" disabled={busy || !orgId}>
                  {busy ? "Saving…" : myBank ? "Update account details" : "Upload account details"}
                </button>
              </form>
            </section>

            <section className="panel">
              <div className="row" style={{ marginBottom: 10 }}>
                <h2 style={{ margin: 0 }}>My Notifications ({notifications.length})</h2>
                {unreadNotifCount > 0 && (
                  <button
                    type="button"
                    className="btn secondary"
                    style={{ padding: "6px 10px", fontSize: 12 }}
                    onClick={() => markNotificationRead({ organizationId: orgId, markAll: true }).then(() => load())}
                  >
                    Mark all read
                  </button>
                )}
              </div>
              {notifications.slice(0, 10).map((n) => {
                const isUnread = !Array.isArray(n.readBy) || !n.readBy.includes(myUid);
                return (
                  <div
                    key={n.id}
                    style={{
                      padding: "10px",
                      borderRadius: 10,
                      background: isUnread ? "#f4f7ff" : "transparent",
                      borderBottom: "1px solid var(--line)",
                    }}
                  >
                    <div className="row">
                      <strong style={{ fontSize: 14 }}>{n.title}</strong>
                      {isUnread && <span className="pill">New</span>}
                    </div>
                    <p className="muted" style={{ fontSize: 13, margin: "4px 0 6px" }}>{n.message}</p>
                    {isUnread && (
                      <button
                        type="button"
                        className="btn secondary"
                        style={{ padding: "4px 8px", fontSize: 12 }}
                        onClick={() => markNotificationRead({ organizationId: orgId, notificationId: n.id }).then(() => load())}
                      >
                        Mark read
                      </button>
                    )}
                  </div>
                );
              })}
              {!notifications.length && <p className="muted">No notifications yet.</p>}

              <h3 style={{ marginTop: 20 }}>My Salary Payments ({mySalaryReceipts.length})</h3>
              {mySalaryReceipts.map((p) => (
                <div key={p.id} style={{ padding: "8px 0", borderBottom: "1px solid var(--line)", fontSize: 13 }}>
                  <div className="row">
                    <b>{p.month}</b>
                    <span className="pill">Paid · {p.currency} {Number(p.amount || 0).toLocaleString()}</span>
                  </div>
                  <div className="muted" style={{ fontSize: 12 }}>
                    Paid by {p.paidByName}{p.bankName ? ` · ${p.bankName} (${p.accountNumberMasked || ""})` : ""}{p.reference ? ` · Ref: ${p.reference}` : ""}
                  </div>
                </div>
              ))}
              {!mySalaryReceipts.length && <p className="muted" style={{ fontSize: 13 }}>No monthly salary payments recorded yet.</p>}
            </section>
          </div>

          <section className="panel no-print">
            <h2 style={{ marginTop: 0 }}>My HR Letters, Queries & Payslips ({myReceivedDocs.length})</h2>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr><th>Document</th><th>Type</th><th>Issued By</th><th>Status</th><th>Action</th></tr>
                </thead>
                <tbody>
                  {myReceivedDocs.map((d) => (
                    <tr key={d.id}>
                      <td>
                        <b>{d.title}</b>
                        {d.payPeriod && <div className="muted" style={{ fontSize: 12 }}>Pay period: {d.payPeriod} · Net: {d.currency} {Number(d.netPay || 0).toLocaleString()}</div>}
                      </td>
                      <td>{d.kind.replaceAll("_", " ")}</td>
                      <td>{d.issuedByName}</td>
                      <td><span className="pill">{d.status}</span></td>
                      <td>
                        <button type="button" className="btn secondary" onClick={() => setActiveHrDoc(d)}>
                          Open / Respond
                        </button>
                      </td>
                    </tr>
                  ))}
                  {!myReceivedDocs.length && (
                    <tr><td colSpan={5} className="muted">No appointment letters, queries, or payslips issued to you yet.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>

          {activeHrDoc && (
            <section className="panel" style={{ borderColor: "#b8c7ff" }}>
              <div className="section-head" style={{ marginBottom: 12 }}>
                <div>
                  <span className="pill">{activeHrDoc.kind.replaceAll("_", " ")}</span>
                  <h2 style={{ margin: "8px 0 4px" }}>{activeHrDoc.title}</h2>
                  <p className="muted" style={{ margin: 0, fontSize: 13 }}>
                    For {activeHrDoc.recipientName} · Issued by {activeHrDoc.issuedByName} · Status: {activeHrDoc.status}
                  </p>
                </div>
                <div className="row no-print">
                  <button type="button" className="btn secondary" onClick={() => window.print()}>Print / Save PDF</button>
                  <button type="button" className="btn secondary" onClick={() => setActiveHrDoc(null)}>Close</button>
                </div>
              </div>

              {activeHrDoc.kind === "payslip" && (
                <div className="grid" style={{ gridTemplateColumns: "repeat(4,minmax(0,1fr))", marginBottom: 14 }}>
                  <div className="stat"><span className="muted">Basic</span><strong>{activeHrDoc.currency} {Number(activeHrDoc.basicSalary || 0).toLocaleString()}</strong></div>
                  <div className="stat"><span className="muted">Allowances</span><strong>{activeHrDoc.currency} {Number(activeHrDoc.allowances || 0).toLocaleString()}</strong></div>
                  <div className="stat"><span className="muted">Deductions</span><strong>{activeHrDoc.currency} {Number(activeHrDoc.deductions || 0).toLocaleString()}</strong></div>
                  <div className="stat"><span className="muted">Net Pay</span><strong>{activeHrDoc.currency} {Number(activeHrDoc.netPay || 0).toLocaleString()}</strong></div>
                </div>
              )}

              <pre style={{ whiteSpace: "pre-wrap", fontFamily: "inherit", background: "#f8faff", padding: 18, borderRadius: 12, border: "1px solid var(--line)", lineHeight: 1.65 }}>
                {activeHrDoc.body}
              </pre>

              {activeHrDoc.attachmentUrl && (
                <p style={{ marginTop: 12 }}>
                  Attachment: <a href={activeHrDoc.attachmentUrl} target="_blank" rel="noreferrer">{activeHrDoc.attachmentFileName || "Open attachment"}</a>
                </p>
              )}

              {activeHrDoc.recipientResponse && (
                <div className="success" style={{ marginTop: 12 }}>
                  <b>Employee response:</b> {activeHrDoc.recipientResponse}
                </div>
              )}

              {activeHrDoc.recipientUid === myUid && activeHrDoc.status === "issued" && (
                <div className="no-print" style={{ marginTop: 16, paddingTop: 14, borderTop: "1px solid var(--line)" }}>
                  <div className="field">
                    <label>{activeHrDoc.kind === "query" ? "Write your response / explanation" : "Acknowledgement note (optional)"}</label>
                    <textarea rows={3} value={replyText} onChange={(e) => setReplyText(e.target.value)} placeholder="Type your response here…" />
                  </div>
                  <div className="row" style={{ justifyContent: "flex-start" }}>
                    {replyText.trim() ? (
                      <button type="button" className="btn" disabled={busy} onClick={() => handleRespond(activeHrDoc, true)}>
                        Submit response & notify supervisor
                      </button>
                    ) : (
                      <button type="button" className="btn" disabled={busy} onClick={() => handleRespond(activeHrDoc, false)}>
                        Acknowledge receipt
                      </button>
                    )}
                  </div>
                </div>
              )}
            </section>
          )}
        </div>
      )}

      {tab === "supervisor" && isSupervisor && (
        <div style={{ display: "grid", gap: 20 }}>
          <section className="panel">
            <div className="section-head" style={{ marginBottom: 12 }}>
              <div>
                <h2 style={{ margin: 0 }}>{editingDocId ? "Complete Partly Filled Draft" : "Create or Complete HR Letter / Query / Payslip"}</h2>
                <p className="muted" style={{ margin: "4px 0 0", fontSize: 13 }}>
                  Select an employee and document type to auto-populate a partly filled template, finish the remaining details, save a draft, or issue & notify the employee immediately.
                </p>
              </div>
              {editingDocId && (
                <button
                  type="button"
                  className="btn secondary"
                  onClick={() => {
                    setEditingDocId("");
                    setDocTitle("");
                    setDocBody("");
                  }}
                >
                  Cancel draft edit
                </button>
              )}
            </div>

            <div className="grid" style={{ gridTemplateColumns: "repeat(3,minmax(0,1fr))" }}>
              <div className="field">
                <label>Staff member</label>
                <select
                  value={recipientUid}
                  onChange={(e) => {
                    const nextUid = e.target.value;
                    setRecipientUid(nextUid);
                    if (nextUid) applyTemplate(docKind, nextUid);
                  }}
                >
                  <option value="">Select employee…</option>
                  {activeMembers.map((m) => (
                    <option key={m.uid} value={m.uid}>
                      {m.displayName || m.email} ({m.jobTitle || m.role.replaceAll("_", " ")})
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label>Document type</label>
                <select
                  value={docKind}
                  onChange={(e) => {
                    const nextKind = e.target.value as HrDocumentKind;
                    setDocKind(nextKind);
                    if (recipientUid) applyTemplate(nextKind, recipientUid);
                  }}
                >
                  {HR_KIND_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>{opt.label}</option>
                  ))}
                </select>
              </div>
              <div className="field" style={{ alignSelf: "end" }}>
                <button
                  type="button"
                  className="btn secondary"
                  disabled={!recipientUid}
                  onClick={() => applyTemplate(docKind, recipientUid)}
                >
                  Regenerate pre-filled text
                </button>
              </div>
            </div>

            {docKind === "payslip" && (
              <div className="grid" style={{ gridTemplateColumns: "repeat(5,minmax(0,1fr))" }}>
                <div className="field">
                  <label>Pay period (month)</label>
                  <input type="month" value={payPeriod} onChange={(e) => setPayPeriod(e.target.value)} />
                </div>
                <div className="field">
                  <label>Basic salary ({orgCurrency})</label>
                  <input type="number" min={0} step="0.01" value={basicSalary} onChange={(e) => setBasicSalary(e.target.value)} />
                </div>
                <div className="field">
                  <label>Allowances ({orgCurrency})</label>
                  <input type="number" min={0} step="0.01" value={allowances} onChange={(e) => setAllowances(e.target.value)} />
                </div>
                <div className="field">
                  <label>Deductions ({orgCurrency})</label>
                  <input type="number" min={0} step="0.01" value={deductions} onChange={(e) => setDeductions(e.target.value)} />
                </div>
                <div className="stat" style={{ alignSelf: "center", padding: 12 }}>
                  <span className="muted" style={{ fontSize: 12 }}>Net Pay</span>
                  <strong style={{ fontSize: 19 }}>{orgCurrency} {computedNetPay.toLocaleString()}</strong>
                </div>
              </div>
            )}

            {(docKind === "appointment_letter" || docKind === "confirmation") && (
              <div className="field" style={{ maxWidth: 260 }}>
                <label>Effective / commencement date</label>
                <input type="date" value={effectiveDate} onChange={(e) => setEffectiveDate(e.target.value)} />
              </div>
            )}

            {(docKind === "query" || docKind === "warning") && (
              <div className="field" style={{ maxWidth: 260 }}>
                <label>Response deadline</label>
                <input type="date" value={responseDeadline} onChange={(e) => setResponseDeadline(e.target.value)} />
              </div>
            )}

            <div className="field">
              <label>Document title</label>
              <input required value={docTitle} onChange={(e) => setDocTitle(e.target.value)} placeholder="Appointment Letter — Jane Doe" />
            </div>

            <div className="field">
              <label>Letter / Query / Payslip content (edit any brackets or remaining details)</label>
              <textarea required rows={11} value={docBody} onChange={(e) => setDocBody(e.target.value)} style={{ lineHeight: 1.55 }} />
            </div>

            <div className="grid" style={{ gridTemplateColumns: "1fr 1fr" }}>
              <div className="field">
                <label>Attach signed scan / PDF / supporting media (optional, Cloudinary)</label>
                <input type="file" onChange={(e) => setDocFile(e.target.files?.[0] || null)} />
              </div>
              <div className="field">
                <label>Assign draft to another supervisor to finish (optional)</label>
                <select value={assignedToUid} onChange={(e) => setAssignedToUid(e.target.value)}>
                  <option value="">Keep in my drafts</option>
                  {activeMembers
                    .filter((m) => m.uid !== recipientUid)
                    .map((m) => (
                      <option key={m.uid} value={m.uid}>
                        {m.displayName || m.email} ({m.role.replaceAll("_", " ")})
                      </option>
                    ))}
                </select>
              </div>
            </div>

            <div className="row" style={{ justifyContent: "flex-start", marginTop: 10 }}>
              <button
                type="button"
                className="btn"
                disabled={busy || !recipientUid || !docTitle.trim() || !docBody.trim()}
                onClick={() => handleSubmitHrDoc("issued")}
              >
                {busy ? "Sending…" : "Issue & notify staff"}
              </button>
              <button
                type="button"
                className="btn secondary"
                disabled={busy || !recipientUid || !docTitle.trim() || !docBody.trim()}
                onClick={() => handleSubmitHrDoc("draft")}
              >
                Save partly filled draft
              </button>
            </div>
          </section>

          <section className="panel">
            <h2 style={{ marginTop: 0 }}>Drafts & Issued HR Documents ({hrDocuments.length})</h2>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr><th>Title</th><th>Employee</th><th>Type</th><th>Status</th><th>Action</th></tr>
                </thead>
                <tbody>
                  {hrDocuments.map((d) => (
                    <tr key={d.id}>
                      <td>
                        <b>{d.title}</b>
                        {d.recipientResponse && (
                          <div className="muted" style={{ fontSize: 12 }}>Response: {d.recipientResponse.slice(0, 80)}</div>
                        )}
                      </td>
                      <td>{d.recipientName}</td>
                      <td>{d.kind.replaceAll("_", " ")}</td>
                      <td><span className="pill">{d.status}</span></td>
                      <td>
                        <div className="row" style={{ justifyContent: "flex-start" }}>
                          {d.status === "draft" ? (
                            <button type="button" className="btn secondary" onClick={() => loadDraftIntoEditor(d)}>
                              Finish filling
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="btn secondary"
                              onClick={() => {
                                setActiveHrDoc(d);
                                setTab("inbox");
                              }}
                            >
                              Preview / Print
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                  {!hrDocuments.length && (
                    <tr><td colSpan={5} className="muted">No HR documents created yet.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {tab === "payroll" && (canPaySalaries || canManageOfficers) && (
        <div style={{ display: "grid", gap: 20 }}>
          {canManageOfficers && (
            <section className="panel">
              <div className="section-head" style={{ marginBottom: 10 }}>
                <div>
                  <h2 style={{ margin: 0 }}>Assigned Salary Payers / CFO for the Month</h2>
                  <p className="muted" style={{ margin: "4px 0 0", fontSize: 13 }}>
                    Owner & Executives can always pay salaries. Assign any CFO, Accountant, or staff member below to authorise them to notify staff when salaries are paid.
                  </p>
                </div>
              </div>
              <div className="row" style={{ justifyContent: "flex-start", flexWrap: "wrap", marginBottom: 12 }}>
                <select
                  value={selectedOfficerUid}
                  onChange={(e) => setSelectedOfficerUid(e.target.value)}
                  style={{ minWidth: 260, border: "1px solid #dce1ea", borderRadius: 10, padding: "10px 12px", background: "white" }}
                >
                  <option value="">Select staff member to assign…</option>
                  {activeMembers
                    .filter((m) => !m.canPaySalaries)
                    .map((m) => (
                      <option key={m.uid} value={m.uid}>
                        {m.displayName || m.email} ({m.jobTitle || m.role.replaceAll("_", " ")})
                      </option>
                    ))}
                </select>
                <button
                  type="button"
                  className="btn"
                  disabled={busy || !selectedOfficerUid}
                  onClick={() => handleAssignOfficer(selectedOfficerUid, true)}
                >
                  Assign salary payer
                </button>
              </div>
              <div className="row" style={{ justifyContent: "flex-start", flexWrap: "wrap" }}>
                {activeMembers
                  .filter((m) => m.canPaySalaries || ["owner", "executive"].includes(m.role) || /\bcfo\b/i.test(m.jobTitle || ""))
                  .map((m) => (
                    <div key={m.uid} className="pill" style={{ gap: 8, padding: "6px 12px" }}>
                      <span>{m.displayName || m.email} ({m.jobTitle || m.role})</span>
                      {m.canPaySalaries && (
                        <button
                          type="button"
                          onClick={() => handleAssignOfficer(m.uid, false)}
                          style={{ border: 0, background: "transparent", color: "#b42318", fontWeight: 800, padding: 0 }}
                          title="Remove salary payout assignment"
                        >
                          ×
                        </button>
                      )}
                    </div>
                  ))}
              </div>
            </section>
          )}

          <section className="panel">
            <div className="section-head">
              <div>
                <h2 style={{ margin: 0 }}>Monthly Salary Disbursement — {payMonth}</h2>
                <p className="muted" style={{ margin: "4px 0 0", fontSize: 13 }}>
                  Review uploaded staff bank accounts and click the Notify Salary Paid button for each staff member once paid.
                </p>
              </div>
              <div className="row" style={{ alignItems: "flex-end", flexWrap: "wrap" }}>
                <div className="field" style={{ margin: 0 }}>
                  <label>Salary month</label>
                  <input type="month" value={payMonth} onChange={(e) => setPayMonth(e.target.value)} />
                </div>
                <button
                  type="button"
                  className="btn secondary"
                  disabled={!activeMembers.length}
                  onClick={() => {
                    const headers = [
                      "Staff Name",
                      "Email",
                      "Department",
                      "Bank Name",
                      "Account Number",
                      "Account Holder",
                      "Amount",
                      "Currency",
                      "Status",
                      "Reference",
                    ];
                    const csvRows = activeMembers.map((m) => {
                      const bank = bankAccountsMap[m.uid];
                      const paid = paidByMemberForMonth.get(m.uid);
                      const enteredAmt = rowAmount[m.uid] ?? "";
                      return [
                        m.displayName || "",
                        m.email || "",
                        m.departmentId ? deptMap.get(m.departmentId) || "" : "",
                        bank?.bankName || (m.hasBankDetails ? m.bankNameSummary || "" : ""),
                        bank?.accountNumber || "",
                        bank?.accountName || "",
                        paid ? paid.amount : enteredAmt || 0,
                        orgCurrency,
                        paid ? "Paid" : "Pending",
                        paid?.reference || rowRef[m.uid] || "",
                      ];
                    });
                    const csv = [headers, ...csvRows]
                      .map((r) => r.map((v) => `"${String(v).replaceAll('"', '""')}"`).join(","))
                      .join("\n");
                    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement("a");
                    a.href = url;
                    a.download = `orfice-payroll-schedule-${payMonth}.csv`;
                    a.click();
                    URL.revokeObjectURL(url);
                  }}
                >
                  Export Bank CSV
                </button>
              </div>
            </div>

            <div className="grid" style={{ marginBottom: 18 }}>
              <div className="stat">
                <span className="muted">Active staff</span>
                <strong>{activeMembers.length}</strong>
              </div>
              <div className="stat">
                <span className="muted">Bank details uploaded</span>
                <strong>{activeMembers.filter((m) => m.hasBankDetails || bankAccountsMap[m.uid]).length}</strong>
              </div>
              <div className="stat">
                <span className="muted">Notified paid ({payMonth})</span>
                <strong>{paidByMemberForMonth.size} / {activeMembers.length}</strong>
              </div>
            </div>

            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Staff Member</th>
                    <th>Bank Account Details</th>
                    <th>Amount ({orgCurrency})</th>
                    <th>Reference / Note</th>
                    <th>Status</th>
                    <th>Notify Paid</th>
                  </tr>
                </thead>
                <tbody>
                  {activeMembers.map((m) => {
                    const bank = bankAccountsMap[m.uid];
                    const paid = paidByMemberForMonth.get(m.uid);
                    return (
                      <tr key={m.uid}>
                        <td>
                          <div className="row" style={{ justifyContent: "flex-start" }}>
                            <Avatar name={m.displayName} email={m.email} photoURL={m.photoURL} size={34} />
                            <div>
                              <b>{m.displayName || m.email}</b>
                              <div className="muted" style={{ fontSize: 12 }}>{m.jobTitle || m.role.replaceAll("_", " ")}</div>
                            </div>
                          </div>
                        </td>
                        <td>
                          {bank ? (
                            <div style={{ fontSize: 13 }}>
                              <b>{bank.bankName}</b>
                              <div>
                                <code>{bank.accountNumber}</code>{" "}
                                <button
                                  type="button"
                                  className="btn secondary"
                                  style={{ padding: "2px 6px", fontSize: 11 }}
                                  onClick={() => {
                                    navigator.clipboard.writeText(bank.accountNumber);
                                    setNotice(`Copied ${m.displayName || m.email}'s account number.`);
                                  }}
                                >
                                  Copy
                                </button>
                              </div>
                              <div className="muted" style={{ fontSize: 12 }}>{bank.accountName}</div>
                              {bank.proofUrl && (
                                <a href={bank.proofUrl} target="_blank" rel="noreferrer" style={{ fontSize: 12 }}>Bank proof</a>
                              )}
                            </div>
                          ) : m.hasBankDetails ? (
                            <span className="muted" style={{ fontSize: 12 }}>{m.bankNameSummary || "Uploaded (restricted)"}</span>
                          ) : (
                            <span className="error" style={{ display: "inline-block", padding: "3px 8px", fontSize: 12 }}>
                              Not uploaded
                            </span>
                          )}
                        </td>
                        <td>
                          <input
                            type="number"
                            min={0}
                            step="0.01"
                            placeholder={paid ? String(paid.amount || 0) : "0.00"}
                            value={rowAmount[m.uid] ?? ""}
                            onChange={(e) => setRowAmount((prev) => ({ ...prev, [m.uid]: e.target.value }))}
                            disabled={Boolean(paid) || !canPaySalaries}
                            style={{ width: 120, border: "1px solid #dce1ea", borderRadius: 8, padding: "7px 9px" }}
                          />
                        </td>
                        <td>
                          <div style={{ display: "grid", gap: 4 }}>
                            <input
                              placeholder="Transfer ref"
                              value={rowRef[m.uid] ?? ""}
                              onChange={(e) => setRowRef((prev) => ({ ...prev, [m.uid]: e.target.value }))}
                              disabled={Boolean(paid) || !canPaySalaries}
                              style={{ width: 140, border: "1px solid #dce1ea", borderRadius: 8, padding: "6px 8px", fontSize: 12 }}
                            />
                            <input
                              placeholder="Note (optional)"
                              value={rowNote[m.uid] ?? ""}
                              onChange={(e) => setRowNote((prev) => ({ ...prev, [m.uid]: e.target.value }))}
                              disabled={Boolean(paid) || !canPaySalaries}
                              style={{ width: 140, border: "1px solid #dce1ea", borderRadius: 8, padding: "6px 8px", fontSize: 12 }}
                            />
                          </div>
                        </td>
                        <td>
                          {paid ? (
                            <div>
                              <span className="pill" style={{ background: "#ecfdf3", color: "#067647" }}>Paid ✓</span>
                              <div className="muted" style={{ fontSize: 11, marginTop: 4 }}>
                                {paid.currency} {Number(paid.amount || 0).toLocaleString()} · by {paid.paidByName}
                              </div>
                            </div>
                          ) : (
                            <span className="pill">Pending</span>
                          )}
                        </td>
                        <td>
                          {canPaySalaries ? (
                            <button
                              type="button"
                              className={paid ? "btn secondary" : "btn"}
                              disabled={busy || Boolean(paid)}
                              onClick={() => handleNotifySalaryPaid(m)}
                              style={{ whiteSpace: "nowrap" }}
                            >
                              {paid ? "Notified ✓" : "Notify Salary Paid"}
                            </button>
                          ) : (
                            <span className="muted" style={{ fontSize: 12 }}>View only</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                  {!activeMembers.length && (
                    <tr><td colSpan={6} className="muted">No active staff members found.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}
    </main>
  );
}
