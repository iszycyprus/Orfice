import { FieldValue, Timestamp, type QueryDocumentSnapshot } from "firebase-admin/firestore";
import { getAdminDb } from "./firebase-admin";
import {
  ActionError,
  clean,
  cleanOptional,
  requireRole,
  requireSuperAdmin,
  verifyMediaUrl,
  type ActionContext,
} from "./action-utils";
import {
  activatePaidSubscription,
  encryptGatewaySecret,
  getPaymentGatewayConfig,
  maskGatewaySecret,
} from "./billing";
import { dispatchOrgNotification, sendOrgEmail } from "./notify";
import { sendWebPushToUsers } from "./push";
import { getPlanPrice, getPlanSpec, type BillingCurrency, type BillingInterval, type PlanId } from "../plans";

export const billingActionHandlers: Record<string, (ctx: ActionContext) => Promise<unknown>> = {
  /** Super Admin sets or updates ORFFICE receiving bank accounts for manual transfers. */
  async updatePlatformBillingAccount({ uid, token, data }) {
    requireSuperAdmin(token);
    const db = getAdminDb();

    const ngnBankName = clean(data?.ngnBankName, 120);
    const ngnAccountNumber = clean(data?.ngnAccountNumber, 40);
    const ngnAccountName = clean(data?.ngnAccountName, 140);
    const usdBankName = cleanOptional(data?.usdBankName, 120);
    const usdAccountNumber = cleanOptional(data?.usdAccountNumber, 60);
    const usdAccountName = cleanOptional(data?.usdAccountName, 140);
    const usdRoutingInfo = cleanOptional(data?.usdRoutingInfo, 200);
    const instructions = cleanOptional(data?.instructions, 600);

    await db.doc("platformSettings/billing").set(
      {
        ngnBankName,
        ngnAccountNumber,
        ngnAccountName,
        usdBankName,
        usdAccountNumber,
        usdAccountName,
        usdRoutingInfo,
        instructions,
        updatedBy: uid,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );

    return { success: true };
  },

  /** Super Admin saves or clears Paystack/Stripe keys from inside the app (encrypted at rest). */
  async updatePaymentGatewayKeys({ uid, token, data }) {
    requireSuperAdmin(token);
    const db = getAdminDb();

    const updates: Record<string, unknown> = {
      updatedBy: uid,
      updatedAt: FieldValue.serverTimestamp(),
    };

    if (data?.clearPaystack === true) {
      updates.paystackSecretKeyEnc = FieldValue.delete();
    } else if (typeof data?.paystackSecretKey === "string" && data.paystackSecretKey.trim()) {
      const k = clean(data.paystackSecretKey, 300);
      if (!k.startsWith("sk_")) {
        throw new ActionError("invalid-argument", "Paystack secret key must start with sk_test_ or sk_live_.");
      }
      updates.paystackSecretKeyEnc = encryptGatewaySecret(k);
    }

    if (data?.clearStripe === true) {
      updates.stripeSecretKeyEnc = FieldValue.delete();
    } else if (typeof data?.stripeSecretKey === "string" && data.stripeSecretKey.trim()) {
      const k = clean(data.stripeSecretKey, 300);
      if (!k.startsWith("sk_") && !k.startsWith("rk_")) {
        throw new ActionError("invalid-argument", "Stripe secret key must start with sk_ or rk_.");
      }
      updates.stripeSecretKeyEnc = encryptGatewaySecret(k);
    }

    if (data?.clearStripeWebhook === true) {
      updates.stripeWebhookSecretEnc = FieldValue.delete();
    } else if (typeof data?.stripeWebhookSecret === "string" && data.stripeWebhookSecret.trim()) {
      const k = clean(data.stripeWebhookSecret, 300);
      if (!k.startsWith("whsec_")) {
        throw new ActionError("invalid-argument", "Stripe webhook secret must start with whsec_.");
      }
      updates.stripeWebhookSecretEnc = encryptGatewaySecret(k);
    }

    await db.doc("platformSecrets/billing").set(updates, { merge: true });
    const cfg = await getPaymentGatewayConfig();
    return {
      paystackConfigured: Boolean(cfg.paystackSecretKey),
      paystackMasked: maskGatewaySecret(cfg.paystackSecretKey),
      stripeConfigured: Boolean(cfg.stripeSecretKey),
      stripeMasked: maskGatewaySecret(cfg.stripeSecretKey),
      stripeWebhookConfigured: Boolean(cfg.stripeWebhookSecret),
      stripeWebhookMasked: maskGatewaySecret(cfg.stripeWebhookSecret),
    };
  },

  /** Tenant uploads manual bank transfer receipt, starts 15-min countdown, and alerts Super Admins. */
  async submitManualPaymentProof({ uid, token, data }) {
    const db = getAdminDb();
    const orgId = clean(data?.organizationId, 128);
    const actor = await requireRole(orgId, uid, ["owner", "executive"], token);

    const planRaw = clean(data?.plan, 30);
    const plan: PlanId = ["starter", "growth", "enterprise"].includes(planRaw) ? (planRaw as PlanId) : "starter";
    const interval: BillingInterval = data?.interval === "annual" ? "annual" : "monthly";
    const currency: BillingCurrency = data?.currency === "USD" ? "USD" : "NGN";
    const amount = getPlanPrice(plan, currency, interval);

    const receiptPublicId = cleanOptional(data?.receiptPublicId, 240);
    const receiptUrl = verifyMediaUrl(clean(data?.receiptUrl, 1000), receiptPublicId || undefined);
    const receiptFileName = cleanOptional(data?.receiptFileName, 180) || "Payment receipt";
    const reference = cleanOptional(data?.reference, 120);
    const senderName = cleanOptional(data?.senderName, 140);

    const orgSnap = await db.doc(`organizations/${orgId}`).get();
    if (!orgSnap.exists) throw new ActionError("not-found", "Organisation not found.");
    const orgName = (orgSnap.get("name") as string) || orgId;

    const submissionRef = db.collection(`organizations/${orgId}/paymentSubmissions`).doc();
    const submissionId = submissionRef.id;
    const expiresAt = Timestamp.fromDate(new Date(Date.now() + 15 * 60 * 1000));

    const payload = {
      organizationId: orgId,
      organizationName: orgName,
      plan,
      interval,
      currency,
      amount,
      reference,
      senderName,
      receiptUrl,
      receiptPublicId,
      receiptFileName,
      status: "pending",
      submittedByUid: uid,
      submittedByEmail: token.email || actor.email || "",
      expiresAt,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    };

    await Promise.all([
      submissionRef.set(payload),
      db.doc(`platformPaymentRequests/${submissionId}`).set(payload),
    ]);

    // Notify all Super Admins / ORFFICE duty staff via email + push
    const adminsSnap = await db.collection("users").where("platformRole", "==", "super_admin").get();
    const adminUids = adminsSnap.docs.map((d: QueryDocumentSnapshot) => d.id);
    const adminEmails = adminsSnap.docs
      .map((d: QueryDocumentSnapshot) => String(d.get("email") || "").trim())
      .filter(Boolean);

    const appUrl = (process.env.ORFICE_APP_URL || "https://orfice.ucomp.online").replace(/\/$/, "");
    const alertTitle = `Manual Payment Receipt: ${orgName} (${currency} ${amount.toLocaleString()})`;
    const alertBody = `${orgName} uploaded a transfer receipt for ${getPlanSpec(plan).name} (${interval}) — ${currency} ${amount.toLocaleString()}.${reference ? ` Ref: ${reference}.` : ""} Confirm & activate in Admin Portal within 15 minutes.`;

    await Promise.allSettled([
      adminUids.length
        ? sendWebPushToUsers(adminUids, {
            title: alertTitle,
            body: alertBody,
            url: "/app/admin",
            tag: `payment-${submissionId}`,
          })
        : Promise.resolve(),
      adminEmails.length
        ? sendOrgEmail({
            to: adminEmails,
            subject: `ORFFICE Billing Alert: ${orgName} Transfer Receipt`,
            html: `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;padding:20px;border:1px solid #e7eaf0;border-radius:12px"><h2>${alertTitle}</h2><p>${alertBody}</p><p><a href="${receiptUrl}" style="color:#4263eb">View uploaded receipt</a> · <a href="${appUrl}/app/admin" style="background:#4263eb;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none">Confirm in Admin Portal</a></p></div>`,
          })
        : Promise.resolve(),
    ]);

    await db.collection(`organizations/${orgId}/auditLogs`).add({
      actorUid: uid,
      action: "saas.manual_receipt_uploaded",
      targetId: submissionId,
      reason: `${plan} (${currency} ${amount})`,
      createdAt: FieldValue.serverTimestamp(),
    });

    return { submissionId, expiresAtMillis: expiresAt.toDate().getTime() };
  },

  /** Super Admin confirms or rejects a manual transfer receipt and activates the tenant with a congrats alert. */
  async confirmManualPayment({ uid, token, data }) {
    requireSuperAdmin(token);
    const db = getAdminDb();
    const orgId = clean(data?.organizationId, 128);
    const submissionId = clean(data?.submissionId, 128);
    const decision = data?.decision === "reject" ? "reject" : "confirm";
    const reason = cleanOptional(data?.reason, 300);

    const subRef = db.doc(`organizations/${orgId}/paymentSubmissions/${submissionId}`);
    const queueRef = db.doc(`platformPaymentRequests/${submissionId}`);
    const subSnap = await subRef.get();
    if (!subSnap.exists) throw new ActionError("not-found", "Payment submission not found.");
    if (subSnap.get("status") !== "pending") {
      throw new ActionError("failed-precondition", "This payment submission has already been processed.");
    }

    const plan = (subSnap.get("plan") as PlanId) || "starter";
    const interval = (subSnap.get("interval") as BillingInterval) || "monthly";
    const currency = (subSnap.get("currency") as BillingCurrency) || "NGN";
    const amount = Number(subSnap.get("amount")) || getPlanPrice(plan, currency, interval);
    const submittedByUid = (subSnap.get("submittedByUid") as string) || "";
    const submittedByEmail = (subSnap.get("submittedByEmail") as string) || "";
    const reference = (subSnap.get("reference") as string) || submissionId;

    if (decision === "confirm") {
      const activation = await activatePaidSubscription({
        orgId,
        plan,
        interval,
        currency,
        amount,
        provider: "manual",
        reference,
        paidByUid: submittedByUid || uid,
        paidByEmail: submittedByEmail,
      });

      await Promise.all([
        subRef.update({
          status: "confirmed",
          confirmedByUid: uid,
          confirmedAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        }),
        queueRef.set(
          {
            status: "confirmed",
            confirmedByUid: uid,
            confirmedAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true }
        ),
      ]);

      const spec = getPlanSpec(plan);
      const managersSnap = await db
        .collection(`organizations/${orgId}/members`)
        .where("status", "==", "active")
        .get();
      const targets = new Map<string, string>();
      if (submittedByUid) targets.set(submittedByUid, submittedByEmail);
      managersSnap.docs.forEach((d: QueryDocumentSnapshot) => {
        if (["owner", "executive"].includes(String(d.get("role") || ""))) {
          targets.set(d.id, String(d.get("email") || ""));
        }
      });

      await Promise.allSettled(
        Array.from(targets.entries()).map(([recipientUid, recipientEmail]) =>
          dispatchOrgNotification({
            orgId,
            recipientUid,
            recipientEmail,
            title: `Congratulations! Payment Confirmed & ${spec.name} Activated`,
            message: `Your payment of ${currency} ${amount.toLocaleString()} has been confirmed! Your organisation workspace is now active on the ${spec.name} plan (${activation.seatLimit} seats).`,
            type: "billing_confirmed",
            relatedId: submissionId,
            link: "/app/billing",
            createdBy: uid,
            createdByName: "ORFFICE Billing",
          })
        )
      );

      return { status: "confirmed", plan: activation.plan, seatLimit: activation.seatLimit };
    }

    const rejectMsg = reason || "Transfer receipt could not be verified. Please check the reference and re-upload.";
    await Promise.all([
      subRef.update({
        status: "rejected",
        rejectionReason: rejectMsg,
        confirmedByUid: uid,
        confirmedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      }),
      queueRef.set(
        {
          status: "rejected",
          rejectionReason: rejectMsg,
          confirmedByUid: uid,
          confirmedAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      ),
    ]);

    if (submittedByUid) {
      await dispatchOrgNotification({
        orgId,
        recipientUid: submittedByUid,
        recipientEmail: submittedByEmail,
        title: "Payment Receipt Could Not Be Confirmed",
        message: rejectMsg,
        type: "billing_rejected",
        relatedId: submissionId,
        link: "/app/billing",
        createdBy: uid,
        createdByName: "ORFFICE Billing",
      });
    }

    return { status: "rejected" };
  },
};
