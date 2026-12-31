import { NextResponse } from "next/server";
import type { QueryDocumentSnapshot } from "firebase-admin/firestore";
import { getAdminAuth, getAdminDb } from "@/lib/server/firebase-admin";
import { checkRateLimit, getClientIp } from "@/lib/server/rate-limit";
import { timingSafeMatches } from "@/lib/server/security";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ORG_SUBCOLLECTIONS = [
  "members",
  "branches",
  "departments",
  "tasks",
  "projects",
  "attendance",
  "leaveRequests",
  "expenses",
  "bankAccounts",
  "hrDocuments",
  "salaryPayments",
  "suggestions",
  "settings",
  "invoices",
  "announcements",
  "notifications",
  "documents",
  "kbArticles",
  "kpis",
  "performanceReviews",
  "crmDeals",
  "suppliers",
  "purchaseOrders",
  "inventory",
  "assets",
  "workflows",
  "automationRules",
  "policies",
  "reportSchedules",
];

async function authorizeBackup(request: Request): Promise<boolean> {
  const cronSecret = process.env.CRON_SECRET?.trim();
  const header = request.headers.get("authorization") || "";
  const xSecret = request.headers.get("x-cron-secret")?.trim();
  const bearer = header.match(/^Bearer\s+(.+)$/i)?.[1]?.trim();

  if (cronSecret && (timingSafeMatches(bearer, cronSecret) || timingSafeMatches(xSecret, cronSecret))) {
    return true;
  }
  if (bearer) {
    const token = await getAdminAuth().verifyIdToken(bearer, true).catch(() => null);
    if (token?.super_admin === true) return true;
  }
  return false;
}

/** Exports Firestore organisation data as downloadable JSON for off-cloud backups. */
export async function GET(request: Request) {
  try {
    const limitRes = checkRateLimit(`backup:${getClientIp(request)}`, 10, 60_000);
    if (!limitRes.allowed) {
      return NextResponse.json({ error: { message: "Rate limit exceeded." } }, { status: 429 });
    }

    if (!(await authorizeBackup(request))) {
      return NextResponse.json({ error: { message: "Super Admin or CRON_SECRET required." } }, { status: 401 });
    }

    const db = getAdminDb();
    const { searchParams } = new URL(request.url);
    const orgIdFilter = searchParams.get("organizationId")?.trim();

    const orgSnaps = orgIdFilter
      ? [await db.doc(`organizations/${orgIdFilter}`).get()].filter((d) => d.exists)
      : (await db.collection("organizations").get()).docs;

    const organizations: Array<Record<string, unknown>> = [];

    for (const orgDoc of orgSnaps) {
      const collections: Record<string, Array<Record<string, unknown>>> = {};
      await Promise.all(
        ORG_SUBCOLLECTIONS.map(async (sub) => {
          const snap = await orgDoc.ref.collection(sub).get();
          collections[sub] = snap.docs.map((d: QueryDocumentSnapshot) => ({ id: d.id, ...d.data() }));
        })
      );
      organizations.push({
        id: orgDoc.id,
        ...orgDoc.data(),
        collections,
      });
    }

    const payload = {
      exportedAt: new Date().toISOString(),
      projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || "orfice-83bfb",
      organizationCount: organizations.length,
      organizations,
    };

    const stamp = new Date().toISOString().slice(0, 10);
    return new NextResponse(JSON.stringify(payload, null, 2), {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="orfice-backup-${orgIdFilter || "all"}-${stamp}.json"`,
      },
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Backup export failed.";
    return NextResponse.json({ error: { message } }, { status: 500 });
  }
}
