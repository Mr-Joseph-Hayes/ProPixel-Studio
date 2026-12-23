import { ICONS } from './icons.gen';
import { load } from './platform';
export function icon(name: string): Element {
  if (name.startsWith('app:')) return art(name.slice(4), 'micro');
  const t = document.createElement('template');
  t.innerHTML = `<svg class="ic" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="square" stroke-linejoin="miter">${ICONS[name] ?? ''}</svg>`;
  if (import.meta.env.DEV && name !== 'blank' && !ICONS[name]) console.warn('Missing icon', name);
  return t.content.firstElementChild!;
}

/** Tool artwork from the design brief: metal pictures from 64 px, compact drawings from 25 to 48 px, micro drawings below that. */
export function art(name: string, size: 'metal' | 'compact' | 'micro' = 'metal'): HTMLImageElement {
  const i = new Image();
  i.src = `./apps/${size}/${name}.${size === 'metal' ? 'png' : 'svg'}`;
  i.alt = '';
  i.draggable = false;
  i.className = size === 'micro' ? 'ic' : 'art-i';
  return i;
}
const mark = () => (load<{ mark?: string }>('prefs', {}).mark === 'double-p' ? 'double-p' : 'single-p');
export const wordmark = () => `./brand/${mark()}-horizontal-silver.svg`;
/** The small mark for title bars. */
export function logo(): HTMLImageElement {
  const i = new Image();
  i.src = `./brand/${mark()}-mark-micro.svg`;
  i.alt = 'ProPixel Studio';
  i.className = 'logo';
  i.draggable = false;
  return i;
}
