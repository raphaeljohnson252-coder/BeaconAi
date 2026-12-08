# BeaconMail Multi-User Security Specification

## 1. Data Invariants
1. **Strict Tenant Isolation**: Every `UserProfile`, `TrackedEmail`, `TrackingEvent`, `ConnectorKey`, and `ConnectorSnapshot` belongs to exactly one `ownerUid`. No authenticated user may read, list, update, or delete another user's records.
2. **PII Isolation**: Recipient emails and user emails exist ONLY in `/users/{userId}`, `/users/{userId}/emails/{emailId}`, and `/museTrackers/{emailId}` (all strictly owner-only readable). Publicly resolvable token lookups (`/pixelTokens/{token}`, `/linkTokens/{linkToken}`) contain zero PII and disallow `list`.
3. **Immutable Audit Trail**: `trackingEvents` cannot be updated after creation, require server timestamps (`timestamp == request.time`), and require an existing matching `/pixelTokens/{token}` or `/linkTokens/{token}` whose `ownerUid` and `emailId` match the event payload.
4. **Terminal Revocation**: Once a `/connectorKeys/{keyHash}` document has `revoked == true`, it can never be re-enabled (`revoked` is terminal) and cannot authorize new `/museTrackers` or `/connectorKeys/{keyHash}/snapshots` writes.
5. **No Open Redirects**: Every `/linkTokens/{linkToken}` `destinationUrl` must match `^https?://.+` and stay under 2048 characters.
6. **Zero Shadow Fields & Bounded Arrays**: All writes enforce `keys().hasAll(...) && keys().hasOnly(...)`, string `.size()` caps, and bounded arrays (`links.size() <= 15`, `recentEmails.size() <= 50`).

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Cross-Tenant Profile Read**: User B attempts `get(/users/userA)` -> `PERMISSION_DENIED`.
2. **Cross-Tenant Email List**: User B attempts `list(/users/userA/emails)` or `list(/museTrackers)` without matching `ownerUid` -> `PERMISSION_DENIED`.
3. **Identity Spoofing on Create**: User B creates `/users/userB/emails/e1` with `ownerUid: "userA"` -> `PERMISSION_DENIED`.
4. **Shadow Ghost Field Injection**: User A creates `/users/userA` with extra field `isAdmin: true` -> `PERMISSION_DENIED`.
5. **Unverified Email Write**: Authenticated user with `email_verified: false` attempts to create `/users/userA/emails/e1` -> `PERMISSION_DENIED`.
6. **Immutable Field Tampering**: User A updates `/users/userA` attempting to change `createdAt` or `uid` -> `PERMISSION_DENIED`.
7. **Orphaned Tracking Event Spoof**: Attacker creates `/trackingEvents/ev1` with a nonexistent `token` or mismatched `ownerUid` -> `PERMISSION_DENIED`.
8. **Revoked API Key Abuse**: Caller attempts to create `/museTrackers/e1` referencing a `connectorKeyHash` whose `revoked == true` -> `PERMISSION_DENIED`.
9. **Terminal Revocation Reversal**: Owner attempts to update `/connectorKeys/{keyHash}` from `revoked: true` back to `revoked: false` -> `PERMISSION_DENIED`.
10. **Javascript URI Injection**: User attempts to create `/linkTokens/{tok}` with `destinationUrl: "javascript:alert(1)"` -> `PERMISSION_DENIED`.
11. **ID Poisoning / Oversized String**: Attacker writes a 500-character document ID or 5000-character `subject` -> `PERMISSION_DENIED`.
12. **Blanket Token Enumeration**: Unauthenticated or authenticated caller attempts `list(/pixelTokens)` or `list(/linkTokens)` -> `PERMISSION_DENIED`.
13. **Admin Self-Escalation / Unverified Admin Spoof**: Non-admin attempts `create(/admins/selfUid)` or `list(/siteVisits)` or `list(/users)` -> `PERMISSION_DENIED`.
