import { NextResponse } from "next/server";
import { getAdminAuth, getAdminDb } from "@/lib/server/firebase-admin";
import { getPaymentGatewayConfig } from "@/lib/server/billing";
import { checkRateLimit, getClientIp } from "@/lib/server/rate-limit";
import { getPlanPrice, getPlanSpec, type BillingCurrency, type BillingInterval, type PlanId } from "@/lib/plans";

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
      return NextResponse.json({ error: { message: "Session expired. Sign in again." } }, { status: 401 });
    }

    const limitRes = checkRateLimit(`billing-checkout:${token.uid}:${getClientIp(request)}`, 20, 60_000);
    if (!limitRes.allowed) {
      return NextResponse.json({ error: { message: "Too many checkout requests." } }, { status: 429 });
    }

    const body = await request.json().catch(() => ({}));
    const orgId = typeof body?.organizationId === "string" ? body.organizationId.trim() : "";
    const planRaw = body?.plan;
    const plan: PlanId = ["starter", "growth", "enterprise"].includes(planRaw) ? planRaw : "starter";
    const currency: BillingCurrency = body?.currency === "USD" ? "USD" : "NGN";
    const interval: BillingInterval = body?.interval === "annual" ? "annual" : "monthly";
    const provider = currency === "USD" ? "stripe" : "paystack";

    if (!orgId) {
      return NextResponse.json({ error: { message: "Missing organizationId." } }, { status: 400 });
    }

    const db = getAdminDb();
    const [orgSnap, memberSnap] = await Promise.all([
      db.doc(`organizations/${orgId}`).get(),
      db.doc(`organizations/${orgId}/members/${token.uid}`).get(),
    ]);
    if (!orgSnap.exists) {
      return NextResponse.json({ error: { message: "Organisation not found." } }, { status: 404 });
    }

    const role = memberSnap.exists ? (memberSnap.get("role") as string) : "";
    const authorized =
      token.super_admin === true ||
      (memberSnap.exists && memberSnap.get("status") === "active" && ["owner", "executive"].includes(role));
    if (!authorized) {
      return NextResponse.json(
        { error: { message: "Only the Organisation Owner or Executive can manage billing." } },
        { status: 403 }
      );
    }

    const spec = getPlanSpec(plan);
    const amount = getPlanPrice(plan, currency, interval);
    const origin = (request.headers.get("origin") || process.env.ORFICE_APP_URL || "https://orfice.ucomp.online").replace(
      /\/$/,
      ""
    );
    const email = token.email || (memberSnap.get("email") as string) || "";
    const gatewayCfg = await getPaymentGatewayConfig();

    if (provider === "paystack") {
      const secret = gatewayCfg.paystackSecretKey;
      if (!secret) {
        return NextResponse.json(
          {
            error: {
              message:
                "Paystack is not configured yet. Super Admin can add the Paystack key in Admin Portal (or use Manual Bank Transfer below).",
            },
          },
          { status: 503 }
        );
      }

      const reference = `orfice_${orgId.slice(0, 8)}_${Date.now()}`;
      const res = await fetch("https://api.paystack.co/transaction/initialize", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${secret}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          email,
          amount: Math.round(amount * 100), // kobo
          currency: "NGN",
          reference,
          callback_url: `${origin}/app/billing?provider=paystack`,
          metadata: {
            organizationId: orgId,
            plan: spec.id,
            interval,
            currency: "NGN",
            uid: token.uid,
          },
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        status?: boolean;
        message?: string;
        data?: { authorization_url?: string; reference?: string };
      };
      if (!res.ok || !json?.status || !json?.data?.authorization_url) {
        return NextResponse.json(
          { error: { message: json?.message || "Could not initialize Paystack checkout." } },
          { status: 502 }
        );
      }

      return NextResponse.json({
        data: {
          provider: "paystack",
          checkoutUrl: json.data.authorization_url,
          reference: json.data.reference || reference,
        },
      });
    }

    // Stripe USD checkout
    const stripeSecret = gatewayCfg.stripeSecretKey;
    if (!stripeSecret) {
      return NextResponse.json(
        {
          error: {
            message:
              "Stripe is not configured yet. Super Admin can add the Stripe keys in Admin Portal (or use Manual Bank Transfer below).",
          },
        },
        { status: 503 }
      );
    }

    const params = new URLSearchParams();
    params.set("mode", "payment");
    params.set("success_url", `${origin}/app/billing?provider=stripe&session_id={CHECKOUT_SESSION_ID}`);
    params.set("cancel_url", `${origin}/app/billing?status=cancelled`);
    if (email) params.set("customer_email", email);
    params.set("line_items[0][price_data][currency]", "usd");
    params.set("line_items[0][price_data][unit_amount]", String(Math.round(amount * 100)));
    params.set(
      "line_items[0][price_data][product_data][name]",
      `ORFFICE ${spec.name} Plan (${interval === "annual" ? "Annual" : "Monthly"})`
    );
    params.set("line_items[0][quantity]", "1");
    params.set("metadata[organizationId]", orgId);
    params.set("metadata[plan]", spec.id);
    params.set("metadata[interval]", interval);
    params.set("metadata[currency]", "USD");
    params.set("metadata[uid]", token.uid);

    const stripeRes = await fetch("https://api.stripe.com/v1/checkout/sessions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${stripeSecret}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: params.toString(),
    });
    const stripeJson = (await stripeRes.json().catch(() => ({}))) as {
      id?: string;
      url?: string;
      error?: { message?: string };
    };
    if (!stripeRes.ok || !stripeJson?.url || !stripeJson?.id) {
      return NextResponse.json(
        { error: { message: stripeJson?.error?.message || "Could not initialize Stripe checkout." } },
        { status: 502 }
      );
    }

    return NextResponse.json({
      data: {
        provider: "stripe",
        checkoutUrl: stripeJson.url,
        reference: stripeJson.id,
      },
    });
  } catch (err: unknown) {
    console.error("[billing/checkout] error:", err);
    return NextResponse.json({ error: { message: "Could not start checkout." } }, { status: 500 });
  }
}
