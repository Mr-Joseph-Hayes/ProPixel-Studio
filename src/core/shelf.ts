/** The Shelf: files gathered in one app and picked up in another, on any monitor. */
import { bus, FileRef, load, refFromBlob, refFromDesc, desktop, store, uid } from './platform';
import { btn, h, fill, icon, menu, toast } from './ui';
import { thumb } from './images';
import { APPS, AppId } from './apps';

let items: FileRef[] = load<FileRef[]>('shelf', []);
const live = new Map<string, Blob>();
const views = new Set<() => void>();
const redraw = () => views.forEach((f) => f());
const persist = () => {
  const v = items.filter((i) => i.path);
  try {
    localStorage.setItem('pp.shelf', JSON.stringify(v));
  } catch {
    /* full */
  }
};
bus.on('shelf', (m) => {
  items = (m.items as FileRef[]).map((i) => ({ ...i, file: m.blobs?.[i.id] ?? live.get(i.id) }));
  items.forEach((i) => i.file && live.set(i.id, i.file));
  redraw();
});
const push = () => {
  persist();
  const blobs: Record<string, Blob> = {};
  items.forEach((i) => {
    if (i.file) blobs[i.id] = i.file;
  });
  bus.send('shelf', { items: items.map(({ file, ...r }) => (void file, r)), blobs });
  redraw();
};
export const shelf = {
  get items() {
    return items;
  },
  add(refs: FileRef[], quiet = false) {
    const fresh = refs.filter((r) => !items.some((i) => i.id === r.id));
    if (!fresh.length) return;
    items = [...fresh, ...items].slice(0, 300);
    push();
    if (!quiet) toast(fresh.length === 1 ? `${fresh[0].name} is on the Shelf.` : `${fresh.length} files are on the Shelf.`, { kind: 'ok' });
  },
  remove(id: string) {
    items = items.filter((i) => i.id !== id);
    push();
  },
  clear() {
    items = [];
    push();
  },
  onChange(f: () => void) {
    views.add(f);
    return () => {
      views.delete(f);
    };
  },
};

const MIME = 'application/x-propixel';
export function dragRefs(e: DragEvent, refs: FileRef[]) {
  e.dataTransfer!.setData(MIME, JSON.stringify(refs.map(({ file, ...r }) => (void file, r))));
  e.dataTransfer!.effectAllowed = 'copy';
}
export async function dropRefs(e: DragEvent): Promise<FileRef[]> {
  const own = e.dataTransfer?.getData(MIME);
  if (own)
    return (JSON.parse(own) as FileRef[])
      .map((r) => (r.path ? r : { ...r, file: items.find((i) => i.id === r.id)?.file ?? live.get(r.id) }))
      .filter((r) => r.path || r.file);
  const fs = [...(e.dataTransfer?.files ?? [])];
  if (!fs.length) return [];
  if (desktop) {
    const d = await desktop.call('dropped', fs.map((f) => desktop!.pathOf(f)).filter(Boolean));
    const out: FileRef[] = [];
    for (const x of d) {
      if (x.dir) {
        const l = await desktop.call('list-dir', x.path, true);
        out.push(...l.filter((y: any) => !y.dir).map(refFromDesc));
      } else out.push(refFromDesc(x));
    }
    return out.filter((r) => r.kind !== 'other');
  }
  return fs.map((f) => ({ ...refFromBlob(f, f.name), mtime: f.lastModified }));
}
export function dropZone(el: HTMLElement, onDrop: (refs: FileRef[], e: DragEvent) => void) {
  let depth = 0;
  el.addEventListener('dragenter', (e) => {
    if (e.defaultPrevented) return;
    depth++;
    el.classList.add('dropping');
  });
  el.addEventListener('dragleave', () => {
    if (--depth <= 0) {
      depth = 0;
      el.classList.remove('dropping');
    }
  });
  el.addEventListener('dragover', (e) => {
    e.preventDefault();
    e.dataTransfer!.dropEffect = 'copy';
  });
  el.addEventListener('drop', async (e) => {
    if (e.defaultPrevented) return;
    e.preventDefault();
    depth = 0;
    el.classList.remove('dropping');
    const r = await dropRefs(e);
    if (r.length) onDrop(r, e);
  });
}

/** Hands files to another app. It opens where the layout has it, or here if it is not open. */
export type Opener = (app: AppId, refs: FileRef[], extra?: Record<string, unknown>) => void;
let opener: Opener = () => {};
export const setOpener = (f: Opener) => {
  opener = f;
};
export const sendTo: Opener = (a, r, x) => opener(a, r, x);
export function sendMenu(at: { x: number; y: number } | HTMLElement, refs: FileRef[], from?: AppId) {
  const kinds = new Set(refs.map((r) => r.kind));
  const list = APPS.filter((a) => a.id !== from && a.accepts.some((k) => kinds.has(k)));
  menu(at, [
    { head: true, label: 'Open in' },
    ...list.map((a) => ({ label: a.name, icon: a.icon, run: () => sendTo(a.id, refs) })),
    { sep: true, label: '' },
    { label: 'Add to Shelf', icon: 'layers-plus', run: () => shelf.add(refs) },
  ]);
}

export function shelfPanel(open: (r: FileRef) => void, onClose: () => void): { el: HTMLElement; destroy(): void } {
  const grid = h('div', { class: 'shelf-grid' }),
    count = h('span', { class: 'num dim' });
  const el = h(
    'aside',
    { class: 'shelf', 'aria-label': 'Shelf' },
    h(
      'header',
      null,
      h('h2', null, 'Shelf'),
      count,
      h('span', { class: 'grow' }),
      btn('Clear', () => shelf.clear(), { cls: 'small' }),
      btn('Close Shelf', onClose, { icon: 'x', iconOnly: true }),
    ),
    grid,
  );
  const draw = () => {
    count.textContent = items.length ? String(items.length) : '';
    if (!items.length) {
      fill(
        grid,
        h(
          'div',
          { class: 'empty small' },
          icon('layers-plus'),
          h('p', null, 'Drop files here from any app or folder. They stay on the Shelf in every window, ready to drag into another app.'),
        ),
      );
      return;
    }
    fill(
      grid,
      items.map((r) => {
        const im = h('div', { class: 'th' }, icon(r.kind === 'audio' ? 'audio-lines' : r.kind === 'video' ? 'film' : 'image'));
        if (r.kind !== 'audio' && r.kind !== 'project')
          thumb(r, 200)
            .then((u) => {
              im.style.backgroundImage = `url("${u}")`;
              im.classList.add('has');
            })
            .catch(() => {});
        return h(
          'div',
          {
            class: 'shelf-i',
            draggable: true,
            tabindex: '0',
            title: r.name,
            ondragstart: (e: DragEvent) => dragRefs(e, [r]),
            ondblclick: () => open(r),
            onkeydown: (e: KeyboardEvent) => {
              if (e.key === 'Enter') open(r);
              if (e.key === 'Delete') shelf.remove(r.id);
            },
            oncontextmenu: (e: MouseEvent) => {
              e.preventDefault();
              sendMenu({ x: e.clientX, y: e.clientY }, [r]);
            },
          },
          im,
          h('span', null, r.name),
          btn('Remove', () => shelf.remove(r.id), { icon: 'x', iconOnly: true, cls: 'rm' }),
        );
      }),
    );
  };
  draw();
  const off = shelf.onChange(draw);
  dropZone(el, (r) => shelf.add(r));
  return { el, destroy: off };
}
export { uid };
