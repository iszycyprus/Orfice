import { readFileSync, existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { initializeApp, applicationDefault, cert } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore, FieldValue } from "firebase-admin/firestore";

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, "../..");

function resolveProjectId() {
  if (process.env.GCLOUD_PROJECT) return process.env.GCLOUD_PROJECT;
  if (process.env.FIREBASE_PROJECT_ID) return process.env.FIREBASE_PROJECT_ID;
  const rcPath = resolve(rootDir, ".firebaserc");
  if (existsSync(rcPath)) {
    const rc = JSON.parse(readFileSync(rcPath, "utf8"));
    if (rc?.projects?.default) return rc.projects.default;
  }
  return "orfice-83bfb";
}

function parseArgs(argv) {
  let email = "";
  let revoke = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--revoke") revoke = true;
    else if (arg === "--email" && argv[i + 1]) email = argv[++i];
    else if (!arg.startsWith("-")) email = arg;
  }
  return { email: email.trim().toLowerCase(), revoke };
}

async function main() {
  const { email, revoke } = parseArgs(process.argv.slice(2));
  if (!email) {
    console.error("Usage: node scripts/set-super-admin.mjs <email> [--revoke]");
    process.exit(1);
  }

  const projectId = resolveProjectId();
  const serviceAccountPath = process.env.GOOGLE_APPLICATION_CREDENTIALS;

  if (serviceAccountPath && existsSync(serviceAccountPath)) {
    const serviceAccount = JSON.parse(readFileSync(serviceAccountPath, "utf8"));
    initializeApp({ credential: cert(serviceAccount), projectId });
  } else {
    initializeApp({ credential: applicationDefault(), projectId });
  }

  const auth = getAuth();
  const db = getFirestore();

  const user = await auth.getUserByEmail(email);
  const existingClaims = user.customClaims || {};
  const nextClaims = { ...existingClaims };

  if (revoke) delete nextClaims.super_admin;
  else nextClaims.super_admin = true;

  await auth.setCustomUserClaims(user.uid, nextClaims);
  await db.doc(`users/${user.uid}`).set(
    {
      uid: user.uid,
      email: user.email || email,
      displayName: user.displayName || email.split("@")[0],
      platformRole: revoke ? FieldValue.delete() : "super_admin",
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );

  console.log(
    revoke
      ? `Revoked super_admin for ${user.email} (${user.uid}) in project ${projectId}.`
      : `Granted super_admin to ${user.email} (${user.uid}) in project ${projectId}.`
  );
  console.log("Ask the user to sign out and sign back in (or refresh their ID token) so the new claim takes effect.");
}

main().catch((err) => {
  console.error("Failed to update super_admin claim:", err?.message || err);
  process.exit(1);
});
