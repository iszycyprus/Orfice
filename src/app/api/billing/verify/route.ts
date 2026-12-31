import { NextResponse } from "next/server";
import { getAdminAuth } from "@/lib/server/firebase-admin";
import { activatePaidSubscription, getPaymentGatewayConfig } from "@/lib/server/billing";
import { checkRateLimit, getClientIp } from "@/lib/server/rate-limit";
import type { BillingInterval, PlanId } from "@/lib/plans";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const header = request.headers.get("authorization") || "";
    const match = header.match(/^Bearer\s+(.+)$/i);
    if (!match) {
      return NextResponse.json({ error: { message: "Sign in is required." } }, { status: 401 });
    }
    const token = await getAdminAuth().verifyIdToken(match[1], true).catch(() => null);
    if (!token) {
      return NextResponse.json({ error: { message: "Session expired." } }, { status: 401 });
    }

    const limitRes = checkRateLimit(`billing-verify:${token.uid}:${getClientIp(request)}`, 20, 60_000);
    if (!limitRes.allowed) {
      return NextResponse.json({ error: { message: "Too many verification attempts." } }, { status: 429 });
    }

    const body = await request.json().catch(() => ({}));
    const provider = body?.provider === "stripe" ? "stripe" : "paystack";
    const reference = typeof body?.reference === "string" ? body.reference.trim() : "";
    if (!reference || reference.length > 200) {
      return NextResponse.json({ error: { message: "Missing payment reference." } }, { status: 400 });
    }
    const gatewayCfg = await getPaymentGatewayConfig();

    if (provider === "paystack") {
      const secret = gatewayCfg.paystackSecretKey;
      if (!secret) {
        return NextResponse.json({ error: { message: "Paystack is not configured." } }, { status: 503 });
      }
      const res = await fetch(`https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`, {
        headers: { Authorization: `Bearer ${secret}` },
      });
      const json = (await res.json().catch(() => ({}))) as {
        status?: boolean;
        data?: {
          status?: string;
          amount?: number;
          reference?: string;
          customer?: { email?: string };
          metadata?: { organizationId?: string; plan?: PlanId; interval?: BillingInterval; uid?: string };
        };
      };
      if (!res.ok || !json?.status || json?.data?.status !== "success") {
        return NextResponse.json({ error: { message: "Payment is not completed yet." } }, { status: 400 });
      }
      const meta = json.data.metadata || {};
      if (!meta.organizationId) {
        return NextResponse.json({ error: { message: "Missing organisation metadata on transaction." } }, { status: 400 });
      }
      const result = await activatePaidSubscription({
        orgId: meta.organizationId,
        plan: ["starter", "growth", "enterprise"].includes(meta.plan || "") ? (meta.plan as PlanId) : "starter",
        interval: meta.interval === "annual" ? "annual" : "monthly",
        currency: "NGN",
        amount: Math.round(Number(json.data.amount || 0) / 100),
        provider: "paystack",
        reference: json.data.reference || reference,
        paidByUid: meta.uid || token.uid,
        paidByEmail: json.data.customer?.email || token.email || "",
      });
      return NextResponse.json({ data: result });
    }

    // Stripe verification
    const stripeSecret = gatewayCfg.stripeSecretKey;
    if (!stripeSecret) {
      return NextResponse.json({ error: { message: "Stripe is not configured." } }, { status: 503 });
    }
    const sRes = await fetch(`https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(reference)}`, {
      headers: { Authorization: `Bearer ${stripeSecret}` },
    });
    const session = (await sRes.json().catch(() => ({}))) as {
      id?: string;
      payment_status?: string;
      amount_total?: number;
      customer_email?: string;
      metadata?: { organizationId?: string; plan?: PlanId; interval?: BillingInterval; uid?: string };
    };
    if (!sRes.ok || session?.payment_status !== "paid") {
      return NextResponse.json({ error: { message: "Stripe session is not paid yet." } }, { status: 400 });
    }
    const meta = session.metadata || {};
    if (!meta.organizationId) {
      return NextResponse.json({ error: { message: "Missing organisation metadata on session." } }, { status: 400 });
    }
    const result = await activatePaidSubscription({
      orgId: meta.organizationId,
      plan: ["starter", "growth", "enterprise"].includes(meta.plan || "") ? (meta.plan as PlanId) : "starter",
      interval: meta.interval === "annual" ? "annual" : "monthly",
      currency: "USD",
      amount: Math.round(Number(session.amount_total || 0) / 100),
      provider: "stripe",
      reference: session.id || reference,
      paidByUid: meta.uid || token.uid,
      paidByEmail: session.customer_email || token.email || "",
    });
    return NextResponse.json({ data: result });
  } catch (err: unknown) {
    console.error("[billing/verify] error:", err);
    return NextResponse.json({ error: { message: "Verification failed." } }, { status: 500 });
  }
}
