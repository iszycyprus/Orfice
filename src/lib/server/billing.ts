import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { getAdminDb } from "./firebase-admin";
import { getPlanSpec, type BillingCurrency, type BillingInterval, type PlanId } from "../plans";

function getEncryptionKey(): Buffer {
  const seed =
    process.env.CRON_SECRET?.trim() ||
    process.env.VAPID_PRIVATE_KEY?.trim() ||
    process.env.FIREBASE_SERVICE_ACCOUNT_KEY?.trim() ||
    process.env.NEXT_PUBLIC_FIREBASE_API_KEY?.trim() ||
    "orfice-default-server-key";
  return createHash("sha256").update(`orfice-billing:${seed}`).digest();
}

export function encryptGatewaySecret(plaintext: string): string {
  const trimmed = plaintext.trim();
  if (!trimmed) return "";
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", getEncryptionKey(), iv);
  const enc = Buffer.concat([cipher.update(trimmed, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString("base64")}:${tag.toString("base64")}:${enc.toString("base64")}`;
}

export function decryptGatewaySecret(payload: unknown): string {
  if (typeof payload !== "string" || !payload.trim()) return "";
  if (!payload.startsWith("v1:")) return payload.trim();
  const parts = payload.split(":");
  if (parts.length !== 4) return "";
  try {
    const iv = Buffer.from(parts[1], "base64");
    const tag = Buffer.from(parts[2], "base64");
    const data = Buffer.from(parts[3], "base64");
    const decipher = createDecipheriv("aes-256-gcm", getEncryptionKey(), iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
  } catch {
    return "";
  }
}

export function maskGatewaySecret(secret: string): string {
  if (!secret) return "";
  if (secret.length <= 6) return "••••••";
  return `${secret.slice(0, 4)}••••${secret.slice(-4)}`;
}

export async function getPaymentGatewayConfig(): Promise<{
  paystackSecretKey: string;
  stripeSecretKey: string;
  stripeWebhookSecret: string;
}> {
  let dbPaystack = "";
  let dbStripe = "";
  let dbStripeWebhook = "";

  try {
    const snap = await getAdminDb().doc("platformSecrets/billing").get();
    if (snap.exists) {
      dbPaystack = decryptGatewaySecret(snap.get("paystackSecretKeyEnc"));
      dbStripe = decryptGatewaySecret(snap.get("stripeSecretKeyEnc"));
      dbStripeWebhook = decryptGatewaySecret(snap.get("stripeWebhookSecretEnc"));
    }
  } catch {
    /* fallback to env vars */
  }

  return {
    paystackSecretKey: dbPaystack || process.env.PAYSTACK_SECRET_KEY?.trim() || "",
    stripeSecretKey: dbStripe || process.env.STRIPE_SECRET_KEY?.trim() || "",
    stripeWebhookSecret: dbStripeWebhook || process.env.STRIPE_WEBHOOK_SECRET?.trim() || "",
  };
}

export function verifyPaystackSignature(rawBody: string, signatureHeader: string | null, secret: string): boolean {
  if (!signatureHeader || !secret) return false;
  const expected = createHmac("sha512", secret).update(rawBody).digest("hex");
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(signatureHeader.trim().toLowerCase(), "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

export function verifyStripeSignature(
  rawBody: string,
  signatureHeader: string | null,
  webhookSecret: string,
  toleranceSeconds = 300
): boolean {
  if (!signatureHeader || !webhookSecret) return false;
  const parts = Object.fromEntries(
    signatureHeader.split(",").map((kv) => {
      const idx = kv.indexOf("=");
      return idx > 0 ? [kv.slice(0, idx).trim(), kv.slice(idx + 1).trim()] : ["", ""];
    })
  );
  const t = Number(parts.t);
  const v1 = parts.v1;
  if (!Number.isFinite(t) || !v1) return false;
  if (Math.abs(Math.floor(Date.now() / 1000) - t) > toleranceSeconds) return false;

  const expected = createHmac("sha256", webhookSecret).update(`${t}.${rawBody}`).digest("hex");
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(v1.toLowerCase(), "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function activatePaidSubscription(input: {
  orgId: string;
  plan: PlanId;
  interval: BillingInterval;
  currency: BillingCurrency;
  amount: number;
  provider: "paystack" | "stripe" | "manual";
  reference: string;
  paidByUid?: string;
  paidByEmail?: string;
}): Promise<{ invoiceId: string; plan: PlanId; seatLimit: number }> {
  const db = getAdminDb();
  const spec = getPlanSpec(input.plan);
  const orgRef = db.doc(`organizations/${input.orgId}`);
  const orgSnap = await orgRef.get();
  if (!orgSnap.exists) {
    throw new Error("Organisation not found.");
  }

  const invoiceId = `${input.provider}_${input.reference.replace(/[^a-zA-Z0-9_-]/g, "_")}`;
  const invoiceRef = orgRef.collection("invoices").doc(invoiceId);
  const existingInv = await invoiceRef.get();
  if (existingInv.exists && existingInv.get("status") === "paid") {
    return { invoiceId, plan: spec.id, seatLimit: spec.seatLimit };
  }

  const days = input.interval === "annual" ? 365 : 30;
  const currentPeriodEnd = Timestamp.fromDate(new Date(Date.now() + days * 24 * 60 * 60 * 1000));

  await orgRef.update({
    status: "active",
    plan: spec.id,
    seatLimit: spec.seatLimit,
    billingStatus: "active",
    billingCurrency: input.currency,
    billingProvider: input.provider,
    currentPeriodEnd,
    updatedAt: FieldValue.serverTimestamp(),
  });

  await invoiceRef.set({
    plan: spec.id,
    interval: input.interval,
    currency: input.currency,
    amount: input.amount,
    provider: input.provider,
    reference: input.reference,
    status: "paid",
    paidByUid: input.paidByUid || "",
    paidByEmail: input.paidByEmail || "",
    createdAt: FieldValue.serverTimestamp(),
  });

  await orgRef.collection("auditLogs").add({
    actorUid: input.paidByUid || "billing-webhook",
    action: "saas.payment_succeeded",
    targetId: invoiceId,
    reason: `${spec.id} (${input.interval}, ${input.currency} ${input.amount}) via ${input.provider}`,
    createdAt: FieldValue.serverTimestamp(),
  });

  return { invoiceId, plan: spec.id, seatLimit: spec.seatLimit };
}
