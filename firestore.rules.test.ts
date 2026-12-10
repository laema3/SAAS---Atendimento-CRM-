/**
 * Security Rules Specification Verification Suite (Dirty Dozen Payloads)
 * Maps every threat vector in security_spec.md to its expected PERMISSION_DENIED rule gate.
 */

export interface DirtyDozenCase {
  id: number;
  name: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  path: string;
  auth: { uid: string; email?: string; email_verified?: boolean } | null;
  payload?: Record<string, unknown>;
  expectedResult: 'PERMISSION_DENIED';
  enforcedByGate: string;
}

export const DIRTY_DOZEN_TESTS: DirtyDozenCase[] = [
  {
    id: 1,
    name: 'Unauthenticated Read on Company',
    operation: 'get',
    path: '/companies/dedetimax',
    auth: null,
    expectedResult: 'PERMISSION_DENIED',
    enforcedByGate: 'isSignedIn()',
  },
  {
    id: 2,
    name: 'Unverified Email Create',
    operation: 'create',
    path: '/companies/dedetimax',
    auth: { uid: 'u1', email: 'test@example.com', email_verified: false },
    payload: { ownerId: 'u1', name: 'Teste' },
    expectedResult: 'PERMISSION_DENIED',
    enforcedByGate: 'isVerified()',
  },
  {
    id: 3,
    name: 'Identity Spoofing on Company Create',
    operation: 'create',
    path: '/companies/spoof',
    auth: { uid: 'attacker', email: 'a@test.com', email_verified: true },
    payload: { ownerId: 'victim', name: 'Fake Corp' },
    expectedResult: 'PERMISSION_DENIED',
    enforcedByGate: 'isValidCompany -> data.ownerId == request.auth.uid',
  },
  {
    id: 4,
    name: 'Shadow Field Injection on Contact',
    operation: 'create',
    path: '/companies/dedetimax/contacts/c1',
    auth: { uid: 'u1', email: 'u@test.com', email_verified: true },
    payload: { ownerId: 'u1', companyId: 'dedetimax', isAdmin: true },
    expectedResult: 'PERMISSION_DENIED',
    enforcedByGate: 'isValidContact -> data.keys().hasOnly(...)',
  },
  {
    id: 5,
    name: 'Path ID Poisoning',
    operation: 'create',
    path: '/companies/dedetimax/contacts/invalid$id..bad',
    auth: { uid: 'u1', email: 'u@test.com', email_verified: true },
    payload: { ownerId: 'u1' },
    expectedResult: 'PERMISSION_DENIED',
    enforcedByGate: 'isValidId(contactId)',
  },
  {
    id: 6,
    name: 'Oversized String Exhaustion on Contact Notes',
    operation: 'update',
    path: '/companies/dedetimax/contacts/c1',
    auth: { uid: 'u1', email: 'u@test.com', email_verified: true },
    payload: { notes: 'x'.repeat(2000) },
    expectedResult: 'PERMISSION_DENIED',
    enforcedByGate: 'isValidContact -> data.notes.size() <= 1000',
  },
  {
    id: 7,
    name: 'Unbounded Array Injection on Contact Tags',
    operation: 'create',
    path: '/companies/dedetimax/contacts/c2',
    auth: { uid: 'u1', email: 'u@test.com', email_verified: true },
    payload: { tags: Array.from({ length: 15 }, (_, i) => `tag_${i}`) },
    expectedResult: 'PERMISSION_DENIED',
    enforcedByGate: 'isValidTagList -> tags.size() <= 10',
  },
  {
    id: 8,
    name: 'Cross-Tenant PII Leak on User Profile',
    operation: 'get',
    path: '/users/victim-uid',
    auth: { uid: 'attacker-uid', email: 'a@test.com', email_verified: true },
    expectedResult: 'PERMISSION_DENIED',
    enforcedByGate: 'request.auth.uid == userId || isAdmin()',
  },
  {
    id: 9,
    name: 'Client Timestamp Forgery',
    operation: 'create',
    path: '/companies/dedetimax',
    auth: { uid: 'u1', email: 'u@test.com', email_verified: true },
    payload: { createdAt: '2020-01-01T00:00:00Z' },
    expectedResult: 'PERMISSION_DENIED',
    enforcedByGate: 'incoming().createdAt == request.time',
  },
  {
    id: 10,
    name: 'Immutable ownerId Tampering on Update',
    operation: 'update',
    path: '/companies/dedetimax',
    auth: { uid: 'u1', email: 'u@test.com', email_verified: true },
    payload: { ownerId: 'other-uid' },
    expectedResult: 'PERMISSION_DENIED',
    enforcedByGate: 'incoming().ownerId == existing().ownerId',
  },
  {
    id: 11,
    name: 'Terminal State Bypass on Paid Invoice',
    operation: 'update',
    path: '/companies/dedetimax/invoices/inv-paid',
    auth: { uid: 'u1', email: 'u@test.com', email_verified: true },
    payload: { status: 'a_vencer' },
    expectedResult: 'PERMISSION_DENIED',
    enforcedByGate: "existing().status != 'pago'",
  },
  {
    id: 12,
    name: 'LGPD Audit Log Tampering',
    operation: 'delete',
    path: '/companies/dedetimax/auditLogs/log-1',
    auth: { uid: 'u1', email: 'u@test.com', email_verified: true },
    expectedResult: 'PERMISSION_DENIED',
    enforcedByGate: 'allow update, delete: if false;',
  },
];
