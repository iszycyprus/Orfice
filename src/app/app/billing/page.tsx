"use client";

import { useCallback, useEffect, useState } from "react";
import { collection, doc, getDoc, getDocs, onSnapshot, orderBy, query, where } from "firebase/firestore";
import { Check, Clock, Copy, CreditCard, Landmark, PartyPopper, ShieldCheck } from "lucide-react";
import { auth, db } from "@/lib/firebase/client";
import { submitManualPaymentProof } from "@/lib/firebase/callables";
import { uploadMediaToCloudinary } from "@/lib/firebase/uploads";
import { resolveActiveOrganization } from "@/lib/firebase/workspace";
import {
  getPlanPrice,
  getPlanSpec,
  getTrialDaysRemaining,
  PLAN_LIST,
  toMillis,
  type BillingCurrency,
  type BillingInterval,
  type PlanId,
} from "@/lib/plans";
import { EmptyWorkspace } from "@/components/empty-workspace";
import type {
  BillingInvoice,
  ManualPaymentSubmission,
  Organization,
  PlatformBillingAccount,
} from "@/lib/types";

function formatCountdown(remainingMs: number): string {
  if (remainingMs <= 0) return "00:00";
  const totalSec = Math.ceil(remainingMs / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export default function BillingPage() {
  const [orgId, setOrgId] = useState("");
  const [org, setOrg] = useState<Organization | null>(null);
  const [activeSeats, setActiveSeats] = useState(0);
  const [canManageBilling, setCanManageBilling] = useState(false);
  const [invoices, setInvoices] = useState<BillingInvoice[]>([]);
  const [platformBank, setPlatformBank] = useState<PlatformBillingAccount | null>(null);
  const [submissions, setSubmissions] = useState<ManualPaymentSubmission[]>([]);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const [currency, setCurrency] = useState<BillingCurrency>("NGN");
  const [interval, setInterval] = useState<BillingInterval>("monthly");

  // Manual bank transfer form state
  const [manualPlan, setManualPlan] = useState<PlanId>("growth");
  const [senderName, setSenderName] = useState("");
  const [transferRef, setTransferRef] = useState("");
  const [receiptFile, setReceiptFile] = useState<File | null>(null);
  const [manualBusy, setManualBusy] = useState(false);

  const [loaded, setLoaded] = useState(false);
  const [busyPlan, setBusyPlan] = useState<PlanId | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    if (!db || !auth?.currentUser) return;
    const { orgId: id, isSuperAdmin } = await resolveActiveOrganization();
    if (!id) {
      setLoaded(true);
      return;
    }
    setOrgId(id);

    const uid = auth.currentUser.uid;
    const [orgSnap, memberSnap, activeMembersSnap, bankSnap] = await Promise.all([
      getDoc(doc(db, "organizations", id)),
      getDoc(doc(db, "organizations", id, "members", uid)),
      getDocs(query(collection(db, "organizations", id, "members"), where("status", "==", "active"))),
      getDoc(doc(db, "platformSettings", "billing")).catch(() => null),
    ]);

    if (orgSnap.exists()) {
      const data = { id, ...(orgSnap.data() as Omit<Organization, "id">) };
      setOrg(data);
      if (data.billingCurrency === "USD" || data.billingCurrency === "NGN") {
        setCurrency(data.billingCurrency);
      }
    }
    if (bankSnap?.exists()) {
      setPlatformBank(bankSnap.data() as PlatformBillingAccount);
    }
    setActiveSeats(activeMembersSnap.size);

    const role = memberSnap.exists() ? String(memberSnap.get("role") || "staff") : "staff";
    const allowed = isSuperAdmin || ["owner", "executive"].includes(role);
    setCanManageBilling(allowed);

    if (allowed) {
      const invSnap = await getDocs(
        query(collection(db, "organizations", id, "invoices"), orderBy("createdAt", "desc"))
      ).catch(() => null);
      if (invSnap) {
        setInvoices(invSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<BillingInvoice, "id">) })));
      }
    }
    setLoaded(true);
  }, []);

  useEffect(() => {
    load().catch((e) => setError(e.message || "Could not load billing details."));
  }, [load]);

  // Real-time listener on manual payment submissions so confirmation flips the countdown to Congrats immediately
  useEffect(() => {
    if (!db || !orgId || !canManageBilling) return;
    const q = query(
      collection(db, "organizations", orgId, "paymentSubmissions"),
      orderBy("createdAt", "desc")
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const rows = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<ManualPaymentSubmission, "id">),
        }));
        setSubmissions(rows);
        if (rows[0]?.status === "confirmed") {
          load().catch(() => {});
        }
      },
      () => {}
    );
    return () => unsub();
  }, [orgId, canManageBilling, load]);

  // 1-second tick for the 15-minute countdown
  useEffect(() => {
    const hasPending = submissions.some((s) => s.status === "pending");
    if (!hasPending) return;
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [submissions]);

  // Verify returning payment redirects from Paystack (?reference=...) or Stripe (?session_id=...)
  useEffect(() => {
    if (!loaded || typeof window === "undefined" || !auth?.currentUser) return;
    const params = new URLSearchParams(window.location.search);
    const providerParam = params.get("provider");
    const paystackRef = params.get("reference") || params.get("trxref");
    const stripeSessionId = params.get("session_id");
    const cancelled = params.get("status") === "cancelled";

    if (cancelled) {
      setNotice("Checkout was cancelled. Your current plan was not changed.");
      window.history.replaceState({}, "", "/app/billing");
      return;
    }

    const refToVerify = providerParam === "stripe" ? stripeSessionId : paystackRef;
    const provider = providerParam === "stripe" ? "stripe" : providerParam === "paystack" ? "paystack" : null;
    if (!provider || !refToVerify) return;

    let cancelledFlag = false;
    (async () => {
      try {
        const idToken = await auth.currentUser!.getIdToken();
        const res = await fetch("/api/billing/verify", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({ provider, reference: refToVerify }),
        });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body?.error?.message || "Payment verification failed.");
        if (cancelledFlag) return;
        setNotice(`Congratulations! Payment confirmed and workspace upgraded to ${body.data.plan} (${body.data.seatLimit} seats).`);
        window.history.replaceState({}, "", "/app/billing");
        await load();
      } catch (e: any) {
        if (!cancelledFlag) setError(e.message || "Could not verify payment.");
      }
    })();
    return () => {
      cancelledFlag = true;
    };
  }, [loaded, load]);

  async function startCheckout(plan: PlanId) {
    if (!auth?.currentUser || !orgId) return;
    setBusyPlan(plan);
    setError("");
    setNotice("");
    try {
      const idToken = await auth.currentUser.getIdToken();
      const res = await fetch("/api/billing/checkout", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          organizationId: orgId,
          plan,
          currency,
          interval,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body?.data?.checkoutUrl) {
        throw new Error(body?.error?.message || "Could not start checkout.");
      }
      window.location.href = body.data.checkoutUrl;
    } catch (e: any) {
      setError(e.message || "Could not initialize payment.");
      setBusyPlan(null);
    }
  }

  async function handleManualSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!receiptFile || !orgId) {
      setError("Please attach your transfer receipt image or PDF before submitting.");
      return;
    }
    setManualBusy(true);
    setError("");
    setNotice("");
    try {
      const uploaded = await uploadMediaToCloudinary(receiptFile, `orfice/${orgId}/billing-receipts`);
      await submitManualPaymentProof({
        organizationId: orgId,
        plan: manualPlan,
        interval,
        currency,
        receiptUrl: uploaded.url,
        receiptPublicId: uploaded.publicId,
        receiptFileName: uploaded.fileName,
        reference: transferRef,
        senderName,
      });
      setReceiptFile(null);
      setTransferRef("");
      setSenderName("");
      setNotice("Receipt uploaded! Your 15-minute confirmation timer has started.");
    } catch (e: any) {
      setError(e.message || "Could not submit payment receipt.");
    } finally {
      setManualBusy(false);
    }
  }

  const currentPlanSpec = getPlanSpec(org?.plan);
  const seatLimit = Number(org?.seatLimit) || currentPlanSpec.seatLimit;
  const trialDaysLeft = getTrialDaysRemaining(org);
  const statusLabel =
    org?.billingStatus === "trial"
      ? trialDaysLeft > 0
        ? `7-Day Free Trial (${trialDaysLeft} day(s) left)`
        : "Trial Expired — Upgrade to Continue"
      : org?.billingStatus === "past_due"
      ? "Past Due"
      : "Active";

  const latestSubmission = submissions[0] || null;
  const expiresMs = latestSubmission ? toMillis(latestSubmission.expiresAt) || 0 : 0;
  const remainingMs = Math.max(0, expiresMs - nowMs);
  const manualAmount = getPlanPrice(manualPlan, currency, interval);

  const activeBankNumber = currency === "USD" ? platformBank?.usdAccountNumber : platformBank?.ngnAccountNumber;
  const activeBankName = currency === "USD" ? platformBank?.usdBankName : platformBank?.ngnBankName;
  const activeAccountHolder = currency === "USD" ? platformBank?.usdAccountName : platformBank?.ngnAccountName;

  return (
    <main className="container">
      <div className="section-head">
        <div>
          <p className="muted" style={{ margin: 0 }}>SUBSCRIPTION & SEATS · 50% LAUNCH PRICING</p>
          <h1>Tenant Billing & Plans</h1>
          <p className="muted">
            7-day full-access free trial for new workspaces. Pay via Paystack (NGN), Stripe (USD), or instant manual bank transfer.
          </p>
        </div>
        <div className="row" style={{ flexWrap: "wrap" }}>
          <button
            type="button"
            className={currency === "NGN" ? "btn" : "btn secondary"}
            onClick={() => setCurrency("NGN")}
          >
            NGN (₦)
          </button>
          <button
            type="button"
            className={currency === "USD" ? "btn" : "btn secondary"}
            onClick={() => setCurrency("USD")}
          >
            USD ($)
          </button>
          <button
            type="button"
            className={interval === "monthly" ? "btn" : "btn secondary"}
            onClick={() => setInterval("monthly")}
          >
            Monthly
          </button>
          <button
            type="button"
            className={interval === "annual" ? "btn" : "btn secondary"}
            onClick={() => setInterval("annual")}
          >
            Annual (2 mos free)
          </button>
        </div>
      </div>

      <EmptyWorkspace visible={loaded && !orgId} />
      {error && <p className="error">{error}</p>}
      {notice && <p className="success">{notice}</p>}

      {/* Semi-automatic 15-minute countdown OR congratulatory confirmation banner */}
      {latestSubmission?.status === "pending" && (
        <section className="panel" style={{ marginBottom: 20, background: "#fff8eb", borderColor: "#fedf89" }}>
          <div className="row" style={{ flexWrap: "wrap" }}>
            <div className="row" style={{ justifyContent: "flex-start", gap: 12 }}>
              <Clock size={28} color="#b54708" />
              <div>
                <strong style={{ fontSize: 16, color: "#93370d" }}>
                  Confirming your {latestSubmission.currency} {Number(latestSubmission.amount).toLocaleString()} transfer ({latestSubmission.plan} · {latestSubmission.interval})
                </strong>
                <div className="muted" style={{ fontSize: 13, marginTop: 2 }}>
                  {remainingMs > 0
                    ? "ORFFICE finance is verifying your uploaded receipt. Your workspace will activate automatically once confirmed."
                    : "Verification is taking slightly longer than 15 minutes, but our team has your receipt and will activate shortly."}
                </div>
              </div>
            </div>
            <div style={{ textAlign: "right" }}>
              <div style={{ fontSize: 28, fontWeight: 800, fontFamily: "Manrope, sans-serif", color: "#b54708" }}>
                {formatCountdown(remainingMs)}
              </div>
              <span className="muted" style={{ fontSize: 11 }}>15-MIN CONFIRMATION WINDOW</span>
            </div>
          </div>
        </section>
      )}

      {latestSubmission?.status === "confirmed" && (
        <section className="panel" style={{ marginBottom: 20, background: "#ecfdf3", borderColor: "#abefc6" }}>
          <div className="row" style={{ justifyContent: "flex-start", gap: 12 }}>
            <PartyPopper size={28} color="#067647" />
            <div>
              <strong style={{ fontSize: 17, color: "#067647" }}>
                Congratulations! Your payment has been confirmed & your {getPlanSpec(latestSubmission.plan).name} workspace is active!
              </strong>
              <div style={{ fontSize: 13, color: "#067647", marginTop: 2 }}>
                Receipt verified for {latestSubmission.currency} {Number(latestSubmission.amount).toLocaleString()} ({latestSubmission.interval}). All {seatLimit} seats are now unlocked.
              </div>
            </div>
          </div>
        </section>
      )}

      {latestSubmission?.status === "rejected" && (
        <section className="panel" style={{ marginBottom: 20, background: "#fff1f0", borderColor: "#fecdca" }}>
          <strong style={{ color: "#b42318" }}>Previous transfer receipt was not confirmed</strong>
          <p className="muted" style={{ margin: "4px 0 0", fontSize: 13 }}>
            {latestSubmission.rejectionReason || "Please verify your transfer details and upload a clear receipt below."}
          </p>
        </section>
      )}

      {org && (
        <div className="grid" style={{ marginBottom: 20 }}>
          <div className="stat">
            <span className="muted">Current plan</span>
            <strong>{currentPlanSpec.name}</strong>
            <span className="muted" style={{ fontSize: 12 }}>{statusLabel}</span>
          </div>
          <div className="stat">
            <span className="muted">Staff seat usage</span>
            <strong>{activeSeats} / {seatLimit}</strong>
            <span className="muted" style={{ fontSize: 12 }}>Active members in workspace</span>
          </div>
          <div className="stat">
            <span className="muted">Online gateway</span>
            <strong style={{ fontSize: 20 }}>{currency === "NGN" ? "Paystack (NGN)" : "Stripe (USD)"}</strong>
            <span className="muted" style={{ fontSize: 12 }}>Or use Manual Bank Transfer below</span>
          </div>
        </div>
      )}

      <div className="grid" style={{ alignItems: "stretch" }}>
        {PLAN_LIST.map((plan) => {
          const price = getPlanPrice(plan.id, currency, interval);
          const isCurrent = org?.plan === plan.id && org?.billingStatus === "active";
          const formattedPrice =
            currency === "NGN" ? `₦${price.toLocaleString()}` : `$${price.toLocaleString()}`;
          return (
            <section
              key={plan.id}
              className="panel"
              style={{
                display: "flex",
                flexDirection: "column",
                justifyContent: "space-between",
                borderColor: plan.id === "growth" ? "#4263eb" : undefined,
              }}
            >
              <div>
                <div className="row" style={{ marginBottom: 8 }}>
                  <h2 style={{ margin: 0 }}>{plan.name}</h2>
                  {plan.id === "growth" && <span className="pill">Most Popular</span>}
                </div>
                <p className="muted" style={{ fontSize: 13, minHeight: 38 }}>{plan.tagline}</p>
                <div style={{ margin: "14px 0" }}>
                  <strong style={{ fontSize: 32, fontFamily: "Manrope, sans-serif" }}>{formattedPrice}</strong>
                  <span className="muted"> / {interval === "annual" ? "year" : "month"}</span>
                </div>
                <ul style={{ listStyle: "none", padding: 0, margin: "0 0 18px", display: "grid", gap: 8, fontSize: 13.5 }}>
                  {plan.features.map((feat) => (
                    <li key={feat} style={{ display: "flex", alignItems: "flex-start", gap: 8 }}>
                      <Check size={16} color="#067647" style={{ flexShrink: 0, marginTop: 2 }} />
                      <span>{feat}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div>
                {canManageBilling ? (
                  <button
                    type="button"
                    className={plan.id === "growth" ? "btn" : "btn secondary"}
                    style={{ width: "100%", display: "inline-flex", justifyContent: "center", alignItems: "center", gap: 8 }}
                    disabled={busyPlan !== null || !orgId || isCurrent}
                    onClick={() => startCheckout(plan.id)}
                  >
                    <CreditCard size={16} />
                    {busyPlan === plan.id
                      ? "Redirecting…"
                      : isCurrent
                      ? "Current Active Plan"
                      : `Pay Online (${currency})`}
                  </button>
                ) : (
                  <p className="muted" style={{ fontSize: 12, margin: 0 }}>
                    Only Organisation Owners or Executives can manage billing.
                  </p>
                )}
              </div>
            </section>
          );
        })}
      </div>

      {canManageBilling && (
        <section className="panel" style={{ marginTop: 20 }}>
          <div className="row" style={{ marginBottom: 10, flexWrap: "wrap" }}>
            <div className="row" style={{ justifyContent: "flex-start", gap: 8 }}>
              <Landmark size={20} color="#4263eb" />
              <h2 style={{ margin: 0 }}>Manual Bank Transfer (15-Min Verification)</h2>
            </div>
            <span className="pill">Semi-Automatic Activation</span>
          </div>
          <p className="muted" style={{ marginTop: 0, fontSize: 13 }}>
            Copy the ORFFICE account details below, transfer the exact plan amount, and upload your receipt to start the 15-minute verification countdown.
          </p>

          <div className="grid" style={{ gridTemplateColumns: "minmax(0,1fr) minmax(0,1.2fr)" }}>
            <div style={{ background: "#f7f9ff", border: "1px solid #d6e0ff", borderRadius: 14, padding: 18 }}>
              <strong style={{ fontSize: 14 }}>ORFFICE {currency} Receiving Account</strong>
              {activeBankNumber ? (
                <div style={{ marginTop: 10, display: "grid", gap: 8, fontSize: 14 }}>
                  <div><span className="muted">Bank:</span> <b>{activeBankName}</b></div>
                  <div className="row" style={{ justifyContent: "flex-start", gap: 8 }}>
                    <span className="muted">Account No:</span>
                    <code style={{ fontSize: 16, fontWeight: 800 }}>{activeBankNumber}</code>
                    <button
                      type="button"
                      className="btn secondary"
                      style={{ padding: "4px 9px", fontSize: 12, display: "inline-flex", alignItems: "center", gap: 4 }}
                      onClick={async () => {
                        await navigator.clipboard.writeText(activeBankNumber);
                        setNotice("ORFFICE account number copied to clipboard.");
                      }}
                    >
                      <Copy size={12} />
                      Copy
                    </button>
                  </div>
                  <div><span className="muted">Account Name:</span> <b>{activeAccountHolder}</b></div>
                  {currency === "USD" && platformBank?.usdRoutingInfo && (
                    <div><span className="muted">Routing / SWIFT:</span> <b>{platformBank.usdRoutingInfo}</b></div>
                  )}
                  {platformBank?.instructions && (
                    <div className="muted" style={{ fontSize: 12.5, marginTop: 4 }}>{platformBank.instructions}</div>
                  )}
                </div>
              ) : (
                <p className="muted" style={{ fontSize: 13, marginTop: 10 }}>
                  {currency} transfer account details have not been configured by Super Admin yet.
                </p>
              )}
            </div>

            <form onSubmit={handleManualSubmit}>
              <div className="grid" style={{ gridTemplateColumns: "1fr 1fr" }}>
                <div className="field" style={{ marginTop: 0 }}>
                  <label>Plan to activate</label>
                  <select value={manualPlan} onChange={(e) => setManualPlan(e.target.value as PlanId)}>
                    {PLAN_LIST.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} — {currency === "NGN" ? `₦${getPlanPrice(p.id, currency, interval).toLocaleString()}` : `$${getPlanPrice(p.id, currency, interval).toLocaleString()}`}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="stat" style={{ padding: 12, alignSelf: "center" }}>
                  <span className="muted" style={{ fontSize: 12 }}>Amount to transfer</span>
                  <strong style={{ fontSize: 20 }}>
                    {currency === "NGN" ? `₦${manualAmount.toLocaleString()}` : `$${manualAmount.toLocaleString()}`}
                  </strong>
                </div>
              </div>
              <div className="grid" style={{ gridTemplateColumns: "1fr 1fr" }}>
                <div className="field">
                  <label>Sender / Account name used</label>
                  <input value={senderName} onChange={(e) => setSenderName(e.target.value)} placeholder="Your company / sender name" />
                </div>
                <div className="field">
                  <label>Transfer reference (optional)</label>
                  <input value={transferRef} onChange={(e) => setTransferRef(e.target.value)} placeholder="Session ID / Ref" />
                </div>
              </div>
              <div className="field">
                <label>Upload payment receipt (image or PDF) *</label>
                <input type="file" required accept="image/*,.pdf" onChange={(e) => setReceiptFile(e.target.files?.[0] || null)} />
              </div>
              <button className="btn" disabled={manualBusy || !orgId || !receiptFile || !activeBankNumber}>
                {manualBusy ? "Uploading receipt…" : "I Have Paid — Upload Receipt & Start 15m Timer"}
              </button>
            </form>
          </div>
        </section>
      )}

      {canManageBilling && (
        <section className="panel" style={{ marginTop: 20 }}>
          <div className="row" style={{ marginBottom: 10 }}>
            <h2 style={{ margin: 0 }}>Payment History & Invoices ({invoices.length})</h2>
            <span className="pill" style={{ gap: 5 }}>
              <ShieldCheck size={13} />
              Verified records
            </span>
          </div>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr><th>Plan</th><th>Amount</th><th>Provider</th><th>Reference</th><th>Status</th></tr>
              </thead>
              <tbody>
                {invoices.map((inv) => (
                  <tr key={inv.id}>
                    <td><b>{inv.plan}</b> ({inv.interval})</td>
                    <td>{inv.currency} {Number(inv.amount || 0).toLocaleString()}</td>
                    <td>{inv.provider}</td>
                    <td className="muted">{inv.reference}</td>
                    <td><span className="pill">{inv.status}</span></td>
                  </tr>
                ))}
                {!invoices.length && (
                  <tr><td colSpan={5} className="muted">No subscription invoices yet.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </main>
  );
}
