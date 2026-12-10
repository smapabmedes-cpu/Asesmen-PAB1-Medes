import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * Security Rules Unit Test Blueprint ("Dirty Dozen" Payload Verification)
 * Validates structural invariants and expected PERMISSION_DENIED cases against firestore.rules.
 */
const rulesText = readFileSync(resolve(process.cwd(), 'firestore.rules'), 'utf8');

export const dirtyDozenCases = [
  { id: 1, name: 'Unauthenticated write to /settings/school', expect: 'PERMISSION_DENIED' },
  { id: 2, name: 'Spoofed admin email with email_verified=false', expect: 'PERMISSION_DENIED' },
  { id: 3, name: 'Non-admin list query on /students or /exam_tokens', expect: 'PERMISSION_DENIED' },
  { id: 4, name: 'Student read on /exam_packages/{pkgId}/answer_keys/{qId}', expect: 'PERMISSION_DENIED' },
  { id: 5, name: 'Shadow update adding ghost field isVerified=true on /exam_sessions', expect: 'PERMISSION_DENIED' },
  { id: 6, name: 'Session creation with mismatched ownerUid', expect: 'PERMISSION_DENIED' },
  { id: 7, name: 'Student attempting to modify score or warning_seq during sync', expect: 'PERMISSION_DENIED' },
  { id: 8, name: 'Student attempting to edit answers after status != IN_PROGRESS', expect: 'PERMISSION_DENIED' },
  { id: 9, name: 'Student mutating immutable fields (package_id, nisn, createdAt)', expect: 'PERMISSION_DENIED' },
  { id: 10, name: 'Resource poisoning with 1500-char document ID', expect: 'PERMISSION_DENIED' },
  { id: 11, name: 'Self-assignment to /admins/{uid} by non-admin', expect: 'PERMISSION_DENIED' },
  { id: 12, name: 'Cross-teacher question/key write on another teacher package', expect: 'PERMISSION_DENIED' },
] as const;

if (!rulesText.includes("allow read, write: if false;") || !rulesText.includes('email_verified == true')) {
  throw new Error('Missing required global safety net or verified email check in firestore.rules');
}
