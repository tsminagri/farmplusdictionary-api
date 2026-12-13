/**
 * Daily Vocabulary → Facebook Page post.
 *
 * Picks the least-recently-posted verified term (oldest `facebookPostedAt`
 * first; never-posted terms were backfilled to Timestamp(0), so they always
 * come first — see scripts/backfill-facebook-posted-at.ts), renders a
 * branded image card for it (see vocabImage.ts) and posts that photo + a
 * text caption to the Farm+ Dictionary Facebook Page via the Graph API,
 * then stamps the term
 * with `facebookPostedAt: now()` so the rotation moves on to the next term
 * tomorrow. This naturally cycles through the whole dictionary over time
 * with no repeats until every term has had a turn.
 *
 * Setup (one-time, by a page admin — see functions/README or the main repo
 * README for the full walkthrough):
 *   1. Create the Facebook Page (e.g. "Farm+ Dictionary").
 *   2. Create a Facebook App at developers.facebook.com, add the Page,
 *      and generate a long-lived Page Access Token with `pages_manage_posts`
 *      and `pages_read_engagement`.
 *   3. firebase functions:secrets:set FACEBOOK_PAGE_ACCESS_TOKEN
 *   4. firebase functions:secrets:set FACEBOOK_PAGE_ID   (the numeric Page ID)
 *   5. Deploy. The scheduled post fires daily at 09:00 Asia/Yangon.
 *
 * Until the secrets are set, both the schedule and the manual trigger throw
 * a clear `failed-precondition` error instead of silently no-op'ing.
 */
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { defineSecret } from 'firebase-functions/params';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getFirestore, FieldValue, type DocumentReference } from 'firebase-admin/firestore';
import { requireReviewerOrAdmin } from './auth.js';
import { renderVocabCard } from './vocabImage.js';

// This module may be imported before index.ts runs initializeApp().
if (getApps().length === 0) initializeApp();
const db = getFirestore();

const FACEBOOK_PAGE_ACCESS_TOKEN = defineSecret('FACEBOOK_PAGE_ACCESS_TOKEN');
const FACEBOOK_PAGE_ID = defineSecret('FACEBOOK_PAGE_ID');
const GRAPH_API_VERSION = 'v21.0';
const APP_URL = 'https://farmplus-dictionary.web.app';

interface TermDoc {
  english: string;
  myanmar: string;
  description?: string;
  descriptionMyanmar?: string;
  category: string;
  regionalVariations?: { mon?: string; shan?: string; karen?: string };
}

function buildCaption(term: TermDoc): string {
  const lines: string[] = [];
  lines.push('📅 Daily Farm+ Vocabulary');
  lines.push('');
  lines.push(`🌱 ${term.english}`);
  lines.push(`မြန်မာ — ${term.myanmar}`);

  const regionLabels: Record<string, string> = { mon: 'Mon', shan: 'Shan', karen: 'Karen' };
  const regions = Object.entries(term.regionalVariations ?? {}).filter(([, v]) => !!v);
  if (regions.length > 0) {
    lines.push(regions.map(([k, v]) => `${regionLabels[k] ?? k}: ${v}`).join(' · '));
  }

  // Prefer the Myanmar description since the Page's audience is Myanmar-speaking farmers.
  const blurb = term.descriptionMyanmar || term.description;
  if (blurb) {
    lines.push('');
    lines.push(blurb);
  }

  lines.push('');
  lines.push(`📚 Category: ${term.category}`);
  lines.push('');
  lines.push(`#FarmPlusDictionary #MyanmarAgriculture #${term.category.replace(/\s+/g, '')}`);

  return lines.join('\n');
}

// Posted as the first comment (Burmese) instead of in the caption, so the
// download link doesn't get truncated behind Facebook's "See more" fold.
function buildFirstComment(): string {
  return (
    'ဒါကို ဒေသအလိုက် ခေါ်တဲ့ နာမည်ဖြစ်ဖြစ်၊ ကျွန်တော်တို့ ဖော်ပြဖို့ ကျန်ခဲ့တဲ့ အခေါ်အဝေါ်ဖြစ်ဖြစ် ' +
    `သိထားတာ ရှိလား။ Comment မှာ ပြောပြပေးပါ၊ ဒါမှမဟုတ် App ထဲမှာ တိုက်ရိုက် ပေးပို့နိုင်ပါတယ် 👉 ${APP_URL}`
  );
}

