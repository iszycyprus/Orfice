# ORFFICE — Foundation build 0.2

**The Operating System for Work.** This iteration implements the first usable vertical slice for Firebase Authentication, organisation onboarding, departments and workforce invitations.

## What's included

- Email/password registration and login, email verification, password reset and sign-out.
- Callable organisation creation. The caller becomes the owner; the slug is reserved transactionally.
- Multi-organisation membership structure (`users/{uid}/memberships/{orgId}`).
- Department creation with server-side role checks.
- Single-use, seven-day invitation tokens stored only as SHA-256 hashes.
- Invitation delivery through Resend from a Firebase callable function.
- Invitation acceptance bound to the invited email address.
- Workforce directory and department UI.
- Firestore rules deny client-side writes to memberships, invitations, audit logs, tasks and projects.

## Local setup

1. Create a Firebase project and register a Web App.
2. Enable **Email/Password** under Authentication → Sign-in method.
3. Create a Firestore database.
4. Copy `.env.example` to `.env.local` and enter the Firebase Web App configuration.
5. Install dependencies: `npm install` and `cd functions && npm install`.
6. Run the web app: `npm run dev`.
7. For local emulators, set `NEXT_PUBLIC_USE_FIREBASE_EMULATORS=true`, then run `firebase emulators:start`.

## Email invitations

Invitation delivery requires a Resend account and a verified sending domain. Verify `orfice.ucomp.online` (or a temporary sender domain) with Resend, then set the Firebase Functions secret:

```bash
firebase functions:secrets:set RESEND_API_KEY
```

Set `ORFICE_APP_URL` to the deployed app URL and optionally `ORFICE_FROM_EMAIL` in the Functions runtime environment. Do not put the Resend key or Cloudinary API secret in browser variables or commit them to source control.

## Deploy

```bash
npm run build
cd functions && npm install && npm run build && cd ..
firebase deploy --only firestore:rules,firestore:indexes,functions
```

Deploy the Next.js frontend to the chosen host after it has been selected. Point `orfice.ucomp.online` DNS to that host only after deployment instructions and DNS records have been confirmed by the hosting provider.

## Important implementation notes

- This is an integration-ready development build, **not production-certified software**. Configure real Firebase projects, sender domain, secrets, App Check, backups, monitoring, and emulator/security tests before onboarding real employees.
- Firebase Admin SDK bypasses Firestore Rules. Callable functions therefore validate authentication, organisation membership and role permissions explicitly.
- The current UI selects the first membership returned for the signed-in user. A dedicated organisation switcher is still required before users who belong to multiple organisations use this in production.
- Organisation metadata and user membership links are written by trusted functions only. User profile self-updates should be narrowed to an allowlist before launch.
- Current invitation roles are intentionally limited. Only the Organisation Owner can invite an Executive; owner/executive/HR Admin can invite the other listed roles.
- Email verification is sent at registration. Enforce verified-email status in a production launch policy (including on callable operations) after deciding whether invited users may verify during acceptance.
- The employee directory currently reads the organisation's member collection; add cursor pagination and search before large deployments.
- The next engineering milestone is role/permission management, multi-organisation switching, department assignment controls, Firebase Emulator rules tests, App Check, and then the Task Management Engine.

## Hosting and domain

Hosting remains undecided. The app metadata and invitation links currently use `https://orfice.ucomp.online` as the preferred domain, but no DNS, hosting, Firebase or email service has been connected or deployed by this repository.


## Workforce administration additions (0.3)
- Active organisation switcher for multi-organisation accounts.
- Profile editing, employee suspension/reinstatement and department assignment.
- Role-change and invitation-revocation callable endpoints.
- Firestore client-side mutations for organisation structure are denied; privileged writes go through Cloud Functions.


## Task Management Engine (0.4)
- Create tasks and assign up to 30 active employees.
- Optional department, due date and priority.
- Progress updates use the defined 0/10/25/50/75/90/100 scale and require a note.
- A 100% update moves a task to `in_review`; only an authorised reviewer can approve completion.
- Rejected work returns to `in_progress` at 90% and requires a reviewer note.
- Task changes and review decisions write activity and audit records.
- All task mutations are callable-function-only.

Task evidence upload, notifications, task comments, reassignment, pagination and automated rules tests are not complete in this iteration.
