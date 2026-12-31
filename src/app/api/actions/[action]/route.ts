import { NextResponse } from "next/server";
import { ActionError, actionHandlers } from "@/lib/server/actions";
import { getAdminAuth } from "@/lib/server/firebase-admin";
import { checkRateLimit, getClientIp } from "@/lib/server/rate-limit";

export const runtime = "nodejs";

export async function POST(
  request: Request,
  context: { params: Promise<{ action: string }> | { action: string } }
) {
  try {
    const { action } = await context.params;
    const handler = actionHandlers[action];
    if (!handler) {
      return NextResponse.json({ error: { code: "not-found", message: `Unknown action: ${action}` } }, { status: 404 });
    }

    const header = request.headers.get("authorization") || "";
    const match = header.match(/^Bearer\s+(.+)$/i);
    if (!match) {
      return NextResponse.json({ error: { code: "unauthenticated", message: "Sign in is required." } }, { status: 401 });
    }

    let token;
    try {
      token = await getAdminAuth().verifyIdToken(match[1], true);
    } catch {
      return NextResponse.json(
        { error: { code: "unauthenticated", message: "Your session expired. Sign in again." } },
        { status: 401 }
      );
    }

    const limitRes = checkRateLimit(`action:${token.uid}:${getClientIp(request)}`, 120, 60_000);
    if (!limitRes.allowed) {
      return NextResponse.json(
        { error: { code: "resource-exhausted", message: "Too many requests. Please slow down and try again shortly." } },
        { status: 429, headers: { "Retry-After": String(limitRes.retryAfterSeconds) } }
      );
    }
    const body = await request.json().catch(() => ({}));
    const origin = request.headers.get("origin") || new URL(request.url).origin;
    const data = await handler({ uid: token.uid, token, data: body ?? {}, origin });
    return NextResponse.json({ data });
  } catch (err: unknown) {
    if (err instanceof ActionError) {
      return NextResponse.json({ error: { code: err.code, message: err.message } }, { status: err.status });
    }
    console.error("[api/actions] unhandled error:", err);
    return NextResponse.json(
      { error: { code: "internal", message: "An unexpected server error occurred." } },
      { status: 500 }
    );
  }
}
