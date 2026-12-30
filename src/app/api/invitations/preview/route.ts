import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import type { Timestamp } from "firebase-admin/firestore";
import { getAdminDb } from "@/lib/server/firebase-admin";
import { checkRateLimit, getClientIp } from "@/lib/server/rate-limit";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const limitRes = checkRateLimit(`invite-preview:${getClientIp(request)}`, 25, 60_000);
    if (!limitRes.allowed) {
      return NextResponse.json(
        { error: { message: "Too many lookup attempts. Please wait a minute." } },
        { status: 429, headers: { "Retry-After": String(limitRes.retryAfterSeconds) } }
      );
    }
    const body = await request.json().catch(() => ({}));
    const rawToken = typeof body?.token === "string" ? body.token.trim() : "";
    if (!rawToken || rawToken.length > 128) {
      return NextResponse.json({ error: { message: "Invalid invitation token." } }, { status: 400 });
    }
    const tokenHash = createHash("sha256").update(rawToken).digest("hex");
    const matches = await getAdminDb()
      .collection("invitations")
      .where("tokenHash", "==", tokenHash)
      .limit(1)
      .get();

    if (matches.empty) {
      return NextResponse.json({ error: { message: "This invitation is invalid or has already been used." } }, { status: 404 });
    }
    const inv = matches.docs[0].data();
    if (inv.status !== "pending") {
      return NextResponse.json({ error: { message: "This invitation is no longer active." } }, { status: 400 });
    }
    const expiresAt = inv.expiresAt as Timestamp | undefined;
    if (!expiresAt?.toDate || expiresAt.toDate().getTime() < Date.now()) {
      return NextResponse.json({ error: { message: "This invitation has expired." } }, { status: 410 });
    }
    return NextResponse.json({
      data: {
        organizationName: (inv.organizationName as string) || "Workspace",
        email: (inv.email as string) || "",
        role: (inv.role as string) || "staff",
        jobTitle: (inv.jobTitle as string) || "",
      },
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Could not load invitation.";
    return NextResponse.json({ error: { message } }, { status: 500 });
  }
}
