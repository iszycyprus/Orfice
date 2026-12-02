# ORFFICE Architecture Decisions

## Identity versus membership
Firebase Authentication identifies a person. Organisation membership records determine which workspace they can access and what they can do there. This supports future multi-organisation users.

## Firestore as source of truth
Business records and asset metadata live in Firestore. Actual binary assets live in Cloudinary.

## Privileged writes
Organisation creation, invitations, role changes, task assignment, approvals, audit writes and upload authorisation are performed by trusted Cloud Functions. Functions must validate the caller and all relevant permissions because Admin SDK bypasses Firestore Rules.

## Cloudinary privacy
A signed upload signature authorises an upload; it does not automatically make later delivery private. Confidential files require private/authenticated delivery or short-lived signed access URLs.

## Production hardening still required
- Complete invitation lifecycle with single-use, hashed tokens and expiry.
- Add custom claims only for platform-level roles, not as the sole organisation membership source.
- Add task and project callable functions with full validation.
- Tighten Firestore Rules for department membership, tagged users, project team membership and field-level updates.
- Add malware scanning and content validation.
- Add rate limiting and abuse protection.
- Add automated tests for tenant isolation and role permissions.
- Add backup, restore and disaster recovery procedures.
- Add notification queues, idempotency and retry handling.
