# Workledger Firestore Security Specification

## 1. Core Data Invariants
1. Admin privileges originate strictly from `/admins/{uid}` existence or the verified bootstrapped admin email (`miklscofild6@gmail.com` with `email_verified == true`). Regular users can never assign or escalate their own role.
2. PII (`users/{uid}` containing `email`) is readable only by the profile owner or an admin. Cross-user selection for chat and task assignment uses the non-PII `/directory/{uid}` split collection.
3. Tasks belong to the workspace; only admins can create, delete, or arbitrarily edit tasks. Assigned users may transition active tasks to `in_progress` or `in_review`, and unassign-safe open tasks may be claimed once. Completed or cancelled tasks are locked for non-admins.
4. Task attachments and chat messages enforce parent existence (`exists()`) and parent membership (`get()`) via the Master Gate pattern.
5. Payments cannot be marked `completed` or have their `amount`/`currency` altered by non-admin clients. Users can only read their own payments and submit checkout metadata while moving `pending` -> `processing`.
6. Every document write validates `request.time` for server-controlled timestamps and enforces strict key allowlists and string length caps.

## 2. Dirty Dozen Adversarial Payloads
1. **Role Escalation on Registration**: User creates `/users/{uid}` with `{ "role": "admin", ... }` -> DENIED.
2. **Email Spoofing Admin Bypass**: Unverified token (`email_verified: false`) matching admin email attempts to read `/users` -> DENIED.
3. **Shadow Field Injection**: User updates `/users/{uid}` adding `{ "isVerified": true, "balance": 99999 }` -> DENIED.
4. **PII Cross-Read**: User A executes `get /users/{userB}` -> DENIED.
5. **Blanket User List Scraping**: Non-admin runs `list /users` -> DENIED.
6. **Task Hijack**: Non-admin attempts to update `budget` or `assigneeId` on another user's task -> DENIED.
7. **Terminal State Mutation**: Non-admin tries to reopen a `completed` task back to `in_progress` -> DENIED.
8. **Orphaned Message Injection**: User writes `/conversations/fake-id/messages/m1` where parent conversation does not exist -> DENIED.
9. **Sender Role Spoofing**: Regular user sends message with `senderRole: "admin"` -> DENIED.
10. **Cross-Thread Spying**: User A attempts `get` or `list` on `/conversations/{userB}/messages` -> DENIED.
11. **Payment Completion Spoofing**: Payer updates `/payments/{id}` setting `status: "completed"` -> DENIED.
12. **ID Poisoning & Payload Bloat**: Attacker writes document with 200-char ID or 10KB `title` string -> DENIED.
