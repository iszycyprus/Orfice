import { existsSync } from "node:fs";
import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Reports non-secret runtime readiness booleans for deployment verification. */
export async function GET() {
  const credPath = process.env.GOOGLE_APPLICATION_CREDENTIALS?.trim() || "";
  const adminConfigured = Boolean(
    process.env.FIREBASE_SERVICE_ACCOUNT_KEY?.trim() || (credPath && existsSync(credPath))
  );

  return NextResponse.json({
    ok: true,
    projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || null,
    firebaseWebConfigured: Boolean(
      process.env.NEXT_PUBLIC_FIREBASE_API_KEY &&
        process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID &&
        process.env.NEXT_PUBLIC_FIREBASE_APP_ID
    ),
    adminConfigured,
    emailConfigured: Boolean(process.env.RESEND_API_KEY?.trim()),
    pushConfigured: Boolean(
      (process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim() || process.env.VAPID_PUBLIC_KEY?.trim()) &&
        process.env.VAPID_PRIVATE_KEY?.trim()
    ),
    cloudinaryConfigured: Boolean(
      process.env.CLOUDINARY_CLOUD_NAME?.trim() &&
        ((process.env.CLOUDINARY_API_KEY?.trim() && process.env.CLOUDINARY_API_SECRET?.trim()) ||
          process.env.CLOUDINARY_UPLOAD_PRESET?.trim())
    ),
    appCheckConfigured: Boolean(process.env.NEXT_PUBLIC_RECAPTCHA_SITE_KEY?.trim()),
    timestamp: new Date().toISOString(),
  });
}
