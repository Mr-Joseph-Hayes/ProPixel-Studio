import type { Font } from 'opentype.js';
import barlow400 from '@fontsource/barlow/files/barlow-latin-400-normal.woff?url';
import barlow600 from '@fontsource/barlow/files/barlow-latin-600-normal.woff?url';
import condensed600 from '@fontsource/barlow-semi-condensed/files/barlow-semi-condensed-latin-600-normal.woff?url';
import selawik400 from '@fontsource/selawik/files/selawik-latin-400-normal.woff?url';

/** Fonts that ship with ProPixel Studio, and the ones installed on this computer. */
interface LocalFont {
  family: string;
  fullName: string;
  postscriptName: string;
  style: string;
  blob(): Promise<Blob>;
}
const BUILT_IN: Record<string, { weight: number; url: string }[]> = {
  Barlow: [
    { weight: 400, url: barlow400 },
    { weight: 600, url: barlow600 },
  ],
  'Barlow Semi Condensed': [{ weight: 600, url: condensed600 }],
  'Studio UI': [{ weight: 400, url: selawik400 }],
};
let local: Promise<LocalFont[]> | null = null;
const query = (): Promise<LocalFont[]> => {
  const w = window as unknown as { queryLocalFonts?: () => Promise<LocalFont[]> };
  return (local ??= w.queryLocalFonts
    ? w.queryLocalFonts().catch(() => {
        local = null;
        return [];
      })
    : Promise.resolve([]));
};
export async function fontFamilies(): Promise<string[]> {
  const found = new Set((await query()).map((f) => f.family));
  return [...Object.keys(BUILT_IN).filter((f) => f !== 'Studio UI'), ...[...found].filter((f) => !BUILT_IN[f]).sort((a, b) => a.localeCompare(b))];
}

const WEIGHTS: [RegExp, number][] = [
  [/thin|hairline/i, 100],
  [/extra ?light|ultra ?light/i, 200],
  [/light/i, 300],
  [/medium/i, 500],
  [/semi ?bold|demi/i, 600],
  [/extra ?bold|ultra ?bold/i, 800],
  [/bold/i, 700],
  [/black|heavy/i, 900],
];
const weightOf = (style: string) => WEIGHTS.find(([r]) => r.test(style))?.[1] ?? 400;
const cache = new Map<string, Promise<Font>>();
/** The font file behind a family and weight, for turning text into shapes. */
export function fontFile(family: string, weight: number): Promise<Font> {
  const key = family + weight;
  const hit = cache.get(key);
  if (hit) return hit;
  const load = async () => {
    const { parse } = await import('opentype.js');
    const near = <T>(l: T[], w: (t: T) => number) => [...l].sort((a, b) => Math.abs(w(a) - weight) - Math.abs(w(b) - weight))[0];
    const built = BUILT_IN[family];
    if (built) return parse(await (await fetch(near(built, (b) => b.weight).url)).arrayBuffer());
    const mine = (await query()).filter((f) => f.family === family && !/italic|oblique/i.test(f.style));
    if (!mine.length) throw new Error(`The font ${family} is not on this device.`);
    return parse(await (await near(mine, (f) => weightOf(f.style)).blob()).arrayBuffer());
  };
  const p = load();
  p.catch(() => cache.delete(key));
  cache.set(key, p);
  return p;
}
