import { FieldValue, type QueryDocumentSnapshot } from "firebase-admin/firestore";
import { getAdminDb } from "./firebase-admin";
import { sendWebPushToUsers } from "./push";

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export async function sendOrgEmail(opts: {
  to: string[];
  subject: string;
  html: string;
}): Promise<boolean> {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const recipients = opts.to.map((e) => e.trim()).filter(Boolean);
  if (!apiKey || !recipients.length) return false;

  const from = process.env.ORFICE_FROM_EMAIL || "ORFFICE <noreply@orfice.ucomp.online>";
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from,
        to: recipients,
        subject: opts.subject,
        html: opts.html,
      }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function dispatchOrgNotification(opts: {
  orgId: string;
  recipientUid?: string | null;
  recipientEmail?: string;
  title: string;
  message: string;
  type: string;
  relatedId?: string;
  link?: string;
  createdBy: string;
  createdByName: string;
  sendEmail?: boolean;
  sendPush?: boolean;
}): Promise<{ notificationId: string; emailSent: boolean; pushSent: number }> {
  const db = getAdminDb();
  const ref = await db.collection(`organizations/${opts.orgId}/notifications`).add({
    recipientUid: opts.recipientUid || "__all__",
    title: opts.title,
    message: opts.message,
    type: opts.type,
    ...(opts.relatedId ? { relatedId: opts.relatedId } : {}),
    ...(opts.link ? { link: opts.link } : {}),
    readBy: [],
    createdBy: opts.createdBy,
    createdByName: opts.createdByName,
    createdAt: FieldValue.serverTimestamp(),
  });

  let emailSent = false;
  if (opts.sendEmail !== false && opts.recipientEmail) {
    const appUrl = (process.env.ORFICE_APP_URL || "https://orfice.ucomp.online").replace(/\/$/, "");
    const actionUrl = opts.link ? `${appUrl}${opts.link}` : `${appUrl}/app`;
    emailSent = await sendOrgEmail({
      to: [opts.recipientEmail],
      subject: `ORFFICE: ${opts.title}`,
      html: `
        <div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;padding:20px;border:1px solid #e7eaf0;border-radius:12px">
          <div style="font-weight:800;font-size:20px;color:#14213d;margin-bottom:12px">ORF<span style="color:#4263eb">F</span>ICE</div>
          <h2 style="margin:0 0 8px;color:#17233b;font-size:18px">${escapeHtml(opts.title)}</h2>
          <p style="color:#4d5870;line-height:1.6;margin:0 0 18px">${escapeHtml(opts.message)}</p>
          <p style="margin:0">
            <a href="${escapeHtml(actionUrl)}" style="display:inline-block;background:#4263eb;color:#ffffff;padding:11px 18px;border-radius:8px;text-decoration:none;font-weight:700">Open in ORFFICE</a>
          </p>
        </div>
      `,
    });
  }

  let pushSent = 0;
  if (opts.sendPush !== false) {
    try {
      let targetUids: string[] = [];
      if (opts.recipientUid && opts.recipientUid !== "__all__") {
        targetUids = [opts.recipientUid];
      } else {
        const activeSnap = await db
          .collection(`organizations/${opts.orgId}/members`)
          .where("status", "==", "active")
          .get();
        targetUids = activeSnap.docs.map((d: QueryDocumentSnapshot) => d.id);
      }
      const res = await sendWebPushToUsers(targetUids, {
        title: opts.title,
        body: opts.message,
        url: opts.link || "/app/payroll",
        tag: opts.type,
      });
      pushSent = res.sent;
    } catch {
      /* push delivery is best-effort */
    }
  }

  return { notificationId: ref.id, emailSent, pushSent };
}
