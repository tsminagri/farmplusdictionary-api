/**
 * One-off: backfill `facebookPostedAt` to Timestamp(0) on every verified
 * /terms doc that doesn't have it yet.
 *
 * The daily Facebook post (functions/src/dailyVocabPost.ts) picks the term
 * with the oldest `facebookPostedAt` via `orderBy('facebookPostedAt', 'asc')`.
 * Firestore's orderBy silently excludes docs where the field is entirely
 * absent, so every pre-existing verified term needs an explicit (very old)
 * timestamp to be eligible for the rotation. New terms get this set the
 * first time they're posted; this script only covers the backlog.
 *
 * Safe to re-run: skips docs that already have facebookPostedAt.
 *
 *   npx tsx scripts/backfill-facebook-posted-at.ts
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { initializeApp, cert } from 'firebase-admin/app';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, '..');
const sa = JSON.parse(readFileSync(resolve(root, 'service-account.json'), 'utf8'));
initializeApp({ credential: cert(sa) });
const db = getFirestore();

async function main() {
  console.log('Scanning /terms where verified == true…');
  const snap = await db.collection('terms').where('verified', '==', true).get();
  console.log(`  ${snap.size} verified docs.`);

  const BATCH_LIMIT = 400;
  let batch = db.batch();
  let pending = 0;
  let updated = 0;
  let alreadyOK = 0;

  for (const doc of snap.docs) {
    if (doc.data().facebookPostedAt) {
      alreadyOK++;
      continue;
    }
    batch.update(doc.ref, { facebookPostedAt: Timestamp.fromMillis(0) });
    pending++;
    updated++;
    if (pending >= BATCH_LIMIT) {
      await batch.commit();
      console.log(`  committed ${pending} writes`);
      batch = db.batch();
      pending = 0;
    }
  }
  if (pending > 0) {
    await batch.commit();
    console.log(`  committed ${pending} writes (final)`);
  }

  console.log(`\nDone. ${updated} updated, ${alreadyOK} already had facebookPostedAt.`);
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
