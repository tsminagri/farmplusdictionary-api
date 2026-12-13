/**
 * Renders a branded 1080x1080 "Daily Vocabulary" card (English term, Myanmar
 * translation, category) for the Facebook photo post — see dailyVocabPost.ts.
 *
 * Uses Satori (HTML/CSS → SVG) + resvg (SVG → PNG) instead of a headless
 * browser or node-canvas, since both are pure JS/prebuilt-binary packages
 * that run cleanly on Cloud Functions without extra system libraries.
 * Fonts are static (non-variable) instances bundled in functions/assets/fonts
 * — Satori does not support variable-font weight axes, so Noto Sans /
 * Noto Sans Myanmar were instanced to Regular + Bold ahead of time.
 *
 * Layout note: Satori under-measures some text nodes' height/width for these
 * fonts, which makes `justify-content: space-between` (or anything that
 * anchors an element by subtracting a measured size from the container)
 * clip or overflow content. Everything below is deliberately top-anchored
 * (flex-start, fixed `marginTop` gaps) with generous unused space left at
 * the bottom instead.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import satori from 'satori';
import { Resvg } from '@resvg/resvg-js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FONT_DIR = path.join(__dirname, '..', 'assets', 'fonts');
const IMAGE_DIR = path.join(__dirname, '..', 'assets', 'images');

const fontLatinRegular = readFileSync(path.join(FONT_DIR, 'NotoSans-Regular.ttf'));
const fontLatinBold = readFileSync(path.join(FONT_DIR, 'NotoSans-Bold.ttf'));
const fontMyanmarRegular = readFileSync(path.join(FONT_DIR, 'NotoSansMyanmar-Regular.ttf'));
const fontMyanmarBold = readFileSync(path.join(FONT_DIR, 'NotoSansMyanmar-Bold.ttf'));

function pngDataUri(filename: string): string {
  return `data:image/png;base64,${readFileSync(path.join(IMAGE_DIR, filename)).toString('base64')}`;
}

const LOGO_MARK = pngDataUri('logo-mark-white.png');
const APP_STORE_BADGE = pngDataUri('app-store-badge.png');
const GOOGLE_PLAY_BADGE = pngDataUri('google-play-badge.png');
const BADGE_WIDTH = 180;
const BADGE_HEIGHT = 60;

const SIZE = 1080;

// Brand purple ramp (farmplusdictionary-app/src/index.css).
const BRAND = {
  200: '#d0abff',
  600: '#6a3fa3',
  700: '#573283',
  800: '#44266a',
  900: '#2f1a4a',
};

export interface VocabCardInput {
  english: string;
  myanmar: string;
  category: string;
  description?: string;
  regionalVariations?: { mon?: string; shan?: string; karen?: string };
}

const MAX_DESCRIPTION_CHARS = 170;

function truncateDescription(text: string): string {
  if (text.length <= MAX_DESCRIPTION_CHARS) return text;
  return text.slice(0, MAX_DESCRIPTION_CHARS).trimEnd() + '…';
}

function regionLine(regions: VocabCardInput['regionalVariations']): string | null {
  const labels: Record<string, string> = { mon: 'Mon', shan: 'Shan', karen: 'Karen' };
  const entries = Object.entries(regions ?? {}).filter(([, v]) => !!v);
  if (entries.length === 0) return null;
  return entries.map(([k, v]) => `${labels[k] ?? k}: ${v}`).join('   ·   ');
}

export async function renderVocabCard(term: VocabCardInput): Promise<Buffer> {
  const region = regionLine(term.regionalVariations);

  const svg = await satori(
    {
      type: 'div',
      props: {
        style: {
          width: SIZE,
          height: SIZE,
          display: 'flex',
          flexDirection: 'column',
          background: `linear-gradient(145deg, ${BRAND[600]} 0%, ${BRAND[800]} 55%, ${BRAND[900]} 100%)`,
          padding: '72px 88px',
          position: 'relative',
        },
        children: [
          // Decorative corner circles.
          {
            type: 'div',
            props: {
              style: {
                position: 'absolute',
                width: 460,
                height: 460,
                borderRadius: 460,
                background: BRAND[700],
                opacity: 0.45,
                top: -180,
                right: -160,
                display: 'flex',
              },
            },
          },
          {
            type: 'div',
            props: {
              style: {
                position: 'absolute',
                width: 320,
                height: 320,
                borderRadius: 320,
                background: BRAND[200],
                opacity: 0.12,
                bottom: -120,
                left: -100,
                display: 'flex',
              },
            },
          },
          // Header: logo mark + wordmark + eyebrow.
          {
            type: 'div',
            props: {
              style: { display: 'flex', alignItems: 'center' },
              children: [
                {
                  type: 'div',
                  props: {
                    style: { display: 'flex', width: 56, height: 56, alignItems: 'center', justifyContent: 'center' },
                    children: {
                      type: 'img',
                      props: { src: LOGO_MARK, width: 56, height: 56 },
                    },
                  },
                },
                {
                  type: 'div',
                  props: {
                    style: { display: 'flex', flexDirection: 'column', marginLeft: 18 },
                    children: [
                      {
                        type: 'div',
                        props: {
                          style: {
                            display: 'flex',
                            fontSize: 34,
                            fontWeight: 700,
                            color: '#ffffff',
                            fontFamily: 'Noto Sans',
                            letterSpacing: -0.5,
                          },
                          children: 'Farm+ Dictionary',
                        },
                      },
                      {
                        type: 'div',
                        props: {
                          style: {
                            display: 'flex',
                            marginTop: 6,
                            fontSize: 24,
                            color: BRAND[200],
                            fontFamily: 'Noto Sans',
                            textTransform: 'uppercase',
                            letterSpacing: 4,
                          },
                          children: 'Daily Vocabulary',
                        },
                      },
                    ],
                  },
                },
              ],
            },
          },
          // Term + translation.
          {
            type: 'div',
            props: {
              style: {
                display: 'flex',
                marginTop: 90,
                fontSize: 84,
                fontWeight: 700,
                color: '#ffffff',
                fontFamily: 'Noto Sans',
                lineHeight: 1.1,
              },
              children: term.english,
            },
          },
          {
            type: 'div',
            props: {
              style: {
                display: 'flex',
                marginTop: 28,
                fontSize: 56,
                fontWeight: 700,
                color: BRAND[200],
                fontFamily: 'Noto Sans Myanmar',
                lineHeight: 1.3,
              },
              children: term.myanmar,
            },
          },
          ...(region
            ? [
                {
                  type: 'div',
                  props: {
                    style: {
                      display: 'flex',
                      marginTop: 20,
                      fontSize: 28,
                      color: 'rgba(255,255,255,0.75)',
                      fontFamily: 'Noto Sans Myanmar',
                    },
                    children: region,
                  },
                },
              ]
            : []),
          ...(term.description
            ? [
                {
                  type: 'div',
                  props: {
                    style: {
                      display: 'flex',
                      marginTop: 24,
                      fontSize: 30,
                      color: 'rgba(255,255,255,0.85)',
                      fontFamily: 'Noto Sans Myanmar',
                      lineHeight: 1.45,
                      width: SIZE - 176,
                      wordBreak: 'break-all',
                    },
                    children: truncateDescription(term.description),
                  },
                },
              ]
            : []),
          // Category pill.
          {
            type: 'div',
            props: {
              style: {
                display: 'flex',
                marginTop: 50,
                alignSelf: 'flex-start',
                background: 'rgba(255,255,255,0.14)',
                borderRadius: 999,
                padding: '14px 32px',
                fontSize: 28,
                fontWeight: 700,
                color: '#ffffff',
                fontFamily: 'Noto Sans',
              },
              children: term.category,
            },
          },
          // App store badges.
          {
            type: 'div',
            props: {
              style: { display: 'flex', alignItems: 'center', marginTop: 40 },
              children: [
                { type: 'img', props: { src: APP_STORE_BADGE, width: BADGE_WIDTH, height: BADGE_HEIGHT } },
                {
                  type: 'img',
                  props: {
                    src: GOOGLE_PLAY_BADGE,
                    width: BADGE_WIDTH,
                    height: BADGE_HEIGHT,
                    style: { marginLeft: 20 },
                  },
                },
              ],
            },
          },
        ],
      },
    },
    {
      width: SIZE,
      height: SIZE,
      fonts: [
        { name: 'Noto Sans', data: fontLatinRegular, weight: 400, style: 'normal' },
        { name: 'Noto Sans', data: fontLatinBold, weight: 700, style: 'normal' },
        { name: 'Noto Sans Myanmar', data: fontMyanmarRegular, weight: 400, style: 'normal' },
        { name: 'Noto Sans Myanmar', data: fontMyanmarBold, weight: 700, style: 'normal' },
      ],
    },
  );

  const resvg = new Resvg(svg, { fitTo: { mode: 'width', value: SIZE } });
  return resvg.render().asPng();
}
