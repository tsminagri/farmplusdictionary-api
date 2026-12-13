/**
 * Add new terms from a translated CSV. Existing terms are never changed.
 *
 *   npm run import-new-terms -- ../myanmar-crops-translated.csv           (preview only)
 *   npm run import-new-terms -- ../myanmar-crops-translated.csv --apply   (writes)
 *
 * Required columns: english, category, description, myanmar, descriptionMyanmar.
 * Rows with inDictionary=yes are ignored.
 *
 * New terms are created unverified, so the daily Facebook post will not pick
 * them up until a reviewer verifies them.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { initializeApp, cert } from 'firebase-admin/app';
import { getFirestore, FieldValue, Timestamp } from 'firebase-admin/firestore';
import { slugify } from '../shared/slug';
import { CATEGORIES } from '../shared/categories';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const apply = process.argv.includes('--apply');
const file = process.argv.slice(2).find((a) => !a.startsWith('--'));
if (!file) {
  console.error('Usage: npm run import-new-terms -- <file.csv> [--apply]');
  process.exit(1);
}

/** Handles quoted fields with commas, newlines and doubled quotes. */
function parseCSV(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') field += c;
      else if (text[i + 1] === '"') { field += '"'; i++; }
      else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else if (c !== '\r') field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((v) => v.trim()));
}

async function main() {
  const [header, ...body] = parseCSV(readFileSync(resolve(file!), 'utf8').replace(/^﻿/, ''));
  const names = header.map((h) => h.trim());
  for (const col of ['english', 'category', 'description', 'myanmar', 'descriptionMyanmar']) {
    if (!names.includes(col)) throw new Error(`Missing column "${col}". Found: ${names.join(', ')}`);
  }
  const rows = body
    .map((r) => Object.fromEntries(names.map((n, i) => [n, (r[i] ?? '').trim()])))
    .filter((r) => r.english && r.inDictionary !== 'yes');

  const sa = JSON.parse(readFileSync(resolve(root, 'service-account.json'), 'utf8'));
  initializeApp({ credential: cert(sa) });
  const db = getFirestore();
  const terms = db.collection('terms');

  // Match on both doc id and englishLower against the live data, so a term
  // added since the CSV was made is not duplicated.
  const taken = new Set<string>();
  if (rows.length) {
    const snaps = await db.getAll(...rows.map((r) => terms.doc(slugify(r.english))));
    snaps.forEach((s, i) => { if (s.exists) taken.add(rows[i].english.toLowerCase()); });
    for (let i = 0; i < rows.length; i += 30) {
      const chunk = rows.slice(i, i + 30).map((r) => r.english.toLowerCase());
      const snap = await terms.where('englishLower', 'in', chunk).get();
      snap.forEach((d) => taken.add(d.get('englishLower')));
    }
  }

  const toAdd: typeof rows = [];
  const skipped: Record<string, string[]> = {};
  const skip = (why: string, name: string) => (skipped[why] ??= []).push(name);
  const seen = new Set<string>();

  for (const r of rows) {
    const id = slugify(r.english);
    if (taken.has(r.english.toLowerCase())) skip('already in dictionary', r.english);
    else if (seen.has(id)) skip('repeated in file', r.english);
    else if (!r.myanmar) skip('no Myanmar name', r.english);
    else if (r.myanmar.includes('?')) skip('name marked "?"', r.english);
    else if (!(CATEGORIES as string[]).includes(r.category)) skip('unknown category', r.english);
    else if (r.myanmar.length > 200 || r.description.length > 1000 || r.descriptionMyanmar.length > 2000) skip('text too long', r.english);
    else toAdd.push(r);
    seen.add(id);
  }

  console.log(`${rows.length} new rows in file, ${toAdd.length} ready to add`);
  for (const [why, list] of Object.entries(skipped)) console.log(`Skipped, ${why} (${list.length}): ${list.join(', ')}`);
  for (const r of toAdd) console.log(`  + ${r.english} = ${r.myanmar}`);

  if (!apply) {
    console.log('\nPreview only. Nothing was written. Add --apply to write.');
    return;
  }

  for (let i = 0; i < toAdd.length; i += 400) {
    const batch = db.batch();
    for (const r of toAdd.slice(i, i + 400)) {
      // create() fails rather than overwriting an existing doc.
      batch.create(terms.doc(slugify(r.english)), {
        english: r.english,
        englishLower: r.english.toLowerCase(),
        myanmar: r.myanmar,
        category: r.category,
        ...(r.description && { description: r.description }),
        ...(r.descriptionMyanmar && { descriptionMyanmar: r.descriptionMyanmar }),
        verified: false,
        facebookPostedAt: Timestamp.fromMillis(0),
        updatedAt: FieldValue.serverTimestamp(),
      });
    }
    await batch.commit();
  }
  console.log(`\nAdded ${toAdd.length} terms. Next: npm run export-terms, then rebuild and deploy the site.`);
}

main().then(() => process.exit(0)).catch((e) => {
  console.error(e);
  process.exit(1);
});
