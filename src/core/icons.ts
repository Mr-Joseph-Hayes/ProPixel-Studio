import { ICONS } from './icons.gen';
export function icon(name: string): Element {
  const t = document.createElement('template');
  t.innerHTML = `<svg class="ic" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="square" stroke-linejoin="miter">${ICONS[name] ?? ''}</svg>`;
  if (import.meta.env.DEV && name !== 'blank' && !ICONS[name]) console.warn('Missing icon', name);
  return t.content.firstElementChild!;
}
export const LOGO = '<svg viewBox="0 0 64 64" class="logo" role="img" aria-label="ProPixel"><path fill="currentColor" fill-rule="evenodd" d="M12 8h34l8 8v20l-8 8H24v12H12zM24 19v14h18V19z"/><path class="px" d="M29.500 22.500h7v7h-7z"/></svg>';
export function logo(): Element { const t = document.createElement('template'); t.innerHTML = LOGO; return t.content.firstElementChild!; }
