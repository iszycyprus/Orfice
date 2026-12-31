import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { getAdminAuth } from "@/lib/server/firebase-admin";
import { checkRateLimit, getClientIp } from "@/lib/server/rate-limit";
import { assertCanAccessMediaPath } from "@/lib/server/security";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Generates a short-lived signed Cloudinary delivery URL for private/authenticated media assets. */
export async function GET(request: Request) {
  try {
    const header = request.headers.get("authorization") || "";
    const match = header.match(/^Bearer\s+(.+)$/i);
    if (!match) {
      return NextResponse.json({ error: { message: "Sign in is required." } }, { status: 401 });
    }
    const token = await getAdminAuth().verifyIdToken(match[1], true).catch(() => null);
    if (!token) {
      return NextResponse.json({ error: { message: "Invalid session." } }, { status: 401 });
    }

    const limitRes = checkRateLimit(`view:${token.uid}:${getClientIp(request)}`, 60, 60_000);
    if (!limitRes.allowed) {
      return NextResponse.json({ error: { message: "Rate limit exceeded." } }, { status: 429 });
    }

    const { searchParams } = new URL(request.url);
    const publicId = (searchParams.get("publicId") || "").trim();
    const resourceType = ["image", "raw", "video"].includes(searchParams.get("resourceType") || "")
      ? (searchParams.get("resourceType") as string)
      : "image";
    if (!publicId || publicId.length > 260 || publicId.includes("..")) {
      return NextResponse.json({ error: { message: "Invalid publicId." } }, { status: 400 });
    }
    const allowed = await assertCanAccessMediaPath(publicId, token);
    if (!allowed) {
      return NextResponse.json({ error: { message: "You are not authorized to view this asset." } }, { status: 403 });
    }

    const cloudName = process.env.CLOUDINARY_CLOUD_NAME?.trim();
    const apiKey = process.env.CLOUDINARY_API_KEY?.trim();
    const apiSecret = process.env.CLOUDINARY_API_SECRET?.trim();
    if (!cloudName || !apiKey || !apiSecret) {
      return NextResponse.json(
        { error: { message: "Signed Cloudinary delivery requires CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET." } },
        { status: 503 }
      );
    }

    const timestamp = Math.floor(Date.now() / 1000);
    const sigBase = `public_id=${publicId}&timestamp=${timestamp}${apiSecret}`;
    const signature = createHash("sha1").update(sigBase).digest("hex");
    const url = `https://api.cloudinary.com/v1_1/${cloudName}/${resourceType}/download?public_id=${encodeURIComponent(publicId)}&timestamp=${timestamp}&api_key=${encodeURIComponent(apiKey)}&signature=${signature}`;

    return NextResponse.json({ data: { url, expiresInSeconds: 3600 } });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Could not sign asset view.";
    return NextResponse.json({ error: { message } }, { status: 500 });
  }
}
