import { NextResponse } from "next/server";
import { getVapidConfig } from "@/lib/server/push";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Exposes the public VAPID key (never the private key) for Web Push browser registration. */
export async function GET() {
  const cfg = getVapidConfig();
  return NextResponse.json({
    data: {
      configured: Boolean(cfg),
      publicKey: cfg?.publicKey || "",
    },
  });
}
