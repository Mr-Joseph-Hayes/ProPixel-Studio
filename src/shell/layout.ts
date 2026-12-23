import type { AppId } from '../core/apps';
import { desktop, load, store, uid } from '../core/platform';
export type SplitId = 'one' | 'cols' | 'rows' | 'side' | 'stack' | 'three' | 'rows3' | 'quad';
export interface Screen {
  display: number;
  split: SplitId;
  apps: (AppId | null)[];
  sizes?: number[];
}
export interface Layout {
  id: string;
  name: string;
  screens: Screen[];
}
export interface Display {
  id: number;
  label: string;
  bounds: { x: number; y: number; width: number; height: number };
  workArea: { x: number; y: number; width: number; height: number };
  scale: number;
  primary: boolean;
  hz?: number;
}
/** Each cell is x, y, width, height in fractions of the monitor. */
export const SPLITS: Record<SplitId, { name: string; cells: [number, number, number, number][] }> = {
  one: { name: 'One app', cells: [[0, 0, 1, 1]] },
  cols: {
    name: 'Side by side',
    cells: [
      [0, 0, 0.5, 1],
      [0.5, 0, 0.5, 1],
    ],
  },
  rows: {
    name: 'Top and bottom',
    cells: [
      [0, 0, 1, 0.5],
      [0, 0.5, 1, 0.5],
    ],
  },
  side: {
    name: 'Main and side',
    cells: [
      [0, 0, 0.68, 1],
      [0.68, 0, 0.32, 1],
    ],
  },
  stack: {
    name: 'Main and two',
    cells: [
      [0, 0, 0.62, 1],
      [0.62, 0, 0.38, 0.5],
      [0.62, 0.5, 0.38, 0.5],
    ],
  },
  three: {
    name: 'Three columns',
    cells: [
      [0, 0, 0.3334, 1],
      [0.3334, 0, 0.3333, 1],
      [0.6667, 0, 0.3333, 1],
    ],
  },
  rows3: {
    name: 'Three rows',
    cells: [
      [0, 0, 1, 0.3334],
      [0, 0.3334, 1, 0.3333],
      [0, 0.6667, 1, 0.3333],
    ],
  },
  quad: {
    name: 'Four',
    cells: [
      [0, 0, 0.5, 0.5],
      [0.5, 0, 0.5, 0.5],
      [0, 0.5, 0.5, 0.5],
      [0.5, 0.5, 0.5, 0.5],
    ],
  },
};
export const portrait = (d: Display) => d.bounds.height > d.bounds.width;
export const splitsFor = (d: Display): SplitId[] =>
  portrait(d) ? ['one', 'rows', 'rows3', 'quad'] : ['one', 'cols', 'side', 'stack', 'three', 'rows', 'quad'];
export async function displays(): Promise<Display[]> {
  if (desktop) return desktop.call('displays');
  const r = { x: 0, y: 0, width: innerWidth, height: innerHeight };
  return [{ id: 1, label: 'This screen', bounds: r, workArea: r, scale: devicePixelRatio, primary: true }];
}
/** Starting points. Apps are dealt out over however many monitors are connected, main monitor first. */
export const STARTERS: { id: string; name: string; icon: string; order: AppId[]; note: string }[] = [
  {
    id: 'photo',
    name: 'Photography',
    icon: 'aperture',
    order: ['photo', 'image-viewer', 'illustrator'],
    note: 'Develop on the main monitor, browse on the next',
  },
  { id: 'film', name: 'Video editing', icon: 'clapperboard', order: ['film', 'video-viewer', 'sound'], note: 'Edit, watch and mix' },
  { id: 'music', name: 'Music and sound', icon: 'audio-lines', order: ['sound', 'video-viewer'], note: 'Record and make music' },
  { id: 'design', name: 'Design', icon: 'pen-tool', order: ['illustrator', 'photo', 'image-viewer'], note: 'Draw, retouch and check references' },
  { id: 'live', name: 'Recording', icon: 'webcam', order: ['webcam', 'sound', 'film'], note: 'Camera, sound and a quick edit' },
  { id: 'view', name: 'Just viewing', icon: 'image', order: ['image-viewer', 'video-viewer'], note: 'Pictures and video' },
];
export function starter(id: string, ds: Display[]): Layout {
  const s = STARTERS.find((x) => x.id === id)!;
  const sorted = [...ds].sort((a, b) => Number(b.primary) - Number(a.primary) || a.bounds.x - b.bounds.x);
  const landscape = sorted.filter((d) => !portrait(d) || d.primary),
    order = [...landscape, ...sorted.filter((d) => !landscape.includes(d))];
  if (ds.length === 1) return { id: uid('l'), name: s.name, screens: [{ display: ds[0].id, split: 'one', apps: [s.order[0]] }] };
  return { id: uid('l'), name: s.name, screens: order.slice(0, s.order.length).map((d, i) => ({ display: d.id, split: 'one', apps: [s.order[i]] })) };
}
export const saved = () => load<Layout[]>('layouts', []);
export const saveLayouts = (l: Layout[]) => store('layouts', l);
export const lastLayout = () => load<Layout | null>('lastLayout', null);
/** Keeps a layout usable when monitors were unplugged or got new ids. */
export function fit(l: Layout, ds: Display[]): Layout {
  const used = new Set<number>();
  const screens: Screen[] = [];
  const free = () => ds.find((d) => !used.has(d.id) && !l.screens.some((s) => s.display === d.id));
  for (const s of l.screens) {
    let d = ds.find((x) => x.id === s.display && !used.has(x.id));
    d ??= free();
    if (!d) continue;
    used.add(d.id);
    screens.push({ ...s, display: d.id });
  }
  return { ...l, screens: screens.length ? screens : [{ display: ds[0].id, split: 'one', apps: [l.screens[0]?.apps[0] ?? 'image-viewer'] }] };
}
export async function launch(l: Layout, remember = true) {
  if (remember) store('lastLayout', l);
  const screens = l.screens.map((s) => ({ display: s.display, apps: s.apps.filter(Boolean) as string[] })).filter((s) => s.apps.length);
  if (!screens.length) return false;
  if (desktop) await desktop.call('launch-layout', { screens, raw: JSON.stringify(l) });
  else {
    location.search = '?' + new URLSearchParams({ role: 'workspace', display: '1', layout: JSON.stringify(l) });
  }
  return true;
}
