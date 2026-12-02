# ORFFICE implementation status — 0.3

## Added in this iteration
- Active organisation switcher for accounts with multiple memberships.
- Workforce profile editing (display name and phone).
- Backend employee suspension and reinstatement.
- Backend department assignment.
- Backend role changes restricted to the Organisation Owner.
- Backend pending invitation revocation endpoint.
- Firestore client writes to memberships, departments, invitations, audit logs, tasks and projects denied; trusted functions own mutations.

## Still required before production
- Connect Firebase and email provider; deploy and test.
- Firebase Emulator Suite rules and callable tests.
- Enforce verified-email policy in sensitive callable functions.
- UI for role changes and pending invitation listing/revocation.
- Pagination/search, department head assignment and controlled ownership transfer.
- App Check, MFA policy, monitoring, backups and security review.
- Multi-organisation switcher is a basic implementation; review multi-tab behaviour and selected-workspace persistence.
- No production deployment has occurred.


## Task Management Engine — initial vertical slice
- Task creation for active organisation members, assigned to one or multiple employees.
- Optional department, due date and priority.
- Discrete progress values: 0, 10, 25, 50, 75, 90, 100.
- Progress update note required by the callable backend.
- Reaching 100% moves the task to `in_review`, not completed.
- Authorised reviewers can approve to complete or reject with a mandatory rework note.
- Task activity and audit entries are written server-side.
- Task mutations are callable-only; Firestore client writes are denied.

### Limitations / next work
- Evidence metadata is accepted by the callable, but a complete Cloudinary upload UX and strict server-side Cloudinary asset verification are not included yet. Do not treat evidence upload as production-ready.
- Task list currently loads the organisation task collection without pagination. Add cursor pagination before large workspaces.
- Review permission uses role checks; department-specific reviewer scoping is basic and should be expanded with explicit department leadership records.
- Notifications, comments, recurring tasks, task templates, task reassignment, escalation rules and workload analytics remain future work.
- Add Firebase Emulator tests for tenant isolation, role enforcement, assignment, progress transitions and approval workflows before production.

- Department-only task assignment now expands to the department's active members at creation time (maximum 30 assignees); later department membership changes do not silently alter existing task assignees.
