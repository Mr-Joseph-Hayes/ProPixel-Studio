import type { AppCtx, AppInstance, Command } from '../core/apps';
import { adjustPanel, copyLook, histogramView, pasteLook, applyLook } from '../core/adjust';
import { defaults, Develop, isNeutral, merge, solveWb } from '../core/engine';
import { loadPicture, Meta, Picture, rawPreview, readMeta, thumb } from '../core/images';
import { devOf, libraryReady, markOf, setDev, setMark } from '../core/library';
import { bus, byName, desktop, FileRef, load, listFolder, modKey, onSetting, pickFiles, pickFolder, siblings, store, urlOf } from '../core/platform';
import { FILTERS } from '../core/formats';
import { dragRefs, sendMenu, sendTo, shelf } from '../core/shelf';
import { slideshowDialog } from '../core/slideshow';
import { exportImages } from '../core/export-image';
import { Stage } from '../core/stage';
import { ask, btn, bytes, clamp, fail, fill, h, icon, menu, prompt, resizer, select, toast } from '../core/ui';
import { prefs } from '../shell/settings';

type Sort = 'name' | 'new' | 'old' | 'size' | 'stars';
export default function mount(ctx: AppCtx): AppInstance {
  let all: FileRef[] = [],
    list: FileRef[] = [],
    i = -1,
    dev: Develop = defaults(),
    side: 'adjust' | 'info' | null = null,
    grid = false,
    meta: Meta = {},
    picking = false,
    seq = 0,
    sort = load<Sort>('iv.sort', 'name'),
    filter = 0,
    undo: Develop[] = [],
    redo: Develop[] = [],
    committed = '',
    sel = new Set<string>();
  const cache = new Map<string, Promise<Picture>>();
  const stageEl = h('div', { class: 'iv-stage' }),
    strip = h('div', { class: 'strip', role: 'listbox', 'aria-label': 'Pictures in this folder' }),
    gridEl = h('div', { class: 'iv-grid', hidden: true }),
    panel = h('aside', { class: 'side', hidden: true }),
    note = h('div', { class: 'stage-note', hidden: true }),
    anim = h('img', { class: 'iv-anim', hidden: true, alt: '' });
  const empty = h(
    'div',
    { class: 'empty' },
    icon('image'),
    h('h2', null, 'Open pictures to get started'),
    h('p', null, 'Drop files or a folder here. ProPixel opens photos, RAW files from every major camera, HEIC, Photoshop files and more.'),
    h(
      'div',
      { class: 'row' },
      btn('Open pictures', () => pick(), { kind: 'solid' }),
      desktop && btn('Open a folder', () => pickDir()),
    ),
  );
  const stage = new Stage(stageEl);
  stageEl.append(anim, note);
  const prevB = btn('Previous picture', () => go(-1), { icon: 'chevron-left', iconOnly: true, cls: 'nav prev', key: '←' }),
    nextB = btn('Next picture', () => go(1), { icon: 'chevron-right', iconOnly: true, cls: 'nav next', key: '→' });
  stageEl.append(prevB, nextB);
  const main = h('div', { class: 'iv-main' }, h('div', { class: 'iv-col' }, stageEl, gridEl, strip), panel),
    stars = h('div', { class: 'stars', role: 'radiogroup', 'aria-label': 'Rating' }),
    zoomB = h('button', { type: 'button', class: 'btn num zoom', 'data-tip': 'Zoom', onclick: () => zoomMenu() }, '100%'),
    pos = h('span', { class: 'num dim pos' });
  const flagB = btn('Pick', () => flag(1), { icon: 'flag', iconOnly: true, key: 'P' }),
    rejB = btn('Reject', () => flag(-1), { icon: 'ban', iconOnly: true, key: 'X' }),
    adjB = btn('Adjust', () => open('adjust'), { icon: 'sliders-horizontal', iconOnly: true, key: 'E' }),
    infoB = btn('Details', () => open('info'), { icon: 'info', iconOnly: true, key: 'I' }),
    gridB = btn('Grid', () => setGrid(!grid), { icon: 'layout-grid', iconOnly: true, key: 'G' }),
    cmpB = btn('Compare before and after', () => compare(), { icon: 'square-split-horizontal', iconOnly: true, key: '\\' });
  ctx.bar.append(
    pos,
    h('span', { class: 'grow' }),
    stars,
    flagB,
    rejB,
    h('i', { class: 'sep' }),
    zoomB,
    btn('Rotate', () => rotate(1), { icon: 'rotate-cw', iconOnly: true, key: 'R' }),
    gridB,
    cmpB,
    adjB,
    infoB,
    h('i', { class: 'sep' }),
    btn('Slideshow', () => show(), { icon: 'presentation', iconOnly: true, key: 'F5' }),
    btn('Send to another app', (e) => list[i] && sendMenu(e.currentTarget as HTMLElement, [list[i]], 'image-viewer'), {
      icon: 'share-2',
      iconOnly: true,
    }),
    btn('Export', () => cur() && exportImages(targets()), { icon: 'download', iconOnly: true, key: `${modKey}+E` }),
  );
  ctx.root.append(main, empty);
  main.hidden = true;
  const cur = () => list[i] as FileRef | undefined;
  const targets = () => (grid && sel.size ? list.filter((r) => sel.has(r.id)) : cur() ? [cur()!] : []);
  const hist = histogramView();
  const adj = adjustPanel({
    get: () => dev,
    set: (d, done) => apply(d, done),
    engine: () => stage.engine,
    pickWb: () => {
      picking = !picking;
      stageEl.classList.toggle('picking', picking);
      if (picking) toast('Click something that should be white or grey.');
    },
  });
  adj.setPro(ctx.pro);
  function apply(d: Develop, done: boolean) {
    dev = d;
    stage.dev = d;
    if (stage.fitMode) stage.layout();
    stage.view();
    if (side === 'adjust') hist.draw(stage.engine, d);
    anim.hidden = true;
    if (done) {
      const k = JSON.stringify(d);
      if (k !== committed) {
        undo.push(JSON.parse(committed));
        redo = [];
        committed = k;
        if (undo.length > 100) undo.shift();
      }
      const r = cur();
      if (r) setDev(r, isNeutral(d) ? null : d);
      adj.sync();
    }
  }
  const step = (a: Develop[], b: Develop[]) => {
    const d = a.pop();
    if (!d) return;
    b.push(JSON.parse(committed));
    committed = JSON.stringify(d);
    dev = d;
    stage.dev = d;
    stage.layout();
    stage.view();
    hist.draw(stage.engine, d);
    adj.sync();
    const r = cur();
    if (r) setDev(r, isNeutral(d) ? null : d);
  };

  const get = (r: FileRef, quick = false) => {
    const k = r.id + r.mtime + (r.kind === 'raw' && quick ? 'q' : '');
    let p = cache.get(k);
    if (!p) {
      p = loadPicture(r, quick);
      p.catch(() => cache.delete(k));
      cache.set(k, p);
      while (cache.size > 6) {
        const f = cache.keys().next().value!;
        const old = cache.get(f)!;
        cache.delete(f);
        void old
          .then((q) => {
            if (q.source instanceof ImageBitmap && stage.pic !== q) q.source.close();
          })
          .catch(() => {});
      }
    }
    return p;
  };
  async function showAt(n: number) {
    if (!list.length) return;
    i = clamp(n, 0, list.length - 1);
    const r = list[i],
      me = ++seq;
    main.hidden = false;
    empty.hidden = true;
    ctx.setTitle(r.name);
    drawBar();
    markStrip();
    note.hidden = true;
    const slow = setTimeout(() => me === seq && stageEl.classList.add('busy'), 180);
    try {
      await libraryReady;
      const ready = get(r, true);
      if (r.kind === 'raw' && isNeutral(merge(devOf(r)))) {
        // The camera's own preview first. It is replaced as soon as the RAW is developed.
        const early = await Promise.race([rawPreview(r).catch(() => null), ready.then(() => null)]);
        if (me !== seq) return early?.close();
        if (early) {
          stage.split = -1;
          stage.fitMode = 'fit';
          stage.setPicture({ source: early, width: early.width, height: early.height, linear: false }, defaults());
          stage.canvas.hidden = false;
          anim.hidden = true;
          clearTimeout(slow);
        }
      }
      let p = await ready;
      if (me !== seq) return;
      dev = merge(devOf(r));
      committed = JSON.stringify(dev);
      undo = [];
      redo = [];
      stage.split = -1;
      stage.before = false;
      stage.fitMode = 'fit';
      stage.setPicture(p, dev);
      stage.canvas.hidden = false;
      anim.hidden = !(p.animated && isNeutral(dev));
      if (!anim.hidden) anim.src = urlOf(r);
      adj.sync();
      if (side === 'adjust') hist.draw(stage.engine, dev);
      if (p.note) {
        note.textContent = p.note;
        note.hidden = false;
      }
      if (r.kind === 'raw')
        // Only for a photo someone stays on, so flipping through a folder stays quick.
        void new Promise((q) => setTimeout(q, 250))
          .then(() => (me === seq ? get(r) : Promise.reject(new Error('passed'))))
          .then((f) => {
            if (me === seq && f.width > p.width) {
              const keep = { s: stage.scale, x: stage.cx, y: stage.cy, m: stage.fitMode },
                k = f.width / p.width;
              stage.setPicture(f, dev);
              if (!keep.m) {
                stage.fitMode = null;
                stage.scale = keep.s / k;
                stage.cx = keep.x * k;
                stage.cy = keep.y * k;
                stage.view();
              }
              p = f;
            }
          })
          .catch(() => {});
    } catch (e) {
      if (me === seq) {
        stage.canvas.hidden = true;
        anim.hidden = true;
        note.textContent = `${r.name}: ${(e as Error).message}`;
        note.hidden = false;
      }
    } finally {
      clearTimeout(slow);
      if (me === seq) stageEl.classList.remove('busy');
    }
    if (me !== seq) return;
    for (const d of [1, -1]) if (list[i + d]) void get(list[i + d], true).catch(() => {});
    if (side === 'info') void drawInfo();
  }
  const go = (d: number) => {
    if (list.length > 1) void showAt((i + d + list.length) % list.length);
  };
  function arrange(keep?: string) {
    const s = {
      name: byName,
      new: (a: FileRef, b: FileRef) => b.mtime - a.mtime,
      old: (a: FileRef, b: FileRef) => a.mtime - b.mtime,
      size: (a: FileRef, b: FileRef) => b.size - a.size,
      stars: (a: FileRef, b: FileRef) => markOf(b).stars - markOf(a).stars || byName(a, b),
    }[sort];
    list = all
      .filter((r) => (filter === 0 ? true : filter === -1 ? markOf(r).flag !== -1 : filter === 9 ? markOf(r).flag === 1 : markOf(r).stars >= filter))
      .sort(s);
    i = Math.max(
      0,
      list.findIndex((r) => r.id === keep),
    );
    drawStrip();
    if (grid) drawGrid();
    drawBar();
  }
  const io = new IntersectionObserver(
    (es) =>
      es.forEach((e) => {
        if (!e.isIntersecting) return;
        const t = e.target as HTMLElement & { ref?: FileRef };
        io.unobserve(t);
        if (t.ref)
          thumb(t.ref)
            .then((u) => {
              const im = t.querySelector<HTMLElement>('.th')!;
              im.style.backgroundImage = `url("${u}")`;
              im.classList.add('has');
            })
            .catch(() => t.classList.add('bad'));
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
        'data-k': k,
        ondragstart: (ev: DragEvent) => dragRefs(ev, sel.has(r.id) ? targets() : [r]),
        oncontextmenu: (ev: MouseEvent) => {
          ev.preventDefault();
          if (!sel.has(r.id)) {
            sel = new Set([r.id]);
            i = k;
          }
          fileMenu(ev);
        },
      },
      h('div', { class: 'th' }, icon(r.kind === 'vector' ? 'pen-tool' : 'image')),
      badge(r),
    ) as HTMLElement & { ref?: FileRef };
    e.ref = r;
    io.observe(e);
    return e;
  };
  function drawStrip() {
    strip.hidden = list.length < 2 || grid;
    if (strip.hidden) return;
    if (list.length > 1500) {
      strip.hidden = true;
      return;
    }
    fill(
      strip,
      list.map((r, k) => {
        const e = cell(r, k);
        e.onclick = () => void showAt(k);
        return e;
      }),
    );
    markStrip();
  }
  function markStrip() {
    [...strip.children].forEach((c, k) => c.setAttribute('aria-selected', String(k === i)));
    const c = strip.children[i] as HTMLElement;
    if (c) strip.scrollTo({ left: c.offsetLeft - strip.clientWidth / 2 + c.offsetWidth / 2, behavior: 'smooth' });
  }
  function drawGrid() {
    const size = load('iv.thumb', 190);
    const head = h(
      'div',
      { class: 'grid-head' },
      select(
        'Sort by',
        [
          { id: 'name', label: 'Name' },
          { id: 'new', label: 'Newest first' },
          { id: 'old', label: 'Oldest first' },
          { id: 'size', label: 'Largest first' },
          { id: 'stars', label: 'Rating' },
        ],
        sort,
        (v) => {
          sort = v as Sort;
          store('iv.sort', v);
          arrange(cur()?.id);
        },
      ),
      select(
        'Show',
        [
          { id: '0', label: 'All pictures' },
          { id: '9', label: 'Picks only' },
          { id: '-1', label: 'Hide rejects' },
          ...[1, 2, 3, 4, 5].map((n) => ({ id: String(n), label: `${n} star${n > 1 ? 's' : ''} and up` })),
        ],
        String(filter),
        (v) => {
          filter = Number(v);
          arrange(cur()?.id);
        },
      ),
      h('span', { class: 'num dim' }, sel.size > 1 ? `${sel.size} of ${list.length} selected` : `${list.length} pictures`),
      h('span', { class: 'grow' }),
      h('input', {
        type: 'range',
        min: '110',
        max: '380',
        value: String(size),
        'aria-label': 'Thumbnail size',
        oninput: (e: Event) => {
          const v = Number((e.target as HTMLInputElement).value);
          g.style.setProperty('--th', v + 'px');
          store('iv.thumb', v);
        },
      }),
    );
    const g = h(
      'div',
      { class: 'grid', style: { '--th': size + 'px' } },
      list.map((r, k) => {
        const e = cell(r, k);
        e.append(h('span', { class: 'nm' }, r.name));
        e.onclick = (ev) => {
          if (ev.ctrlKey || ev.metaKey) {
            if (!sel.size && cur()) sel.add(cur()!.id);
            sel.has(r.id) ? sel.delete(r.id) : sel.add(r.id);
          } else if (ev.shiftKey) {
            const [a, b] = [Math.min(i, k), Math.max(i, k)];
            sel = new Set(list.slice(a, b + 1).map((x) => x.id));
          } else sel = new Set([r.id]);
          if (!ev.shiftKey) i = k;
          markGrid();
          drawBar();
        };
        e.ondblclick = () => {
          setGrid(false);
          void showAt(k);
        };
        return e;
      }),
    );
    fill(gridEl, head, list.length ? g : h('div', { class: 'empty small' }, h('p', null, 'No picture matches this filter.')));
    markGrid();
  }
  const markGrid = () =>
    gridEl.querySelectorAll('.cellt').forEach((c, k) => {
      c.setAttribute('aria-selected', String(sel.has(list[k]?.id)));
      c.classList.toggle('cur', k === i);
    });
  function setGrid(on: boolean) {
    grid = on;
    gridEl.hidden = !on;
    stageEl.hidden = on;
    gridB.setAttribute('aria-pressed', String(on));
    if (on) {
      sel = new Set(cur() ? [cur()!.id] : []);
      drawGrid();
      gridEl.querySelector('.cur')?.scrollIntoView({ block: 'center' });
    }
    strip.hidden = on || list.length < 2;
    if (!on) {
      stage.layout();
      stage.view();
    }
  }
  function drawBar() {
    const r = cur();
    if (!r) return;
    const m = markOf(r);
    pos.textContent = list.length > 1 ? `${i + 1} / ${list.length}` : '';
    fill(
      stars,
      [1, 2, 3, 4, 5].map((n) =>
        h(
          'button',
          {
            type: 'button',
            role: 'radio',
            'aria-checked': String(m.stars === n),
            'aria-label': `${n} stars`,
            class: n <= m.stars ? 'on' : '',
            onclick: () => rate(n === m.stars ? 0 : n),
          },
          icon('star'),
        ),
      ),
    );
    flagB.setAttribute('aria-pressed', String(m.flag === 1));
    rejB.setAttribute('aria-pressed', String(m.flag === -1));
  }
  function refreshMarks() {
    drawBar();
    for (const box of [strip, gridEl])
      box.querySelectorAll<HTMLElement & { ref?: FileRef }>('.cellt').forEach((c) => {
        c.querySelector('.mk')?.replaceWith(badge(c.ref!));
        c.classList.toggle('rej', markOf(c.ref!).flag === -1);
      });
  }
  const rate = (n: number) => {
    targets().forEach((r) => setMark(r, { stars: n }));
  };
  const flag = (f: 1 | -1) => {
    const t = targets();
    const on = t.every((r) => markOf(r).flag === f);
    t.forEach((r) => setMark(r, { flag: on ? 0 : f }));
    if (!grid && !on && ctx.pro) go(1);
  };
  const off1 = bus.on('mark', refreshMarks),
    off2 = bus.on('dev', (m) => {
      const r = cur();
      if (r?.id === m.id && JSON.stringify(merge(m.d ?? undefined)) !== JSON.stringify(dev)) {
        dev = merge(m.d ?? undefined);
        committed = JSON.stringify(dev);
        stage.dev = dev;
        stage.layout();
        stage.view();
        adj.sync();
      }
    });
  function rotate(n: 1 | 3) {
    apply({ ...dev, rot: ((dev.rot + n) % 4) as Develop['rot'] }, true);
  }
  const compare = () => {
    stage.split = stage.split < 0 ? 0.5 : -1;
    cmpB.setAttribute('aria-pressed', String(stage.split >= 0));
    divider.hidden = stage.split < 0;
    divider.style.left = '50%';
    stage.draw();
  };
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
    divider.onpointerup = () => {
      divider.onpointermove = null;
    };
  };
  stage.onView.push(() => {
    zoomB.textContent = Math.round((stage.scale / stage.dpr) * 100 * (stage.pic?.linear && stage.pic.width < 0 ? 2 : 1)) + '%';
    if (!anim.hidden) {
      const o = stage.origin(),
        q = stage.out;
      Object.assign(anim.style, {
        left: o.x / stage.dpr + 'px',
        top: o.y / stage.dpr + 'px',
        width: (q.w * stage.scale) / stage.dpr + 'px',
        height: (q.h * stage.scale) / stage.dpr + 'px',
      });
    }
  });
  const zoomMenu = () =>
    menu(zoomB, [
      { label: 'Fit in window', key: '0', run: () => stage.setFit('fit') },
      { label: 'Fill the window', run: () => stage.setFit('fill') },
      { sep: true, label: '' },
      ...[50, 100, 200, 400].map((z) => ({ label: z + '%', key: z === 100 ? '1:1  Z' : undefined, run: () => stage.zoomTo((z / 100) * stage.dpr) })),
    ]);
  let tapT = 0;
  stage.onTap = (e) => {
    if (picking) {
      const [u, v] = stage.toUv(e);
      if (u >= 0 && v >= 0 && u <= 1 && v <= 1) {
        apply({ ...dev, ...solveWb(...stage.engine.sample(u, v)) }, true);
      }
      picking = false;
      stageEl.classList.remove('picking');
      return;
    }
    const t = performance.now();
    if (t - tapT < 320) {
      stage.toggleZoom(e.clientX, e.clientY);
      tapT = 0;
    } else tapT = t;
  };
  stage.onSwipe = go;
  let wheelAt = 0;
  stage.wheelBrowse = (d) => {
    if (prefs().wheel !== 'browse') return false;
    if (performance.now() - wheelAt > 120) {
      wheelAt = performance.now();
      go(d > 0 ? 1 : -1);
    }
    return true;
  };
  function open(s: 'adjust' | 'info') {
    side = side === s ? null : s;
    panel.hidden = !side;
    adjB.setAttribute('aria-pressed', String(side === 'adjust'));
    infoB.setAttribute('aria-pressed', String(side === 'info'));
    if (side === 'adjust') {
      fill(
        panel,
        resizer(panel, 'right', 240, 460),
        h(
          'div',
          { class: 'side-in' },
          hist.el,
          h(
            'div',
            { class: 'row pad' },
            btn('Reset', () => apply(defaults(), true), { icon: 'rotate-ccw', cls: 'small' }),
            btn('Open in Image Editor', () => cur() && sendTo('photo', [cur()!]), { icon: 'aperture', cls: 'small' }),
          ),
          adj.el,
        ),
      );
      if (stage.pic) hist.draw(stage.engine, dev);
    }
    if (side === 'info') void drawInfo();
  }
  async function drawInfo() {
    const r = cur();
    if (!r) return;
    const me = seq,
      p = stage.pic;
    meta = p?.meta ?? (await readMeta(r));
    if (me !== seq || side !== 'info') return;
    const o: [string, string | undefined][] = [
      ['Name', r.name],
      ['Size', p ? `${p.width} × ${p.height}, ${((p.width * p.height) / 1e6).toFixed(1)} MP` : undefined],
      ['File', bytes(r.size)],
      ['Taken', meta.date ? new Date(meta.date).toLocaleString() : undefined],
      ['Changed', new Date(r.mtime).toLocaleString()],
      ['Camera', meta.camera],
      ['Lens', meta.lens],
      ['Aperture', meta.aperture],
      ['Shutter', meta.shutter],
      ['ISO', meta.iso ? String(meta.iso) : undefined],
      ['Focal length', meta.focal],
      ['Location', meta.gps?.map((x) => x.toFixed(5)).join(', ')],
      ...(meta.extra ?? []),
      ['Folder', r.path?.replace(/[\\/][^\\/]*$/, '')],
    ];
    const col = palette();
    fill(
      panel,
      resizer(panel, 'right', 240, 460),
      h(
        'div',
        { class: 'side-in pad' },
        h(
          'dl',
          { class: 'info' },
          o.filter((x) => x[1]).map(([a, b]) => [h('dt', null, a), h('dd', null, b!)]),
        ),
        col.length
          ? h(
              'div',
              { class: 'swatches' },
              col.map((c) =>
                h('button', {
                  type: 'button',
                  style: { background: c },
                  'data-tip': `Copy ${c}`,
                  'aria-label': `Copy colour ${c}`,
                  onclick: () => {
                    void navigator.clipboard.writeText(c);
                    toast(`Copied ${c}.`);
                  },
                }),
              ),
            )
          : null,
      ),
    );
  }
  function palette(): string[] {
    if (!stage.pic) return [];
    const c = document.createElement('canvas');
    c.width = c.height = 40;
    const x = c.getContext('2d', { willReadFrequently: true })!;
    x.drawImage(stage.canvas, 0, 0, 40, 40);
    const d = x.getImageData(0, 0, 40, 40).data,
      m = new Map<number, [number, number, number, number]>();
    for (let k = 0; k < d.length; k += 4) {
      if (d[k + 3] < 200) continue;
      const q = ((d[k] >> 5) << 6) | ((d[k + 1] >> 5) << 3) | (d[k + 2] >> 5),
        a = m.get(q) ?? [0, 0, 0, 0];
      a[0] += d[k];
      a[1] += d[k + 1];
      a[2] += d[k + 2];
      a[3]++;
      m.set(q, a);
    }
    return [...m.values()]
      .sort((a, b) => b[3] - a[3])
      .slice(0, 7)
      .map(
        (a) =>
          '#' +
          a
            .slice(0, 3)
            .map((v) =>
              Math.round(v / a[3])
                .toString(16)
                .padStart(2, '0'),
            )
            .join(''),
      );
  }
  const show = () => {
    const t = grid && sel.size > 1 ? targets() : list;
    void slideshowDialog(
      t,
      Math.max(
        0,
        t.findIndex((r) => r.id === cur()?.id),
      ),
      ctx.root,
    );
  };
  const dropFrom = (ids: Set<string>) => {
    const next = list.slice(i + 1).find((r) => !ids.has(r.id)) ?? [...list.slice(0, i)].reverse().find((r) => !ids.has(r.id));
    all = all.filter((r) => !ids.has(r.id));
    sel.clear();
    arrange(next?.id);
    if (list.length) {
      if (!grid) void showAt(i);
    } else {
      main.hidden = true;
      empty.hidden = false;
      ctx.setTitle('');
    }
  };
  async function trash() {
    const t = targets().filter((r) => r.path);
    if (!t.length) return;
    if (
      !(await ask(
        'Move to the bin?',
        t.length === 1
          ? `${t[0].name} goes to the bin. You can restore it from there.`
          : `${t.length} pictures go to the bin. You can restore them from there.`,
        'Move to bin',
        true,
      ))
    )
      return;
    try {
      for (const r of t) await desktop!.call('trash', r.path);
      dropFrom(new Set(t.map((r) => r.id)));
    } catch (e) {
      fail('Could not move it to the bin.')(e);
    }
  }
  async function transfer(mv: boolean) {
    const t = targets();
    const d = await pickFolder(mv ? 'Move to' : 'Copy to');
    if (!d) return;
    try {
      for (const r of t) await desktop!.call('copy-to', r.path, d.path, mv);
      toast(`${mv ? 'Moved' : 'Copied'} ${t.length === 1 ? t[0].name : t.length + ' pictures'} to ${d.name}.`, { kind: 'ok' });
      if (mv) dropFrom(new Set(t.map((r) => r.id)));
    } catch (e) {
      fail('Could not finish.')(e);
    }
  }
  async function rename() {
    const r = cur();
    if (!r?.path) return;
    const n = await prompt('Rename', r.name, 'Rename');
    if (!n || n === r.name) return;
    try {
      const d = await desktop!.call('rename', r.path, n);
      const nr: FileRef = { ...r, id: d.path, path: d.path, name: d.name };
      setMark(nr, markOf(r));
      const e = devOf(r);
      if (e) setDev(nr, e);
      all = all.map((x) => (x.id === r.id ? nr : x));
      arrange(nr.id);
      ctx.setTitle(n);
    } catch (e) {
      fail('Could not rename it.')(e);
    }
  }
  async function copyPicture() {
    try {
      const c = stage.engine.exportCanvas(dev);
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': c.convertToBlob({ type: 'image/png' }) })]);
      toast('Copied the picture.', { kind: 'ok' });
    } catch (e) {
      fail('Could not copy.')(e);
    }
  }
  function fileMenu(e: MouseEvent) {
    const t = targets();
    if (!t.length) return;
    menu({ x: e.clientX, y: e.clientY }, [
      { label: 'Open in Image Editor', icon: 'app:image-editor', run: () => sendTo('photo', t) },
      { label: 'Send to another app', icon: 'share-2', run: () => sendMenu({ x: e.clientX, y: e.clientY }, t, 'image-viewer') },
      { label: 'Add to Shelf', icon: 'layers-plus', key: 'S', run: () => shelf.add(t) },
      { sep: true, label: '' },
      { label: 'Copy picture', icon: 'copy', key: `${modKey}+C`, run: copyPicture },
      { label: 'Copy adjustments', icon: 'clipboard-copy', run: () => copyLook(merge(devOf(t[0]))) },
      { label: 'Paste adjustments', icon: 'clipboard-paste', disabled: !pasteLook(), run: () => paste(t) },
      { sep: true, label: '' },
      { label: 'Export', icon: 'download', run: () => exportImages(t) },
      ...(desktop && t[0].path
        ? [
            { label: 'Rename', icon: 'pencil', key: 'F2', run: rename },
            { label: 'Copy to folder', icon: 'folder-input', run: () => transfer(false) },
            { label: 'Move to folder', icon: 'folder-output', run: () => transfer(true) },
            { label: 'Show in folder', icon: 'folder-open', run: () => desktop!.call('reveal', t[0].path) },
            { sep: true, label: '' },
            { label: 'Move to bin', icon: 'trash-2', key: 'Delete', danger: true, run: trash },
          ]
        : []),
    ]);
  }
  const paste = (t: FileRef[]) => {
    const l = pasteLook();
    if (!l) return;
    t.forEach((r) => setDev(r, applyLook(merge(devOf(r)), l)));
    if (t.includes(cur()!)) apply(applyLook(dev, l), true);
    toast(t.length > 1 ? `Pasted adjustments onto ${t.length} pictures.` : 'Pasted adjustments.', { kind: 'ok' });
  };
  stageEl.oncontextmenu = (e) => {
    e.preventDefault();
    if (cur()) fileMenu(e);
  };
  async function openRefs(refs: FileRef[]) {
    const pics = refs.filter((r) => ['image', 'raw', 'vector'].includes(r.kind));
    if (!pics.length) {
      toast('Image Viewer opens pictures. Try Video Viewer for this file.', { kind: 'bad' });
      return;
    }
    setGrid(false);
    all = pics;
    if (pics.length === 1) {
      list = pics;
      i = 0;
      void showAt(0);
      all = await siblings(pics[0], ['image', 'raw', 'vector']);
    }
    await libraryReady;
    arrange(pics[0].id);
    if (pics.length > 1) void showAt(i);
  }
  const pick = async () => {
    const r = await pickFiles({ filters: [FILTERS.pictures, FILTERS.all] });
    if (r.length) void openRefs(r);
  };
  const pickDir = async () => {
    const d = await pickFolder('Open a folder of pictures');
    if (!d) return;
    const l = (await listFolder(d.path)).filter((r) => ['image', 'raw', 'vector'].includes(r.kind));
    if (!l.length) {
      toast(`${d.name} has no pictures in it.`, { kind: 'bad' });
      return;
    }
    all = l;
    arrange();
    await showAt(0);
    setGrid(true);
  };
  const cmds: Command[] = [
    { id: 'pick', label: 'Open pictures', run: pick },
    ...(desktop ? [{ id: 'dir', label: 'Open a folder', run: pickDir }] : []),
    { id: 'show', label: 'Slideshow', key: 'F5', run: show },
    { id: 'grid', label: 'Grid', key: 'G', run: () => setGrid(!grid) },
    { id: 'adj', label: 'Adjust', key: 'E', run: () => open('adjust') },
    { id: 'info', label: 'Details', key: 'I', run: () => open('info') },
    { id: 'cmp', label: 'Compare before and after', key: '\\', run: compare },
    { id: 'exp', label: 'Export', key: `${modKey}+E`, run: () => exportImages(targets()) },
    { id: 'expall', label: 'Export every picture shown', run: () => exportImages(list) },
    { id: 'rl', label: 'Rotate left', key: 'Shift+R', run: () => rotate(3) },
    { id: 'rr', label: 'Rotate right', key: 'R', run: () => rotate(1) },
    { id: 'fh', label: 'Flip left to right', key: 'H', run: () => apply({ ...dev, flipH: !dev.flipH }, true) },
    { id: 'un', label: 'Undo', key: `${modKey}+Z`, run: () => step(undo, redo) },
    { id: 're', label: 'Redo', key: `${modKey}+Shift+Z`, run: () => step(redo, undo) },
    { id: 'copy', label: 'Copy picture', key: `${modKey}+C`, run: copyPicture },
    { id: 'pickf', label: 'Mark as pick', key: 'P', run: () => flag(1) },
    { id: 'rej', label: 'Reject', key: 'X', run: () => flag(-1) },
    { id: 'rate', label: 'Rate the picture', key: '1 to 5', run: () => rate(5) },
  ];
  onSetting('prefs', () => {});
  return {
    open: (r) => void openRefs(r),
    commands: () => cmds,
    setPro: (p) => adj.setPro(p),
    resize: () => stage.layout(),
    destroy: () => {
      off1();
      off2();
      io.disconnect();
      stage.destroy();
    },
    key(e) {
      const m = e.ctrlKey || e.metaKey,
        k = e.key;
      if (m) {
        const l = k.toLowerCase();
        if (l === 'z') {
          e.shiftKey ? step(redo, undo) : step(undo, redo);
          return true;
        }
        if (l === 'y') {
          step(redo, undo);
          return true;
        }
        if (l === 'e') {
          exportImages(targets());
          return true;
        }
        if (l === 'c') {
          void copyPicture();
          return true;
        }
        if (l === 'a' && grid) {
          sel = new Set(list.map((r) => r.id));
          markGrid();
          return true;
        }
        return false;
      }
      if (!list.length) return false;
      if (/^[0-5]$/.test(k) && !(k === '0' && !markOf(cur()!).stars)) {
        rate(Number(k));
        return true;
      }
      if (grid && k.startsWith('Arrow')) {
        const g = gridEl.querySelector('.grid')!,
          cols = getComputedStyle(g).gridTemplateColumns.split(' ').length;
        i = clamp(i + ({ ArrowLeft: -1, ArrowRight: 1, ArrowUp: -cols, ArrowDown: cols } as any)[k], 0, list.length - 1);
        sel = new Set([list[i].id]);
        markGrid();
        gridEl.querySelector('.cur')?.scrollIntoView({ block: 'nearest' });
        drawBar();
        return true;
      }
      if (grid && k === 'Enter') {
        setGrid(false);
        void showAt(i);
        return true;
      }
      switch (k) {
        case 'ArrowRight':
        case 'PageDown':
          go(1);
          return true;
        case 'ArrowLeft':
        case 'PageUp':
          go(-1);
          return true;
        case 'Home':
          void showAt(0);
          return true;
        case 'End':
          void showAt(list.length - 1);
          return true;
        case ' ':
          go(e.shiftKey ? -1 : 1);
          return true;
        case '+':
        case '=':
          stage.zoomTo(stage.scale * 1.4);
          return true;
        case '-':
          stage.zoomTo(stage.scale / 1.4);
          return true;
        case '0':
          stage.setFit('fit');
          return true;
        case 'z':
        case 'Z':
          stage.toggleZoom();
          return true;
        case 'g':
          setGrid(!grid);
          return true;
        case 'e':
          open('adjust');
          return true;
        case 'i':
          open('info');
          return true;
        case 'r':
          rotate(1);
          return true;
        case 'R':
          rotate(3);
          return true;
        case 'h':
          apply({ ...dev, flipH: !dev.flipH }, true);
          return true;
        case 'p':
          flag(1);
          return true;
        case 'x':
          flag(-1);
          return true;
        case 's':
          shelf.add(targets());
          return true;
        case '\\':
          compare();
          return true;
        case 'w':
          picking = true;
          stageEl.classList.add('picking');
          return true;
        case 'F5':
          show();
          return true;
        case 'F2':
          void rename();
          return true;
        case 'Delete':
          void trash();
          return true;
        case 'f':
          void (desktop ? desktop.call('window', 'fullscreen') : document.documentElement.requestFullscreen());
          return true;
        case 'Escape':
          if (picking) {
            picking = false;
            stageEl.classList.remove('picking');
            return true;
          }
          if (grid) {
            setGrid(false);
            return true;
          }
          if (desktop) void desktop.call('window', 'fullscreen', false);
          return true;
      }
      return false;
    },
  };
}
