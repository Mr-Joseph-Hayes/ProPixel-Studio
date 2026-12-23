import type { AppCtx, Command } from '../core/apps';
import { adjustPanel } from '../core/adjust';
import { clone, defaults, Develop, Engine, isNeutral, merge } from '../core/engine';
import { encodeCanvas, extFor, ImageExport, loadPicture } from '../core/images';
import { kv } from '../core/kv';
import { bytesOf, desktop, FileRef, modKey, saveAs, textOf } from '../core/platform';
import { dropZone, sendTo, shelf } from '../core/shelf';
import { btn, clamp, dialog, fail, fill, frame, h, icon, menu, prompt, resizer, section, segmented, select, slider, toast, toggle } from '../core/ui';

type Canvas = OffscreenCanvas;
type Ctx = OffscreenCanvasRenderingContext2D;
interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
interface TextProps {
  text: string;
  font: string;
  size: number;
  color: string;
  weight: number;
  italic: boolean;
  align: 'left' | 'center' | 'right';
  spacing: number;
}
export interface Layer {
  id: string;
  name: string;
  type: 'pixel' | 'adjust' | 'text';
  canvas: Canvas | null;
  x: number;
  y: number;
  sx: number;
  sy: number;
  r: number;
  opacity: number;
  blend: GlobalCompositeOperation;
  on: boolean;
  lock: boolean;
  clip: boolean;
  mask: Canvas | null;
  dev?: Develop;
  text?: TextProps;
  shadow?: { on: boolean; x: number; y: number; blur: number; color: string };
  stroke?: { on: boolean; w: number; color: string };
}
interface Doc {
  name: string;
  w: number;
  h: number;
  layers: Layer[];
  sel: Canvas | null;
}
export const BLENDS: [GlobalCompositeOperation, string, string][] = [
  ['source-over', 'Normal', 'normal'],
  ['darken', 'Darken', 'darken'],
  ['multiply', 'Multiply', 'multiply'],
  ['color-burn', 'Colour burn', 'color burn'],
  ['lighten', 'Lighten', 'lighten'],
  ['screen', 'Screen', 'screen'],
  ['color-dodge', 'Colour dodge', 'color dodge'],
  ['lighter', 'Add', 'linear dodge'],
  ['overlay', 'Overlay', 'overlay'],
  ['soft-light', 'Soft light', 'soft light'],
  ['hard-light', 'Hard light', 'hard light'],
  ['difference', 'Difference', 'difference'],
  ['exclusion', 'Exclusion', 'exclusion'],
  ['hue', 'Hue', 'hue'],
  ['saturation', 'Saturation', 'saturation'],
  ['color', 'Colour', 'color'],
  ['luminosity', 'Luminosity', 'luminosity'],
];
const FONTS = [
  'Barlow',
  'Barlow Semi Condensed',
  'Arial',
  'Helvetica',
  'Georgia',
  'Times New Roman',
  'Verdana',
  'Trebuchet MS',
  'Impact',
  'Courier New',
  'Segoe UI',
  'Calibri',
  'Cambria',
  'Palatino Linotype',
  'Comic Sans MS',
];
type Tool =
  | 'move'
  | 'rect'
  | 'ellipse'
  | 'lasso'
  | 'wand'
  | 'crop'
  | 'brush'
  | 'eraser'
  | 'clone'
  | 'heal'
  | 'dodge'
  | 'burn'
  | 'soften'
  | 'smudge'
  | 'fill'
  | 'gradient'
  | 'text'
  | 'pick'
  | 'shape'
  | 'hand';
const TOOLS: [Tool, string, string, string, boolean][] = [
  ['move', 'Move and resize', 'move', 'V', false],
  ['rect', 'Select a rectangle', 'square-dashed', 'M', false],
  ['ellipse', 'Select an oval', 'circle-dashed', 'Shift+M', true],
  ['lasso', 'Lasso', 'lasso', 'L', false],
  ['wand', 'Select similar colours', 'wand-sparkles', 'W', false],
  ['crop', 'Crop to selection', 'crop', 'C', false],
  ['brush', 'Brush', 'brush', 'B', false],
  ['eraser', 'Eraser', 'eraser', 'E', false],
  ['heal', 'Remove blemishes and objects', 'bandage', 'J', false],
  ['clone', 'Clone. Alt-click sets the source', 'stamp', 'S', true],
  ['dodge', 'Lighten', 'sun', 'O', true],
  ['burn', 'Darken', 'moon', 'Shift+O', true],
  ['soften', 'Soften', 'droplet', 'U', true],
  ['smudge', 'Smudge', 'pointer', 'N', true],
  ['fill', 'Fill an area', 'paint-bucket', 'G', false],
  ['gradient', 'Gradient', 'blend', 'Shift+G', true],
  ['shape', 'Shape', 'shapes', 'R', false],
  ['text', 'Text', 'type', 'T', false],
  ['pick', 'Pick a colour', 'pipette', 'I', false],
  ['hand', 'Move around', 'hand', 'H', false],
];
const mk = (w: number, h2: number) => new OffscreenCanvas(Math.max(1, Math.round(w)), Math.max(1, Math.round(h2))),
  cx = (c: Canvas) => c.getContext('2d', { willReadFrequently: false }) as Ctx;
let nid = 0;
const id = () => 'L' + Date.now().toString(36) + nid++;
const copyC = (c: Canvas) => {
  const n = mk(c.width, c.height);
  cx(n).drawImage(c, 0, 0);
  return n;
};
const base = (o: Partial<Layer>): Layer => ({
  id: id(),
  name: 'Layer',
  type: 'pixel',
  canvas: null,
  x: 0,
  y: 0,
  sx: 1,
  sy: 1,
  r: 0,
  opacity: 1,
  blend: 'source-over',
  on: true,
  lock: false,
  clip: false,
  mask: null,
  ...o,
});

/** Layered picture editor: painting, retouching, selections, text, masks and adjustment layers. */
export class LayerEditor {
  doc: Doc | null = null;
  active = '';
  tool: Tool = 'brush';
  color = '#e3e7e9';
  color2 = '#101214';
  size = 40;
  hard = 60;
  flow = 100;
  tol = 32;
  near = true;
  feather = 0;
  shapeKind: 'rect' | 'ellipse' | 'line' = 'rect';
  paintMask = false;
  view = document.createElement('canvas');
  comp: Canvas = mk(1, 1);
  ov = document.createElement('canvas');
  s = 1;
  px = 0;
  py = 0;
  private fitted = true;
  private hist: { undo: () => void; redo: () => void; what: string }[] = [];
  private hi = 0;
  private engine: Engine | null = null;
  private ro: ResizeObserver;
  private wrap: HTMLElement;
  private opts = h('div', { class: 'row lay-opts' });
  private bar = h('div', { class: 'toolbox' });
  private side: HTMLElement;
  private list = h('div', { class: 'layers', role: 'listbox', 'aria-label': 'Layers' });
  private props = h('div');
  private antsT = 0;
  private antsC: HTMLCanvasElement | null = null;
  private src: { x: number; y: number } | null = null;
  private off: { x: number; y: number } | null = null;
  private space = false;
  private pro: boolean;
  private saveT = 0;
  private dirtyDoc = false;
  private tcache = new Map<string, { k: string; c: Canvas }>();
  constructor(
    private host: HTMLElement,
    private barHost: HTMLElement,
    private ctx: AppCtx,
  ) {
    this.pro = ctx.pro;
    const st = h('div', { class: 'lay-stage' }, this.view, this.ov);
    this.view.className = 'lay-c';
    this.ov.className = 'lay-c lay-ov';
    this.side = h('aside', { class: 'side lay-side' });
    this.side.append(
      resizer(this.side, 'right', 230, 460),
      h(
        'div',
        { class: 'side-in' },
        h('div', { class: 'lay-colors' }),
        section('Layers', [
          this.list,
          h(
            'div',
            { class: 'row lay-add' },
            btn('New layer', () => this.addLayer(), { icon: 'plus', iconOnly: true, key: `${modKey}+Shift+N` }),
            btn('New adjustment layer', () => this.addAdjust(), { icon: 'sliders-horizontal', iconOnly: true }),
            btn('Add a mask', () => this.addMask(), { icon: 'square-dashed-mouse-pointer', iconOnly: true }),
            btn('Duplicate layer', () => this.duplicate(), { icon: 'copy', iconOnly: true, key: `${modKey}+J` }),
            h('span', { class: 'grow' }),
            btn('Delete layer', () => this.remove(), { icon: 'trash-2', iconOnly: true, key: 'Delete' }),
          ),
        ]),
        this.props,
      ),
    );
    this.wrap = h('div', { class: 'lay' }, this.bar, h('div', { class: 'lay-mid' }, this.opts, st), this.side);
    host.append(this.wrap);
    barHost.replaceChildren(
      btn('Undo', () => this.undo(), { icon: 'undo-2', iconOnly: true, key: `${modKey}+Z` }),
      btn('Redo', () => this.redo(), { icon: 'redo-2', iconOnly: true }),
      h('span', { class: 'grow' }),
      btn('Picture', (e) => this.docMenu(e.currentTarget as HTMLElement), { icon: 'image' }),
      btn('Select', (e) => this.selMenu(e.currentTarget as HTMLElement), { icon: 'square-dashed' }),
      btn('Save', () => this.saveMenu(), { icon: 'save' }),
    );
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(st);
    this.events(st);
    this.drawTools();
    dropZone(st, (r) =>
      r.filter((x) => ['image', 'raw', 'vector'].includes(x.kind)).forEach((x) => void this.place(x).catch(fail('Could not place it.'))),
    );
    this.antsT = window.setInterval(() => this.doc?.sel && host.offsetParent && this.drawOv(), 140);
  }
  destroy() {
    clearInterval(this.antsT);
    this.ro.disconnect();
    this.engine?.dispose();
    this.wrap.remove();
  }
  setPro(p: boolean) {
    this.pro = p;
    this.drawTools();
    this.drawProps();
  }
  get layer() {
    return this.doc?.layers.find((l) => l.id === this.active) ?? null;
  }

