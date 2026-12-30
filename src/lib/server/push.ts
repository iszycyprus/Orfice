import { createHash } from "node:crypto";
import type { QueryDocumentSnapshot } from "firebase-admin/firestore";
import * as webpush from "web-push";
import { getAdminDb } from "./firebase-admin";

export interface PushPayload {
  title: string;
  body: string;
  url?: string;
  tag?: string;
}

export function getVapidConfig(): {
  publicKey: string;
  privateKey: string;
  subject: string;
} | null {
  const publicKey =
    process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim() ||
    process.env.VAPID_PUBLIC_KEY?.trim() ||
    "";
  const privateKey = process.env.VAPID_PRIVATE_KEY?.trim() || "";
  if (!publicKey || !privateKey) return null;

  const subject =
    process.env.VAPID_SUBJECT?.trim() || "mailto:noreply@orfice.ucomp.online";
  return { publicKey, privateKey, subject };
}

export function hashSubscriptionEndpoint(endpoint: string): string {
  return createHash("sha256").update(endpoint).digest("hex").slice(0, 40);
}

/** Sends standard W3C Web Push notifications to all saved browser subscriptions for the given user IDs. */
export async function sendWebPushToUsers(
  recipientUids: string[],
  payload: PushPayload
): Promise<{ sent: number; cleaned: number }> {
  const vapid = getVapidConfig();
  const uids = Array.from(new Set(recipientUids.filter(Boolean)));
  if (!vapid || !uids.length) return { sent: 0, cleaned: 0 };

  const db = getAdminDb();
  let sent = 0;
  let cleaned = 0;

  const serialized = JSON.stringify({
    title: payload.title,
    body: payload.body,
    url: payload.url || "/app/payroll",
    tag: payload.tag || "orfice-alert",
    icon: "/icons/icon-192.png",
    badge: "/icons/icon-192.png",
  });

  await Promise.all(
    uids.map(async (uid) => {
      const subsSnap = await db
        .collection(`users/${uid}/pushSubscriptions`)
        .get()
        .catch(() => null);
      if (!subsSnap || subsSnap.empty) return;

      await Promise.all(
        subsSnap.docs.map(async (subDoc: QueryDocumentSnapshot) => {
          const endpoint = subDoc.get("endpoint") as string | undefined;
          const p256dh = subDoc.get("keys.p256dh") as string | undefined;
          const auth = subDoc.get("keys.auth") as string | undefined;
          if (!endpoint || !p256dh || !auth) return;

          try {
            await webpush.sendNotification(
              { endpoint, keys: { p256dh, auth } },
              serialized,
              { vapidDetails: vapid, TTL: 86_400 }
            );
            sent++;
          } catch (err: unknown) {
            const status = (err as { statusCode?: number })?.statusCode;
            if (status === 404 || status === 410) {
              await subDoc.ref.delete().catch(() => {});
              cleaned++;
            }
          }
        })
      );
    })
  );

  return { sent, cleaned };
}
