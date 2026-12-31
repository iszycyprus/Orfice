import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { getAdminAuth } from "@/lib/server/firebase-admin";
import { checkRateLimit, getClientIp } from "@/lib/server/rate-limit";
import { assertCanAccessMediaPath, sanitizeCloudinaryFolder } from "@/lib/server/security";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Authorizes a Cloudinary upload (signed API key/secret or unsigned upload preset). */
export async function POST(request: Request) {
  try {
    const header = request.headers.get("authorization") || "";
    const match = header.match(/^Bearer\s+(.+)$/i);
    if (!match) {
      return NextResponse.json({ error: { message: "Sign in is required." } }, { status: 401 });
    }
    let decoded;
    try {
      decoded = await getAdminAuth().verifyIdToken(match[1], true);
    } catch {
      return NextResponse.json({ error: { message: "Your session expired. Sign in again." } }, { status: 401 });
    }

    const limitRes = checkRateLimit(`upload:${decoded.uid}:${getClientIp(request)}`, 30, 60_000);
    if (!limitRes.allowed) {
      return NextResponse.json(
        { error: { message: "Upload rate limit reached. Please wait a minute." } },
        { status: 429, headers: { "Retry-After": String(limitRes.retryAfterSeconds) } }
      );
    }

    const cloudName = process.env.CLOUDINARY_CLOUD_NAME?.trim();
    const uploadPreset = process.env.CLOUDINARY_UPLOAD_PRESET?.trim();
    const apiKey = process.env.CLOUDINARY_API_KEY?.trim();
    const apiSecret = process.env.CLOUDINARY_API_SECRET?.trim();

    if (!cloudName || ((!apiKey || !apiSecret) && !uploadPreset)) {
      return NextResponse.json(
        {
          error: {
            message:
              "Cloudinary is not configured yet. Set CLOUDINARY_CLOUD_NAME and either CLOUDINARY_UPLOAD_PRESET or CLOUDINARY_API_KEY + CLOUDINARY_API_SECRET in .env.local.",
          },
        },
        { status: 503 }
      );
    }

    const body = await request.json().catch(() => ({}));
    let folder = "orfice";
    try {
      folder = sanitizeCloudinaryFolder(body?.folder);
    } catch {
      return NextResponse.json({ error: { message: "Invalid upload folder path." } }, { status: 400 });
    }
    const allowed = await assertCanAccessMediaPath(folder, decoded);
    if (!allowed) {
      return NextResponse.json({ error: { message: "You are not authorized to upload to this folder." } }, { status: 403 });
    }
    const deliveryType = body?.private === true ? "authenticated" : "upload";

    if (apiKey && apiSecret) {
      const timestamp = Math.floor(Date.now() / 1000);
      const params: string[] = [`folder=${folder}`, `timestamp=${timestamp}`];
      if (deliveryType === "authenticated") params.push(`type=authenticated`);
      if (uploadPreset) params.push(`upload_preset=${uploadPreset}`);
      params.sort();
      const signature = createHash("sha1").update(`${params.join("&")}${apiSecret}`).digest("hex");

      return NextResponse.json({
        data: {
          mode: "signed",
          cloudName,
          apiKey,
          timestamp,
          folder,
          deliveryType,
          signature,
          ...(uploadPreset ? { uploadPreset } : {}),
        },
      });
    }

    return NextResponse.json({
      data: {
        mode: "unsigned",
        cloudName,
        uploadPreset,
        folder,
      },
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Could not authorize upload.";
    return NextResponse.json({ error: { message } }, { status: 500 });
  }
}