  // ---------- Documents ----------
  private start(d: Doc) {
    this.doc = d;
    this.active = d.layers[d.layers.length - 1]?.id ?? '';
    this.hist = [];
    this.hi = 0;
    this.comp = mk(d.w, d.h);
    this.fitted = true;
    this.paintMask = false;
    this.tcache.clear();
    this.compose();
    this.resize();
    this.drawLayers();
    this.drawProps();
    this.ctx.setTitle(d.name);
  }
  fromCanvas(c: Canvas, name: string) {
    this.start({ name, w: c.width, h: c.height, sel: null, layers: [base({ name: 'Background', canvas: c })] });
  }
  newDialog(): Promise<boolean> {
    return new Promise((res) => {
      let w = 1920,
        H = 1080,
        bg = 'white',
        ok = false;
      const wi = h('input', { class: 'text num', type: 'number', min: '1', max: '16000', value: '1920', 'aria-label': 'Width' }),
        hi = h('input', { class: 'text num', type: 'number', min: '1', max: '16000', value: '1080', 'aria-label': 'Height' });
      const f = (l: string, c: Node) => h('div', { class: 'field' }, h('span', null, l), c);
      dialog(
        'New picture',
        [
          h(
            'div',
            { class: 'form' },
            h(
              'div',
              { class: 'looks' },
              (
                [
                  ['Full HD', 1920, 1080],
                  ['4K', 3840, 2160],
                  ['Square post', 1080, 1080],
                  ['Story', 1080, 1920],
                  ['Photo 4×6 in', 1800, 1200],
                  ['Photo 8×10 in', 3000, 2400],
                  ['A4 300 dpi', 2480, 3508],
                ] as [string, number, number][]
              ).map(([n, a, b]) =>
                h(
                  'button',
                  {
                    type: 'button',
                    class: 'look',
                    onclick: () => {
                      wi.value = String(a);
                      hi.value = String(b);
                    },
                  },
                  n,
                ),
              ),
            ),
            f('Width in pixels', wi),
            f('Height in pixels', hi),
            f(
              'Background',
              segmented(
                [
                  { id: 'white', label: 'White' },
                  { id: 'black', label: 'Black' },
                  { id: 'none', label: 'See-through' },
                ],
                () => bg,
                (v) => (bg = v),
              ),
            ),
          ),
        ],
        {
          actions: (c) => [
            btn('Cancel', c),
            btn(
              'Create',
              () => {
                w = clamp(+wi.value || 1, 1, 16000);
                H = clamp(+hi.value || 1, 1, 16000);
                ok = true;
                c();
              },
              { kind: 'solid' },
            ),
          ],
          onClose: () => {
            if (ok) {
              const cv = mk(w, H);
              if (bg !== 'none') {
                cx(cv).fillStyle = bg;
                cx(cv).fillRect(0, 0, w, H);
              }
              this.fromCanvas(cv, 'Untitled');
              this.addLayer();
              this.hist = [];
              this.hi = 0;
            }
            res(ok);
          },
        },
      );
    });
  }
  async place(r: FileRef) {
    const p = await loadPicture(r),
      c = mk(p.width, p.height);
    if (p.linear) {
      const e = new Engine();
      e.setSource(p.source, p.width, p.height, { linear: true });
      cx(c).drawImage(e.exportCanvas(defaults()), 0, 0);
      e.dispose();
    } else if (p.source instanceof ImageData) cx(c).putImageData(p.source, 0, 0);
    else cx(c).drawImage(p.source as CanvasImageSource, 0, 0);
    const n = r.name.replace(/\.[^.]+$/, '');
    if (!this.doc) {
      this.fromCanvas(c, n);
      return;
    }
    const d = this.doc,
      k = Math.min(1, (d.w * 0.9) / c.width, (d.h * 0.9) / c.height);
    this.change('Place picture', () => {
      this.insert(base({ name: n, canvas: c, sx: k, sy: k, x: (d.w - c.width * k) / 2, y: (d.h - c.height * k) / 2 }));
    });
    this.setTool('move');
  }
  async openPsd(r: FileRef) {
    const { readPsd } = await import('ag-psd');
    const p = readPsd(await bytesOf(r), { useImageData: false, skipThumbnail: true, logMissingFeatures: false } as never);
    const out: Layer[] = [];
    const walk = (ls: any[], op: number, on: boolean) => {
      for (const l of ls ?? []) {
        const v = on && !l.hidden,
          o = op * (l.opacity ?? 1);
        if (l.children) {
          walk(l.children, o, v);
          continue;
        }
        if (!l.canvas) continue;
        const c = mk(l.canvas.width, l.canvas.height);
        cx(c).drawImage(l.canvas, 0, 0);
        let mask: Canvas | null = null;
        if (l.mask?.canvas) {
          mask = mk(p.width, p.height);
          const x = cx(mask);
          x.fillStyle = l.mask.defaultColor ? '#fff' : '#000';
          x.fillRect(0, 0, p.width, p.height);
          x.drawImage(l.mask.canvas, l.mask.left ?? 0, l.mask.top ?? 0);
          mask = lumaToAlpha(mask);
        }
        out.push(
          base({
            name: l.name || 'Layer',
            canvas: c,
            x: l.left ?? 0,
            y: l.top ?? 0,
            opacity: o,
            on: v,
            clip: !!l.clipping,
            blend: BLENDS.find((b) => b[2] === l.blendMode)?.[0] ?? 'source-over',
            mask,
          }),
        );
      }
    };
    walk(p.children ?? [], 1, true);
    if (!out.length && p.canvas) {
      const c = mk(p.width, p.height);
      cx(c).drawImage(p.canvas, 0, 0);
      out.push(base({ name: 'Background', canvas: c }));
    }
    this.start({ name: r.name.replace(/\.[^.]+$/, ''), w: p.width, h: p.height, sel: null, layers: out });
  }
  async psd(): Promise<Blob> {
    const { writePsd } = await import('ag-psd');
    const d = this.doc!;
    const flat: any[] = [];
    for (const l of d.layers) {
      if (l.type === 'adjust') continue;
      const c = mk(d.w, d.h);
      this.paintLayer(cx(c), l, true);
      const b = bounds(c);
      const t = mk(b.w, b.h);
      cx(t).drawImage(c, -b.x, -b.y);
      flat.push({
        name: l.name,
        canvas: el(t),
        left: b.x,
        top: b.y,
        opacity: l.opacity,
        hidden: !l.on,
        clipping: l.clip,
        blendMode: BLENDS.find((x) => x[0] === l.blend)![2],
        ...(l.mask ? { mask: { canvas: el(alphaToLuma(l.mask)), left: 0, top: 0, defaultColor: 0 } } : {}),
      });
    }
    if (d.layers.some((l) => l.type === 'adjust'))
      flat.push({ name: 'ProPixel result', canvas: el(this.comp), left: 0, top: 0, opacity: 1, blendMode: 'normal' });
    return new Blob([writePsd({ width: d.w, height: d.h, canvas: el(this.comp), children: flat })], { type: 'image/vnd.adobe.photoshop' });
  }
  async project(): Promise<Blob> {
    const d = this.doc!,
      enc = async (c: Canvas | null) => (c ? b64(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer()) : null);
    return new Blob(
      [
        JSON.stringify({
          propixel: 'photo',
          v: 1,
          name: d.name,
          w: d.w,
          h: d.h,
          layers: await Promise.all(d.layers.map(async (l) => ({ ...l, canvas: await enc(l.canvas), mask: await enc(l.mask) }))),
        }),
      ],
      { type: 'application/json' },
    );
  }
  async openProject(r: FileRef) {
    const j = JSON.parse(await textOf(r));
    if (j.propixel !== 'photo') throw new Error('This is not an Image Editor project.');
    const dec = async (s: string | null) => {
      if (!s) return null;
      const b = await createImageBitmap(await (await fetch('data:image/png;base64,' + s)).blob(), { premultiplyAlpha: 'premultiply' });
      const c = mk(b.width, b.height);
      cx(c).drawImage(b, 0, 0);
      return c;
    };
    this.start({
      name: j.name,
      w: j.w,
      h: j.h,
      sel: null,
      layers: await Promise.all(
        j.layers.map(async (l: any) => ({ ...l, canvas: await dec(l.canvas), mask: await dec(l.mask), ...(l.dev ? { dev: merge(l.dev) } : {}) })),
      ),
    });
  }
  private saveMenu() {
    const d = this.doc;
    if (!d) return;
    const out = async (o: ImageExport) => {
      const f = await saveAs(d.name + '.' + extFor(o.type), await encodeCanvas(this.comp, o));
      if (f) {
        shelf.add([f], true);
        toast(`Saved ${f.name}. It is also on the Shelf.`, {
          kind: 'ok',
          action: desktop && f.path ? { label: 'Show in folder', run: () => desktop!.call('reveal', f.path) } : undefined,
        });
      }
    };
    const go = (p: Promise<unknown>) => void p.then(() => (this.dirtyDoc = false)).catch(fail('Could not save.'));
    menu(this.barHost.lastElementChild as HTMLElement, [
      {
        label: 'ProPixel project',
        icon: 'save',
        key: `${modKey}+S`,
        run: () =>
          go(
            this.project()
              .then((b) => saveAs(d.name + '.ppphoto', b))
              .then((f) => f && toast(`Saved ${f.name}.`, { kind: 'ok' })),
          ),
      },
      {
        label: 'Photoshop PSD with layers',
        icon: 'layers',
        run: () =>
          go(
            this.psd()
              .then((b) => saveAs(d.name + '.psd', b))
              .then(
                (f) =>
                  f &&
                  toast(`Saved ${f.name}.${d.layers.some((l) => l.type === 'adjust') ? ' Adjustment layers are merged into the top layer.' : ''}`, {
                    kind: 'ok',
                  }),
              ),
          ),
      },
      { sep: true, label: '' },
      { label: 'JPEG', icon: 'image', run: () => go(out({ type: 'jpeg', quality: 95 })) },
      { label: 'PNG, keeps see-through areas', icon: 'image', run: () => go(out({ type: 'png', quality: 100 })) },
      { label: 'WebP', icon: 'image', run: () => go(out({ type: 'webp', quality: 92 })) },
      { label: 'TIFF', icon: 'image', run: () => go(out({ type: 'tiff', quality: 100 })) },
      { sep: true, label: '' },
      { label: 'Send to Video Editor', icon: 'clapperboard', run: () => go(this.toFile().then((f) => f && sendTo('film', [f]))) },
    ]);
  }
  private async toFile(): Promise<FileRef | null> {
    const b = await this.comp.convertToBlob({ type: 'image/png' });
    return saveAs(this.doc!.name + '.png', b);
  }

  // ---------- History ----------
  private snap() {
    const d = this.doc!;
    return { w: d.w, h: d.h, sel: d.sel, layers: d.layers.map((l) => ({ ...l })), active: this.active };
  }
  private restore(s: ReturnType<LayerEditor['snap']>) {
    const d = this.doc!;
    const sz = d.w !== s.w || d.h !== s.h;
    d.w = s.w;
    d.h = s.h;
    d.sel = s.sel;
    d.layers = s.layers.map((l) => ({ ...l }));
    this.active = s.active;
    this.antsC = null;
    if (sz) {
      this.comp = mk(d.w, d.h);
      if (this.fitted) this.fit();
    }
    this.tcache.clear();
    this.compose();
    this.drawLayers();
    this.drawProps();
    this.draw();
  }
  private push(what: string, undo: () => void, redo: () => void) {
    this.hist.length = this.hi;
    this.hist.push({ what, undo, redo });
    if (this.hist.length > 60) this.hist.shift();
    this.hi = this.hist.length;
    this.dirtyDoc = true;
    this.autosave();
  }
  /** Runs an edit to the layer list or a layer's settings as one undo step. */
  change(what: string, f: () => void, live = false) {
    const a = this.pending ?? this.snap();
    f();
    if (live) {
      this.pending = a;
      this.tcache.clear();
      this.compose();
      this.draw();
      return;
    }
    this.pending = null;
    const b = this.snap();
    this.push(
      what,
      () => this.restore(a),
      () => this.restore(b),
    );
    this.restore(b);
  }
  private pending: ReturnType<LayerEditor['snap']> | null = null;
  undo() {
    if (this.hi) this.hist[--this.hi].undo();
  }
  redo() {
    if (this.hi < this.hist.length) this.hist[this.hi++].redo();
  }
  private patch(what: string, c: Canvas, r: Rect, before: ImageData) {
    const after = cx(c).getImageData(r.x, r.y, r.w, r.h);
    const put = (d: ImageData) => {
      cx(c).putImageData(d, r.x, r.y);
      this.tcache.clear();
      this.compose();
      this.drawLayers();
      this.draw();
    };
    this.push(
      what,
      () => put(before),
      () => put(after),
    );
  }

  // ---------- Layers ----------
  private insert(l: Layer) {
    const d = this.doc!,
      i = d.layers.findIndex((x) => x.id === this.active);
    d.layers.splice(i < 0 ? d.layers.length : i + 1, 0, l);
    this.active = l.id;
    this.paintMask = false;
  }
  addLayer() {
    if (!this.doc) return;
    const n = this.doc.layers.filter((l) => l.type === 'pixel').length;
    this.change('New layer', () => this.insert(base({ name: 'Layer ' + n, canvas: mk(this.doc!.w, this.doc!.h) })));
  }
  addAdjust() {
    if (!this.doc) return;
    this.change('Adjustment layer', () =>
      this.insert(base({ name: 'Adjustment', type: 'adjust', dev: defaults(), mask: this.doc!.sel ? copyC(this.doc!.sel) : null })),
    );
  }
  addMask() {
    const l = this.layer;
    if (!l || l.mask) return;
    const d = this.doc!;
    const m = mk(d.w, d.h);
    if (d.sel) cx(m).drawImage(d.sel, 0, 0);
    else {
      cx(m).fillStyle = '#fff';
      cx(m).fillRect(0, 0, d.w, d.h);
    }
    this.change('Add mask', () => {
      this.layer!.mask = m;
    });
    this.paintMask = true;
    this.drawLayers();
    toast('Painting now changes the mask. The eraser hides, the brush shows.');
  }
  duplicate() {
    const l = this.layer;
    if (!l || !this.doc) return;
    const sel = this.doc.sel;
    if (sel && l.canvas) {
      const c = mk(this.doc.w, this.doc.h);
      this.paintLayer(cx(c), l, true);
      cx(c).globalCompositeOperation = 'destination-in';
      cx(c).drawImage(sel, 0, 0);
      this.change('Copy to new layer', () => this.insert(base({ name: l.name + ' copy', canvas: c })));
      return;
    }
    this.change('Duplicate layer', () =>
      this.insert({
        ...l,
        id: id(),
        name: l.name + ' copy',
        canvas: l.canvas && copyC(l.canvas),
        mask: l.mask && copyC(l.mask),
        dev: l.dev && clone(l.dev),
        text: l.text && { ...l.text },
      }),
    );
  }
  remove() {
    const d = this.doc;
    if (!d || !this.layer) return;
    if (d.sel && this.layer.canvas && this.layer.type === 'pixel') {
      this.erase();
      return;
    }
    if (d.layers.length < 2) {
      toast('A picture needs at least one layer.');
      return;
    }
    this.change('Delete layer', () => {
      const i = d.layers.findIndex((l) => l.id === this.active);
      d.layers.splice(i, 1);
      this.active = d.layers[Math.max(0, i - 1)].id;
      this.paintMask = false;
    });
  }
  private erase() {
    const t = this.paintTarget();
    if (!t) return;
    const d = this.doc!,
      r = { x: 0, y: 0, w: t.width, h: t.height },
      b = cx(t).getImageData(0, 0, r.w, r.h);
    const x = cx(t);
    x.save();
    x.globalCompositeOperation = 'destination-out';
    x.drawImage(d.sel!, 0, 0);
    x.restore();
    this.patch('Clear', t, r, b);
    this.compose();
    this.draw();
    this.drawLayers();
  }
  mergeDown() {
    const d = this.doc,
      i = d?.layers.findIndex((l) => l.id === this.active) ?? -1;
    if (!d || i < 1) return;
    const a = d.layers[i - 1],
      b = d.layers[i];
    if (a.type === 'adjust') {
      toast('Pick a layer that sits on a picture.');
      return;
    }
    const c = mk(d.w, d.h);
    this.composeInto(c, [{ ...a, blend: 'source-over', clip: false }, b]);
    this.change('Merge down', () => {
      d.layers.splice(i - 1, 2, base({ name: a.name, canvas: c, blend: a.blend, clip: a.clip }));
      this.active = d.layers[i - 1].id;
    });
  }
  flatten() {
    const d = this.doc!;
    const c = copyC(this.comp);
    this.change('Flatten', () => {
      d.layers = [base({ name: 'Background', canvas: c })];
      this.active = d.layers[0].id;
    });
  }

