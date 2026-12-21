# Smart Accounting — Firestore Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. **Authentication Mandatory**: Zero unauthenticated reads or writes on any collection.
2. **Email Verification Gate**: All privileged checks (especially Super Admin email check) require `request.auth.token.email_verified == true`.
3. **Suspension Kill-Switch**: Users with `users/{uid}.suspended == true` or `accessRevoked == true` immediately lose all company/data access (except root Super Admin).
4. **Company-Wise Isolation**: Every accounting document belongs to a real `/companies/{companyId}` document (`exists()` check on create). `companyId` is **immutable** on update.
5. **Server-Side Role Authority**: Roles are read from `/users/{uid}` and `/companies/{companyId}/members/{uid}` (or company `createdBy`), never trusted from client request fields.
6. **Three-Tier RBAC**:
   - **Super Admin**: Full platform control (verified root email `patelmunaf90@gmail.com` or `users/{uid}.role == 'super_admin'`).
   - **Company Admin**: Full access to authorized companies (`createdBy == uid` or `members/{uid}.role in ['company_admin', 'admin']`), including company settings, member management, Payroll PII, deletions, and Audit Log reads.
   - **Staff**: Operational access only (`members/{uid}.role == 'staff'`) for authorized companies (read/create/update ledgers, groups, products, stockGroups, units, godowns, costCategories, costCenters, vouchers, voucher_templates, budgets, scenarios). Denied: deleting accounting masters/vouchers, editing company settings/members, reading/writing Payroll PII, reading/modifying Audit Logs.
7. **Immutable Audit Trail**: `auditLogs` is append-only (`create` allowed with `userId == request.auth.uid`; `update` and `delete` strictly denied for everyone including Super Admin).
8. **PII Isolation**: `users/{uid}` readable only by owner or Super Admin; `employees` / `payheads` / `payruns` restricted to Company Admin & Super Admin.

## 2. The "Dirty Dozen" Adversarial Payloads (Must All Return `PERMISSION_DENIED`)
1. **Unauthenticated Read**: `GET /vouchers/v1` with `auth = null`.
2. **Unauthenticated Activation Key Scrape**: `LIST /activation_keys` with `auth = null`.
3. **Cross-Company Voucher Read**: Staff/Admin of Company A tries `GET /vouchers/v_companyB`.
4. **Cross-Company Product Create (Spoofed `companyId`)**: Admin of Company A tries `CREATE /products/p1` with `{ name: "Fake", companyId: "companyB", createdBy: uidA }`.
5. **Company Hop on Update**: Admin of Company A tries `UPDATE /ledgers/l_companyA` changing `companyId` from `"companyA"` to `"companyB"`.
6. **Privilege Escalation (Self-Role Upgrade)**: Staff tries `UPDATE /users/{staffUid}` with `{ role: "super_admin" }`.
7. **Ghost / Shadow Field Injection**: Staff tries `UPDATE /users/{staffUid}` with `{ displayName: "Me", suspended: false, isAdmin: true }`.
8. **Super Admin Email Spoofing**: Unverified user (`email: "patelmunaf90@gmail.com"`, `email_verified: false`) tries `LIST /users`.
9. **Suspended User Access**: User with `users/{uid}.suspended == true` tries `GET /ledgers/l1`.
10. **Staff Payroll PII Access**: Staff of Company A tries `GET /employees/emp1` or `CREATE /payruns/pr1`.
11. **Audit Log Tampering**: Even Company Admin or Super Admin tries `UPDATE /auditLogs/log1` or `DELETE /auditLogs/log1`.
12. **Resource / ID Poisoning**: Authenticated user tries `CREATE /products/<1500-char-id>` or `{ name: "x".repeat(500), additionalBarcodes: [25 items] }`.

## 3. Pre-Deployment App Compatibility Blockers (Resolved — Pending Backfill & Emulator Verification)
1. [DONE] **`CompanyContext.tsx`** now queries `createdBy == user.uid` and `memberIds array-contains user.uid` (merged) for non-Super Admin online users.
2. [DONE] **`Login.tsx`** activation & reactivation now call server-side `POST /api/auth/activate-key` (and `POST /api/admin/delete-user` verifies a Bearer ID token + Super Admin role).
3. [DONE] **`Godowns.tsx`, `Groups.tsx`, `Units.tsx`, `BankStatementScannerModal.tsx`** no longer write `createdBy: 'system'`.
4. [DONE] **`firebaseService.ts`** (`backupDatabase`) scopes backups by authorized `companyId` and own `uid` for non-Super Admin users.
5. [DONE] **Project Alignment**: `src/firebase.ts`, `api/index.mjs`, and `firebase.json` are aligned to **`apt-memento-485612-d6`** (`(default)` DB). (`firebase-applet-config.json` left untouched per platform rule.)
