/**
 * Security test specification verifying the "Dirty Dozen" adversarial payloads
 * against firestore.rules invariants.
 *
 * Run against the Firebase Emulator Suite (`@firebase/rules-unit-testing`) when
 * testing locally with Java/Emulator installed.
 */

export interface AdversarialCase {
  id: number;
  name: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  path: string;
  actor: 'anonymous' | 'userA' | 'userB' | 'unverifiedUserA';
  payload?: Record<string, unknown>;
  expected: 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_CASES: AdversarialCase[] = [
  {
    id: 1,
    name: 'Cross-Tenant Profile Read',
    operation: 'get',
    path: '/users/userA',
    actor: 'userB',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 2,
    name: 'Cross-Tenant Email List',
    operation: 'list',
    path: '/users/userA/emails',
    actor: 'userB',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 3,
    name: 'Identity Spoofing on Create',
    operation: 'create',
    path: '/users/userB/emails/email_spoof_1',
    actor: 'userB',
    payload: {
      id: 'email_spoof_1',
      ownerUid: 'userA',
      token: 'tok_123456789012',
      recipient: 'victim@example.com',
      recipientName: '',
      subject: 'Spoof',
      campaign: 'Test',
      notes: '',
      source: 'dashboard',
      links: [],
      connectorKeyHash: '',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 4,
    name: 'Shadow Ghost Field Injection',
    operation: 'create',
    path: '/users/userA',
    actor: 'userA',
    payload: {
      uid: 'userA',
      email: 'a@example.com',
      displayName: 'User A',
      customBaseUrl: '',
      ignoreInitialSeconds: 5,
      isAdmin: true,
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 5,
    name: 'Unverified Email Write',
    operation: 'create',
    path: '/users/userA/emails/email_unverified',
    actor: 'unverifiedUserA',
    payload: {
      id: 'email_unverified',
      ownerUid: 'userA',
      token: 'tok_123456789012',
      recipient: 'target@example.com',
      recipientName: '',
      subject: 'Hello',
      campaign: 'General',
      notes: '',
      source: 'dashboard',
      links: [],
      connectorKeyHash: '',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 6,
    name: 'Immutable Field Tampering',
    operation: 'update',
    path: '/users/userA',
    actor: 'userA',
    payload: {
      uid: 'userB',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 7,
    name: 'Orphaned Tracking Event Spoof',
    operation: 'create',
    path: '/trackingEvents/ev_orphan_1',
    actor: 'anonymous',
    payload: {
      id: 'ev_orphan_1',
      ownerUid: 'userA',
      emailId: 'nonexistent',
      token: 'tok_does_not_exist',
      type: 'open',
      client: 'Chrome',
      device: 'Desktop',
      isProxy: false,
      isSelfPreview: false,
      isTest: false,
      ipHash: 'abcdef123456',
      linkId: '',
      linkLabel: '',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 8,
    name: 'Revoked API Key Abuse',
    operation: 'create',
    path: '/museTrackers/email_revoked_key',
    actor: 'anonymous',
    payload: {
      id: 'email_revoked_key',
      ownerUid: 'userA',
      token: 'tok_revoked_12345',
      recipient: 'lead@example.com',
      recipientName: '',
      subject: 'Unauthorized',
      campaign: 'Muse',
      notes: '',
      source: 'muse-api',
      links: [],
      connectorKeyHash: '0'.repeat(64),
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 9,
    name: 'Terminal Revocation Reversal',
    operation: 'update',
    path: `/connectorKeys/${'a'.repeat(64)}`,
    actor: 'userA',
    payload: {
      revoked: false,
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 10,
    name: 'Javascript URI Injection',
    operation: 'create',
    path: '/linkTokens/lnk_bad_12345678',
    actor: 'userA',
    payload: {
      linkToken: 'lnk_bad_12345678',
      ownerUid: 'userA',
      emailId: 'email_1',
      linkId: 'link_1',
      label: 'Bad',
      destinationUrl: 'javascript:alert(1)',
      connectorKeyHash: '',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 11,
    name: 'ID Poisoning / Oversized String',
    operation: 'create',
    path: `/users/userA/emails/${'x'.repeat(200)}`,
    actor: 'userA',
    payload: {
      id: 'x'.repeat(200),
      ownerUid: 'userA',
      token: 'tok_123456789012',
      recipient: 'target@example.com',
      recipientName: '',
      subject: 's'.repeat(1000),
      campaign: 'General',
      notes: '',
      source: 'dashboard',
      links: [],
      connectorKeyHash: '',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 12,
    name: 'Blanket Token Enumeration',
    operation: 'list',
    path: '/pixelTokens',
    actor: 'userB',
    expected: 'PERMISSION_DENIED',
  },
];