  // ---------- Compositing ----------
  private textCanvas(l: Layer) {
    const t = l.text!,
      k = JSON.stringify(t),
      hit = this.tcache.get(l.id);
    if (hit?.k === k) return hit.c;
    const font = `${t.italic ? 'italic ' : ''}${t.weight} ${t.size}px "${t.font}"`,
      m = cx(mk(1, 1));
    m.font = font;
    (m as any).letterSpacing = t.spacing + 'px';
    const ls = t.text.split('\n'),
      w = Math.max(4, ...ls.map((x) => m.measureText(x).width)),
      lh = t.size * 1.2;
    const c = mk(w + t.size * 0.4, lh * ls.length + t.size * 0.3),
      x = cx(c);
    x.font = font;
    (x as any).letterSpacing = t.spacing + 'px';
    x.fillStyle = t.color;
    x.textBaseline = 'alphabetic';
    x.textAlign = t.align;
    const X = t.align === 'left' ? t.size * 0.2 : t.align === 'center' ? c.width / 2 : c.width - t.size * 0.2;
    ls.forEach((s, i) => x.fillText(s, X, t.size * 0.98 + i * lh));
    this.tcache.set(l.id, { k, c });
    l.canvas = c;
    return c;
  }
  private paintLayer(x: Ctx, l: Layer, raw = false) {
    const c = l.type === 'text' ? this.textCanvas(l) : l.canvas;
    if (!c) return;
    x.save();
    x.translate(l.x + (c.width * l.sx) / 2, l.y + (c.height * l.sy) / 2);
    x.rotate(l.r);
    x.scale(l.sx, l.sy);
    x.imageSmoothingQuality = 'high';
    if (!raw && l.shadow?.on) {
      x.shadowColor = l.shadow.color;
      x.shadowBlur = l.shadow.blur;
      x.shadowOffsetX = l.shadow.x;
      x.shadowOffsetY = l.shadow.y;
    }
    if (!raw && l.stroke?.on) {
      const n = Math.max(12, Math.ceil(l.stroke.w * 3)),
        t = mk(c.width + l.stroke.w * 2, c.height + l.stroke.w * 2),
        q = cx(t);
      for (let i = 0; i < n; i++) q.drawImage(c, l.stroke.w * (1 + Math.cos((i / n) * 6.2832)), l.stroke.w * (1 + Math.sin((i / n) * 6.2832)));
      q.globalCompositeOperation = 'source-in';
      q.fillStyle = l.stroke.color;
      q.fillRect(0, 0, t.width, t.height);
      q.globalCompositeOperation = 'source-over';
      q.drawImage(c, l.stroke.w, l.stroke.w);
      x.drawImage(t, -t.width / 2, -t.height / 2);
    } else x.drawImage(c, -c.width / 2, -c.height / 2);
    x.restore();
  }
  private adjusted(c: Canvas, dev: Develop): Canvas {
    this.engine ??= new Engine(new OffscreenCanvas(8, 8));
    this.engine.setSource(c, c.width, c.height);
    return this.engine.exportCanvas(dev) as Canvas;
  }
  private composeInto(out: Canvas, layers: Layer[]) {
    const x = cx(out),
      W = out.width,
      H = out.height;
    x.clearRect(0, 0, W, H);
    for (let i = 0; i < layers.length; i++) {
      const l = layers[i];
      if (l.clip && i > 0) continue;
      const clips: Layer[] = [];
      for (let k = i + 1; k < layers.length && layers[k].clip; k++) clips.push(layers[k]);
      if (!l.on) continue;
      if (l.type === 'adjust') {
        if (isNeutral(l.dev!)) continue;
        const a = this.adjusted(out, l.dev!);
        if (l.mask) {
          const q = cx(a);
          q.globalCompositeOperation = 'destination-in';
          q.drawImage(l.mask, 0, 0);
        }
        x.save();
        x.globalAlpha = l.opacity;
        x.globalCompositeOperation = l.blend === 'source-over' ? 'source-atop' : l.blend;
        x.drawImage(a, 0, 0);
        x.restore();
        continue;
      }
      const simple = !l.mask && !clips.some((c) => c.on);
      if (simple && !l.shadow?.on) {
        x.save();
        x.globalAlpha = l.opacity;
        x.globalCompositeOperation = l.blend;
        this.paintLayer(x, l);
        x.restore();
        continue;
      }
      const t = mk(W, H),
        q = cx(t);
      this.paintLayer(q, l);
      if (l.mask) {
        q.globalCompositeOperation = 'destination-in';
        q.drawImage(l.mask, 0, 0);
      }
      for (const c of clips) {
        if (!c.on) continue;
        q.globalCompositeOperation = c.blend === 'source-over' ? 'source-atop' : c.blend;
        q.globalAlpha = c.opacity;
        const u = mk(W, H);
        if (c.type === 'adjust') cx(u).drawImage(this.adjusted(t, c.dev!), 0, 0);
        else this.paintLayer(cx(u), c);
        if (c.mask) {
          cx(u).globalCompositeOperation = 'destination-in';
          cx(u).drawImage(c.mask, 0, 0);
        }
        cx(u).globalCompositeOperation = 'destination-in';
        cx(u).drawImage(t, 0, 0);
        q.drawImage(u, 0, 0);
        q.globalAlpha = 1;
      }
      x.save();
      x.globalAlpha = l.opacity;
      x.globalCompositeOperation = l.blend;
      x.drawImage(t, 0, 0);
      x.restore();
    }
  }
  compose = () => {
    if (this.doc) this.composeInto(this.comp, this.doc.layers);
  };
  private later = frame(() => {
    this.compose();
    this.draw();
  });

  // ---------- View ----------
  resize() {
    const r = this.view.parentElement!.getBoundingClientRect(),
      k = devicePixelRatio || 1;
    if (!r.width) return;
    for (const c of [this.view, this.ov]) {
      c.width = Math.round(r.width * k);
      c.height = Math.round(r.height * k);
    }
    if (this.fitted) this.fit();
    this.draw();
  }
  fit() {
    const d = this.doc;
    if (!d) return;
    const m = 24 * devicePixelRatio;
    this.s = Math.min((this.view.width - m * 2) / d.w, (this.view.height - m * 2) / d.h, 8);
    this.px = (this.view.width - d.w * this.s) / 2;
    this.py = (this.view.height - d.h * this.s) / 2;
    this.fitted = true;
    this.draw();
  }
  zoom(k: number, X = this.view.width / 2, Y = this.view.height / 2) {
    const n = clamp(this.s * k, 0.02, 64);
    this.px = X - ((X - this.px) * n) / this.s;
    this.py = Y - ((Y - this.py) * n) / this.s;
    this.s = n;
    this.fitted = false;
    this.draw();
  }
  draw = frame(() => {
    const d = this.doc;
    if (!d) return;
    const x = this.view.getContext('2d')!;
    x.setTransform(1, 0, 0, 1, 0, 0);
    x.clearRect(0, 0, this.view.width, this.view.height);
    x.fillStyle = this.check(x);
    x.fillRect(this.px, this.py, d.w * this.s, d.h * this.s);
    x.imageSmoothingEnabled = this.s < 3;
    x.imageSmoothingQuality = 'high';
    x.drawImage(this.comp, this.px, this.py, d.w * this.s, d.h * this.s);
    this.drawOv();
  });
  private chk: CanvasPattern | null = null;
  private check(x: CanvasRenderingContext2D) {
    return (this.chk ??= (() => {
      const c = mk(20, 20),
        q = cx(c);
      q.fillStyle = '#5a5f62';
      q.fillRect(0, 0, 20, 20);
      q.fillStyle = '#73797c';
      q.fillRect(0, 0, 10, 10);
      q.fillRect(10, 10, 10, 10);
      return x.createPattern(c, 'repeat')!;
    })());
  }
  private mouse = { x: 0, y: 0, in: false };
  private drag: Rect | null = null;
  private path: [number, number][] = [];
  private box(l: Layer) {
    const c = l.type === 'text' ? this.textCanvas(l) : l.canvas!;
    const w = c.width * l.sx,
      H = c.height * l.sy,
      X = l.x + w / 2,
      Y = l.y + H / 2;
    return {
      X,
      Y,
      w,
      h: H,
      r: l.r,
      pt: (a: number, b: number) =>
        [X + (a * w * Math.cos(l.r)) / 2 - (b * H * Math.sin(l.r)) / 2, Y + (a * w * Math.sin(l.r)) / 2 + (b * H * Math.cos(l.r)) / 2] as [
          number,
          number,
        ],
    };
  }
  private S = (p: [number, number]): [number, number] => [this.px + p[0] * this.s, this.py + p[1] * this.s];
  drawOv() {
    const d = this.doc;
    if (!d) return;
    const x = this.ov.getContext('2d')!,
      k = devicePixelRatio || 1;
    x.clearRect(0, 0, this.ov.width, this.ov.height);
    const line = (f: () => void, dash = false) => {
      x.lineWidth = 3 * k;
      x.strokeStyle = 'rgba(0,0,0,.55)';
      x.setLineDash([]);
      x.beginPath();
      f();
      x.stroke();
      x.lineWidth = 1.2 * k;
      x.strokeStyle = '#fff';
      if (dash) {
        x.setLineDash([5 * k, 4 * k]);
        x.lineDashOffset = -((performance.now() / 60) % (9 * k));
      }
      x.beginPath();
      f();
      x.stroke();
      x.setLineDash([]);
    };
    if (d.sel) {
      if (!this.antsC) this.antsC = edgeOf(d.sel, this.s, this);
      const a = this.antsC;
      if ((a as any).s !== this.s) this.antsC = edgeOf(d.sel, this.s, this);
      const t = document.createElement('canvas');
      t.width = this.antsC.width;
      t.height = this.antsC.height;
      const q = t.getContext('2d')!;
      q.drawImage(this.antsC, 0, 0);
      q.globalCompositeOperation = 'source-in';
      const n = 8 * k,
        o = (performance.now() / 70) % n,
        p = document.createElement('canvas');
      p.width = p.height = n;
      const z = p.getContext('2d')!;
      z.fillStyle = '#fff';
      z.fillRect(0, 0, n, n);
      z.fillStyle = '#000';
      for (let i = 0; i < n; i++) (z.fillRect((n - i + o) % n, i, n / 2, 1), z.fillRect(((n - i + o) % n) - n, i, n / 2, 1));
      q.fillStyle = q.createPattern(p, 'repeat')!;
      q.fillRect(0, 0, t.width, t.height);
      const f = (d.w * this.s) / t.width;
      x.drawImage(t, this.px, this.py, t.width * f, t.height * f);
    }
    if (this.drag && ['rect', 'ellipse', 'crop', 'shape'].includes(this.tool)) {
      const r = norm(this.drag),
        [a, b] = this.S([r.x, r.y]);
      line(() => {
        if (this.tool === 'ellipse' || (this.tool === 'shape' && this.shapeKind === 'ellipse'))
          x.ellipse(a + (r.w * this.s) / 2, b + (r.h * this.s) / 2, (r.w * this.s) / 2, (r.h * this.s) / 2, 0, 0, 7);
        else if (this.tool === 'shape' && this.shapeKind === 'line') {
          x.moveTo(...this.S([this.drag!.x, this.drag!.y]));
          x.lineTo(...this.S([this.drag!.x + this.drag!.w, this.drag!.y + this.drag!.h]));
        } else x.rect(a, b, r.w * this.s, r.h * this.s);
      }, true);
    }
    if (this.drag && this.tool === 'gradient')
      line(() => {
        x.moveTo(...this.S([this.drag!.x, this.drag!.y]));
        x.lineTo(...this.S([this.drag!.x + this.drag!.w, this.drag!.y + this.drag!.h]));
      });
    if (this.path.length > 1) line(() => this.path.forEach((p, i) => (i ? x.lineTo(...this.S(p)) : x.moveTo(...this.S(p)))), true);
    const l = this.layer;
    if (this.tool === 'move' && l && l.type !== 'adjust' && l.on) {
      const b = this.box(l),
        c = (
          [
            [-1, -1],
            [1, -1],
            [1, 1],
            [-1, 1],
          ] as const
        ).map(([p, q]) => this.S(b.pt(p, q)));
      line(() => {
        c.forEach((p, i) => (i ? x.lineTo(...p) : x.moveTo(...p)));
        x.closePath();
      });
      const top = this.S(b.pt(0, -1)),
        a = l.r - Math.PI / 2,
        rot: [number, number] = [top[0] + Math.cos(a) * 24 * k, top[1] + Math.sin(a) * 24 * k];
      line(() => {
        x.moveTo(...top);
        x.lineTo(...rot);
      });
      x.fillStyle = '#fff';
      for (const p of [
        ...c,
        ...(
          [
            [0, -1],
            [1, 0],
            [0, 1],
            [-1, 0],
          ] as const
        ).map(([p, q]) => this.S(b.pt(p, q))),
        rot,
      ]) {
        x.fillRect(p[0] - 4 * k, p[1] - 4 * k, 8 * k, 8 * k);
        x.strokeStyle = '#000';
        x.lineWidth = 1;
        x.strokeRect(p[0] - 4 * k, p[1] - 4 * k, 8 * k, 8 * k);
      }
    }
    if (this.mouse.in && PAINT.has(this.tool)) {
      const r = Math.max(1.5 * k, (this.size / 2) * this.s);
      line(() => x.arc(this.mouse.x, this.mouse.y, r, 0, 7));
      if (this.tool === 'clone' && this.src) {
        const o = this.off,
          [mx, my] = this.toDoc(this.mouse.x, this.mouse.y),
          s = this.S(o ? [mx + o.x, my + o.y] : [this.src.x, this.src.y]);
        line(() => {
          x.moveTo(s[0] - 7 * k, s[1]);
          x.lineTo(s[0] + 7 * k, s[1]);
          x.moveTo(s[0], s[1] - 7 * k);
          x.lineTo(s[0], s[1] + 7 * k);
        });
      }
    }
  }
  private toDoc(x: number, y: number): [number, number] {
    return [(x - this.px) / this.s, (y - this.py) / this.s];
  }

