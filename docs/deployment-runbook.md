# ORFFICE Production Deployment & Operations Runbook

## 1. Environment Variables
Copy `.env.example` to `.env.local` (or configure in your hosting provider such as Vercel / Cloud Run):
- `NEXT_PUBLIC_FIREBASE_*`: Firebase Web App config for project `orfice-83bfb`.
- `FIREBASE_SERVICE_ACCOUNT_KEY` (JSON string) or `GOOGLE_APPLICATION_CREDENTIALS` (file path): Required by `/api/actions/[action]`, `/api/invitations/preview`, and `/app/admin`. Never expose these with `NEXT_PUBLIC_`.
- `RESEND_API_KEY` & `ORFICE_FROM_EMAIL`: Enables automated invitation emails. Without `RESEND_API_KEY`, admins can still generate and copy invite links in `/app/workforce`.
- `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`: Enables signed task evidence uploads via `/api/uploads/sign`.
- `NEXT_PUBLIC_RECAPTCHA_SITE_KEY`: Enables Firebase App Check (`ReCaptchaV3Provider`) on the client.

## 2. Firebase Configuration
1. **Firestore Rules & Indexes**: Publish `firestore.rules` and `firestore.indexes.json` in Firebase Console (or via `firebase deploy --only firestore:rules,firestore:indexes`).
2. **Authentication**: Enable Email/Password sign-in and add your production domain (`orfice.ucomp.online`) under **Authentication → Settings → Authorized domains**.
3. **App Check**: Register your web app with reCAPTCHA v3 in Firebase Console → App Check and set `NEXT_PUBLIC_RECAPTCHA_SITE_KEY`.
4. **Backups**: Enable scheduled Firestore daily exports to a dedicated GCS bucket in Google Cloud Console (`gcloud firestore backups schedules create ...`).

## 3. Verification Commands
```powershell
npm test
npm run typecheck
npm --prefix functions run build
npm run build
```
Check runtime readiness after startup at `GET /api/health`.
