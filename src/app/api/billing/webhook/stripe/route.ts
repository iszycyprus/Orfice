import { NextResponse } from "next/server";
import { activatePaidSubscription, getPaymentGatewayConfig, verifyStripeSignature } from "@/lib/server/billing";
import type { BillingInterval, PlanId } from "@/lib/plans";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const { stripeWebhookSecret: webhookSecret } = await getPaymentGatewayConfig();
  if (!webhookSecret) {
    return NextResponse.json({ error: { message: "Stripe webhook not configured." } }, { status: 503 });
  }

  const rawBody = await request.text();
  const sig = request.headers.get("stripe-signature");
  if (!verifyStripeSignature(rawBody, sig, webhookSecret)) {
    return NextResponse.json({ error: { message: "Invalid Stripe signature." } }, { status: 401 });
  }

  try {
    const event = JSON.parse(rawBody) as {
      type?: string;
      data?: {
        object?: {
          id?: string;
          payment_status?: string;
          amount_total?: number;
          customer_email?: string;
          metadata?: { organizationId?: string; plan?: PlanId; interval?: BillingInterval; uid?: string };
        };
      };
    };

    const obj = event.data?.object;
    if (
      event.type === "checkout.session.completed" &&
      obj?.payment_status === "paid" &&
      obj?.metadata?.organizationId &&
      obj?.id
    ) {
      const meta = obj.metadata;
      await activatePaidSubscription({
        orgId: meta.organizationId!,
        plan: ["starter", "growth", "enterprise"].includes(meta.plan || "") ? (meta.plan as PlanId) : "starter",
        interval: meta.interval === "annual" ? "annual" : "monthly",
        currency: "USD",
        amount: Math.round(Number(obj.amount_total || 0) / 100),
        provider: "stripe",
        reference: obj.id,
        paidByUid: meta.uid || "",
        paidByEmail: obj.customer_email || "",
      });
    }

    return NextResponse.json({ received: true });
  } catch (err: unknown) {
    console.error("[webhook/stripe] error:", err);
    return NextResponse.json({ error: { message: "Webhook error." } }, { status: 500 });
  }
}