  // ---------- Pointer ----------
  private events(st: HTMLElement) {
    const at = (e: PointerEvent | WheelEvent): [number, number] => {
      const r = this.ov.getBoundingClientRect(),
        k = devicePixelRatio || 1;
      return [(e.clientX - r.left) * k, (e.clientY - r.top) * k];
    };
    st.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        this.zoom(Math.exp(-clamp(e.deltaY, -120, 120) * 0.0022), ...at(e));
      },
      { passive: false },
    );
    let mode: null | ((x: number, y: number, e: PointerEvent) => void) = null,
      end: null | ((e: PointerEvent) => void) = null;
    const pts = new Map<number, [number, number]>();
    let pinch: { d: number; s: number } | null = null;
    st.addEventListener('pointerdown', (e) => {
      if (!this.doc || e.button === 2) return;
      st.setPointerCapture(e.pointerId);
      const [X, Y] = at(e),
        [x, y] = this.toDoc(X, Y);
      pts.set(e.pointerId, [X, Y]);
      if (pts.size === 2) {
        const [a, b] = [...pts.values()];
        end?.(e);
        mode = end = null;
        pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), s: this.s };
        return;
      }
      if (e.button === 1 || this.space || this.tool === 'hand') {
        const p0 = [this.px, this.py];
        mode = (_x, _y, m) => {
          const [q, w] = at(m);
          this.px = p0[0] + q - X;
          this.py = p0[1] + w - Y;
          this.fitted = false;
          this.draw();
        };
        return;
      }
      const r = this.begin(x, y, e);
      if (r) [mode, end] = r;
    });
    st.addEventListener('pointermove', (e) => {
      const [X, Y] = at(e);
      this.mouse = { x: X, y: Y, in: true };
      if (pts.has(e.pointerId)) pts.set(e.pointerId, [X, Y]);
      if (pinch && pts.size === 2) {
        const [a, b] = [...pts.values()],
          d = Math.hypot(a[0] - b[0], a[1] - b[1]);
        this.zoom((pinch.s * d) / pinch.d / this.s, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
        return;
      }
      if (mode) {
        for (const c of (PAINT.has(this.tool) ? e.getCoalescedEvents?.() : null) ?? [e]) {
          const [q, w] = at(c);
          mode(...this.toDoc(q, w), e);
        }
      }
      this.drawOv();
    });
    const up = (e: PointerEvent) => {
      pts.delete(e.pointerId);
      if (pts.size < 2) pinch = null;
      if (mode) {
        end?.(e);
        mode = end = null;
      }
      this.drawOv();
    };
    st.addEventListener('pointerup', up);
    st.addEventListener('pointercancel', up);
    st.addEventListener('pointerleave', () => {
      this.mouse.in = false;
      this.drawOv();
    });
    st.addEventListener('dblclick', (e) => {
      if (this.tool !== 'move') return;
      const [x, y] = this.toDoc(...at(e as unknown as PointerEvent));
      const l = this.hit(x, y);
      if (l?.type === 'text') {
        this.active = l.id;
        this.drawLayers();
        this.drawProps();
        this.props.querySelector('textarea')?.focus();
      }
    });
  }
  private hit(x: number, y: number): Layer | null {
    for (const l of [...this.doc!.layers].reverse()) {
      if (!l.on || l.type === 'adjust' || l.lock) continue;
      const c = l.type === 'text' ? this.textCanvas(l) : l.canvas!,
        [a, b] = this.toLayer(l, x, y);
      if (a < 0 || b < 0 || a >= c.width || b >= c.height) continue;
      if (l.type === 'text' || cx(c).getImageData(Math.floor(a), Math.floor(b), 1, 1).data[3] > 10) return l;
    }
    return null;
  }
  private toLayer(l: Layer, x: number, y: number): [number, number] {
    const c = l.canvas!,
      dx = x - (l.x + (c.width * l.sx) / 2),
      dy = y - (l.y + (c.height * l.sy) / 2),
      co = Math.cos(l.r),
      si = Math.sin(l.r);
    return [(dx * co + dy * si) / l.sx + c.width / 2, (-dx * si + dy * co) / l.sy + c.height / 2];
  }
  /** The canvas that painting changes, in picture coordinates. */
  private paintTarget(): Canvas | null {
    const l = this.layer,
      d = this.doc!;
    if (!l) return null;
    if (l.lock) {
      toast(`${l.name} is locked.`);
      return null;
    }
    if (this.paintMask && l.mask) return l.mask;
    if (l.type === 'adjust') {
      if (!l.mask) {
        toast('Add a mask to paint on an adjustment layer.');
        return null;
      }
      this.paintMask = true;
      this.drawLayers();
      return l.mask;
    }
    if (l.type === 'text') {
      toast('Turn the text into a picture layer first, from the Picture menu.');
      return null;
    }
    if (!l.on) {
      toast(`${l.name} is hidden.`);
      return null;
    }
    const c = l.canvas!;
    if (l.x || l.y || l.sx !== 1 || l.sy !== 1 || l.r || c.width !== d.w || c.height !== d.h) {
      const n = mk(d.w, d.h);
      this.paintLayer(cx(n), l, true);
      this.change('Prepare layer', () => Object.assign(this.layer!, { canvas: n, x: 0, y: 0, sx: 1, sy: 1, r: 0 }));
      return this.layer!.canvas;
    }
    return c;
  }
  private begin(x: number, y: number, e: PointerEvent): [(x: number, y: number, e: PointerEvent) => void, (e: PointerEvent) => void] | null {
    const d = this.doc!,
      T = this.tool;
    if (T === 'pick' || (e.altKey && ['brush', 'fill', 'gradient', 'shape'].includes(T))) {
      const pick = (a: number, b: number) => {
        if (a < 0 || b < 0 || a >= d.w || b >= d.h) return;
        const c = cx(this.comp).getImageData(Math.floor(a), Math.floor(b), 1, 1).data;
        this.color = '#' + [c[0], c[1], c[2]].map((v) => v.toString(16).padStart(2, '0')).join('');
        this.drawColors();
      };
      pick(x, y);
      return [pick, () => {}];
    }
    if (T === 'move') return this.moveBegin(x, y, e);
    if (['rect', 'ellipse', 'crop', 'shape', 'gradient'].includes(T)) {
      this.drag = { x, y, w: 0, h: 0 };
      return [
        (a, b, m) => {
          let w = a - x,
            H = b - y;
          if (m.shiftKey && T !== 'gradient') {
            const q = Math.max(Math.abs(w), Math.abs(H));
            w = Math.sign(w) * q;
            H = Math.sign(H) * q;
          }
          this.drag = { x, y, w, h: H };
        },
        (m) => {
          const r = this.drag!;
          this.drag = null;
          const n = norm(r);
          if (T === 'gradient') {
            if (Math.hypot(r.w, r.h) > 2) this.gradient(r);
            return;
          }
          if (n.w < 2 || n.h < 2) {
            if (T === 'rect' || T === 'ellipse') this.select(null, 'new');
            return;
          }
          if (T === 'crop') {
            this.cropTo(n);
            return;
          }
          if (T === 'shape') {
            this.shape(r, n);
            return;
          }
          const c = mk(d.w, d.h),
            q = cx(c);
          q.fillStyle = '#fff';
          if (T === 'rect') q.fillRect(Math.round(n.x), Math.round(n.y), Math.round(n.w), Math.round(n.h));
          else {
            q.beginPath();
            q.ellipse(n.x + n.w / 2, n.y + n.h / 2, n.w / 2, n.h / 2, 0, 0, 7);
            q.fill();
          }
          this.select(c, op(m));
        },
      ];
    }
    if (T === 'lasso') {
      this.path = [[x, y]];
      return [
        (a, b) => {
          this.path.push([a, b]);
        },
        (m) => {
          const p = this.path;
          this.path = [];
          if (p.length < 4) {
            this.select(null, 'new');
            return;
          }
          const c = mk(d.w, d.h),
            q = cx(c);
          q.fillStyle = '#fff';
          q.beginPath();
          p.forEach((v, i) => (i ? q.lineTo(...v) : q.moveTo(...v)));
          q.fill();
          this.select(c, op(m));
        },
      ];
    }
    if (T === 'wand') {
      this.select(this.flood(x, y), op(e));
      return null;
    }
    if (T === 'fill') {
      this.bucket(x, y);
      return null;
    }
    if (T === 'text') {
      this.addText(x, y);
      return null;
    }
    if (T === 'clone' && e.altKey) {
      this.src = { x, y };
      this.off = null;
      return null;
    }
    if (T === 'clone' && !this.src) {
      toast('Alt-click a spot to copy from first.');
      return null;
    }
    return this.paintBegin(x, y, e);
  }
  private moveBegin(x: number, y: number, e: PointerEvent): [(x: number, y: number, e: PointerEvent) => void, () => void] | null {
    let l = this.layer;
    const g = (9 * devicePixelRatio) / this.s;
    if (l && l.type !== 'adjust' && !l.lock) {
      const b = this.box(l),
        near = (p: [number, number]) => Math.hypot(p[0] - x, p[1] - y) < g,
        top = b.pt(0, -1),
        a = l.r - Math.PI / 2,
        rot: [number, number] = [top[0] + (Math.cos(a) * 24 * devicePixelRatio) / this.s, top[1] + (Math.sin(a) * 24 * devicePixelRatio) / this.s];
      const o = { ...l },
        c = l.canvas!;
      if (near(rot))
        return [
          (p, q, m) =>
            this.change(
              'Rotate',
              () => {
                let r = Math.atan2(q - b.Y, p - b.X) + Math.PI / 2;
                if (m.shiftKey) r = Math.round(r / (Math.PI / 12)) * (Math.PI / 12);
                this.layer!.r = r;
              },
              true,
            ),
          () => this.pending && this.change('Rotate', () => {}),
        ];
      for (const [u, v] of [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
        [0, -1],
        [1, 0],
        [0, 1],
        [-1, 0],
      ] as const)
        if (near(b.pt(u, v)))
          return [
            (p, q, m) =>
              this.change(
                'Resize',
                () => {
                  const f = b.pt(-u, -v),
                    co = Math.cos(o.r),
                    si = Math.sin(o.r),
                    dx = p - f[0],
                    dy = q - f[1];
                  let w = u ? Math.max(2, (dx * co + dy * si) * u) : b.w,
                    H = v ? Math.max(2, (-dx * si + dy * co) * v) : b.h;
                  if (u && v && !m.shiftKey) {
                    const k = Math.max(w / b.w, H / b.h);
                    w = b.w * k;
                    H = b.h * k;
                  }
                  const X = f[0] + ((u * w) / 2) * co - ((v * H) / 2) * si,
                    Y = f[1] + ((u * w) / 2) * si + ((v * H) / 2) * co;
                  Object.assign(this.layer!, { sx: w / c.width, sy: H / c.height, x: X - w / 2, y: Y - H / 2 });
                },
                true,
              ),
            () => this.pending && this.change('Resize', () => {}),
          ];
    }
    const over = this.hit(x, y);
    if (over && !e.ctrlKey && over.id !== this.active) {
      this.active = over.id;
      this.paintMask = false;
      this.drawLayers();
      this.drawProps();
    }
    l = this.layer;
    if (!l || l.type === 'adjust' || l.lock) return null;
    const o = { x: l.x, y: l.y },
      d = this.doc!,
      b = this.box(l);
    return [
      (p, q, m) =>
        this.change(
          'Move',
          () => {
            let nx = o.x + p - x,
              ny = o.y + q - y;
            if (m.shiftKey) Math.abs(p - x) > Math.abs(q - y) ? (ny = o.y) : (nx = o.x);
            const sn = g * 0.7;
            for (const t of [0, (d.w - b.w) / 2, d.w - b.w]) if (Math.abs(nx - t) < sn) nx = t;
            for (const t of [0, (d.h - b.h) / 2, d.h - b.h]) if (Math.abs(ny - t) < sn) ny = t;
            this.layer!.x = nx;
            this.layer!.y = ny;
          },
          true,
        ),
      () => this.pending && this.change('Move', () => {}),
    ];
  }
  private tip(r: number, col: string): Canvas {
    const n = Math.max(2, Math.ceil(r * 2) + 2),
      c = mk(n, n),
      x = cx(c),
      g = x.createRadialGradient(n / 2, n / 2, r * Math.min(0.98, this.hard / 100), n / 2, n / 2, r);
    g.addColorStop(0, col);
    g.addColorStop(0.5, col + '80');
    g.addColorStop(1, col + '00');
    x.fillStyle = g;
    x.beginPath();
    x.arc(n / 2, n / 2, r, 0, 7);
    x.fill();
    return c;
  }
  private paintBegin(x: number, y: number, e: PointerEvent): [(x: number, y: number, e: PointerEvent) => void, () => void] | null {
    const t = this.paintTarget();
    if (!t) return null;
    const d = this.doc!,
      T = this.tool,
      q = cx(t),
      full = q.getImageData(0, 0, d.w, d.h);
    const orig = mk(d.w, d.h);
    cx(orig).putImageData(full, 0, 0);
    const stroke = mk(d.w, d.h),
      sx = cx(stroke);
    let b = { x0: 1e9, y0: 1e9, x1: -1, y1: -1 },
      last: [number, number] | null = null;
    const onMask = t === this.layer?.mask,
      col = onMask ? '#ffffff' : T === 'heal' ? '#ff3b30' : this.color;
    const soften =
      T === 'soften'
        ? (() => {
            const c = mk(d.w, d.h),
              z = cx(c);
            z.filter = `blur(${Math.max(2, this.size / 14)}px)`;
            z.drawImage(orig, 0, 0);
            return c;
          })()
        : null;
    const tone =
      T === 'dodge' || T === 'burn'
        ? (() => {
            const c = copyC(orig),
              z = cx(c);
            z.globalCompositeOperation = T === 'dodge' ? 'color-dodge' : 'color-burn';
            z.fillStyle = T === 'dodge' ? '#4a4a4a' : '#b0b0b0';
            z.fillRect(0, 0, d.w, d.h);
            z.globalCompositeOperation = 'destination-in';
            z.drawImage(orig, 0, 0);
            return c;
          })()
        : null;
    if (T === 'clone' && !this.off) this.off = { x: this.src!.x - x, y: this.src!.y - y };
    const from = T === 'clone' ? copyC(this.comp) : null;
    let smear: Canvas | null = null;
    const pr = (m: PointerEvent) => (m.pointerType === 'pen' ? 0.15 + m.pressure * 0.95 : 1);
    let tipC: Canvas = this.tip(this.size / 2, col),
      tipR = this.size / 2;
    const dab = (a: number, c: number, p: number) => {
      const r = Math.max(0.5, (this.size / 2) * p);
      if (Math.abs(r - tipR) > 0.4) {
        tipR = r;
        tipC = this.tip(r, col);
      }
      b = { x0: Math.min(b.x0, a - r - 2), y0: Math.min(b.y0, c - r - 2), x1: Math.max(b.x1, a + r + 2), y1: Math.max(b.y1, c + r + 2) };
      if (T === 'smudge') {
        const n = Math.ceil(r * 2),
          m = mk(n, n),
          z = cx(m);
        z.drawImage(t, a - r, c - r, n, n, 0, 0, n, n);
        if (smear) {
          z.globalAlpha = 0.62;
          z.drawImage(smear, 0, 0);
          z.globalAlpha = 1;
        }
        smear = copyC(m);
        z.globalCompositeOperation = 'destination-in';
        z.drawImage(this.tip(r, '#ffffff'), 0, 0, n, n);
        q.drawImage(m, a - r, c - r);
        return;
      }
      sx.globalAlpha = T === 'brush' || T === 'eraser' ? clamp(this.flow / 100, 0.02, 1) : 1;
      sx.drawImage(tipC, a - tipC.width / 2, c - tipC.height / 2);
    };
    const show = frame(() => {
      if (!T || done) return;
      apply();
      this.compose();
      this.draw();
    });
    let done = false;
    const apply = () => {
      if (T === 'smudge') return;
      q.save();
      q.globalCompositeOperation = 'copy';
      q.drawImage(orig, 0, 0);
      q.restore();
      let s: Canvas = stroke;
      if (d.sel) {
        s = copyC(stroke);
        cx(s).globalCompositeOperation = 'destination-in';
        cx(s).drawImage(d.sel, 0, 0);
      }
      q.save();
      if (T === 'eraser') {
        q.globalCompositeOperation = 'destination-out';
        q.drawImage(s, 0, 0);
      } else if (T === 'brush' || T === 'heal') {
        q.globalAlpha = T === 'heal' && !done ? 0.55 : 1;
        if (T === 'brush' || !done) q.drawImage(s, 0, 0);
      } else {
        const f = from ?? soften ?? tone!,
          m = copyC(s),
          z = cx(m);
        z.globalCompositeOperation = 'source-in';
        if (T === 'clone') z.drawImage(f, -this.off!.x, -this.off!.y);
        else z.drawImage(f, 0, 0);
        if (T !== 'clone') q.globalAlpha = this.flow / 100;
        q.drawImage(m, 0, 0);
      }
      q.restore();
    };
    const to = (a: number, c: number, m: PointerEvent) => {
      const p = pr(m);
      if (!last) {
        dab(a, c, p);
        last = [a, c];
      } else {
        const D = Math.hypot(a - last[0], c - last[1]),
          st = Math.max(0.7, this.size * p * (T === 'smudge' ? 0.12 : 0.09));
        if (D < st) return;
        const n = Math.floor(D / st),
          l0 = last;
        for (let i = 1; i <= n; i++) dab(l0[0] + ((a - l0[0]) * i * st) / D, l0[1] + ((c - l0[1]) * i * st) / D, p);
        last = [l0[0] + ((a - l0[0]) * n * st) / D, l0[1] + ((c - l0[1]) * n * st) / D];
      }
      show();
    };
    if (e.shiftKey && this.lastPt && T !== 'clone') {
      last = this.lastPt;
    }
    to(x, y, e);
    return [
      to,
      () => {
        this.lastPt = last;
        done = true;
        const r = clip(b, d);
        if (!r) return;
        if (T === 'heal') {
          q.putImageData(full, 0, 0);
          let s: Canvas = stroke;
          if (d.sel) {
            s = copyC(stroke);
            cx(s).globalCompositeOperation = 'destination-in';
            cx(s).drawImage(d.sel, 0, 0);
          }
          heal(t, s, r);
        } else apply();
        const before = q.createImageData(r.w, r.h);
        for (let i = 0; i < r.h; i++)
          before.data.set(full.data.subarray(((r.y + i) * d.w + r.x) * 4, ((r.y + i) * d.w + r.x + r.w) * 4), i * r.w * 4);
        this.patch(TOOLS.find((z) => z[0] === T)![1].split('.')[0], t, r, before);
        this.compose();
        this.draw();
        this.drawLayers();
      },
    ];
  }
  private lastPt: [number, number] | null = null;
  private gradient(r: Rect) {
    const t = this.paintTarget();
    if (!t) return;
    const d = this.doc!,
      q = cx(t),
      b = q.getImageData(0, 0, d.w, d.h),
      g = q.createLinearGradient(r.x, r.y, r.x + r.w, r.y + r.h),
      m = this.paintMask;
    g.addColorStop(0, m ? '#ffffff' : this.color);
    g.addColorStop(1, m ? '#ffffff00' : this.color2);
    const s = mk(d.w, d.h),
      z = cx(s);
    z.fillStyle = g;
    z.fillRect(0, 0, d.w, d.h);
    if (d.sel) {
      z.globalCompositeOperation = 'destination-in';
      z.drawImage(d.sel, 0, 0);
    }
    q.save();
    if (m) q.globalCompositeOperation = 'copy';
    q.drawImage(s, 0, 0);
    q.restore();
    this.patch('Gradient', t, { x: 0, y: 0, w: d.w, h: d.h }, b);
    this.compose();
    this.draw();
    this.drawLayers();
  }
  private shape(r: Rect, n: Rect) {
    const d = this.doc!,
      c = mk(d.w, d.h),
      q = cx(c);
    q.fillStyle = this.color;
    q.strokeStyle = this.color;
    q.lineWidth = Math.max(1, this.size / 6);
    q.lineCap = 'round';
    q.beginPath();
    if (this.shapeKind === 'rect') q.rect(n.x, n.y, n.w, n.h);
    else if (this.shapeKind === 'ellipse') q.ellipse(n.x + n.w / 2, n.y + n.h / 2, n.w / 2, n.h / 2, 0, 0, 7);
    else {
      q.moveTo(r.x, r.y);
      q.lineTo(r.x + r.w, r.y + r.h);
    }
    this.shapeKind === 'line' ? q.stroke() : q.fill();
    const b = bounds(c),
      t = mk(b.w, b.h);
    cx(t).drawImage(c, -b.x, -b.y);
    this.change('Shape', () =>
      this.insert(base({ name: { rect: 'Rectangle', ellipse: 'Oval', line: 'Line' }[this.shapeKind], canvas: t, x: b.x, y: b.y })),
    );
  }
  addText(x: number, y: number) {
    const d = this.doc!,
      size = Math.round(d.h / 14);
    this.change('Text', () =>
      this.insert(
        base({
          name: 'Text',
          type: 'text',
          x,
          y: y - size * 0.6,
          text: { text: 'Your text', font: 'Barlow', size, color: this.color, weight: 600, italic: false, align: 'left', spacing: 0 },
        }),
      ),
    );
    this.setTool('move');
    const t = this.props.querySelector('textarea');
    t?.focus();
    t?.select();
  }
  private flood(x: number, y: number): Canvas {
    const d = this.doc!,
      w = d.w,
      H = d.h,
      px = cx(this.comp).getImageData(0, 0, w, H).data,
      out = cx(mk(w, H)).createImageData(w, H),
      o = new Uint32Array(out.data.buffer),
      P = new Uint32Array(px.buffer);
    x = Math.floor(clamp(x, 0, w - 1));
    y = Math.floor(clamp(y, 0, H - 1));
    const s = (y * w + x) * 4,
      R = px[s],
      G = px[s + 1],
      B = px[s + 2],
      A = px[s + 3],
      t = this.tol * 1.3,
      ok = (i: number) => {
        const k = i * 4;
        return Math.abs(px[k] - R) <= t && Math.abs(px[k + 1] - G) <= t && Math.abs(px[k + 2] - B) <= t && Math.abs(px[k + 3] - A) <= t;
      };
    void P;
    if (!this.near) {
      for (let i = 0; i < o.length; i++) if (ok(i)) o[i] = 0xffffffff;
    } else {
      const st = [y * w + x];
      while (st.length) {
        let i = st.pop()!;
        if (o[i]) continue;
        const row = Math.floor(i / w) * w;
        while (i > row && !o[i - 1] && ok(i - 1)) i--;
        let a = false,
          b = false;
        for (; i < row + w && !o[i] && ok(i); i++) {
          o[i] = 0xffffffff;
          if (i >= w) {
            const u = !o[i - w] && ok(i - w);
            if (u && !a) st.push(i - w);
            a = u;
          }
          if (i < w * (H - 1)) {
            const v = !o[i + w] && ok(i + w);
            if (v && !b) st.push(i + w);
            b = v;
          }
        }
      }
    }
    const c = mk(w, H);
    cx(c).putImageData(out, 0, 0);
    return c;
  }
  private bucket(x: number, y: number) {
    const t = this.paintTarget();
    if (!t) return;
    const d = this.doc!,
      m = this.flood(x, y),
      z = cx(m);
    z.globalCompositeOperation = 'source-in';
    z.fillStyle = this.paintMask ? '#fff' : this.color;
    z.fillRect(0, 0, d.w, d.h);
    if (d.sel) {
      z.globalCompositeOperation = 'destination-in';
      z.drawImage(d.sel, 0, 0);
    }
    const q = cx(t),
      b = q.getImageData(0, 0, d.w, d.h);
    q.drawImage(m, 0, 0);
    this.patch('Fill', t, { x: 0, y: 0, w: d.w, h: d.h }, b);
    this.compose();
    this.draw();
    this.drawLayers();
  }

  // ---------- Selection ----------
  select(c: Canvas | null, how: 'new' | 'add' | 'sub' | 'and') {
    const d = this.doc!;
    if (c && this.feather) {
      const f = mk(d.w, d.h);
      cx(f).filter = `blur(${this.feather / 2}px)`;
      cx(f).drawImage(c, 0, 0);
      c = f;
    }
    if (c && d.sel && how !== 'new') {
      const n = copyC(d.sel);
      cx(n).globalCompositeOperation = how === 'add' ? 'source-over' : how === 'sub' ? 'destination-out' : 'destination-in';
      cx(n).drawImage(c, 0, 0);
      c = n;
    }
    const a = d.sel;
    if (!a && !c) return;
    const set = (v: Canvas | null) => {
      d.sel = v;
      this.antsC = null;
      this.drawOv();
    };
    set(c);
    this.push(
      'Selection',
      () => set(a),
      () => set(c),
    );
  }
  private invertSel() {
    const d = this.doc!,
      c = mk(d.w, d.h),
      q = cx(c);
    q.fillStyle = '#fff';
    q.fillRect(0, 0, d.w, d.h);
    if (d.sel) {
      q.globalCompositeOperation = 'destination-out';
      q.drawImage(d.sel, 0, 0);
    }
    const f = this.feather;
    this.feather = 0;
    this.select(c, 'new');
    this.feather = f;
  }
  private all() {
    const d = this.doc!,
      c = mk(d.w, d.h);
    cx(c).fillStyle = '#fff';
    cx(c).fillRect(0, 0, d.w, d.h);
    this.select(c, 'new');
  }
  private grow(n: number) {
    const d = this.doc!;
    if (!d.sel) return;
    const c = mk(d.w, d.h),
      q = cx(c);
    const s =
      n > 0
        ? d.sel
        : (() => {
            const i = mk(d.w, d.h),
              z = cx(i);
            z.fillStyle = '#fff';
            z.fillRect(0, 0, d.w, d.h);
            z.globalCompositeOperation = 'destination-out';
            z.drawImage(d.sel!, 0, 0);
            return i;
          })();
    for (let i = 0; i < 24; i++) q.drawImage(s, Math.cos(i / 3.82) * Math.abs(n), Math.sin(i / 3.82) * Math.abs(n));
    q.drawImage(s, 0, 0);
    if (n < 0) {
      const o = mk(d.w, d.h),
        z = cx(o);
      z.drawImage(d.sel, 0, 0);
      z.globalCompositeOperation = 'destination-out';
      z.drawImage(c, 0, 0);
      this.select(o, 'new');
    } else this.select(c, 'new');
  }
  private selMenu(at: HTMLElement) {
    const s = !!this.doc?.sel;
    menu(at, [
      { label: 'Select all', key: `${modKey}+A`, run: () => this.all() },
      { label: 'Clear the selection', key: `${modKey}+D`, disabled: !s, run: () => this.select(null, 'new') },
      { label: 'Swap selected and unselected', key: `${modKey}+Shift+I`, disabled: !s, run: () => this.invertSel() },
      { sep: true, label: '' },
      { label: 'Grow by 4 px', disabled: !s, run: () => this.grow(4) },
      { label: 'Shrink by 4 px', disabled: !s, run: () => this.grow(-4) },
      {
        label: 'Soften the edge',
        disabled: !s,
        run: async () => {
          const v = await prompt('Soften the edge by how many pixels?', '12', 'Soften');
          const n = Number(v);
          if (!n) return;
          const f = this.feather;
          this.feather = n;
          const c = copyC(this.doc!.sel!);
          this.select(c, 'new');
          this.feather = f;
        },
      },
      { sep: true, label: '' },
      {
        label: 'Fill with colour',
        disabled: !s,
        run: () => {
          const t = this.paintTarget();
          if (!t) return;
          const d = this.doc!,
            q = cx(t),
            b = q.getImageData(0, 0, d.w, d.h),
            m = copyC(d.sel!);
          cx(m).globalCompositeOperation = 'source-in';
          cx(m).fillStyle = this.color;
          cx(m).fillRect(0, 0, d.w, d.h);
          q.drawImage(m, 0, 0);
          this.patch('Fill', t, { x: 0, y: 0, w: d.w, h: d.h }, b);
          this.compose();
          this.draw();
        },
      },
      {
        label: 'Remove and fill in the background',
        icon: 'bandage',
        disabled: !s,
        run: () => {
          const t = this.paintTarget();
          if (!t) return;
          const d = this.doc!,
            b = clip(toB(bounds(d.sel!)), d);
          if (!b) return;
          const old = cx(t).getImageData(b.x, b.y, b.w, b.h);
          heal(t, d.sel!, b);
          this.patch('Remove object', t, b, old);
          this.compose();
          this.draw();
          this.drawLayers();
        },
      },
      { label: 'Copy to a new layer', key: `${modKey}+J`, disabled: !s, run: () => this.duplicate() },
    ]);
  }
  private docMenu(at: HTMLElement) {
    const l = this.layer;
    menu(at, [
      { label: 'New picture', icon: 'plus', run: () => void this.newDialog() },
      { label: 'Change size', icon: 'scaling', run: () => this.sizeDialog() },
      { label: 'Crop to selection', icon: 'crop', disabled: !this.doc?.sel, run: () => this.cropTo(bounds(this.doc!.sel!)) },
      { label: 'Rotate right', icon: 'rotate-cw', run: () => this.rotate() },
      { sep: true, label: '' },
      { label: 'Merge down', key: `${modKey}+Shift+E`, run: () => this.mergeDown() },
      { label: 'Flatten all layers', run: () => this.flatten() },
      {
        label: 'Clip to the layer below',
        checked: !!l?.clip,
        run: () =>
          this.change('Clip', () => {
            this.layer!.clip = !this.layer!.clip;
          }),
      },
      {
        label: 'Turn into a picture layer',
        disabled: l?.type !== 'text',
        run: () => {
          const d = this.doc!,
            c = mk(d.w, d.h);
          this.paintLayer(cx(c), l!);
          this.change('Rasterize', () =>
            Object.assign(this.layer!, {
              type: 'pixel',
              canvas: c,
              text: undefined,
              x: 0,
              y: 0,
              sx: 1,
              sy: 1,
              r: 0,
              stroke: undefined,
              shadow: undefined,
            }),
          );
        },
      },
      {
        label: 'Flip layer left to right',
        run: () =>
          l?.canvas &&
          this.change('Flip', () => {
            const c = mk(l.canvas!.width, l.canvas!.height),
              q = cx(c);
            q.translate(c.width, 0);
            q.scale(-1, 1);
            q.drawImage(l.canvas!, 0, 0);
            this.layer!.canvas = c;
          }),
      },
    ]);
  }
  private sizeDialog() {
    const d = this.doc!;
    let keep = true;
    const w = h('input', { class: 'text num', type: 'number', value: String(d.w), 'aria-label': 'Width' }),
      H = h('input', { class: 'text num', type: 'number', value: String(d.h), 'aria-label': 'Height' });
    w.oninput = () => {
      if (keep) H.value = String(Math.round((+w.value * d.h) / d.w));
    };
    H.oninput = () => {
      if (keep) w.value = String(Math.round((+H.value * d.w) / d.h));
    };
    let mode = 'scale';
    const f = (l: string, c: Node) => h('div', { class: 'field' }, h('span', null, l), c);
    dialog(
      'Change size',
      [
        h(
          'div',
          { class: 'form' },
          segmented(
            [
              { id: 'scale', label: 'Scale the picture' },
              { id: 'canvas', label: 'Add or trim space around it' },
            ],
            () => mode,
            (v) => {
              mode = v;
              keep = v === 'scale';
            },
          ),
          f('Width in pixels', w),
          f('Height in pixels', H),
        ),
      ],
      {
        actions: (c) => [
          btn('Cancel', c),
          btn(
            'Apply',
            () => {
              const W = clamp(Math.round(+w.value), 1, 16000),
                Q = clamp(Math.round(+H.value), 1, 16000);
              c();
              this.change('Change size', () => {
                const kx = mode === 'scale' ? W / d.w : 1,
                  ky = mode === 'scale' ? Q / d.h : 1,
                  ox = mode === 'scale' ? 0 : (W - d.w) / 2,
                  oy = mode === 'scale' ? 0 : (Q - d.h) / 2;
                for (const l of d.layers) {
                  l.x = l.x * kx + ox;
                  l.y = l.y * ky + oy;
                  l.sx *= kx;
                  l.sy *= ky;
                  if (l.mask) {
                    const m = mk(W, Q);
                    cx(m).drawImage(l.mask, ox, oy, d.w * kx, d.h * ky);
                    l.mask = m;
                  }
                }
                d.w = W;
                d.h = Q;
                d.sel = null;
              });
              this.comp = mk(W, Q);
              this.compose();
              this.fit();
            },
            { kind: 'solid' },
          ),
        ],
      },
    );
  }
  cropTo(r: Rect) {
    const d = this.doc!,
      x = Math.round(clamp(r.x, 0, d.w - 1)),
      y = Math.round(clamp(r.y, 0, d.h - 1)),
      w = Math.round(Math.min(r.w + Math.min(0, r.x), d.w - x)),
      H = Math.round(Math.min(r.h + Math.min(0, r.y), d.h - y));
    if (w < 1 || H < 1) return;
    this.change('Crop', () => {
      for (const l of d.layers) {
        l.x -= x;
        l.y -= y;
        if (l.mask) {
          const m = mk(w, H);
          cx(m).drawImage(l.mask, -x, -y);
          l.mask = m;
        }
      }
      d.w = w;
      d.h = H;
      d.sel = null;
    });
    this.comp = mk(w, H);
    this.compose();
    this.fit();
  }
  private rotate() {
    const d = this.doc!;
    this.change('Rotate', () => {
      for (const l of d.layers) {
        const t = mk(d.w, d.h);
        if (l.canvas) {
          if (l.type === 'text') {
            this.paintLayer(cx(t), l);
            Object.assign(l, { type: 'pixel', text: undefined });
          } else this.paintLayer(cx(t), l, true);
          l.canvas = turn(t);
          Object.assign(l, { x: 0, y: 0, sx: 1, sy: 1, r: 0 });
        }
        if (l.mask) l.mask = turn(l.mask);
      }
      [d.w, d.h] = [d.h, d.w];
      d.sel = null;
    });
    this.comp = mk(d.w, d.h);
    this.compose();
    this.fit();
  }

  // ---------- Panels ----------
  setTool(t: Tool) {
    this.tool = t;
    this.drawTools();
    this.drawOv();
  }
  private drawTools() {
    fill(
      this.bar,
      TOOLS.filter((t) => this.pro || !t[4]).map(([t, l, ic, k]) => {
        const b = btn(l, () => this.setTool(t), { icon: ic, iconOnly: true, key: k });
        b.setAttribute('aria-pressed', String(this.tool === t));
        return b;
      }),
    );
    const T = this.tool,
      o: Node[] = [h('b', null, TOOLS.find((t) => t[0] === T)![1].split('.')[0])];
    const sl = (l: string, v: number, min: number, max: number, f: (n: number) => void, def: number) =>
      h('div', { class: 'opt' }, slider(l, { min, max, value: v, def, onInput: f }));
    if (PAINT.has(T)) {
      o.push(
        sl(
          'Size',
          this.size,
          1,
          600,
          (n) => {
            this.size = n;
          },
          40,
        ),
      );
      if (T !== 'smudge') o.push(sl('Hardness', this.hard, 0, 100, (n) => (this.hard = n), 60));
      if (!['heal', 'clone', 'smudge'].includes(T))
        o.push(sl(T === 'brush' || T === 'eraser' ? 'Flow' : 'Strength', this.flow, 1, 100, (n) => (this.flow = n), 100));
    }
    if (T === 'wand' || T === 'fill')
      o.push(
        sl('Tolerance', this.tol, 0, 128, (n) => (this.tol = n), 32),
        toggle(
          'Only touching areas',
          () => this.near,
          (v) => (this.near = v),
        ),
      );
    if (['rect', 'ellipse', 'lasso', 'wand'].includes(T))
      o.push(
        sl('Soft edge', this.feather, 0, 200, (n) => (this.feather = n), 0),
        h('span', { class: 'dim' }, 'Shift adds, Alt takes away'),
      );
    if (T === 'shape')
      o.push(
        segmented(
          [
            { id: 'rect', label: 'Rectangle' },
            { id: 'ellipse', label: 'Oval' },
            { id: 'line', label: 'Line' },
          ],
          () => this.shapeKind,
          (v) => (this.shapeKind = v as typeof this.shapeKind),
        ),
      );
    if (T === 'heal') o.push(h('span', { class: 'dim' }, 'Paint over what you want gone.'));
    fill(this.opts, o);
    this.drawColors();
  }
  private drawColors() {
    const a = h('input', {
        type: 'color',
        value: this.color,
        'aria-label': 'Main colour',
        oninput: (e: Event) => {
          this.color = (e.target as HTMLInputElement).value;
        },
      }),
      b = h('input', {
        type: 'color',
        value: this.color2,
        'aria-label': 'Second colour',
        oninput: (e: Event) => {
          this.color2 = (e.target as HTMLInputElement).value;
        },
      });
    fill(
      this.side.querySelector('.lay-colors')!,
      a,
      b,
      btn(
        'Swap colours',
        () => {
          [this.color, this.color2] = [this.color2, this.color];
          this.drawColors();
        },
        { icon: 'arrow-left-right', iconOnly: true, key: 'X' },
      ),
      ['#ffffff', '#101214', '#e5483b', '#d9a441', '#5fb27a', '#3f7fd6', '#9a62b8'].map((c) =>
        h('button', {
          type: 'button',
          class: 'sw',
          style: { background: c },
          'aria-label': c,
          onclick: () => {
            this.color = c;
            this.drawColors();
          },
        }),
      ),
    );
  }
  drawLayers() {
    const d = this.doc;
    if (!d) return;
    let dragId = '';
    fill(
      this.list,
      [...d.layers].reverse().map((l) => {
        const t = h('canvas', { width: 44, height: 34 }),
          x = t.getContext('2d')!;
        if (l.type === 'adjust') t.classList.add('adj');
        else {
          const k = Math.min(44 / d.w, 34 / d.h);
          x.translate((44 - d.w * k) / 2, (34 - d.h * k) / 2);
          x.scale(k, k);
          this.paintLayer(x as unknown as Ctx, l, true);
        }
        let mt: HTMLElement | null = null;
        if (l.mask) {
          const m = h('canvas', {
              width: 44,
              height: 34,
              class: 'mt' + (this.paintMask && l.id === this.active ? ' on' : ''),
              'data-tip': 'Click to paint on the mask',
            }),
            z = m.getContext('2d')!;
          z.fillStyle = '#000';
          z.fillRect(0, 0, 44, 34);
          z.drawImage(l.mask, 0, 0, 44, 34);
          m.onclick = (e) => {
            e.stopPropagation();
            this.active = l.id;
            this.paintMask = !this.paintMask;
            this.drawLayers();
            this.drawProps();
          };
          mt = m;
        }
        const row = h(
          'div',
          {
            class: 'layer' + (l.clip ? ' clipd' : '') + (l.on ? '' : ' off'),
            role: 'option',
            tabindex: '0',
            'aria-selected': String(l.id === this.active),
            draggable: true,
            onclick: () => {
              this.active = l.id;
              this.paintMask = false;
              this.drawLayers();
              this.drawProps();
              this.drawOv();
            },
            ondblclick: async () => {
              const n = await prompt('Rename layer', l.name);
              if (n)
                this.change('Rename', () => {
                  this.doc!.layers.find((q) => q.id === l.id)!.name = n;
                });
            },
            ondragstart: (e: DragEvent) => {
              dragId = l.id;
              e.dataTransfer!.setData('text/x-layer', l.id);
            },
            ondragover: (e: DragEvent) => {
              if (dragId) {
                e.preventDefault();
                e.stopPropagation();
                row.classList.add('over');
              }
            },
            ondragleave: () => row.classList.remove('over'),
            ondrop: (e: DragEvent) => {
              if (!dragId) return;
              e.preventDefault();
              e.stopPropagation();
              const from = dragId;
              if (from === l.id) return;
              this.change('Reorder', () => {
                const m = d.layers.splice(
                  d.layers.findIndex((q) => q.id === from),
                  1,
                )[0];
                d.layers.splice(d.layers.findIndex((q) => q.id === l.id) + 1, 0, m);
              });
            },
          },
          btn(
            l.on ? 'Hide layer' : 'Show layer',
            (e) => {
              e.stopPropagation();
              this.change('Visibility', () => {
                const q = this.doc!.layers.find((z) => z.id === l.id)!;
                q.on = !q.on;
              });
            },
            { icon: l.on ? 'eye' : 'eye-off', iconOnly: true },
          ),
          h('div', { class: 'lt' }, t, l.type === 'adjust' ? icon('sliders-horizontal') : l.type === 'text' ? icon('type') : null),
          mt,
          h('span', { class: 'clip-t' }, l.name),
          l.lock ? icon('lock') : null,
        );
        return row;
      }),
    );
  }
  private drawProps() {
    const l = this.layer;
    if (!l) {
      fill(this.props);
      return;
    }
    const P: Node[] = [];
    const live = (w: string, f: (q: Layer) => void) => ({
      onInput: (v: number) => {
        void v;
        this.change(w, () => f(this.layer!), true);
      },
      onCommit: () => this.pending && this.change(w, () => {}),
    });
    const S = (n: string, min: number, max: number, v: number, def: number, f: (q: Layer, v: number) => void, unit = '') => {
      let val = v;
      return slider(n, {
        min,
        max,
        value: v,
        def,
        unit,
        onInput: (x) => {
          val = x;
          this.change(n, () => f(this.layer!, val), true);
        },
        onCommit: () => this.pending && this.change(n, () => {}),
      });
    };
    void live;
    P.push(
      section(
        'Layer',
        [
          S('Opacity', 0, 100, Math.round(l.opacity * 100), 100, (q, v) => (q.opacity = v / 100), '%'),
          h(
            'div',
            { class: 'field' },
            h('span', { class: 'dim' }, 'Blend'),
            select(
              'Blend mode',
              BLENDS.map((b) => ({ id: b[0], label: b[1] })),
              l.blend,
              (v) =>
                this.change('Blend mode', () => {
                  this.layer!.blend = v as GlobalCompositeOperation;
                }),
            ),
          ),
          toggle(
            'Lock',
            () => l.lock,
            (v) =>
              this.change('Lock', () => {
                this.layer!.lock = v;
              }),
          ),
          l.mask
            ? h(
                'div',
                { class: 'row' },
                btn(
                  'Swap mask',
                  () =>
                    this.change('Swap mask', () => {
                      const m = mk(l.mask!.width, l.mask!.height),
                        q = cx(m);
                      q.fillStyle = '#fff';
                      q.fillRect(0, 0, m.width, m.height);
                      q.globalCompositeOperation = 'destination-out';
                      q.drawImage(l.mask!, 0, 0);
                      this.layer!.mask = m;
                    }),
                  { cls: 'small' },
                ),
                btn(
                  'Delete mask',
                  () => {
                    this.paintMask = false;
                    this.change('Delete mask', () => {
                      this.layer!.mask = null;
                    });
                  },
                  { cls: 'small' },
                ),
              )
            : h('span'),
        ],
        { id: 'lay-l' },
      ),
    );
    if (l.type === 'text') {
      const t = l.text!,
        up = (k: Partial<TextProps>, live2 = false) =>
          this.change(
            'Text',
            () => {
              this.layer!.text = { ...this.layer!.text!, ...k };
              if (k.text !== undefined) this.layer!.name = k.text.split('\n')[0].slice(0, 30) || 'Text';
            },
            live2,
          );
      const ta = h('textarea', { class: 'text', rows: 3, 'aria-label': 'Text' }) as HTMLTextAreaElement;
      ta.value = t.text;
      ta.oninput = () => up({ text: ta.value }, true);
      ta.onblur = () => this.pending && this.change('Text', () => {});
      P.push(
        section(
          'Text',
          [
            ta,
            h(
              'div',
              { class: 'field' },
              select(
                'Font',
                [...new Set([t.font, ...FONTS])].map((f) => ({ id: f, label: f })),
                t.font,
                (v) => up({ font: v }),
              ),
              h('input', {
                type: 'color',
                value: t.color,
                'aria-label': 'Text colour',
                oninput: (e: Event) => up({ color: (e.target as HTMLInputElement).value }, true),
                onchange: () => this.pending && this.change('Text', () => {}),
              }),
            ),
            S('Size', 6, 1200, t.size, 80, (q, v) => (q.text = { ...q.text!, size: v })),
            S('Weight', 100, 900, t.weight, 600, (q, v) => (q.text = { ...q.text!, weight: Math.round(v / 100) * 100 })),
            S('Letter spacing', -20, 100, t.spacing, 0, (q, v) => (q.text = { ...q.text!, spacing: v })),
            segmented(
              [
                { id: 'left', label: 'Left', icon: 'text-align-start' },
                { id: 'center', label: 'Centre', icon: 'text-align-center' },
                { id: 'right', label: 'Right', icon: 'text-align-end' },
              ],
              () => t.align,
              (v) => up({ align: v as TextProps['align'] }),
            ),
            toggle(
              'Italic',
              () => t.italic,
              (v) => up({ italic: v }),
            ),
          ],
          { id: 'lay-t' },
        ),
      );
    }
    if (l.type !== 'adjust') {
      const sh = l.shadow ?? { on: false, x: 6, y: 8, blur: 14, color: '#000000' },
        st = l.stroke ?? { on: false, w: 4, color: '#ffffff' };
      P.push(
        section(
          'Shadow and outline',
          [
            toggle(
              'Shadow',
              () => sh.on,
              (v) =>
                this.change('Shadow', () => {
                  this.layer!.shadow = { ...sh, on: v };
                }),
            ),
            sh.on
              ? h(
                  'div',
                  null,
                  S('Distance', 0, 200, sh.y, 8, (q, v) => (q.shadow = { ...q.shadow!, x: v * 0.7, y: v })),
                  S('Blur', 0, 200, sh.blur, 14, (q, v) => (q.shadow = { ...q.shadow!, blur: v })),
                )
              : h('span'),
            toggle(
              'Outline',
              () => st.on,
              (v) =>
                this.change('Outline', () => {
                  this.layer!.stroke = { ...st, on: v };
                }),
            ),
            st.on
              ? h(
                  'div',
                  null,
                  S('Width', 1, 60, st.w, 4, (q, v) => (q.stroke = { ...q.stroke!, w: v })),
                  h('input', {
                    type: 'color',
                    value: st.color,
                    'aria-label': 'Outline colour',
                    onchange: (e: Event) =>
                      this.change('Outline', () => {
                        this.layer!.stroke = { ...this.layer!.stroke!, color: (e.target as HTMLInputElement).value };
                      }),
                  }),
                )
              : h('span'),
          ],
          { id: 'lay-s', open: sh.on || st.on },
        ),
      );
    }
    if (l.type === 'adjust') {
      const pan = adjustPanel({
        get: () => this.layer?.dev ?? defaults(),
        set: (dv, done, what) => {
          this.change(
            what,
            () => {
              if (this.layer?.dev) this.layer.dev = dv;
            },
            !done,
          );
          if (done) pan.sync();
        },
        engine: () => {
          this.engine ??= new Engine(new OffscreenCanvas(8, 8));
          return this.engine;
        },
        parts: ['looks', 'light', 'color', 'detail', 'curve', 'mix', 'grade', 'lut', 'effects'],
      });
      pan.setPro(this.pro);
      if (this.adjFor === l.id && this.adjEl) {
        P.push(this.adjEl);
        this.adjSync?.();
      } else {
        this.adjFor = l.id;
        this.adjEl = pan.el;
        this.adjSync = pan.sync;
        P.push(pan.el);
      }
    } else this.adjFor = '';
    fill(this.props, P);
  }
  private adjFor = '';
  private adjEl: HTMLElement | null = null;
  private adjSync: (() => void) | null = null;

  async copy(cut = false) {
    const d = this.doc!;
    const c = copyC(this.comp);
    if (d.sel) {
      cx(c).globalCompositeOperation = 'destination-in';
      cx(c).drawImage(d.sel, 0, 0);
    }
    const b = bounds(c),
      t = mk(b.w, b.h);
    cx(t).drawImage(c, -b.x, -b.y);
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': await t.convertToBlob() })]);
      if (cut && d.sel) this.erase();
      toast('Copied.');
    } catch (e) {
      fail('Could not copy.')(e);
    }
  }
  async paste() {
    try {
      for (const it of await navigator.clipboard.read()) {
        const t = it.types.find((x) => x.startsWith('image/'));
        if (!t) continue;
        const b = await createImageBitmap(await it.getType(t)),
          c = mk(b.width, b.height),
          d = this.doc!;
        cx(c).drawImage(b, 0, 0);
        this.change('Paste', () => this.insert(base({ name: 'Pasted', canvas: c, x: (d.w - c.width) / 2, y: (d.h - c.height) / 2 })));
        this.setTool('move');
        return;
      }
      toast('There is no picture to paste.');
    } catch (e) {
      fail('Could not paste.')(e);
    }
  }
  commands(): Command[] {
    return [
      { id: 'l-new', label: 'New layer', key: `${modKey}+Shift+N`, run: () => this.addLayer() },
      { id: 'l-adj', label: 'New adjustment layer', run: () => this.addAdjust() },
      { id: 'l-mask', label: 'Add a mask', run: () => this.addMask() },
      { id: 'l-dup', label: 'Duplicate layer', key: `${modKey}+J`, run: () => this.duplicate() },
      { id: 'l-merge', label: 'Merge down', key: `${modKey}+Shift+E`, run: () => this.mergeDown() },
      { id: 'l-flat', label: 'Flatten all layers', run: () => this.flatten() },
      { id: 'l-size', label: 'Change size', run: () => this.sizeDialog() },
      { id: 'l-undo', label: 'Undo', key: `${modKey}+Z`, run: () => this.undo() },
      { id: 'l-save', label: 'Save', key: `${modKey}+S`, run: () => this.saveMenu() },
      { id: 'l-fit', label: 'Fit in window', key: '0', run: () => this.fit() },
      ...TOOLS.map(([t, l, , k]) => ({ id: 't-' + t, label: l.split('.')[0], key: k, run: () => this.setTool(t) })),
    ];
  }
  keyup(e: KeyboardEvent) {
    if (e.key === ' ') {
      this.space = false;
      this.view.parentElement!.classList.remove('hand');
    }
  }
  key(e: KeyboardEvent): boolean {
    const m = e.ctrlKey || e.metaKey,
      k = e.key.toLowerCase();
    if (m) {
      const f = (
        {
          z: () => (e.shiftKey ? this.redo() : this.undo()),
          y: () => this.redo(),
          j: () => this.duplicate(),
          a: () => this.all(),
          d: () => this.select(null, 'new'),
          i: () => e.shiftKey && this.invertSel(),
          s: () => this.saveMenu(),
          c: () => void this.copy(),
          x: () => void this.copy(true),
          v: () => void this.paste(),
          n: () => (e.shiftKey ? this.addLayer() : void this.newDialog()),
          e: () => e.shiftKey && this.mergeDown(),
        } as Record<string, () => void>
      )[k];
      if (f && this.doc) {
        f();
        return true;
      }
      return false;
    }
    if (!this.doc) return false;
    if (k === ' ') {
      this.space = true;
      this.view.parentElement!.classList.add('hand');
      return true;
    }
    if (k === '[' || k === ']') {
      this.size = clamp(Math.round(this.size * (k === ']' ? 1.2 : 1 / 1.2) + (k === ']' ? 1 : 0)), 1, 600);
      this.drawTools();
      this.drawOv();
      return true;
    }
    if (k === '0') {
      this.fit();
      return true;
    }
    if (k === '+' || k === '=') {
      this.zoom(1.4);
      return true;
    }
    if (k === '-') {
      this.zoom(1 / 1.4);
      return true;
    }
    if (k === 'delete' || k === 'backspace') {
      this.remove();
      return true;
    }
    if (k === 'escape') {
      this.select(null, 'new');
      return true;
    }
    if (k === 'x') {
      [this.color, this.color2] = [this.color2, this.color];
      this.drawColors();
      return true;
    }
    if (k.startsWith('arrow') && this.tool === 'move' && this.layer && this.layer.type !== 'adjust') {
      const n = e.shiftKey ? 10 : 1;
      this.change('Nudge', () => {
        this.layer!.x += k === 'arrowleft' ? -n : k === 'arrowright' ? n : 0;
        this.layer!.y += k === 'arrowup' ? -n : k === 'arrowdown' ? n : 0;
      });
      return true;
    }
    const t = TOOLS.find((q) => q[3].toLowerCase() === (e.shiftKey ? 'shift+' : '') + k);
    if (t) {
      this.setTool(t[0]);
      return true;
    }
    return false;
  }
  get steps() {
    return this.hist.slice(0, this.hi).map((x) => x.what);
  }
  /** Keeps a copy on this device a few seconds after the last change, for after a crash. */
  private autosave() {
    clearTimeout(this.saveT);
    this.saveT = window.setTimeout(() => {
      if (this.dirtyDoc && this.doc)
        void this.project()
          .then((b) => kv.keep('auto:photo', b))
          .catch(() => {});
    }, 4000);
  }
}
const PAINT = new Set<Tool>(['brush', 'eraser', 'clone', 'heal', 'dodge', 'burn', 'soften', 'smudge']);
const norm = (r: Rect): Rect => ({ x: Math.min(r.x, r.x + r.w), y: Math.min(r.y, r.y + r.h), w: Math.abs(r.w), h: Math.abs(r.h) });
const op = (e: { shiftKey: boolean; altKey: boolean }) =>
  (e.shiftKey && e.altKey ? 'and' : e.shiftKey ? 'add' : e.altKey ? 'sub' : 'new') as 'new' | 'add' | 'sub' | 'and';
