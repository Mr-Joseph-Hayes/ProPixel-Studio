import { Engine, isNeutral, merge } from './engine';
import { encodeCanvas, extFor, ImageExport, loadPicture } from './images';
import { devOf } from './library';
import { desktop, FileRef, load, pickFolder, saveAs, store, writePath } from './platform';
import { btn, dialog, fail, h, progress, segmented, select, slider, toast } from './ui';
interface Opt extends ImageExport {
  side: number;
  suffix: string;
}
export async function renderRef(r: FileRef, side = 0): Promise<OffscreenCanvas> {
  const p = await loadPicture(r),
    e = new Engine();
  try {
    e.setSource(p.source, p.width, p.height, { linear: p.linear });
    return e.exportCanvas(merge(devOf(r)), side);
  } finally {
    e.dispose();
    if (p.source instanceof ImageBitmap) p.source.close();
  }
}
export function exportImages(refs: FileRef[]) {
  if (!refs.length) return;
  const o: Opt = { type: 'jpeg', quality: 92, side: 0, suffix: '', ...load<Partial<Opt>>('export.image', {}) };
  const many = refs.length > 1;
  const name = (r: FileRef) => r.name.replace(/\.[^.]+$/, '') + o.suffix + '.' + extFor(o.type);
  const q = slider('Quality', { min: 40, max: 100, def: 92, value: o.quality, onInput: (v) => (o.quality = v) });
  const lossy = () => {
    q.hidden = o.type === 'png' || o.type === 'tiff';
  };
  lossy();
  const row = (l: string, c: Node) => h('div', { class: 'field' }, h('span', null, l), c);
  dialog(
    many ? `Export ${refs.length} pictures` : `Export ${refs[0].name}`,
    [
      h(
        'div',
        { class: 'form' },
        row(
          'Format',
          segmented(
            [
              { id: 'jpeg', label: 'JPEG' },
              { id: 'png', label: 'PNG' },
              { id: 'webp', label: 'WebP' },
              { id: 'tiff', label: 'TIFF' },
            ],
            () => o.type as string,
            (v) => {
              o.type = v as Opt['type'];
              lossy();
            },
          ),
        ),
        q,
        row(
          'Size',
          select(
            'Size',
            [
              { id: '0', label: 'Full size' },
              { id: '7680', label: '8K, 7680 px long side' },
              { id: '3840', label: '4K, 3840 px long side' },
              { id: '2048', label: 'Social, 2048 px long side' },
              { id: '1080', label: 'Small, 1080 px long side' },
            ],
            String(o.side),
            (v) => (o.side = Number(v)),
          ),
        ),
        row(
          'Add to file name',
          h('input', {
            class: 'text',
            value: o.suffix,
            placeholder: 'for example -web',
            oninput: (e: Event) => (o.suffix = (e.target as HTMLInputElement).value),
          }),
        ),
        h('p', { class: 'dim' }, 'Your originals are never changed. Location and camera details are left out of the exported copies.'),
      ),
    ],
    {
      actions: (close) => [
        btn('Cancel', close),
        btn(
          'Export',
          async () => {
            store('export.image', o);
            close();
            try {
              if (!many) {
                const c = await renderRef(refs[0], o.side),
                  f = await saveAs(name(refs[0]), await encodeCanvas(c, o));
                if (f)
                  toast(`Exported ${f.name}, ${c.width} × ${c.height}.`, {
                    kind: 'ok',
                    action: desktop && f.path ? { label: 'Show in folder', run: () => desktop!.call('reveal', f.path) } : undefined,
                  });
                return;
              }
              const dir = desktop ? await pickFolder('Choose a folder for the exported pictures') : null;
              if (desktop && !dir) return;
              const p = progress(`Exporting ${refs.length} pictures`);
              let ok = 0;
              const bad: string[] = [];
              for (const r of refs) {
                if (p.signal.aborted) break;
                try {
                  const b = await encodeCanvas(await renderRef(r, o.side), o);
                  if (dir) {
                    let n = name(r);
                    const sep = dir.path.includes('\\') ? '\\' : '/';
                    for (let i = 2; await desktop!.call('exists', dir.path + sep + n); i++) n = name(r).replace(/(\.\w+)$/, ` (${i})$1`);
                    await writePath(dir.path + sep + n, b);
                  } else await saveAs(name(r), b);
                  ok++;
                } catch (e) {
                  console.error(e);
                  bad.push(r.name);
                }
                p.set((ok + bad.length) / refs.length, `${ok + bad.length} of ${refs.length}`);
              }
              p.done();
              toast(
                bad.length
                  ? `Exported ${ok}. Could not export ${bad.slice(0, 3).join(', ')}${bad.length > 3 ? ` and ${bad.length - 3} more` : ''}.`
                  : `Exported ${ok} pictures.`,
                { kind: bad.length ? 'bad' : 'ok', ms: 8000 },
              );
            } catch (e) {
              fail('Export failed.')(e);
            }
          },
          { kind: 'solid' },
        ),
      ],
    },
  );
  void isNeutral;
}
