# Security Specification — Laema CRM para WhatsApp

## 1. Data Invariants
1. Every tenant company (`/companies/{companyId}`) is bound to an immutable `ownerId` equal to `request.auth.uid`.
2. Every subcollection document (`contacts`, `conversations`, `followups`, `deals`, `invoices`, `settings`, `auditLogs`) MUST verify its parent `/companies/{companyId}` exists and belongs to `request.auth.uid` (Master Gate).
3. PII documents (`/users/{userId}` and `/companies/{companyId}/contacts/{contactId}`) are strictly isolated to `ownerId == request.auth.uid` or verified Laema Super Admin (`email_verified == true`).
4. Audit logs (`/companies/{companyId}/auditLogs/{logId}`) are append-only: updates and deletes are strictly forbidden to preserve LGPD traceability.
5. Terminal state locking: Paid invoices (`status == 'pago'`) and finalized conversations (`status == 'finalizada'`) cannot be mutated by non-admin updates.
6. All timestamps (`createdAt`, `updatedAt`) MUST equal `request.time`, and `createdAt` and `ownerId` are immutable on update.

## 2. The "Dirty Dozen" Payloads (Expected: PERMISSION_DENIED)
1. **Unauthenticated Read**: Read `/companies/comp-1` with `auth == null`.
2. **Unverified Email Write**: Create `/companies/comp-1` with `email_verified: false`.
3. **Identity Spoofing**: Create `/companies/comp-2` with `ownerId: "victim-uid"` when signed in as `"attacker-uid"`.
4. **Shadow Field Injection**: Create `/companies/comp-1/contacts/c1` with extra field `isAdmin: true`.
5. **Path ID Poisoning**: Create `/companies/comp-1/contacts/invalid$id..` or 200-char ID.
6. **Oversized String Exhaustion**: Update contact `notes` with a 5,000-char string (> 1000 max).
7. **Unbounded Array Injection**: Create contact with 15 `tags` (> 10 max) or non-string tag element.
8. **Cross-Tenant PII Leak**: Read `/users/other-uid` or `/companies/other-comp/contacts/c1` as non-owner.
9. **Client Timestamp Forgery**: Create `/companies/comp-1` with backdated client `createdAt` != `request.time`.
10. **Immutable Field Tampering**: Update `/companies/comp-1` attempting to alter `ownerId` or `createdAt`.
11. **Terminal State Bypass**: Non-admin attempts to revert an invoice from `status: "pago"` back to `"a_vencer"`.
12. **Audit Log Tampering**: Attempt to `update` or `delete` `/companies/comp-1/auditLogs/log-1`.