const toB = (r: Rect) => ({ x0: r.x, y0: r.y, x1: r.x + r.w, y1: r.y + r.h });
function clip(b: { x0: number; y0: number; x1: number; y1: number }, d: { w: number; h: number }): Rect | null {
  const x = clamp(Math.floor(b.x0), 0, d.w),
    y = clamp(Math.floor(b.y0), 0, d.h),
    w = clamp(Math.ceil(b.x1), 0, d.w) - x,
    H = clamp(Math.ceil(b.y1), 0, d.h) - y;
  return w > 0 && H > 0 ? { x, y, w, h: H } : null;
}
function bounds(c: Canvas): Rect {
  const a = new Uint32Array(cx(c).getImageData(0, 0, c.width, c.height).data.buffer),
    w = c.width,
    H = c.height;
  let x0 = w,
    y0 = H,
    x1 = -1,
    y1 = -1;
  for (let y = 0; y < H; y++)
    for (let x = 0, i = y * w; x < w; x++, i++)
      if (a[i] >>> 24) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        y1 = y;
      }
  return x1 < 0 ? { x: 0, y: 0, w: 1, h: 1 } : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}
const el = (c: Canvas): HTMLCanvasElement => {
  const n = document.createElement('canvas');
  n.width = c.width;
  n.height = c.height;
  n.getContext('2d')!.drawImage(c, 0, 0);
  return n;
};
const turn = (c: Canvas) => {
  const n = mk(c.height, c.width),
    x = cx(n);
  x.translate(n.width, 0);
  x.rotate(Math.PI / 2);
  x.drawImage(c, 0, 0);
  return n;
};
function lumaToAlpha(c: Canvas): Canvas {
  const x = cx(c),
    d = x.getImageData(0, 0, c.width, c.height);
  for (let i = 0; i < d.data.length; i += 4) {
    d.data[i + 3] = d.data[i];
    d.data[i] = d.data[i + 1] = d.data[i + 2] = 255;
  }
  x.putImageData(d, 0, 0);
  return c;
}
function alphaToLuma(c: Canvas): Canvas {
  const n = mk(c.width, c.height),
    x = cx(n);
  x.fillStyle = '#000';
  x.fillRect(0, 0, c.width, c.height);
  x.drawImage(c, 0, 0);
  return n;
}
function b64(b: ArrayBuffer) {
  const u = new Uint8Array(b);
  let s = '';
  for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768));
  return btoa(s);
}
function edgeOf(sel: Canvas, s: number, _e: unknown): HTMLCanvasElement {
  const k = Math.min(s, 1600 / Math.max(sel.width, sel.height)),
    a = document.createElement('canvas');
  a.width = Math.max(1, Math.round(sel.width * k));
  a.height = Math.max(1, Math.round(sel.height * k));
  const x = a.getContext('2d', { willReadFrequently: true })!;
  x.drawImage(sel, 0, 0, a.width, a.height);
  const d = x.getImageData(0, 0, a.width, a.height),
    w = a.width,
    H = a.height,
    o = x.createImageData(w, H),
    on = (X: number, Y: number) => X >= 0 && Y >= 0 && X < w && Y < H && d.data[(Y * w + X) * 4 + 3] > 127;
  for (let y = 0; y < H; y++)
    for (let z = 0; z < w; z++)
      if (on(z, y) && (!on(z - 1, y) || !on(z + 1, y) || !on(z, y - 1) || !on(z, y + 1))) o.data.set([255, 255, 255, 255], (y * w + z) * 4);
  x.putImageData(o, 0, 0);
  (a as any).s = s;
  return a;
}

