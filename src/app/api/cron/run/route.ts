import { FieldValue, type QueryDocumentSnapshot } from "firebase-admin/firestore";
import { NextResponse } from "next/server";
import { getAdminAuth, getAdminDb } from "@/lib/server/firebase-admin";
import { dispatchOrgNotification, sendOrgEmail } from "@/lib/server/notify";
import { checkRateLimit, getClientIp } from "@/lib/server/rate-limit";
import { timingSafeMatches } from "@/lib/server/security";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function isDue(frequency: string, lastRunAt: unknown): boolean {
  if (!lastRunAt || typeof (lastRunAt as { toDate?: () => Date }).toDate !== "function") return true;
  const elapsedMs = Date.now() - (lastRunAt as { toDate: () => Date }).toDate().getTime();
  if (frequency === "daily") return elapsedMs >= 20 * 60 * 60 * 1000;
  if (frequency === "monthly") return elapsedMs >= 27 * 24 * 60 * 60 * 1000;
  return elapsedMs >= 6 * 24 * 60 * 60 * 1000; // weekly default
}

async function authorizeCronOrAdmin(request: Request): Promise<boolean> {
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

/** Runs scheduled report deliveries & daily automation rules across active organisations. */
export async function POST(request: Request) {
  try {
    const limitRes = checkRateLimit(`cron:${getClientIp(request)}`, 10, 60_000);
    if (!limitRes.allowed) {
      return NextResponse.json({ error: { message: "Too many cron runs." } }, { status: 429 });
    }

    if (!(await authorizeCronOrAdmin(request))) {
      return NextResponse.json(
        { error: { message: "Provide a valid CRON_SECRET or Super Admin token." } },
        { status: 401 }
      );
    }

    const db = getAdminDb();
    const orgsSnap = await db.collection("organizations").where("status", "==", "active").get();
    const todayKey = new Date().toISOString().slice(0, 10);

    let rulesTriggered = 0;
    let reportsSent = 0;

    for (const orgDoc of orgsSnap.docs) {
      const orgId = orgDoc.id;
      const orgName = (orgDoc.get("name") as string) || orgId;

      const [rulesSnap, schedulesSnap, tasksSnap, invSnap, leavesSnap, expSnap] = await Promise.all([
        db.collection(`organizations/${orgId}/automationRules`).where("enabled", "==", true).get(),
        db.collection(`organizations/${orgId}/reportSchedules`).where("status", "==", "active").get(),
        db.collection(`organizations/${orgId}/tasks`).get(),
        db.collection(`organizations/${orgId}/inventory`).get(),
        db.collection(`organizations/${orgId}/leaveRequests`).where("status", "==", "pending").get(),
        db.collection(`organizations/${orgId}/expenses`).where("status", "==", "pending").get(),
      ]);

      const nowMs = Date.now();
      const overdueCount = tasksSnap.docs.filter((d: QueryDocumentSnapshot) => {
        const s = d.get("status");
        const due = d.get("dueAt");
        return !["completed", "cancelled"].includes(s) && due?.toDate && due.toDate().getTime() < nowMs;
      }).length;
      const lowStockCount = invSnap.docs.filter(
        (d: QueryDocumentSnapshot) => (Number(d.get("quantity")) || 0) <= (Number(d.get("reorderLevel")) || 0)
      ).length;
      const pendingApprovals = leavesSnap.size + expSnap.size;

      for (const rule of rulesSnap.docs) {
        if (rule.get("lastTriggeredDate") === todayKey) continue;
        const trigger = rule.get("trigger") as string;
        const actionType = rule.get("actionType") as string;
        const ruleName = rule.get("name") as string;

        let summary = "";
        if (trigger === "overdue_tasks" && overdueCount > 0) summary = `${overdueCount} overdue task(s) detected.`;
        if (trigger === "low_inventory" && lowStockCount > 0) summary = `${lowStockCount} inventory item(s) at or below reorder level.`;
        if (trigger === "pending_approvals" && pendingApprovals > 0) summary = `${pendingApprovals} pending leave/expense approval(s) waiting.`;
        if (!summary) continue;

        rulesTriggered++;
        if (actionType === "post_announcement") {
          await db.collection(`organizations/${orgId}/announcements`).add({
            title: `Automation Alert: ${ruleName}`,
            body: summary,
            priority: "important",
            createdBy: "system-cron",
            createdByName: "ORFFICE Automation",
            createdAt: FieldValue.serverTimestamp(),
          });
        } else {
          await dispatchOrgNotification({
            orgId,
            title: ruleName,
            message: summary,
            type: actionType,
            link: "/app/intelligence",
            createdBy: "system-cron",
            createdByName: "ORFFICE Automation",
            sendEmail: false,
          });
        }
        await rule.ref.update({ lastTriggeredDate: todayKey, updatedAt: FieldValue.serverTimestamp() });
      }

      for (const sched of schedulesSnap.docs) {
        const frequency = (sched.get("frequency") as string) || "weekly";
        if (!isDue(frequency, sched.get("lastRunAt"))) continue;

        const dataset = (sched.get("dataset") as string) || "tasks";
        const recipientEmail = (sched.get("recipientEmail") as string) || "";
        const schedName = (sched.get("name") as string) || `${dataset} report`;

        const colMap: Record<string, string> = {
          tasks: "tasks",
          workforce: "members",
          projects: "projects",
          departments: "departments",
          expenses: "expenses",
          attendance: "attendance",
          leave: "leaveRequests",
        };
        const targetCol = colMap[dataset] || "tasks";
        const dataSnap = await db.collection(`organizations/${orgId}/${targetCol}`).limit(500).get();

        const summaryText = `${orgName} scheduled ${frequency} report "${schedName}" (${dataset}): ${dataSnap.size} record(s) as of ${todayKey}.`;
        if (recipientEmail) {
          await sendOrgEmail({
            to: [recipientEmail],
            subject: `ORFFICE Scheduled Report: ${schedName}`,
            html: `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto"><h2>${schedName}</h2><p>${summaryText}</p><p>Open Intelligence Centre in ORFFICE for full CSV/PDF export.</p></div>`,
          });
        }
        await sched.ref.update({ lastRunAt: FieldValue.serverTimestamp() });
        reportsSent++;
      }
    }

    return NextResponse.json({
      data: {
        organizationsScanned: orgsSnap.size,
        rulesTriggered,
        reportsSent,
        timestamp: new Date().toISOString(),
      },
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Cron execution failed.";
    return NextResponse.json({ error: { message } }, { status: 500 });
  }
}