async function pickNextTerm(): Promise<{ ref: DocumentReference; data: TermDoc } | null> {
  const snap = await db
    .collection('terms')
    .where('verified', '==', true)
    .orderBy('facebookPostedAt', 'asc')
    .limit(1)
    .get();
  const doc = snap.docs[0];
  if (!doc) return null;
  return { ref: doc.ref, data: doc.data() as TermDoc };
}

/** Posts `image` as a Page photo with `message` as its caption (shows as a normal feed post). */
async function postPhotoToFacebook(message: string, image: Buffer): Promise<string> {
  const token = FACEBOOK_PAGE_ACCESS_TOKEN.value();
  const pageId = FACEBOOK_PAGE_ID.value();
  if (!token || !pageId) {
    throw new HttpsError(
      'failed-precondition',
      'FACEBOOK_PAGE_ACCESS_TOKEN / FACEBOOK_PAGE_ID secrets are not configured. ' +
        'See functions/src/dailyVocabPost.ts for setup steps.',
    );
  }

  const form = new FormData();
  form.append('caption', message);
  form.append('access_token', token);
  form.append('source', new Blob([image], { type: 'image/png' }), 'daily-vocab.png');

  const res = await fetch(`https://graph.facebook.com/${GRAPH_API_VERSION}/${pageId}/photos`, {
    method: 'POST',
    body: form,
  });

  const body = (await res.json()) as { id?: string; post_id?: string; error?: { message?: string } };
  if (!res.ok || !body.id) {
    const detail = body.error?.message || `Facebook returned ${res.status}`;
    console.error('Facebook photo post failed', detail);
    throw new HttpsError('internal', `Facebook post failed: ${detail}`);
  }
  return body.post_id || body.id;
}

/**
 * Adds the first comment under `postId`. Best-effort: logs and swallows
 * failures instead of throwing, since the photo post itself already
 * succeeded by the time this runs and shouldn't be reported as failed.
 */
async function postFirstComment(postId: string, message: string): Promise<void> {
  const token = FACEBOOK_PAGE_ACCESS_TOKEN.value();
  try {
    const res = await fetch(`https://graph.facebook.com/${GRAPH_API_VERSION}/${postId}/comments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ message, access_token: token }).toString(),
    });
    const body = (await res.json()) as { id?: string; error?: unknown };
    if (!res.ok || !body.id) {
      console.error('Facebook first-comment post failed', JSON.stringify(body.error ?? body));
    }
  } catch (err) {
    console.error('Facebook first-comment post failed', err);
  }
}

/** Core routine shared by the schedule and the manual-trigger callable. */
export async function runDailyVocabPost(): Promise<{ termId: string; english: string; postId: string }> {
  const picked = await pickNextTerm();
  if (!picked) {
    throw new HttpsError('failed-precondition', 'No verified terms found to post.');
  }
  const { ref, data } = picked;
  const message = buildCaption(data);
  const image = await renderVocabCard({ ...data, description: data.descriptionMyanmar || data.description });
  const postId = await postPhotoToFacebook(message, image);
  await postFirstComment(postId, buildFirstComment());

  await ref.update({
    facebookPostedAt: FieldValue.serverTimestamp(),
    facebookPostCount: FieldValue.increment(1),
  });

  console.log(`Posted "${data.english}" (${ref.id}) to Facebook as ${postId}`);
  return { termId: ref.id, english: data.english, postId };
}

// 512MiB: rendering the image card (Satori + resvg + four bundled fonts)
// doesn't fit in the default 256MiB and OOMs the instance.
export const postDailyVocabScheduled = onSchedule(
  {
    region: 'us-central1',
    schedule: '0 9 * * *',
    timeZone: 'Asia/Yangon',
    secrets: [FACEBOOK_PAGE_ACCESS_TOKEN, FACEBOOK_PAGE_ID],
    memory: '512MiB',
  },
  async () => {
    await runDailyVocabPost();
  },
);

/** Lets an admin/reviewer trigger today's post immediately (testing, or to fill a missed day). */
export const postDailyVocabNow = onCall(
  {
    region: 'us-central1',
    secrets: [FACEBOOK_PAGE_ACCESS_TOKEN, FACEBOOK_PAGE_ID],
    invoker: 'public',
    memory: '512MiB',
  },
  async (request) => {
    await requireReviewerOrAdmin(request);
    return runDailyVocabPost();
  },
);