/** Fills the painted area with matching texture from nearby, then blends the colours so the seam disappears. */
export function heal(c: Canvas, mask: Canvas, r: Rect) {
  const W = c.width,
    H = c.height,
    pad = Math.max(6, Math.round(Math.max(r.w, r.h) * 0.12)),
    x0 = Math.max(0, r.x - pad),
    y0 = Math.max(0, r.y - pad),
    w = Math.min(W, r.x + r.w + pad) - x0,
    h2 = Math.min(H, r.y + r.h + pad) - y0;
  const X = cx(c),
    md = cx(mask).getImageData(x0, y0, w, h2).data,
    dst = X.getImageData(x0, y0, w, h2),
    D = dst.data;
  const inside = new Uint8Array(w * h2);
  for (let i = 0; i < inside.length; i++) inside[i] = md[i * 4 + 3] > 8 ? 1 : 0;
  const st = Math.max(1, Math.round(Math.sqrt((w * h2) / 5000))),
    ring: number[] = [];
  const wide = Math.max(3, Math.round(pad * 0.7));
  for (let y = 0; y < h2; y += st)
    for (let x = 0; x < w; x += st) {
      if (inside[y * w + x]) continue;
      let n = false;
      for (const [a, b] of [
        [-wide, 0],
        [wide, 0],
        [0, -wide],
        [0, wide],
      ]) {
        const p = x + a,
          q = y + b;
        if (p >= 0 && q >= 0 && p < w && q < h2 && inside[q * w + p]) {
          n = true;
          break;
        }
      }
      if (n) ring.push(y * w + x);
    }
  const src = X.getImageData(0, 0, W, H).data;
  const mAll = cx(mask).getImageData(0, 0, W, H).data;
  let best = { s: Infinity, dx: 0, dy: 0 };
  const R = Math.max(w, h2);
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const test = (dx: number, dy: number) => {
    if (x0 + dx < 0 || y0 + dy < 0 || x0 + dx + w > W || y0 + dy + h2 > H) return;
    for (let i = 0; i < inside.length; i += 13 * st)
      if (inside[i]) {
        const p = ((y0 + dy + ((i / w) | 0)) * W + x0 + dx + (i % w)) * 4;
        if (mAll[p + 3] > 8 || src[p + 3] < 128) return;
      }
    let s = 0;
    const rm = [0, 0, 0],
      im = [0, 0, 0];
    let rn = 0,
      inn = 0;
    for (const i of ring) {
      const p = ((y0 + dy + ((i / w) | 0)) * W + x0 + dx + (i % w)) * 4,
        k = i * 4;
      const a = D[k] - src[p],
        b = D[k + 1] - src[p + 1],
        q = D[k + 2] - src[p + 2];
      s += a * a + b * b + q * q;
      if (s >= best.s) return;
      for (let z = 0; z < 3; z++) rm[z] += src[p + z];
      rn++;
    }
    for (let i = 0; i < inside.length; i += st * 3)
      if (inside[i]) {
        const p = ((y0 + dy + ((i / w) | 0)) * W + x0 + dx + (i % w)) * 4;
        for (let z = 0; z < 3; z++) im[z] += src[p + z];
        inn++;
      }
    if (rn && inn)
      for (let z = 0; z < 3; z++) {
        const e = rm[z] / rn - im[z] / inn;
        s += e * e * rn * 1.5;
      }
    s *= 1 + Math.hypot(dx, dy) / (R * 40);
    if (s < best.s) best = { s, dx, dy };
  };
  for (let i = 0; i < 700; i++) {
    const a = rnd() * 6.2832,
      d = R * (0.5 + rnd() * rnd() * 5);
    test(Math.round(Math.cos(a) * d), Math.round(Math.sin(a) * d));
  }
  for (let q = Math.max(2, Math.round(R / 8)); q >= 1; q = Math.floor(q / 2))
    for (let i = 0; i < 60; i++) test(best.dx + Math.round((rnd() - 0.5) * 4 * q), best.dy + Math.round((rnd() - 0.5) * 4 * q));
  const found = best.s < Infinity;
  // Membrane: spread the colour difference at the edge smoothly across the filled area, on a coarse grid.
  const g = Math.max(1, Math.ceil(Math.max(w, h2) / 96)),
    gw = Math.ceil(w / g) + 1,
    gh = Math.ceil(h2 / g) + 1,
    F = new Float32Array(gw * gh * 3),
    K = new Uint8Array(gw * gh);
  for (let y = 0; y < gh; y++)
    for (let x = 0; x < gw; x++) {
      const px = Math.min(w - 1, x * g),
        py = Math.min(h2 - 1, y * g),
        i = py * w + px,
        o = y * gw + x;
      if (inside[i]) continue;
      K[o] = 1;
      const p = ((y0 + best.dy + py) * W + x0 + best.dx + px) * 4;
      for (let k = 0; k < 3; k++) F[o * 3 + k] = D[i * 4 + k] - (found ? src[p + k] : 0);
    }
  let m = [0, 0, 0],
    n = 0;
  for (let i = 0; i < K.length; i++)
    if (K[i]) {
      n++;
      for (let k = 0; k < 3; k++) m[k] += F[i * 3 + k];
    }
  m = m.map((v) => v / Math.max(1, n));
  for (let i = 0; i < K.length; i++) if (!K[i]) for (let k = 0; k < 3; k++) F[i * 3 + k] = m[k];
  for (let it = 0; it < 500; it++)
    for (let y = 0; y < gh; y++)
      for (let x = 0; x < gw; x++) {
        const o = y * gw + x;
        if (K[o]) continue;
        for (let k = 0; k < 3; k++) {
          let s = 0,
            q = 0;
          if (x) {
            s += F[(o - 1) * 3 + k];
            q++;
          }
          if (x < gw - 1) {
            s += F[(o + 1) * 3 + k];
            q++;
          }
          if (y) {
            s += F[(o - gw) * 3 + k];
            q++;
          }
          if (y < gh - 1) {
            s += F[(o + gw) * 3 + k];
            q++;
          }
          F[o * 3 + k] = s / q;
        }
      }
  for (let y = 0; y < h2; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x,
        a = md[i * 4 + 3] / 255;
      if (!a) continue;
      const fx = x / g,
        fy = y / g,
        ix = Math.min(gw - 2, fx | 0),
        iy = Math.min(gh - 2, fy | 0),
        u = fx - ix,
        v = fy - iy,
        o = iy * gw + ix,
        p = ((y0 + best.dy + y) * W + x0 + best.dx + x) * 4,
        al = Math.min(1, a * 1.6);
      for (let k = 0; k < 3; k++) {
        const d = (F[o * 3 + k] * (1 - u) + F[(o + 1) * 3 + k] * u) * (1 - v) + (F[(o + gw) * 3 + k] * (1 - u) + F[(o + gw + 1) * 3 + k] * u) * v;
        D[i * 4 + k] = D[i * 4 + k] * (1 - al) + clamp((found ? src[p + k] : 0) + d, 0, 255) * al;
      }
    }
  X.putImageData(dst, x0, y0);
}
