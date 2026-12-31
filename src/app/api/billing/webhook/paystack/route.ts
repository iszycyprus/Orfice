import { NextResponse } from "next/server";
import { activatePaidSubscription, getPaymentGatewayConfig, verifyPaystackSignature } from "@/lib/server/billing";
import type { BillingInterval, PlanId } from "@/lib/plans";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const { paystackSecretKey: secret } = await getPaymentGatewayConfig();
  if (!secret) {
    return NextResponse.json({ error: { message: "Paystack not configured." } }, { status: 503 });
  }

  const rawBody = await request.text();
  const sig = request.headers.get("x-paystack-signature");
  if (!verifyPaystackSignature(rawBody, sig, secret)) {
    return NextResponse.json({ error: { message: "Invalid Paystack signature." } }, { status: 401 });
  }

  try {
    const payload = JSON.parse(rawBody) as {
      event?: string;
      data?: {
        reference?: string;
        amount?: number;
        customer?: { email?: string };
        metadata?: { organizationId?: string; plan?: PlanId; interval?: BillingInterval; uid?: string };
      };
    };

    if (payload.event === "charge.success" && payload.data?.metadata?.organizationId && payload.data?.reference) {
      const meta = payload.data.metadata;
      await activatePaidSubscription({
        orgId: meta.organizationId!,
        plan: ["starter", "growth", "enterprise"].includes(meta.plan || "") ? (meta.plan as PlanId) : "starter",
        interval: meta.interval === "annual" ? "annual" : "monthly",
        currency: "NGN",
        amount: Math.round(Number(payload.data.amount || 0) / 100),
        provider: "paystack",
        reference: payload.data.reference,
        paidByUid: meta.uid || "",
        paidByEmail: payload.data.customer?.email || "",
      });
    }

    return NextResponse.json({ received: true });
  } catch (err: unknown) {
    console.error("[webhook/paystack] error:", err);
    return NextResponse.json({ error: { message: "Webhook error." } }, { status: 500 });
  }
}
