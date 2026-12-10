# Security Specification (`security_spec.md`)

## 1. Data Invariants
1. **Admin Authority:** Only `smapabmedes@gmail.com` (`email_verified == true`) or a UID registered in `/admins/{uid}` is an Admin.
2. **Answer Key Isolation:** Answer keys live strictly in `/exam_packages/{packageId}/answer_keys/{questionId}` and are NEVER readable by students (`isAdmin()` or owning package teacher only).
3. **Exam Token Secrecy:** Students can resolve a single token via `get` on `/exam_tokens/{tokenCode}` ONLY if they already know the exact token; `list` on `/exam_tokens` is strictly Admin-only.
4. **Session Ownership & Terminal Locking:** Students can create `/exam_sessions/{sessionId}` only with `ownerUid == request.auth.uid`, `status == 'IN_PROGRESS'`, `violations == 0`, and `score == -1` (ungraded sentinel). Once `status != 'IN_PROGRESS'`, students can never mutate the session again.
5. **Temporal & ID Integrity:** All IDs match `^[a-zA-Z0-9_\-]+$` (<= 128 chars), every string enforces `.size()`, and `createdAt`/`updatedAt` strictly equal `request.time`.

## 2. The "Dirty Dozen" Attack Payloads
1. Unauthenticated write to `/settings/school` (missing `request.auth`) -> `PERMISSION_DENIED`.
2. Email spoofing (`email == 'smapabmedes@gmail.com'`, `email_verified == false`) -> `PERMISSION_DENIED`.
3. Student attempting `list` on `/students` or `/teachers` or `/exam_tokens` -> `PERMISSION_DENIED`.
4. Student attempting `get` or `list` on `/exam_packages/{pkgId}/answer_keys/{qId}` -> `PERMISSION_DENIED`.
5. Shadow update on `/exam_sessions/{id}` adding ghost field `isVerified: true` -> `PERMISSION_DENIED`.
6. Student attempting to create `/exam_sessions/{id}` with `ownerUid` belonging to another user -> `PERMISSION_DENIED`.
7. Student attempting to set `score: 100` or `warning_seq: 99` during exam progress update -> `PERMISSION_DENIED`.
8. Student attempting to modify answers after `status` becomes `COMPLETED`, `DISQUALIFIED`, or `FORCE_FINISHED` -> `PERMISSION_DENIED`.
9. Student attempting to mutate immutable fields (`package_id`, `nisn`, `createdAt`, `ownerUid`) -> `PERMISSION_DENIED`.
10. Resource poisoning with 1.5KB junk document ID (`/students/aaaa...`) -> `PERMISSION_DENIED`.
11. Unverified or non-admin user trying to add themselves to `/admins/{uid}` -> `PERMISSION_DENIED`.
12. Teacher A attempting to create, update, or delete questions/answer_keys in Teacher B's `/exam_packages/{pkgId}` -> `PERMISSION_DENIED`.
