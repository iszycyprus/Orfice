"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { doc, getDoc } from "firebase/firestore";
import { auth, db } from "@/lib/firebase/client";
import { resolveActiveOrganization } from "@/lib/firebase/workspace";
import { getTrialDaysRemaining } from "@/lib/plans";

export function BillingBanner() {
  const [message, setMessage] = useState("");
  const [urgent, setUrgent] = useState(false);

  useEffect(() => {
    let active = true;

    async function check() {
      if (!db || !auth?.currentUser) return;
      const { orgId } = await resolveActiveOrganization();
      if (!active || !orgId) {
        setMessage("");
        return;
      }
      const snap = await getDoc(doc(db, "organizations", orgId)).catch(() => null);
      if (!active || !snap?.exists()) return;

      const billingStatus = snap.get("billingStatus") as string | undefined;
      const trialEndsAt = snap.get("trialEndsAt");
      if (billingStatus === "past_due") {
        setUrgent(true);
        setMessage("Workspace subscription is past due. Renew in Billing to keep full access.");
      } else if (billingStatus === "trial") {
        const daysLeft = getTrialDaysRemaining({ billingStatus, trialEndsAt });
        if (daysLeft > 0) {
          setUrgent(daysLeft <= 2);
          setMessage(`7-Day Free Trial: ${daysLeft} day(s) remaining with full Enterprise features.`);
        } else {
          setUrgent(true);
          setMessage("Your 7-day free trial has ended. Choose a flat plan in Billing to continue.");
        }
      } else {
        setMessage("");
      }
    }

    check().catch(() => {});
    const onChanged = () => check().catch(() => {});
    window.addEventListener("orfice:workspace-changed", onChanged);
    return () => {
      active = false;
      window.removeEventListener("orfice:workspace-changed", onChanged);
    };
  }, []);

  if (!message) return null;

  return (
    <div
      className="container no-print"
      style={{ paddingTop: 12, paddingBottom: 0 }}
    >
      <div
        className="row"
        style={{
          background: urgent ? "#fff1f0" : "#eef2ff",
          border: `1px solid ${urgent ? "#fecdca" : "#cdd7ff"}`,
          color: urgent ? "#b42318" : "#14213d",
          borderRadius: 12,
          padding: "10px 14px",
          fontSize: 13,
          flexWrap: "wrap",
        }}
      >
        <span>{message}</span>
        <Link
          href="/app/billing"
          style={{ fontWeight: 700, color: urgent ? "#b42318" : "#4263eb", textDecoration: "none" }}
        >
          Manage Billing & Upgrade →
        </Link>
      </div>
    </div>
  );
}
