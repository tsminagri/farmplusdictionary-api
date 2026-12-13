/**
 * Shared callable-function auth checks. Extracted from index.ts so
 * dailyVocabPost.ts (and any future callable) can reuse the same
 * admin/reviewer gate instead of redefining it.
 */
import { HttpsError } from 'firebase-functions/v2/https';
import { getFirestore } from 'firebase-admin/firestore';

// Owner email — kept in sync with src/lib/firebase.ts SYSTEM_ADMIN_EMAIL.
export const SYSTEM_ADMIN_EMAIL = 'tsmin@greenovator.co';

const LEGACY_REVIEWERS = new Set([
  'tsmin@greenovator.co',
  'tsmin@greenwaymyanmar.org',
  'tsminagri@gmail.com',
]);

type CallableRequest = { auth?: { uid: string; token: Record<string, unknown> } };

/** Throws unless the caller is signed in with a verified email and has reviewer/admin access. */
export async function requireReviewerOrAdmin(request: CallableRequest): Promise<void> {
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'You must be signed in.');
  }
  const email = (request.auth.token.email as string | undefined) || '';
  const emailVerified = request.auth.token.email_verified === true;
  if (!emailVerified) {
    throw new HttpsError('permission-denied', 'Your email must be verified.');
  }
  if (email === SYSTEM_ADMIN_EMAIL) return; // fast path
  try {
    const userSnap = await getFirestore().collection('users').doc(request.auth.uid).get();
    const role = userSnap.exists ? (userSnap.data()?.role as string | undefined) : undefined;
    if (role === 'admin' || role === 'reviewer') return;
    // Explicit 'contributor' overrides the legacy list (matches client rules).
    if (role !== 'contributor' && LEGACY_REVIEWERS.has(email)) return;
  } catch (e) {
    console.error('Role lookup failed', e);
    throw new HttpsError('internal', 'Could not verify role.');
  }
  throw new HttpsError('permission-denied', 'Reviewer or admin access required.');
}

/** Throws unless the caller is signed in with a verified email and has admin access. */
export async function requireAdmin(request: CallableRequest): Promise<void> {
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'You must be signed in.');
  }
  const email = (request.auth.token.email as string | undefined) || '';
  const emailVerified = request.auth.token.email_verified === true;
  if (!emailVerified) {
    throw new HttpsError('permission-denied', 'Your email must be verified.');
  }
  if (email === SYSTEM_ADMIN_EMAIL) return;
  try {
    const userSnap = await getFirestore().collection('users').doc(request.auth.uid).get();
    const role = userSnap.exists ? (userSnap.data()?.role as string | undefined) : undefined;
    if (role === 'admin') return;
  } catch (e) {
    console.error('Role lookup failed', e);
    throw new HttpsError('internal', 'Could not verify role.');
  }
  throw new HttpsError('permission-denied', 'Admin access required.');
}
