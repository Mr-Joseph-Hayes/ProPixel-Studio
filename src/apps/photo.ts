import type { AppCtx, AppInstance, Command } from '../core/apps';
import { adjustPanel, applyLook, copyLook, histogramView, pasteLook } from '../core/adjust';
import { clone, defaults, Develop, isNeutral, LocalMask, merge, solveWb } from '../core/engine';
import { exportImages, renderRef } from '../core/export-image';
import { FILTERS, ext } from '../core/formats';
import { loadPicture, Meta, readMeta, thumb } from '../core/images';
import { kv } from '../core/kv';
import { devOf, libraryReady, markOf, setDev, setMark } from '../core/library';
import { refFromBlob, bus, byName, desktop, FileRef, listFolder, load, modKey, pickFiles, pickFolder, siblings, store } from '../core/platform';
import { dragRefs, sendMenu, shelf } from '../core/shelf';
import { slideshowDialog } from '../core/slideshow';
import { Stage } from '../core/stage';
import { btn, clamp, fail, fill, h, icon, menu, prompt, resizer, section, segmented, select, slider, toast, toggle } from '../core/ui';
import { LayerEditor } from './photo-layers';

type View = 'library' | 'develop' | 'layers';
type Crop = Develop['crop'];
const PICS = ['image', 'raw', 'vector'];
export default function mount(ctx: AppCtx): AppInstance {
  let all: FileRef[] = [],
    list: FileRef[] = [],
    i = -1,
    sel = new Set<string>(),
    view: View = 'develop',
    dev = defaults(),
    seq = 0,
    filter = load('ph.filter', '0'),
    sort = load('ph.sort', 'name'),
    hist: { d: Develop; what: string }[] = [],
    hi = 0,
    tool: 'none' | 'crop' | 'mask' | 'wb' = 'none',
    crop: Crop = { x: 0, y: 0, w: 1, h: 1 },
    ratio = 0,
    mi = -1,
    brush = { r: 0.06, h: 0.4, e: 0 },
    showMask = true,
    meta: Meta = {};
  let layers: LayerEditor | null = null;
  const stageEl = h('div', { class: 'iv-stage' }),
    stage = new Stage(stageEl),
    ov = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  ov.classList.add('ph-ov');
  const cropEl = h('div', { class: 'cropper', hidden: true }),
    note = h('div', { class: 'stage-note', hidden: true });
  stageEl.append(ov, cropEl, note);
  const left = h('aside', { class: 'side left ph-left' }),
    right = h('aside', { class: 'side' }),
    strip = h('div', { class: 'strip' }),
    lib = h('div', { class: 'iv-grid' }),
    devEl = h('div', { class: 'iv-main' }, left, h('div', { class: 'iv-col' }, stageEl, strip), right),
    layEl = h('div', { class: 'lay-host', hidden: true });
  const empty = h(
    'div',
    { class: 'empty' },
    icon('aperture'),
    h('h2', null, 'Open photos to develop'),
    h(
      'p',
      null,
      'RAW files from Sony, Canon, Nikon, Fujifilm, Samsung and others, plus JPEG, HEIC and TIFF. Edits are saved separately, so your originals stay untouched.',
    ),
    h(
      'div',
      { class: 'row' },
      btn('Open photos', () => pick(), { kind: 'solid' }),
      desktop && btn('Open a folder', () => pickDir()),
      btn('Blank canvas', () => newDoc()),
    ),
  );
  ctx.root.append(devEl, lib, layEl, empty);
  devEl.hidden = lib.hidden = true;
  const viewSeg = segmented<View>(
    [
      { id: 'library', label: 'Library' },
      { id: 'develop', label: 'Develop' },
      { id: 'layers', label: 'Layers' },
    ],
    () => view,
    (v) => void setView(v),
  );
  const devBar = h('div', { class: 'row' }),
    layBar = h('div', { class: 'row grow', hidden: true });
  const undoB = btn('Undo', () => jump(hi - 1), { icon: 'undo-2', iconOnly: true, key: `${modKey}+Z` }),
    redoB = btn('Redo', () => jump(hi + 1), { icon: 'redo-2', iconOnly: true, key: `${modKey}+Shift+Z` }),
    zoomB = h('button', { type: 'button', class: 'btn num zoom', onclick: () => stage.toggleZoom() }, '100%'),
    cmpB = btn('Compare before and after', () => compare(), { icon: 'square-split-horizontal', iconOnly: true, key: '\\' });
  devBar.append(
    zoomB,
    undoB,
    redoB,
    cmpB,
    h('i', { class: 'sep' }),
    btn(
      'Copy adjustments',
      () => {
        copyLook(dev);
        toast('Copied adjustments.');
      },
      { icon: 'clipboard-copy', iconOnly: true, key: `${modKey}+Shift+C` },
    ),
    btn('Paste adjustments', () => paste(), { icon: 'clipboard-paste', iconOnly: true, key: `${modKey}+Shift+V` }),
    btn('Send to another app', (e) => targets().length && sendMenu(e.currentTarget as HTMLElement, targets(), 'photo'), {
      icon: 'share-2',
      iconOnly: true,
    }),
    btn('Export', () => exportImages(targets()), { icon: 'download', iconOnly: true, key: `${modKey}+E` }),
  );
  ctx.bar.append(viewSeg, layBar, h('span', { class: 'grow' }), devBar);
  const cur = () => list[i] as FileRef | undefined,
    targets = () =>
      view === 'library' && sel.size ? list.filter((r) => sel.has(r.id)) : sel.size > 1 ? list.filter((r) => sel.has(r.id)) : cur() ? [cur()!] : [];
  const histo = histogramView();
  const adj = adjustPanel({ get: () => dev, set, engine: () => stage.engine, pickWb: () => setTool(tool === 'wb' ? 'none' : 'wb') });
  adj.setPro(ctx.pro);
  function set(d: Develop, done: boolean, what: string) {
    dev = d;
    stage.dev = tool === 'crop' ? { ...d, crop: { x: 0, y: 0, w: 1, h: 1 } } : d;
    if (stage.fitMode) stage.layout();
    stage.showMask = tool === 'mask' && showMask ? mi : -1;
    stage.view();
    histo.draw(stage.engine, d);
    if (done) commit(what);
  }
  function commit(what: string) {
    if (JSON.stringify(hist[hi]?.d) === JSON.stringify(dev)) return;
    hist = hist.slice(0, hi + 1);
    hist.push({ d: clone(dev), what });
    if (hist.length > 120) hist.shift();
    hi = hist.length - 1;
    save();
    adj.sync();
    drawLeft();
  }
  const save = () => {
    const r = cur();
    if (r) {
      setDev(r, isNeutral(dev) ? null : dev);
    }
    undoB.disabled = hi <= 0;
    redoB.disabled = hi >= hist.length - 1;
  };
  function jump(n: number) {
    if (view === 'layers') {
      layers?.[n < hi ? 'undo' : 'redo']();
      return;
    }
    if (!hist[n]) return;
    hi = n;
    dev = clone(hist[n].d);
    if (mi >= dev.masks.length) mi = -1;
    set(dev, false, '');
    save();
    adj.sync();
    drawLeft();
    drawTool();
  }

  async function show(n: number) {
    if (!list.length) return;
    if (tool === 'crop') setTool('none');
    i = clamp(n, 0, list.length - 1);
    const r = cur()!,
      me = ++seq;
    empty.hidden = true;
    devEl.hidden = view !== 'develop';
    ctx.setTitle(r.name);
    mark();
    note.hidden = true;
    stageEl.classList.add('busy');
    try {
      await libraryReady;
      dev = merge(devOf(r));
      hist = [{ d: clone(dev), what: 'Opened' }];
      hi = 0;
      mi = -1;
      const put = (p: Awaited<ReturnType<typeof loadPicture>>) => {
        stage.fitMode = 'fit';
        stage.split = -1;
        stage.showMask = -1;
        stage.setPicture(p, dev);
        stage.canvas.hidden = false;
        histo.draw(stage.engine, dev);
        if (p.note) {
          note.textContent = p.note;
          note.hidden = false;
        }
      };
      if (r.kind === 'raw') {
        const q = await loadPicture(r, true);
        if (me !== seq) return;
        put(q);
        meta = q.meta ?? {};
      }
      const p = await loadPicture(r);
      if (me !== seq) return;
      put(p);
      meta = p.meta ?? (await readMeta(r));
      if (me !== seq) return;
      adj.sync();
      save();
      drawLeft();
      drawTool();
    } catch (e) {
      if (me === seq) {
        stage.canvas.hidden = true;
        note.textContent = `${r.name}: ${(e as Error).message}`;
        note.hidden = false;
      }
    } finally {
      if (me === seq) stageEl.classList.remove('busy');
    }
  }
  const go = (d: number) => list.length > 1 && void show((i + d + list.length) % list.length);
  async function setView(v: View) {
    if (v === 'layers' && !layers) {
      if (cur()) await toLayers();
      else await newDoc();
      return;
    }
    view = v;
    (viewSeg as any).sync();
    lib.hidden = v !== 'library' || !all.length;
    devEl.hidden = v !== 'develop' || !list.length;
    layEl.hidden = v !== 'layers';
    layBar.hidden = v !== 'layers';
    devBar.hidden = v === 'layers';
    empty.hidden = v === 'layers' || all.length > 0;
    if (v === 'library') drawLib();
    if (v === 'develop') {
      stage.layout();
      stage.view();
      if (cur() && !stage.pic) void show(i);
    }
    if (v === 'layers') layers?.resize();
  }
  function ensureLayers() {
    layers ??= new LayerEditor(layEl, layBar, ctx);
    return layers;
  }
  async function toLayers() {
    const r = cur();
    if (!r) return;
    try {
      toast('Opening as layers.');
      const e = ext(r.name);
      if (e === 'psd' || e === 'psb') await ensureLayers().openPsd(r);
      else ensureLayers().fromCanvas(await renderRef(r), r.name.replace(/\.[^.]+$/, ''));
      await setView('layers');
    } catch (e) {
      fail('Could not open it as layers.')(e);
    }
  }
  async function newDoc() {
    const e = ensureLayers();
    if (await e.newDialog()) await setView('layers');
    else if (!e.doc) {
      layers = null;
      layEl.replaceChildren();
      layBar.replaceChildren();
      (viewSeg as any).sync();
    }
  }

  // Library
  const io = new IntersectionObserver(
    (es) =>
      es.forEach((e) => {
        if (!e.isIntersecting) return;
        const t = e.target as HTMLElement & { ref?: FileRef };
        io.unobserve(t);
        if (t.ref)
          thumb(t.ref)
            .then((u) => {
              const q = t.querySelector<HTMLElement>('.th')!;
              q.style.backgroundImage = `url("${u}")`;
              q.classList.add('has');
            })
            .catch(() => {});
      }),
    { rootMargin: '300px' },
  );
  const badge = (r: FileRef) => {
    const m = markOf(r);
    return h(
      'span',
      { class: 'mk' },
      m.flag === 1 ? icon('flag') : m.flag === -1 ? icon('ban') : null,
      m.stars ? h('b', { class: 'num' }, m.stars + '★') : null,
      devOf(r) ? icon('sliders-horizontal') : null,
    );
  };
  const cell = (r: FileRef, k: number) => {
    const e = h(
      'div',
      {
        class: 'cellt' + (markOf(r).flag === -1 ? ' rej' : ''),
        role: 'option',
        tabindex: '-1',
        draggable: true,
        title: r.name,
        ondragstart: (ev: DragEvent) => dragRefs(ev, sel.has(r.id) ? targets() : [r]),
        oncontextmenu: (ev: MouseEvent) => {
          ev.preventDefault();
          if (!sel.has(r.id)) {
            sel = new Set([r.id]);
            i = k;
            mark();
          }
          cellMenu(ev);
        },
      },
      h('div', { class: 'th' }, icon('image')),
      badge(r),
    ) as HTMLElement & { ref?: FileRef };
    e.ref = r;
    io.observe(e);
    e.onclick = (ev) => {
      if (ev.ctrlKey || ev.metaKey) {
        if (!sel.size && cur()) sel.add(cur()!.id);
        sel.has(r.id) ? sel.delete(r.id) : sel.add(r.id);
        mark();
      } else if (ev.shiftKey) {
        sel = new Set(list.slice(Math.min(i, k), Math.max(i, k) + 1).map((x) => x.id));
        mark();
      } else {
        sel = new Set([r.id]);
        if (view === 'develop') void show(k);
        else {
          i = k;
          mark();
        }
      }
    };
    e.ondblclick = async () => {
      i = k;
      await setView('develop');
      void show(k);
    };
    return e;
  };
  function arrange(keep?: string) {
    const f = Number(filter);
    list = all
      .filter((r) => {
        const m = markOf(r);
        return f === 0 ? true : f === 9 ? m.flag === 1 : f === -1 ? m.flag !== -1 : f === 8 ? !!devOf(r) : m.stars >= f;
      })
      .sort(sort === 'new' ? (a, b) => b.mtime - a.mtime : sort === 'stars' ? (a, b) => markOf(b).stars - markOf(a).stars || byName(a, b) : byName);
    i = Math.max(
      0,
      list.findIndex((r) => r.id === keep),
    );
    strip.hidden = list.length < 2;
    if (!strip.hidden && list.length < 1500) fill(strip, list.map(cell));
    drawLib();
    mark();
  }
  function drawLib() {
    if (view !== 'library') return;
    const counts = { picks: all.filter((r) => markOf(r).flag === 1).length, edited: all.filter((r) => devOf(r)).length };
    fill(
      lib,
      h(
        'div',
        { class: 'grid-head' },
        select(
          'Show',
          [
            { id: '0', label: `All photos (${all.length})` },
            { id: '9', label: `Picks (${counts.picks})` },
            { id: '8', label: `Edited (${counts.edited})` },
            { id: '-1', label: 'Hide rejects' },
            ...[1, 2, 3, 4, 5].map((n) => ({ id: String(n), label: `${n} stars and up` })),
          ],
          filter,
          (v) => {
            filter = v;
            store('ph.filter', v);
            arrange(cur()?.id);
          },
        ),
        select(
          'Sort',
          [
            { id: 'name', label: 'Name' },
            { id: 'new', label: 'Newest first' },
            { id: 'stars', label: 'Rating' },
          ],
          sort,
          (v) => {
            sort = v;
            store('ph.sort', v);
            arrange(cur()?.id);
          },
        ),
        h('span', { class: 'grow' }),
        btn('Add photos', () => pick(true), { icon: 'plus' }),
        btn('Paste adjustments', () => paste(), { icon: 'clipboard-paste' }),
        btn('Export selected', () => exportImages(targets()), { icon: 'download' }),
      ),
      h(
        'div',
        { class: 'grid', style: { '--th': '210px' } },
        list.map((r, k) => {
          const c = cell(r, k);
          c.append(h('span', { class: 'nm' }, r.name));
          return c;
        }),
      ),
    );
    mark();
  }
  function mark() {
    for (const box of [strip, lib])
      box.querySelectorAll<HTMLElement & { ref?: FileRef }>('.cellt').forEach((c) => {
        c.setAttribute('aria-selected', String(sel.has(c.ref!.id) || c.ref!.id === cur()?.id));
      });
    const c = strip.children[i] as HTMLElement;
    if (c) strip.scrollTo({ left: c.offsetLeft - strip.clientWidth / 2 + 40, behavior: 'smooth' });
  }
  const cellMenu = (e: MouseEvent) =>
    menu({ x: e.clientX, y: e.clientY }, [
      { label: 'Edit in layers', icon: 'layers', run: toLayers },
      { label: 'Copy adjustments', icon: 'clipboard-copy', run: () => copyLook(merge(devOf(targets()[0]))) },
      { label: 'Paste adjustments', icon: 'clipboard-paste', disabled: !pasteLook(), run: () => paste() },
      {
        label: 'Reset adjustments',
        icon: 'rotate-ccw',
        run: () => {
          targets().forEach((r) => setDev(r, null));
          if (cur() && targets().includes(cur()!)) void show(i);
        },
      },
      { sep: true, label: '' },
      { label: 'Slideshow', icon: 'presentation', run: () => slideshowDialog(sel.size > 1 ? targets() : list, 0, ctx.root) },
      { label: 'Send to another app', icon: 'share-2', run: () => sendMenu({ x: e.clientX, y: e.clientY }, targets(), 'photo') },
      { label: 'Add to Shelf', icon: 'layers-plus', run: () => shelf.add(targets()) },
      { label: 'Export', icon: 'download', run: () => exportImages(targets()) },
    ]);
  const paste = () => {
    const l = pasteLook();
    if (!l) {
      toast('Copy adjustments from a photo first.');
      return;
    }
    const t = targets();
    t.forEach((r) => setDev(r, applyLook(merge(devOf(r)), l)));
    if (cur() && t.includes(cur()!)) {
      dev = applyLook(dev, l);
      set(dev, true, 'Paste adjustments');
    }
    toast(t.length > 1 ? `Pasted onto ${t.length} photos.` : 'Pasted adjustments.', { kind: 'ok' });
  };
  const off = [
    bus.on('mark', () =>
      [strip, lib].forEach((b) =>
        b.querySelectorAll<HTMLElement & { ref?: FileRef }>('.cellt').forEach((c) => {
          c.querySelector('.mk')?.replaceWith(badge(c.ref!));
          c.classList.toggle('rej', markOf(c.ref!).flag === -1);
        }),
      ),
    ),
    bus.on('dev', (m) => {
      strip
        .querySelectorAll<HTMLElement & { ref?: FileRef }>('.cellt')
        .forEach((c) => c.ref!.id === m.id && c.querySelector('.mk')?.replaceWith(badge(c.ref!)));
      if (cur()?.id === m.id && JSON.stringify(merge(m.d ?? undefined)) !== JSON.stringify(dev)) {
        dev = merge(m.d ?? undefined);
        set(dev, false, '');
        adj.sync();
      }
    }),
  ];

  // Left panel: snapshots, history, details
  async function drawLeft() {
    if (view !== 'develop') return;
    const r = cur();
    if (!r) return;
    const snaps = (await kv.get<{ name: string; d: Develop }[]>('snap:' + r.id)) ?? [];
    if (r !== cur()) return;
    const m = markOf(r);
    fill(
      left,
      resizer(left, 'left', 170, 360),
      h(
        'div',
        { class: 'side-in' },
        h(
          'div',
          { class: 'pad' },
          h(
            'div',
            { class: 'stars' },
            [1, 2, 3, 4, 5].map((n) =>
              h(
                'button',
                {
                  type: 'button',
                  'aria-label': `${n} stars`,
                  class: n <= m.stars ? 'on' : '',
                  onclick: () => {
                    setMark(r, { stars: n === m.stars ? 0 : n });
                    void drawLeft();
                  },
                },
                icon('star'),
              ),
            ),
          ),
          h(
            'p',
            { class: 'dim ph-meta' },
            [meta.camera, meta.lens, [meta.focal, meta.aperture, meta.shutter, meta.iso ? 'ISO ' + meta.iso : ''].filter(Boolean).join('  ')]
              .filter(Boolean)
              .map((x) => h('span', null, x!)),
          ),
        ),
        section(
          'Snapshots',
          [
            h(
              'div',
              { class: 'list' },
              snaps.map((s, k) =>
                h(
                  'button',
                  {
                    type: 'button',
                    class: 'pk-row',
                    onclick: () => set(clone(s.d), true, s.name),
                    oncontextmenu: (e: MouseEvent) =>
                      menu({ x: e.clientX, y: e.clientY }, [
                        {
                          label: 'Delete snapshot',
                          icon: 'trash-2',
                          danger: true,
                          run: async () => {
                            snaps.splice(k, 1);
                            await kv.set('snap:' + r.id, snaps);
                            void drawLeft();
                          },
                        },
                      ]),
                  },
                  s.name,
                ),
              ),
              !snaps.length && h('p', { class: 'dim' }, 'Save versions of this photo to compare.'),
            ),
          ],
          {
            actions: [
              btn(
                'Save a snapshot',
                async () => {
                  const n = await prompt('Name this snapshot', `Version ${snaps.length + 1}`);
                  if (!n) return;
                  snaps.push({ name: n, d: clone(dev) });
                  await kv.set('snap:' + r.id, snaps);
                  void drawLeft();
                },
                { icon: 'plus', iconOnly: true },
              ),
            ],
          },
        ),
        section('History', [
          h(
            'div',
            { class: 'list' },
            hist
              .map((x, k) =>
                h(
                  'button',
                  {
                    type: 'button',
                    class: 'pk-row hist' + (k > hi ? ' future' : ''),
                    'aria-current': k === hi ? 'true' : undefined,
                    onclick: () => jump(k),
                  },
                  x.what,
                ),
              )
              .reverse(),
          ),
        ]),
      ),
    );
  }

  // Right panel: tools and adjustments
  const toolEl = h('div');
  fill(
    right,
    resizer(right, 'right', 250, 480),
    h(
      'div',
      { class: 'side-in' },
      histo.el,
      h(
        'div',
        { class: 'ph-tools' },
        (
          [
            ['crop', 'Crop and straighten', 'crop', 'C'],
            ['mask', 'Masks', 'circle-dashed', 'M'],
          ] as const
        ).map(([t, l, ic, k]) => btn(l, () => setTool(tool === t ? 'none' : t), { icon: ic, key: k, cls: 'tool-' + t })),
        btn('Edit in layers', () => void toLayers(), { icon: 'layers' }),
      ),
      toolEl,
      adj.el,
    ),
  );
  function setTool(t: typeof tool) {
    if (tool === 'crop' && t !== 'crop') {
      dev = { ...dev, crop };
      cropEl.hidden = true;
    }
    const was = tool;
    tool = t;
    for (const x of ['crop', 'mask']) right.querySelector('.tool-' + x)?.setAttribute('aria-pressed', String(tool === x));
    stageEl.classList.toggle('picking', t === 'wb' || (t === 'mask' && dev.masks[mi]?.type === 'brush'));
    if (t === 'crop') {
      crop = { ...dev.crop };
      cropEl.hidden = false;
      stage.pad = 26;
      stage.fitMode = 'fit';
    } else stage.pad = 0;
    if (t === 'mask' && mi < 0 && dev.masks.length) mi = 0;
    if (t === 'wb') toast('Click something that should be white or grey.');
    set(dev, was === 'crop', 'Crop');
    stage.layout();
    stage.view();
    drawTool();
  }
  function drawTool() {
    toolEl.replaceChildren();
    ov.replaceChildren();
    if (tool === 'crop') {
      const rs: [string, number][] = [
        ['Free', 0],
        ['Original', -1],
        ['1:1', 1],
        ['4:5', 0.8],
        ['3:2', 1.5],
        ['4:3', 4 / 3],
        ['16:9', 16 / 9],
        ['9:16', 9 / 16],
        ['5:7', 5 / 7],
      ];
      toolEl.append(
        h(
          'div',
          { class: 'tool-box' },
          h(
            'div',
            { class: 'looks' },
            rs.map(([n, v]) =>
              h(
                'button',
                {
                  type: 'button',
                  class: 'look',
                  'aria-pressed': String(ratio === v),
                  onclick: () => {
                    ratio = v;
                    fitRatio();
                    drawTool();
                  },
                },
                n,
              ),
            ),
          ),
          slider('Straighten', {
            min: -45,
            max: 45,
            step: 0.1,
            value: dev.angle,
            unit: '°',
            onInput: (v) => set({ ...dev, angle: v }, false, 'Straighten'),
            onCommit: (v) => set({ ...dev, angle: v }, true, 'Straighten'),
          }),
          h(
            'div',
            { class: 'row' },
            btn('Rotate left', () => turn(3), { icon: 'rotate-ccw', iconOnly: true }),
            btn('Rotate right', () => turn(1), { icon: 'rotate-cw', iconOnly: true }),
            btn('Flip left to right', () => set({ ...dev, flipH: !dev.flipH }, true, 'Flip'), { icon: 'flip-horizontal-2', iconOnly: true }),
            btn('Flip top to bottom', () => set({ ...dev, flipV: !dev.flipV }, true, 'Flip'), { icon: 'flip-vertical-2', iconOnly: true }),
            h('span', { class: 'grow' }),
            btn(
              'Reset',
              () => {
                crop = { x: 0, y: 0, w: 1, h: 1 };
                ratio = 0;
                set({ ...dev, angle: 0 }, false, '');
                drawTool();
              },
              { cls: 'small' },
            ),
            btn('Done', () => setTool('none'), { kind: 'solid' }),
          ),
        ),
      );
      placeCrop();
    }
    if (tool === 'mask') {
      const m = dev.masks[mi];
      const box = h('div', { class: 'tool-box' });
      box.append(
        h(
          'div',
          { class: 'list' },
          dev.masks.map((x, k) =>
            h(
              'div',
              { class: 'pk-row-w' },
              btn(
                x.on ? 'Hide mask' : 'Show mask',
                () => {
                  const d = clone(dev);
                  d.masks[k].on = !x.on;
                  set(d, true, 'Mask');
                  drawTool();
                },
                { icon: x.on ? 'eye' : 'eye-off', iconOnly: true },
              ),
              h(
                'button',
                {
                  type: 'button',
                  class: 'pk-row',
                  'aria-current': k === mi ? 'true' : undefined,
                  onclick: () => {
                    mi = k;
                    set(dev, false, '');
                    drawTool();
                  },
                },
                x.name,
              ),
              btn(
                'Delete mask',
                () => {
                  const d = clone(dev);
                  d.masks.splice(k, 1);
                  mi = Math.min(mi, d.masks.length - 1);
                  set(d, true, 'Delete mask');
                  drawTool();
                },
                { icon: 'x', iconOnly: true },
              ),
            ),
          ),
        ),
        dev.masks.length < 6
          ? btn(
              'New mask',
              (e) =>
                menu(
                  e.currentTarget as HTMLElement,
                  (
                    [
                      ['radial', 'Radial', 'circle'],
                      ['linear', 'Gradient', 'rows-3'],
                      ['brush', 'Brush', 'brush'],
                      ['luma', 'Brightness range', 'sun'],
                      ['color', 'Colour range', 'palette'],
                    ] as const
                  ).map(([t, n, ic]) => ({ label: n, icon: ic, run: () => addMask(t, n) })),
                ),
              { icon: 'plus' },
            )
          : h('p', { class: 'dim' }, 'Six masks is the limit for one photo.'),
      );
      if (m) {
        const S = (l: string, k: keyof LocalMask, min: number, max: number, st = 1) =>
          slider(l, { min, max, step: st, value: m[k] as number, def: 0, onInput: (v) => up(k, v, false), onCommit: (v) => up(k, v, true) });
        const up = (k: keyof LocalMask, v: unknown, done: boolean) => {
          const d = clone(dev);
          (d.masks[mi] as any)[k] = v;
          set(d, done, m.name);
          if (!done) drawOverlay();
        };
        box.append(
          h('hr'),
          toggle(
            'Show where it applies',
            () => showMask,
            (v) => {
              showMask = v;
              set(dev, false, '');
            },
          ),
          toggle(
            'Invert',
            () => m.invert,
            (v) => {
              up('invert', v, true);
            },
          ),
        );
        if (m.type === 'brush')
          box.append(
            segmented(
              [
                { id: '0', label: 'Paint' },
                { id: '1', label: 'Erase' },
              ],
              () => String(brush.e),
              (v) => {
                brush.e = Number(v);
              },
            ),
            slider('Brush size', { min: 0.5, max: 40, step: 0.5, def: 6, value: brush.r * 100, onInput: (v) => (brush.r = v / 100) }),
            slider('Softness', { min: 0, max: 100, def: 60, value: (1 - brush.h) * 100, onInput: (v) => (brush.h = 1 - v / 100) }),
          );
        if (m.type === 'radial' || m.type === 'luma' || m.type === 'color')
          box.append(
            slider('Softness', {
              min: 0,
              max: 100,
              def: 50,
              value: m.feather,
              onInput: (v) => up('feather', v, false),
              onCommit: (v) => up('feather', v, true),
            }),
          );
        if (m.type === 'luma')
          box.append(
            slider('From', { min: 0, max: 100, value: m.lo, onInput: (v) => up('lo', v, false), onCommit: (v) => up('lo', v, true) }),
            slider('To', { min: 0, max: 100, def: 100, value: m.hi, onInput: (v) => up('hi', v, false), onCommit: (v) => up('hi', v, true) }),
          );
        if (m.type === 'color')
          box.append(
            slider('Colour', {
              min: 0,
              max: 360,
              value: m.hue,
              track: 'linear-gradient(90deg,#c2566f,#c2713f,#a8953a,#4c9a5b,#3f94a8,#5b78c9,#9a62b8,#c2566f)',
              onInput: (v) => up('hue', v, false),
              onCommit: (v) => up('hue', v, true),
            }),
            slider('Range', {
              min: 5,
              max: 180,
              def: 40,
              value: m.range,
              onInput: (v) => up('range', v, false),
              onCommit: (v) => up('range', v, true),
            }),
          );
        box.append(
          h('hr'),
          S('Exposure', 'exposure', -4, 4, 0.05),
          S('Contrast', 'contrast', -100, 100),
          S('Highlights', 'highlights', -100, 100),
          S('Shadows', 'shadows', -100, 100),
          S('Temperature', 'temp', -100, 100),
          S('Tint', 'tint', -100, 100),
          S('Saturation', 'saturation', -100, 100),
          S('Clarity', 'clarity', -100, 100),
        );
      }
      toolEl.append(box);
      drawOverlay();
    }
  }
  function addMask(t: LocalMask['type'], n: string) {
    const c = dev.masks.filter((m) => m.name.startsWith(n)).length;
    const m: LocalMask = {
      id: 'm' + Date.now(),
      name: c ? `${n} ${c + 1}` : n,
      type: t,
      on: true,
      invert: false,
      x: 0.5,
      y: 0.5,
      rx: 0.25,
      ry: t === 'linear' ? 0.35 : 0.3,
      angle: 0,
      feather: 50,
      lo: t === 'luma' ? 60 : 0,
      hi: 100,
      hue: 250,
      range: 60,
      exposure: 0,
      contrast: 0,
      highlights: 0,
      shadows: 0,
      temp: 0,
      tint: 0,
      saturation: 0,
      clarity: 0,
      strokes: [],
    };
    const d = clone(dev);
    d.masks.push(m);
    mi = d.masks.length - 1;
    showMask = true;
    set(d, true, 'New mask');
    setTool('mask');
  }
  const turn = (n: 1 | 3) => {
    const c = crop;
    crop = n === 1 ? { x: 1 - c.y - c.h, y: c.x, w: c.h, h: c.w } : { x: c.y, y: 1 - c.x - c.w, w: c.h, h: c.w };
    set({ ...dev, rot: ((dev.rot + n) % 4) as Develop['rot'] }, true, 'Rotate');
    placeCrop();
  };
  // Crop box
  const frame = () => {
    const o = stage.out,
      g = stage.origin(),
      s = stage.scale / stage.dpr;
    return { x: g.x / stage.dpr, y: g.y / stage.dpr, w: o.w * s, h: o.h * s };
  };
  const want = () => {
    const o = stage.out;
    return ratio === -1 ? o.w / o.h : ratio;
  };
  function fitRatio() {
    const q = want();
    if (!q) {
      placeCrop();
      return;
    }
    const o = stage.out,
      a = o.w / o.h,
      cx = crop.x + crop.w / 2,
      cy = crop.y + crop.h / 2;
    let w = crop.w,
      H = (w * a) / q;
    if (H > 1) {
      H = 1;
      w = q / a;
    }
    if (w > 1) {
      w = 1;
      H = a / q;
    }
    crop = { w, h: H, x: clamp(cx - w / 2, 0, 1 - w), y: clamp(cy - H / 2, 0, 1 - H) };
    placeCrop();
  }
  function placeCrop() {
    if (tool !== 'crop') return;
    const f = frame(),
      c = crop;
    Object.assign(cropEl.style, { left: f.x + c.x * f.w + 'px', top: f.y + c.y * f.h + 'px', width: c.w * f.w + 'px', height: c.h * f.h + 'px' });
    const o = stage.out;
    cropEl.querySelector('.crop-n')!.textContent = `${Math.round(c.w * o.w)} × ${Math.round(c.h * o.h)}`;
  }
  cropEl.append(
    h('span', { class: 'crop-n num' }),
    ...['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'].map((d) => h('i', { class: 'ch ' + d, 'data-d': d })),
  );
  cropEl.onpointerdown = (e) => {
    e.stopPropagation();
    const d = (e.target as HTMLElement).dataset.d ?? 'move';
    cropEl.setPointerCapture(e.pointerId);
    const f = frame(),
      c0 = { ...crop },
      sx = e.clientX,
      sy = e.clientY,
      o = stage.out,
      a = o.w / o.h;
    cropEl.onpointermove = (m) => {
      const dx = (m.clientX - sx) / f.w,
        dy = (m.clientY - sy) / f.h,
        q = want();
      let { x, y, w, h: H } = c0;
      if (d === 'move') {
        x = clamp(x + dx, 0, 1 - w);
        y = clamp(y + dy, 0, 1 - H);
      } else {
        let x2 = x + w,
          y2 = y + H;
        if (d.includes('w')) x = clamp(x + dx, 0, x2 - 0.03);
        if (d.includes('e')) x2 = clamp(x2 + dx, x + 0.03, 1);
        if (d.includes('n')) y = clamp(y + dy, 0, y2 - 0.03);
        if (d.includes('s')) y2 = clamp(y2 + dy, y + 0.03, 1);
        w = x2 - x;
        H = y2 - y;
        if (q) {
          if (d === 'n' || d === 's') {
            w = Math.min((H * q) / a, 1);
            H = (w * a) / q;
          } else {
            H = Math.min((w * a) / q, 1);
            w = (H * q) / a;
          }
          if (d.includes('w')) x = x2 - w;
          if (d.includes('n')) y = y2 - H;
          if (d === 'n' || d === 's') x = c0.x + c0.w / 2 - w / 2;
          if (d === 'e' || d === 'w') y = c0.y + c0.h / 2 - H / 2;
          if (x < 0 || y < 0 || x + w > 1.0001 || y + H > 1.0001) return;
        }
      }
      crop = { x, y, w, h: H };
      placeCrop();
    };
    cropEl.onpointerup = () => {
      cropEl.onpointermove = null;
    };
  };
  cropEl.ondblclick = () => setTool('none');
  // Mask handles. The overlay itself holds the drag, so handles can be redrawn freely while they move.
  let held: ((u: number, v: number) => void) | null = null;
  function drawOverlay() {
    ov.replaceChildren();
    const m = dev.masks[mi];
    if (tool !== 'mask' || !m || !stage.pic) return;
    const N = (t: string, a: Record<string, string | number>) => {
      const e = document.createElementNS('http://www.w3.org/2000/svg', t);
      for (const [k, v] of Object.entries(a)) e.setAttribute(k, String(v));
      ov.append(e);
      return e;
    };
    const asp = stage.pic.width / stage.pic.height,
      an = (m.angle * Math.PI) / 180,
      P = (ex: number, ey: number) => {
        const x = ex * Math.cos(an) - ey * Math.sin(an),
          y = ex * Math.sin(an) + ey * Math.cos(an);
        return stage.uvToCss(m.x + x / asp, m.y + y);
      };
    const drag = (e: Element, f: (u: number, v: number) => void) => {
      (e as SVGElement).onpointerdown = (ev) => {
        ev.stopPropagation();
        ov.setPointerCapture(ev.pointerId);
        held = f;
      };
    };
    const mut = (f: (x: LocalMask) => void) => {
      const d = clone(dev);
      f(d.masks[mi]);
      set(d, false, m.name);
      drawOverlay();
    };
    const local = (u: number, v: number) => {
      const x = (u - m.x) * asp,
        y = v - m.y;
      return [x * Math.cos(an) + y * Math.sin(an), -x * Math.sin(an) + y * Math.cos(an)];
    };
    const dot = (p: [number, number], cls = '') => N('rect', { x: p[0] - 5, y: p[1] - 5, width: 10, height: 10, class: 'hd ' + cls });
    if (m.type === 'radial') {
      const pts = Array.from({ length: 48 }, (_, k) => {
        const t = (k / 48) * 6.2832;
        return P(Math.cos(t) * m.rx * asp, Math.sin(t) * m.ry).join(',');
      });
      N('polygon', { points: pts.join(' '), class: 'ln' });
      drag(dot(P(m.rx * asp, 0)), (u, v) => mut((x) => (x.rx = clamp(Math.abs(local(u, v)[0]) / asp, 0.01, 2))));
      drag(dot(P(0, m.ry)), (u, v) => mut((x) => (x.ry = clamp(Math.abs(local(u, v)[1]), 0.01, 2))));
      drag(dot(P(0, -m.ry - 0.06), 'rot'), (u, v) => mut((x) => (x.angle = (Math.atan2((u - m.x) * asp, -(v - m.y)) * 180) / Math.PI)));
    }
    if (m.type === 'linear') {
      for (const y of [-m.ry / 2, 0, m.ry / 2]) {
        const a = P(-3, y),
          b = P(3, y);
        N('line', { x1: a[0], y1: a[1], x2: b[0], y2: b[1], class: y ? 'ln' : 'ln mid' });
      }
      for (const s of [-1, 1]) drag(dot(P(0, (s * m.ry) / 2)), (u, v) => mut((x) => (x.ry = clamp(Math.abs(local(u, v)[1]) * 2, 0.01, 3))));
      drag(dot(P(0.18, 0), 'rot'), (u, v) => mut((x) => (x.angle = (Math.atan2(v - m.y, (u - m.x) * asp) * 180) / Math.PI)));
    }
    if (m.type === 'radial' || m.type === 'linear')
      drag(dot(P(0, 0), 'c'), (u, v) =>
        mut((x) => {
          x.x = u;
          x.y = v;
        }),
      );
  }
  ov.onpointermove = (e) => {
    if (held) held(...stage.toUv(e));
  };
  ov.onpointerup = ov.onpointercancel = () => {
    if (held) {
      held = null;
      commit(dev.masks[mi]?.name ?? 'Mask');
    }
  };
  let stroke: NonNullable<LocalMask['strokes']>[number] | null = null;
  const ring = h('div', { class: 'ring', hidden: true });
  stageEl.append(ring);
  stage.onDown = (e) => {
    const m = dev.masks[mi];
    if (tool === 'mask' && m?.type === 'brush') {
      stroke = [];
      const d = clone(dev);
      d.masks[mi].strokes!.push(stroke);
      dev = d;
      dab(e);
      return true;
    }
  };
  const dab = (e: PointerEvent) => {
    const [x, y] = stage.toUv(e),
      last = stroke![stroke!.length - 1],
      sp = brush.r * 0.22;
    const put = (a: number, b: number) =>
      stroke!.push({
        x: a,
        y: b,
        r: brush.r * (e.pointerType === 'pen' ? 0.3 + e.pressure * 0.9 : 1),
        e: e.altKey ? 1 - brush.e : brush.e,
        h: brush.h,
      });
    if (!last) put(x, y);
    else {
      const asp = stage.pic!.width / stage.pic!.height,
        D = Math.hypot((x - last.x) * asp, y - last.y),
        n = Math.floor(D / sp);
      for (let k = 1; k <= n; k++) put(last.x + ((x - last.x) * k) / n, last.y + ((y - last.y) * k) / n);
      if (!n) return;
    }
    set({ ...dev }, false, '');
  };
  stage.onMove = (e) => {
    const b = tool === 'mask' && dev.masks[mi]?.type === 'brush';
    ring.hidden = !b;
    if (b) {
      const r = stageEl.getBoundingClientRect(),
        R = (brush.r * stage.pic!.height * stage.scale) / stage.dpr;
      Object.assign(ring.style, {
        left: e.clientX - r.left - R + 'px',
        top: e.clientY - r.top - R + 'px',
        width: R * 2 + 'px',
        height: R * 2 + 'px',
      });
    }
    if (stroke) dab(e);
  };
  stage.onUp = () => {
    if (stroke) {
      stroke = null;
      commit('Brush');
    }
  };
  let tapT = 0;
  stage.onTap = (e) => {
    if (tool === 'wb') {
      const [u, v] = stage.toUv(e);
      if (u >= 0 && v >= 0 && u <= 1 && v <= 1) set({ ...dev, ...solveWb(...stage.engine.sample(u, v)) }, true, 'White balance');
      tool = 'none';
      stageEl.classList.remove('picking');
      return;
    }
    if (tool === 'mask' && dev.masks[mi]?.type === 'color') {
      const [u, v] = stage.toUv(e),
        c = stage.engine.sample(u, v).map((x) => Math.max(0, x));
      const l = Math.cbrt(0.4122 * c[0] + 0.5363 * c[1] + 0.0514 * c[2]),
        m = Math.cbrt(0.2119 * c[0] + 0.6807 * c[1] + 0.1074 * c[2]),
        s = Math.cbrt(0.0883 * c[0] + 0.2817 * c[1] + 0.63 * c[2]);
      const d = clone(dev);
      d.masks[mi].hue = Math.round(
        ((Math.atan2(0.0259 * l + 0.7828 * m - 0.8087 * s, 1.978 * l - 2.4286 * m + 0.4506 * s) * 180) / Math.PI + 360) % 360,
      );
      set(d, true, 'Colour range');
      drawTool();
      return;
    }
    const t = performance.now();
    if (t - tapT < 320) stage.toggleZoom(e.clientX, e.clientY);
    tapT = t;
  };
  stage.onSwipe = go;
  const divider = h('div', { class: 'divider', hidden: true });
  stageEl.append(divider);
  divider.onpointerdown = (e) => {
    divider.setPointerCapture(e.pointerId);
    divider.onpointermove = (m) => {
      const r = stageEl.getBoundingClientRect();
      stage.split = clamp((m.clientX - r.left) / r.width, 0.02, 0.98);
      divider.style.left = stage.split * 100 + '%';
      stage.draw();
    };
    divider.onpointerup = () => (divider.onpointermove = null);
  };
  const compare = () => {
    stage.split = stage.split < 0 ? 0.5 : -1;
    divider.hidden = stage.split < 0;
    divider.style.left = '50%';
    cmpB.setAttribute('aria-pressed', String(stage.split >= 0));
    stage.draw();
  };
  stage.onView.push(() => {
    zoomB.textContent = Math.round((stage.scale / stage.dpr) * 100) + '%';
    placeCrop();
    if (tool === 'mask') drawOverlay();
  });

  async function openRefs(refs: FileRef[], add = false) {
    const proj = refs.find((r) => ext(r.name) === 'ppphoto');
    if (proj) {
      try {
        await ensureLayers().openProject(proj);
        await setView('layers');
      } catch (e) {
        fail('Could not open the project.')(e);
      }
      return;
    }
    const p = refs.filter((r) => PICS.includes(r.kind));
    if (!p.length) {
      toast('Image Editor opens pictures.', { kind: 'bad' });
      return;
    }
    if (view === 'layers' && layers) {
      for (const r of p) await layers.place(r).catch(fail(`Could not place ${r.name}.`));
      return;
    }
    await libraryReady;
    if (add) all = [...all, ...p.filter((r) => !all.some((x) => x.id === r.id))];
    else all = p;
    if (filter !== '0' && !add) filter = '0';
    sel = new Set();
    arrange(p[0].id);
    if (view === 'library' && p.length > 1) {
      empty.hidden = true;
      lib.hidden = false;
      drawLib();
      return;
    }
    await setView('develop');
    void show(i);
    if (p.length === 1 && !add && p[0].path) {
      all = await siblings(p[0], ['image', 'raw', 'vector']);
      const k = p[0].id;
      arrange(k);
    }
  }
  void kv
    .get<Blob>('auto:photo')
    .then((b) => {
      if (!b || layers || cur()) return;
      toast('Your last layered picture was kept.', {
        ms: 12000,
        action: { label: 'Open it', run: () => void openRefs([refFromBlob(b, 'Kept picture.ppphoto')]) },
      });
    })
    .catch(() => {});
  const pick = async (add = false) => {
    const r = await pickFiles({ filters: [{ ...FILTERS.pictures, extensions: [...FILTERS.pictures.extensions, 'ppphoto'] }, FILTERS.all] });
    if (r.length) void openRefs(r, add);
  };
  const pickDir = async () => {
    const d = await pickFolder('Open a folder of photos');
    if (!d) return;
    const l = (await listFolder(d.path, true)).filter((r) => PICS.includes(r.kind));
    if (!l.length) {
      toast(`${d.name} has no photos in it.`, { kind: 'bad' });
      return;
    }
    view = 'library';
    (viewSeg as any).sync();
    void openRefs(l);
  };
  const cmds: Command[] = [
    { id: 'pick', label: 'Open photos', run: () => pick() },
    ...(desktop ? [{ id: 'dir', label: 'Open a folder and its subfolders', run: pickDir }] : []),
    { id: 'new', label: 'New blank canvas', run: newDoc },
    { id: 'lib', label: 'Library', key: 'G', run: () => setView('library') },
    { id: 'dev', label: 'Develop', key: 'D', run: () => setView('develop') },
    { id: 'lay', label: 'Edit in layers', run: toLayers },
    { id: 'crop', label: 'Crop and straighten', key: 'C', run: () => setTool('crop') },
    { id: 'mask', label: 'Masks', key: 'M', run: () => setTool('mask') },
    { id: 'wb', label: 'Pick a neutral spot', key: 'W', run: () => setTool('wb') },
    {
      id: 'auto',
      label: 'Auto light and white balance',
      key: 'A',
      run: () => set({ ...dev, ...stage.engine.autoTone(), ...stage.engine.autoWb() }, true, 'Auto'),
    },
    { id: 'cmp', label: 'Compare before and after', key: '\\', run: compare },
    {
      id: 'reset',
      label: 'Reset all adjustments',
      run: () => {
        mi = -1;
        set(defaults(), true, 'Reset');
        drawTool();
      },
    },
    { id: 'cp', label: 'Copy adjustments', key: `${modKey}+Shift+C`, run: () => copyLook(dev) },
    { id: 'pa', label: 'Paste adjustments onto selected', key: `${modKey}+Shift+V`, run: paste },
    { id: 'exp', label: 'Export', key: `${modKey}+E`, run: () => exportImages(targets()) },
    { id: 'show', label: 'Slideshow', key: 'F5', run: () => slideshowDialog(list, i, ctx.root) },
  ];
  (ctx.root as any).pp = {
    get dev() {
      return dev;
    },
    stage,
    get layers() {
      return layers;
    },
  };
  return {
    open: (r) => void openRefs(r),
    commands: () => (view === 'layers' && layers ? layers.commands() : cmds),
    setPro: (p) => {
      adj.setPro(p);
      layers?.setPro(p);
      stage.layout();
      stage.view();
    },
    resize: () => {
      stage.layout();
      layers?.resize();
    },
    destroy: () => {
      off.forEach((f) => f());
      io.disconnect();
      stage.destroy();
      layers?.destroy();
    },
    keyup: (e) => layers?.keyup(e),
    key(e) {
      if (view === 'layers') return layers?.key(e);
      const m = e.ctrlKey || e.metaKey,
        k = e.key.toLowerCase();
      if (m) {
        if (k === 'z') {
          jump(hi + (e.shiftKey ? 1 : -1));
          return true;
        }
        if (k === 'y') {
          jump(hi + 1);
          return true;
        }
        if (k === 'e') {
          exportImages(targets());
          return true;
        }
        if (k === 'c' && e.shiftKey) {
          copyLook(dev);
          toast('Copied adjustments.');
          return true;
        }
        if (k === 'v' && e.shiftKey) {
          paste();
          return true;
        }
        if (k === 'a') {
          sel = new Set(list.map((r) => r.id));
          mark();
          return true;
        }
        return false;
      }
      if (!list.length) return false;
      if (/^[0-5]$/.test(k)) {
        targets().forEach((r) => setMark(r, { stars: Number(k) }));
        void drawLeft();
        return true;
      }
      switch (k) {
        case 'arrowright':
          view === 'library' ? ((i = Math.min(i + 1, list.length - 1)), (sel = new Set([cur()!.id])), mark()) : go(1);
          return true;
        case 'arrowleft':
          view === 'library' ? ((i = Math.max(i - 1, 0)), (sel = new Set([cur()!.id])), mark()) : go(-1);
          return true;
        case 'g':
          void setView('library');
          return true;
        case 'd':
        case 'enter':
          if (tool === 'crop') setTool('none');
          else
            void setView('develop').then(() => {
              if (!stage.pic) void show(i);
            });
          return true;
        case 'c':
        case 'r':
          setTool(tool === 'crop' ? 'none' : 'crop');
          return true;
        case 'm':
          setTool(tool === 'mask' ? 'none' : 'mask');
          return true;
        case 'w':
          setTool('wb');
          return true;
        case 'a':
          cmds.find((c) => c.id === 'auto')!.run();
          return true;
        case 'p':
          targets().forEach((r) => setMark(r, { flag: markOf(r).flag === 1 ? 0 : 1 }));
          return true;
        case 'x':
          targets().forEach((r) => setMark(r, { flag: markOf(r).flag === -1 ? 0 : -1 }));
          return true;
        case '\\':
          compare();
          return true;
        case 'z':
          stage.toggleZoom();
          return true;
        case 'escape':
          if (tool !== 'none') setTool('none');
          return true;
        case 'f5':
          void slideshowDialog(list, i, ctx.root);
          return true;
        case '[':
          brush.r = Math.max(0.005, brush.r / 1.2);
          return true;
        case ']':
          brush.r = Math.min(0.4, brush.r * 1.2);
          return true;
        case 's':
          shelf.add(targets());
          return true;
      }
      return false;
    },
  };
}
