import { existsSync, readFileSync } from "node:fs";
import { initializeApp, getApps, applicationDefault, cert, type App } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";

function getOrInitAdminApp(): App {
  if (getApps().length) return getApps()[0];

  const projectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || process.env.GCLOUD_PROJECT || "orfice-83bfb";
  const inlineKey = process.env.FIREBASE_SERVICE_ACCOUNT_KEY?.trim();
  if (inlineKey) {
    return initializeApp({
      credential: cert(JSON.parse(inlineKey)),
      projectId,
    });
  }

  const keyPath = process.env.GOOGLE_APPLICATION_CREDENTIALS?.trim();
  if (keyPath && existsSync(keyPath)) {
    return initializeApp({
      credential: cert(JSON.parse(readFileSync(keyPath, "utf8"))),
      projectId,
    });
  }

  return initializeApp({
    credential: applicationDefault(),
    projectId,
  });
}

export function getAdminAuth() {
  return getAuth(getOrInitAdminApp());
}

export function getAdminDb() {
  return getFirestore(getOrInitAdminApp());
}
