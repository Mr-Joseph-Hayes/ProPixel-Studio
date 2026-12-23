import paper from 'paper/dist/paper-core';
import type { AppCtx, AppInstance, Command } from '../core/apps';
import { adjustPanel } from '../core/adjust';
import { clone, defaults, Develop, Engine, isNeutral } from '../core/engine';
import { renderRef } from '../core/export-image';
import { fontFamilies, fontFile } from '../core/fonts';
import { ext, FILTERS } from '../core/formats';
import { art } from '../core/icons';
import { encodeCanvas } from '../core/images';
import { kv } from '../core/kv';
import { desktop, FileRef, load, modKey, pickFiles, saveAs, store, textOf, uid } from '../core/platform';
import { dropRefs, sendMenu, shelf } from '../core/shelf';
import {
  ask,
  btn,
  clamp,
  debounce,
  dialog,
  fail,
  fill,
  frame,
  h,
  icon,
  menu,
  MenuItem,
  progress,
  prompt,
  resizer,
  section,
  segmented,
  select,
  slider,
  toast,
  toggle,
} from '../core/ui';
import { area, trace } from './art-trace';

type ToolId = 'select' | 'node' | 'pen' | 'pencil' | 'brush' | 'rect' | 'ellipse' | 'polygon' | 'star' | 'line' | 'text' | 'pick' | 'hand';
interface Style {
  fill: string | null;
  stroke: string | null;
  width: number;
}
interface Board {
  name: string;
  w: number;
  h: number;
  back: string | null;
}
interface Shape {
  type: 'rect' | 'polygon' | 'star';
  r?: number;
  n?: number;
  inner?: number;
}
type Item = paper.Item;
type Pt = paper.Point;
type Handle = { kind: 'scale'; x: number; y: number } | { kind: 'rotate' };
type NodeHit = { seg: paper.Segment; part: 'point' | 'in' | 'out' };

const TOOLS: [ToolId, string, string, string][] = [
  ['select', 'Select and move', 'mouse-pointer-2', 'V'],
  ['node', 'Edit points', 'spline', 'A'],
  ['pen', 'Pen: click for corners, drag for curves', 'pen-tool', 'P'],
  ['pencil', 'Pencil: draw a smooth line', 'pencil', 'N'],
  ['brush', 'Brush: a line that swells with pressure', 'brush', 'B'],
  ['line', 'Line', 'slash', 'L'],
  ['rect', 'Rectangle', 'square', 'R'],
  ['ellipse', 'Ellipse', 'circle', 'O'],
  ['polygon', 'Polygon', 'hexagon', 'G'],
  ['star', 'Star', 'star', 'J'],
  ['text', 'Text', 'type', 'T'],
  ['pick', 'Pick up a style', 'pipette', 'I'],
  ['hand', 'Move the view', 'hand', 'H'],
];
const SIZES: [string, number, number, string][] = [
  ['Logo', 1000, 1000, 'Square'],
  ['Screen, full HD', 1920, 1080, '1920 × 1080'],
  ['Screen, 4K', 3840, 2160, '3840 × 2160'],
  ['Social post', 1080, 1350, '1080 × 1350'],
  ['Phone story', 1080, 1920, '1080 × 1920'],
  ['A4 page', 794, 1123, '210 × 297 mm'],
  ['A3 poster', 1123, 1587, '297 × 420 mm'],
  ['US Letter', 816, 1056, '8.5 × 11 in'],
  ['Business card', 336, 192, '3.5 × 2 in'],
];
const SWATCHES = [
  '#ffffff',
  '#c7ccd1',
  '#7b838a',
  '#363c43',
  '#11151a',
  '#000000',
  '#ff514c',
  '#ff9f26',
  '#ffcf33',
  '#5fb27a',
  '#10c9b9',
  '#16dadf',
  '#4483ff',
  '#2b4bb8',
  '#a077ff',
  '#e667b5',
  '#8a5a3b',
  '#f2d3b3',
];
const BLENDS = [
  'normal',
  'multiply',
  'screen',
  'overlay',
  'soft-light',
  'hard-light',
  'color-dodge',
  'color-burn',
  'darken',
  'lighten',
  'difference',
  'exclusion',
  'hue',
  'saturation',
  'color',
  'luminosity',
];
const title = (s: string) => s[0].toUpperCase() + s.slice(1).replace('-', ' ');

export default function mount(ctx: AppCtx): AppInstance {
  return new Illustrator(ctx);
}

class Illustrator implements AppInstance {
  scope = new paper.PaperScope();
  board: Board = { name: 'Untitled drawing', w: 1000, h: 1000, back: '#ffffff' };
  sel: Item[] = [];
  tool: ToolId = 'select';
  style: Style = { fill: '#4483ff', stroke: null, width: 4 };
  /** Placed pictures by address: the original file data, and the adjusted copies made from it. */
  private pics = new Map<string, { blob: Blob; from: string }>();
  private canvas = h('canvas', { class: 'il-c' });
  private over = h('canvas', { class: 'il-c' });
  private paperEl = h('div', { class: 'il-board' });
  private stage = h('div', { class: 'lay-stage il-stage' });
  private tools = {} as Record<ToolId, HTMLButtonElement>;
  private props = h('div');
  private list = h('div', { class: 'layers il-layers', role: 'listbox', 'aria-label': 'Layers and objects' });
  private zoomB: HTMLButtonElement;
  private undoB: HTMLButtonElement;
  private redoB: HTMLButtonElement;
  private hist: { json: string; board: Board; what: string }[] = [];
  private at = 0;
  private draft: paper.Path | null = null;
  private nodes = new Set<paper.Segment>();
  private guides: { x?: number; y?: number }[] = [];
  private box: [Pt, Pt] | null = null;
  private pointer: Pt | null = null;
  private space = false;
  private snapOn = load('art.snap', true);
  private gridOn = load('art.grid', false);
  private clipboard: string[] = [];
  private fitted = true;
  private ro: ResizeObserver;
  private fonts = ['Barlow', 'Barlow Semi Condensed', 'Arial', 'Georgia', 'Times New Roman', 'Courier New'];
  private redraw = frame(() => this.drawOver());
  private keep = debounce(() => void this.serialize().then((d) => kv.keep('auto:art', d)), 1500);

  constructor(public ctx: AppCtx) {
    const B = (l: string, f: () => void, i: string, key = '') => btn(l, f, { icon: i, iconOnly: true, key });
    const bar = h(
      'div',
      { class: 'toolbox', role: 'toolbar', 'aria-label': 'Drawing tools' },
      TOOLS.map(([id, l, i, k]) => (this.tools[id] = B(l, () => this.setTool(id), i, k))),
    );
    const side = h('aside', { class: 'side' });
    side.append(
      resizer(side, 'right', 250, 460),
      h(
        'div',
        { class: 'side-in' },
        this.props,
        section('Layers', [this.list], {
          id: 'il-layers',
          actions: [
            B(
              'New layer',
              () =>
                this.change('New layer', () => {
                  this.addLayer();
                }),
              'plus',
            ),
          ],
        }),
      ),
    );
    this.stage.append(this.paperEl, this.canvas, this.over);
    ctx.root.append(h('div', { class: 'lay' }, bar, h('div', { class: 'lay-mid' }, this.stage), side));
    this.undoB = B('Undo', () => this.step(-1), 'undo-2', `${modKey}+Z`);
    this.redoB = B('Redo', () => this.step(1), 'redo-2', `${modKey}+Shift+Z`);
    this.zoomB = btn(
      '100%',
      () =>
        menu(this.zoomB, [
          { label: 'Fit the page', key: '0', run: () => this.fit() },
          ...[50, 100, 200, 400].map((z) => ({ label: z + '%', run: () => this.setZoom(z / 100) })),
        ]),
      { cls: 'zoom num' },
    );
    ctx.bar.append(
      this.zoomB,
      this.undoB,
      this.redoB,
      B(
        'Snap to objects',
        () => {
          this.snapOn = !this.snapOn;
          store('art.snap', this.snapOn);
          this.syncBar();
        },
        'magnet',
      ),
      B(
        'Grid',
        () => {
          this.gridOn = !this.gridOn;
          store('art.grid', this.gridOn);
          this.syncBar();
          this.redraw();
        },
        'grid-3x3',
      ),
      h('i', { class: 'sep' }),
      B('New drawing', () => this.newDialog(), 'file-plus'),
      B('Open or place a file', () => void this.pick(), 'folder-open', `${modKey}+O`),
      B('Save the drawing', () => void this.save(), 'save', `${modKey}+S`),
      btn('Export', () => this.exportDialog(), { icon: 'download' }),
    );

    this.scope.setup(this.canvas);
    this.scope.settings.insertItems = true;
    this.scope.settings.handleSize = 0;
    this.pointerEvents();
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(this.stage);
    this.scope.project.activeLayer.name = 'Layer 1';
    this.resize();
    this.push('New drawing');
    this.setTool('select');
    this.refresh();
    void kv
      .get<string>('auto:art')
      .then((d) => {
        if (d && this.hist.length === 1)
          toast('Your last drawing was kept.', { ms: 12000, action: { label: 'Open it', run: () => void this.restore(d) } });
      })
      .catch(() => {});
  }

  // ---------- Document ----------
  private get project() {
    return this.scope.project;
  }
  private get view() {
    return this.scope.view;
  }
  private get layer() {
    return this.project.activeLayer;
  }
  private push(what: string) {
    this.hist = this.hist.slice(0, this.at + 1);
    this.hist.push({ json: this.project.exportJSON({ precision: 4 }) as string, board: { ...this.board }, what });
    if (this.hist.length > 80) this.hist.shift();
    this.at = this.hist.length - 1;
  }
  change(what: string, f: () => void) {
    this.scope.activate();
    f();
    this.commit(what);
  }
  private commit(what: string) {
    this.push(what);
    this.refresh();
    this.keep();
  }
  private step(d: number) {
    const n = this.at + d;
    if (n < 0 || n >= this.hist.length) return;
    this.endDraft(false);
    this.at = n;
    const ids = this.sel.map((i) => i.data.id);
    this.read(this.hist[n].json, this.hist[n].board);
    this.sel = this.all().filter((i) => ids.includes(i.data.id));
    this.refresh();
    this.keep();
  }
  private read(json: string, board: Board) {
    this.scope.activate();
    this.nodes.clear();
    this.sel = [];
    this.project.clear();
    this.project.importJSON(json);
    if (!this.project.layers.length) new this.scope.Layer({ name: 'Layer 1' });
    (this.project.layers.find((l) => l.data.active) ?? this.project.layers[this.project.layers.length - 1]).activate();
    this.board = { ...board };
  }
  private addLayer(): paper.Layer {
    const l = new this.scope.Layer({ name: `Layer ${this.project.layers.length + 1}` });
    this.project.addLayer(l);
    l.activate();
    return l;
  }
  /** Objects a person can select: the direct children of unlocked, visible layers. */
  private all(): Item[] {
    return this.project.layers.filter((l) => l.visible && !l.locked).flatMap((l) => l.children.filter((c) => c.visible && !c.locked));
  }
  private add<T extends Item>(i: T): T {
    i.data.id = uid('o');
    return i;
  }
  private refresh() {
    this.undoB.disabled = this.at <= 0;
    this.redoB.disabled = this.at >= this.hist.length - 1;
    this.sel = this.sel.filter((i) => i.isInserted());
    this.ctx.setTitle(this.board.name);
    this.syncBar();
    this.placeBoard();
    this.drawProps();
    this.drawLayers();
    this.redraw();
  }
  private syncBar() {
    const p = (l: string, on: boolean) => this.ctx.bar.querySelector(`[aria-label="${l}"]`)?.setAttribute('aria-pressed', String(on));
    p('Snap to objects', this.snapOn);
    p('Grid', this.gridOn);
  }
  select(items: Item[]) {
    this.sel = items;
    this.nodes.clear();
    this.drawProps();
    this.drawLayers();
    this.redraw();
  }

  // ---------- View ----------
  resize() {
    const r = this.stage.getBoundingClientRect();
    if (!r.width || !r.height) return;
    this.scope.activate();
    this.view.viewSize = new this.scope.Size(r.width, r.height);
    const k = devicePixelRatio;
    this.over.width = Math.round(r.width * k);
    this.over.height = Math.round(r.height * k);
    if (this.fitted) this.fit();
    else this.moved();
  }
  fit() {
    const v = this.view.viewSize;
    this.view.zoom = Math.max(0.01, Math.min((v.width - 80) / this.board.w, (v.height - 80) / this.board.h));
    this.view.center = new this.scope.Point(this.board.w / 2, this.board.h / 2);
    this.fitted = true;
    this.moved();
  }
  private setZoom(z: number, at?: Pt) {
    z = clamp(z, 0.02, 128);
    const c = at ?? this.view.center,
      k = this.view.zoom / z;
    this.view.center = c.add(this.view.center.subtract(c).multiply(k));
    this.view.zoom = z;
    this.fitted = false;
    this.moved();
  }
  private moved() {
    this.placeBoard();
    this.redraw();
    this.zoomB.textContent = Math.round(this.view.zoom * 100) + '%';
  }
  private placeBoard() {
    const a = this.view.projectToView(new this.scope.Point(0, 0)),
      z = this.view.zoom;
    Object.assign(this.paperEl.style, {
      left: a.x + 'px',
      top: a.y + 'px',
      width: this.board.w * z + 'px',
      height: this.board.h * z + 'px',
      background: this.board.back ?? '',
    });
    this.paperEl.classList.toggle('clear', !this.board.back);
  }
  private bounds(): paper.Rectangle | null {
    return this.sel.length ? this.sel.map((i) => i.bounds).reduce((a, b) => a.unite(b)) : null;
  }

  private drawOver() {
    const g = this.over.getContext('2d')!,
      k = devicePixelRatio,
      v = this.view,
      z = v.zoom;
    g.setTransform(k, 0, 0, k, 0, 0);
    g.clearRect(0, 0, this.over.width, this.over.height);
    const P = (p: Pt) => v.projectToView(p);
    const X = (x: number) => (x - v.bounds.x) * z,
      Y = (y: number) => (y - v.bounds.y) * z;
    if (this.gridOn) {
      let s = this.gridSize();
      while (s * z < 7) s *= 5;
      g.fillStyle = 'rgba(68,131,255,.38)';
      for (let x = 0; x <= this.board.w + 0.01; x += s)
        for (let y = 0; y <= this.board.h + 0.01; y += s) {
          const a = X(x),
            b = Y(y);
          if (a > -2 && b > -2 && a < v.viewSize.width + 2 && b < v.viewSize.height + 2) g.fillRect(a - 0.75, b - 0.75, 1.5, 1.5);
        }
    }
    const outline = (i: Item, colour: string) => {
      if (i.children && !(i instanceof this.scope.CompoundPath)) {
        i.children.forEach((c) => outline(c, colour));
        return;
      }
      const path = (i as paper.PathItem).pathData;
      if (path === undefined) return;
      g.save();
      const m = v.matrix;
      g.transform(m.a, m.b, m.c, m.d, m.tx, m.ty);
      g.strokeStyle = colour;
      g.lineWidth = 1.2 / z;
      const parent = i.parent?.globalMatrix;
      if (parent && !parent.isIdentity()) g.transform(parent.a, parent.b, parent.c, parent.d, parent.tx, parent.ty);
      g.stroke(new Path2D(path));
      g.restore();
    };
    const ACC = '#51edf3';
    if (this.paths(this.sel).length < 80) this.sel.forEach((i) => outline(i, ACC)); // A traced photo has thousands of outlines, which would hide it.
    if (this.draft) outline(this.draft, ACC);
    const dot = (p: Pt, on: boolean, round = false) => {
      const a = P(p);
      g.beginPath();
      if (round) g.arc(a.x, a.y, 3.5, 0, 7);
      else g.rect(a.x - 3.5, a.y - 3.5, 7, 7);
      g.fillStyle = on ? ACC : '#fff';
      g.fill();
      g.strokeStyle = '#11151a';
      g.lineWidth = 1;
      g.stroke();
    };
    const b = this.bounds();
    if (b && this.tool === 'select') {
      g.strokeStyle = ACC;
      g.lineWidth = 1;
      g.strokeRect(X(b.x), Y(b.y), b.width * z, b.height * z);
      for (const q of this.handles(b)) dot(q.at, false, q.h.kind === 'rotate');
    }
    if (this.tool === 'node' || this.tool === 'pen') {
      for (const p of this.tool === 'pen' ? (this.draft ? [this.draft] : []) : this.paths(this.sel))
        for (const s of p.segments) {
          const on = this.nodes.has(s) || (this.tool === 'pen' && s === p.lastSegment);
          if (on)
            for (const q of [s.handleIn, s.handleOut])
              if (!q.isZero()) {
                const a = P(this.glob(p, s.point)),
                  c = P(this.glob(p, s.point.add(q)));
                g.strokeStyle = ACC;
                g.beginPath();
                g.moveTo(a.x, a.y);
                g.lineTo(c.x, c.y);
                g.stroke();
                dot(this.glob(p, s.point.add(q)), true, true);
              }
          dot(this.glob(p, s.point), on);
        }
    }
    if (this.tool === 'pen' && this.draft && this.pointer && this.draft.lastSegment) {
      const s = this.draft.lastSegment,
        a = P(s.point),
        h1 = P(s.point.add(s.handleOut)),
        e = P(this.pointer);
      g.strokeStyle = 'rgba(81,237,243,.6)';
      g.beginPath();
      g.moveTo(a.x, a.y);
      g.bezierCurveTo(h1.x, h1.y, e.x, e.y, e.x, e.y);
      g.stroke();
    }
    g.strokeStyle = '#ff51c5';
    g.lineWidth = 1;
    for (const q of this.guides) {
      g.beginPath();
      if (q.x !== undefined) {
        g.moveTo(X(q.x), 0);
        g.lineTo(X(q.x), v.viewSize.height);
      } else {
        g.moveTo(0, Y(q.y!));
        g.lineTo(v.viewSize.width, Y(q.y!));
      }
      g.stroke();
    }
    if (this.box) {
      const [p, q] = this.box.map(P);
      g.fillStyle = 'rgba(81,237,243,.1)';
      g.strokeStyle = ACC;
      g.fillRect(p.x, p.y, q.x - p.x, q.y - p.y);
      g.strokeRect(p.x, p.y, q.x - p.x, q.y - p.y);
    }
  }
  private gridSize() {
    return Math.max(1, Math.round(Math.max(this.board.w, this.board.h) / 50 / 5) * 5) || 1;
  }
  private glob(p: Item, a: Pt) {
    return p.parent ? p.parent.localToGlobal(a) : a;
  }
  private paths(items: Item[]): paper.Path[] {
    return items.flatMap((i) => (i instanceof this.scope.Path ? [i] : i.children ? this.paths(i.children) : []));
  }
  private handles(b: paper.Rectangle): { at: Pt; h: Handle }[] {
    const out: { at: Pt; h: Handle }[] = [];
    for (const x of [0, 0.5, 1])
      for (const y of [0, 0.5, 1])
        if (x !== 0.5 || y !== 0.5) out.push({ at: new this.scope.Point(b.x + b.width * x, b.y + b.height * y), h: { kind: 'scale', x, y } });
    out.push({ at: new this.scope.Point(b.center.x, b.y - 24 / this.view.zoom), h: { kind: 'rotate' } });
    return out;
  }

  // ---------- Pointer ----------
  setTool(t: ToolId) {
    if (t !== 'pen') this.endDraft(true);
    this.tool = t;
    for (const [id, b] of Object.entries(this.tools)) b.setAttribute('aria-pressed', String(id === t));
    this.stage.style.cursor = t === 'select' || t === 'node' ? 'default' : t === 'hand' ? 'grab' : t === 'text' ? 'text' : 'crosshair';
    if (t !== 'node') this.nodes.clear();
    this.drawProps();
    this.redraw();
  }
  private point(e: PointerEvent | WheelEvent | MouseEvent): Pt {
    const r = this.stage.getBoundingClientRect();
    return this.view.viewToProject(new this.scope.Point(e.clientX - r.x, e.clientY - r.y));
  }
  /** The selectable object under a point, taking groups as a whole. */
  private itemAt(p: Pt): Item | null {
    const hit = this.project.hitTest(p, {
      fill: true,
      stroke: true,
      segments: false,
      tolerance: 4 / this.view.zoom,
      match: (r: paper.HitResult) => {
        const t = this.top(r.item);
        return !!t && this.all().includes(t);
      },
    });
    return hit ? this.top(hit.item) : null;
  }
  private top(i: Item): Item | null {
    let q: Item | null = i;
    while (q && !(q.parent instanceof this.scope.Layer)) q = q.parent;
    return q;
  }
  private snap(p: Pt, skip: Item[] = [], box?: paper.Rectangle): Pt {
    this.guides = [];
    if (!this.snapOn) return p;
    const r = 6 / this.view.zoom,
      xs = [0, this.board.w / 2, this.board.w],
      ys = [0, this.board.h / 2, this.board.h];
    for (const i of this.all())
      if (!skip.includes(i)) {
        const b = i.bounds;
        xs.push(b.left, b.center.x, b.right);
        ys.push(b.top, b.center.y, b.bottom);
      }
    if (this.gridOn) {
      const s = this.gridSize();
      xs.push(Math.round(p.x / s) * s);
      ys.push(Math.round(p.y / s) * s);
    }
    const near = (vals: number[], to: number[]) => {
      let d = 0,
        g: number | undefined,
        m = r;
      for (const v of vals)
        for (const t of to)
          if (Math.abs(t - v) < m) {
            m = Math.abs(t - v);
            d = t - v;
            g = t;
          }
      return { d, g };
    };
    const x = near(box ? [box.left, box.center.x, box.right] : [p.x], xs),
      y = near(box ? [box.top, box.center.y, box.bottom] : [p.y], ys);
    if (x.g !== undefined) this.guides.push({ x: x.g });
    if (y.g !== undefined) this.guides.push({ y: y.g });
    return new this.scope.Point(p.x + x.d, p.y + y.d);
  }

  private pointerEvents() {
    const st = this.stage;
    let move: ((p: Pt, e: PointerEvent) => void) | null = null,
      up: ((p: Pt, e: PointerEvent) => void) | null = null;
    const touches = new Map<number, PointerEvent>();
    st.addEventListener('pointerdown', (e) => {
      if (e.button === 2) return;
      (document.activeElement as HTMLElement)?.blur?.();
      this.scope.activate();
      st.setPointerCapture(e.pointerId);
      touches.set(e.pointerId, e);
      const p = this.point(e);
      if (touches.size === 2) {
        [move, up] = this.pinch(touches);
        return;
      }
      if (e.button === 1 || this.space || this.tool === 'hand') {
        move = (q) => {
          this.view.center = this.view.center.add(p.subtract(q));
          this.fitted = false;
          this.moved();
        };
        up = null;
        return;
      }
      [move, up] = this.start(p, e);
      this.redraw();
    });
    st.addEventListener('pointermove', (e) => {
      if (touches.has(e.pointerId)) touches.set(e.pointerId, e);
      this.scope.activate();
      const p = this.point(e);
      if (move) move(p, e);
      else if (this.tool === 'pen' && this.draft) this.pointer = this.snap(p);
      if (move || this.draft) this.redraw();
    });
    const end = (e: PointerEvent) => {
      touches.delete(e.pointerId);
      this.scope.activate();
      const u = up;
      move = up = null;
      u?.(this.point(e), e);
      this.guides = [];
      this.redraw();
    };
    st.addEventListener('pointerup', end);
    st.addEventListener('pointercancel', end);
    st.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        if (e.ctrlKey || e.metaKey || (!e.shiftKey && Math.abs(e.deltaY) >= 50)) {
          this.setZoom(this.view.zoom * Math.exp(-e.deltaY * (Math.abs(e.deltaY) < 50 ? 0.01 : 0.0018)), this.point(e));
          return;
        }
        this.view.center = this.view.center.add(
          new this.scope.Point(e.shiftKey ? e.deltaY : e.deltaX, e.shiftKey ? 0 : e.deltaY).divide(this.view.zoom),
        );
        this.fitted = false;
        this.moved();
      },
      { passive: false },
    );
    st.addEventListener('dblclick', (e) => {
      const i = this.itemAt(this.point(e));
      if (this.tool === 'pen') {
        this.endDraft(true);
        return;
      }
      if (i instanceof this.scope.PointText) {
        this.select([i]);
        this.editText();
      } else if (i && this.tool === 'select') {
        this.setTool('node');
        this.select([i]);
      }
    });
    st.addEventListener('contextmenu', (e) => {
      const i = this.itemAt(this.point(e));
      if (i && !this.sel.includes(i)) this.select([i]);
      menu({ x: e.clientX, y: e.clientY }, this.objectMenu());
    });
    st.addEventListener('dragover', (e) => e.preventDefault());
    st.addEventListener('drop', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const p = this.point(e);
      void dropRefs(e).then((r) => this.place(r, p));
    });
  }
  private pinch(t: Map<number, PointerEvent>): [(p: Pt, e: PointerEvent) => void, null] {
    const two = () => {
      const [a, b] = [...t.values()].map((e) => this.point(e));
      return { c: a.add(b).divide(2), d: a.getDistance(b) * this.view.zoom };
    };
    const s = two(),
      z = this.view.zoom;
    return [
      () => {
        if (t.size < 2) return;
        const n = two();
        this.setZoom((z * n.d) / s.d, n.c);
        const m = two();
        this.view.center = this.view.center.add(s.c.subtract(m.c));
        this.moved();
      },
      null,
    ];
  }

  private start(p: Pt, e: PointerEvent): [((p: Pt, e: PointerEvent) => void) | null, ((p: Pt, e: PointerEvent) => void) | null] {
    const near = (a: Pt, r = 7) => this.view.projectToView(a).getDistance(this.view.projectToView(p)) < r;
    if (this.tool === 'select') {
      const b = this.bounds(),
        hd = b && this.handles(b).find((q) => near(q.at, 9));
      if (b && hd) return hd.h.kind === 'rotate' ? this.dragRotate(b, p) : this.dragScale(b, hd.h);
      const i = this.itemAt(p);
      if (!i) return this.dragBox(p, e, (r) => this.all().filter((q) => r.intersects(q.bounds)));
      if (e.shiftKey) {
        this.select(this.sel.includes(i) ? this.sel.filter((q) => q !== i) : [...this.sel, i]);
        return [null, null];
      }
      if (!this.sel.includes(i)) this.select([i]);
      return this.dragMove(p);
    }
    if (this.tool === 'node') return this.startNode(p, e, near);
    if (this.tool === 'pen') return this.startPen(p, e, near);
    if (this.tool === 'pencil' || this.tool === 'brush') return this.startStroke(p, e);
    if (this.tool === 'text') {
      const hit = this.itemAt(p);
      if (hit instanceof this.scope.PointText) {
        this.select([hit]);
        this.editText();
        return [null, null];
      }
      this.change('Text', () => {
        const t = this.add(
          new this.scope.PointText({
            point: p,
            content: 'Your text',
            fontFamily: 'Barlow',
            fontWeight: 600,
            fontSize: Math.round(this.board.h / 14),
            leading: Math.round(this.board.h / 14) * 1.15,
            fillColor: this.style.fill ?? '#11151a',
          }),
        );
        this.sel = [t];
      });
      this.setTool('select');
      this.editText();
      return [null, null];
    }
    if (this.tool === 'pick') {
      const i = this.itemAt(p);
      if (!i) return [null, null];
      const hit = this.paths([i])[0] ?? i;
      this.style = {
        fill: hit.fillColor?.toCSS(true) ?? null,
        stroke: hit.strokeColor?.toCSS(true) ?? null,
        width: hit.strokeWidth || this.style.width,
      };
      if (this.sel.length)
        this.change('Copy style', () =>
          this.paths(this.sel).forEach((q) => {
            q.fillColor = (hit.fillColor?.clone() as paper.Color) ?? null;
            q.strokeColor = (hit.strokeColor?.clone() as paper.Color) ?? null;
            q.strokeWidth = hit.strokeWidth;
          }),
        );
      else this.drawProps();
      return [null, null];
    }
    return this.startShape(this.snap(p));
  }

  private dragMove(from: Pt): [(p: Pt, e: PointerEvent) => void, () => void] {
    let items = this.sel,
      at = items.map((i) => i.position.clone()),
      moved = false,
      copied = false;
    const b0 = this.bounds()!.clone();
    return [
      (p, e) => {
        let d = p.subtract(from);
        if (!moved && d.length * this.view.zoom < 3) return;
        moved = true;
        if (e.altKey && !copied) {
          copied = true;
          items = items.map((i, n) => {
            const c = this.add(i.clone() as Item);
            i.position = at[n];
            return c;
          });
          this.sel = items;
          at = items.map((_, n) => at[n]);
        }
        if (e.shiftKey) d = Math.abs(d.x) > Math.abs(d.y) ? new this.scope.Point(d.x, 0) : new this.scope.Point(0, d.y);
        const moving = b0.clone();
        moving.point = b0.point.add(d);
        d = d.add(this.snap(moving.center, items, moving).subtract(moving.center));
        items.forEach((i, n) => {
          i.position = at[n].add(d);
        });
      },
      () => {
        if (moved) this.commit(copied ? 'Duplicate' : 'Move');
      },
    ];
  }
  private dragScale(b0: paper.Rectangle, hd: { x: number; y: number }): [(p: Pt, e: PointerEvent) => void, () => void] {
    const b = b0.clone(),
      items = this.sel;
    let sx = 1,
      sy = 1;
    const only = items.length === 1 ? (items[0].data.shape as Shape | undefined) : undefined;
    return [
      (q, e) => {
        const p = this.snap(q, items),
          c = e.altKey,
          ox = c ? b.center.x : b.x + b.width * (1 - hd.x),
          oy = c ? b.center.y : b.y + b.height * (1 - hd.y),
          k = c ? 0.5 : 1;
        let nx = hd.x === 0.5 ? 1 : (p.x - ox) / ((hd.x ? 1 : -1) * (b.width || 1) * k),
          ny = hd.y === 0.5 ? 1 : (p.y - oy) / ((hd.y ? 1 : -1) * (b.height || 1) * k);
        const whole = items.some((i) => i instanceof this.scope.PointText || i instanceof this.scope.Raster);
        if (hd.x !== 0.5 && hd.y !== 0.5 && e.shiftKey !== whole) {
          const m = Math.max(Math.abs(nx), Math.abs(ny));
          nx = m * (Math.sign(nx) || 1);
          ny = m * (Math.sign(ny) || 1);
        }
        const safe = (v: number) => (Math.abs(v) < 0.001 ? 0.001 : v);
        nx = safe(nx);
        ny = safe(ny);
        const o = new this.scope.Point(ox, oy);
        items.forEach((i) => i.scale(nx / sx, ny / sy, o));
        sx = nx;
        sy = ny;
        if (only?.r && items[0] instanceof this.scope.Path) this.reshape(items[0], only);
      },
      () => {
        if (sx !== 1 || sy !== 1) this.commit('Resize');
      },
    ];
  }
  private dragRotate(b: paper.Rectangle, from: Pt): [(p: Pt, e: PointerEvent) => void, () => void] {
    const c = b.center.clone(),
      a0 = from.subtract(c).angle,
      items = this.sel;
    let done = 0;
    return [
      (p, e) => {
        let a = p.subtract(c).angle - a0;
        if (e.shiftKey) a = Math.round(a / 15) * 15;
        items.forEach((i) => {
          i.rotate(a - done, c);
          delete i.data.shape;
        });
        done = a;
      },
      () => {
        if (done) this.commit('Rotate');
      },
    ];
  }
  private dragBox(p: Pt, e: PointerEvent, find: (r: paper.Rectangle) => Item[]): [(p: Pt) => void, () => void] {
    const keep = e.shiftKey ? [...this.sel] : [];
    if (!keep.length) this.select([]);
    return [
      (q) => {
        this.box = [p, q];
        this.sel = [...new Set([...keep, ...find(new this.scope.Rectangle(p, q))])];
      },
      () => {
        this.box = null;
        this.select(this.sel);
      },
    ];
  }

  // ---------- Points ----------
  private nodeAt(near: (a: Pt, r?: number) => boolean): NodeHit | null {
    for (const p of this.paths(this.sel)) {
      for (const s of p.segments)
        if (this.nodes.has(s))
          for (const part of ['in', 'out'] as const) {
            const q = part === 'in' ? s.handleIn : s.handleOut;
            if (!q.isZero() && near(this.glob(p, s.point.add(q)))) return { seg: s, part };
          }
      for (const s of p.segments) if (near(this.glob(p, s.point))) return { seg: s, part: 'point' };
    }
    return null;
  }
  private startNode(p: Pt, e: PointerEvent, near: (a: Pt, r?: number) => boolean): ReturnType<Illustrator['start']> {
    const hit = this.nodeAt(near);
    if (!hit) {
      // A click on the outline of a selected shape adds a point there.
      const on = this.paths(this.sel)
        .map((q) => ({ q, l: q.getNearestLocation(q.parent.globalToLocal(p)) }))
        .filter((x) => x.l && near(this.glob(x.q, x.l.point), 6))[0];
      if (on && e.altKey) {
        this.change('Add a point', () => {
          on.q.divideAt(on.l);
          delete this.top(on.q)?.data.shape;
          this.nodes = new Set([on.q.getNearestLocation(on.l.point).segment]);
        });
        return [null, null];
      }
      const i = this.itemAt(p);
      if (i) {
        if (!this.sel.includes(i)) this.select([i]);
        this.nodes.clear();
        return this.dragMove(p);
      }
      const had = this.sel;
      return [
        (q) => {
          this.box = [p, q];
          const r = new this.scope.Rectangle(p, q);
          this.nodes = new Set(this.paths(had).flatMap((w) => w.segments.filter((s) => r.contains(this.glob(w, s.point)))));
        },
        () => {
          if (!this.box) this.select([]);
          this.box = null;
          this.drawProps();
        },
      ];
    }
    const { seg, part } = hit;
    if (part === 'point') {
      if (e.shiftKey) {
        if (this.nodes.has(seg)) this.nodes.delete(seg);
        else this.nodes.add(seg);
      } else if (!this.nodes.has(seg)) this.nodes = new Set([seg]);
      this.drawProps();
    }
    let last = p,
      moved = false;
    return [
      (q, ev) => {
        const to = part === 'point' ? this.snap(q, this.sel) : q,
          path = seg.path,
          d = path.parent.globalToLocal(to).subtract(path.parent.globalToLocal(last));
        if (d.isZero()) return;
        moved = true;
        delete this.top(path)?.data.shape;
        if (part === 'point')
          this.nodes.forEach((s) => {
            s.point = s.point.add(d);
          });
        else {
          const a = part === 'in' ? 'handleIn' : 'handleOut',
            b = part === 'in' ? 'handleOut' : 'handleIn',
            smooth = seg.isSmooth();
          seg[a] = seg[a].add(d);
          if (smooth && !ev.altKey) seg[b] = seg[a].normalize(-seg[b].length);
        }
        last = to;
      },
      () => {
        if (moved) this.commit('Move points');
      },
    ];
  }
  private nodeOp(what: string, f: (s: paper.Segment) => void) {
    this.change(what, () =>
      this.nodes.forEach((s) => {
        delete this.top(s.path)?.data.shape;
        f(s);
      }),
    );
  }

  // ---------- Drawing ----------
  private paint(i: Item) {
    i.fillColor = this.style.fill ? new this.scope.Color(this.style.fill) : (null as unknown as paper.Color);
    i.strokeColor = this.style.stroke ? new this.scope.Color(this.style.stroke) : (null as unknown as paper.Color);
    i.strokeWidth = this.style.width;
    i.strokeJoin = 'round';
  }
  private startPen(p0: Pt, e: PointerEvent, near: (a: Pt, r?: number) => boolean): ReturnType<Illustrator['start']> {
    const d = this.draft;
    if (d && d.segments.length > 1 && near(d.firstSegment.point, 9)) {
      const s = d.firstSegment;
      d.closed = true;
      return [
        (q) => {
          s.handleIn = s.point.subtract(q);
        },
        () => this.endDraft(true),
      ];
    }
    let p = this.snap(p0);
    if (e.shiftKey && d) {
      const v = p.subtract(d.lastSegment.point);
      v.angle = Math.round(v.angle / 45) * 45;
      p = d.lastSegment.point.add(v);
    }
    if (!d) {
      this.select([]);
      this.draft = this.add(new this.scope.Path({ strokeColor: '#11151a', strokeWidth: 0.001 }));
    }
    const s = this.draft!.add(p) as paper.Segment;
    return [
      (q) => {
        const v = q.subtract(p);
        if (v.length * this.view.zoom < 3) return;
        s.handleOut = v;
        s.handleIn = v.multiply(-1);
      },
      null,
    ];
  }
  endDraft(keep: boolean) {
    const d = this.draft;
    this.draft = null;
    this.pointer = null;
    if (!d) return;
    if (!keep || d.segments.length < 2) {
      d.remove();
      return;
    }
    this.paint(d);
    if (!d.closed && !d.strokeColor) {
      d.strokeColor = new this.scope.Color(this.style.fill ?? '#11151a');
      d.fillColor = null as unknown as paper.Color;
      d.strokeCap = 'round';
    }
    this.sel = [d];
    this.commit('Pen');
  }
  private startStroke(p: Pt, e: PointerEvent): ReturnType<Illustrator['start']> {
    this.select([]);
    const brush = this.tool === 'brush',
      col = this.style.stroke ?? this.style.fill ?? '#11151a',
      w = this.style.width * (brush ? 2.5 : 1);
    const line = this.add(new this.scope.Path({ segments: [p], strokeColor: col, strokeWidth: w, strokeCap: 'round', strokeJoin: 'round' }));
    const press = [e.pointerType === 'pen' ? e.pressure : 0.5];
    let lastT = e.timeStamp;
    return [
      (q, m) => {
        const dist = q.getDistance(line.lastSegment.point) * this.view.zoom;
        if (dist < 1.5) return;
        // A mouse has no pressure, so speed stands in for it: slow strokes are thick.
        press.push(
          m.pointerType === 'pen'
            ? m.pressure
            : press[press.length - 1] * 0.8 + 0.2 * clamp(1.05 - (dist / Math.max(1, m.timeStamp - lastT)) * 0.3, 0.25, 1),
        );
        lastT = m.timeStamp;
        line.add(q);
      },
      () => {
        if (line.segments.length < 2) {
          line.remove();
          return;
        }
        if (!brush) {
          line.simplify(12 / this.view.zoom ** 2 + 0.3);
          this.sel = [line];
          this.commit('Pencil');
          return;
        }
        const pts = line.segments.map((s) => s.point),
          n = pts.length,
          left: Pt[] = [],
          right: Pt[] = [];
        pts.forEach((q, i) => {
          const t = pts[Math.min(n - 1, i + 1)].subtract(pts[Math.max(0, i - 1)]).normalize(),
            ends = Math.min(1, Math.min(i, n - 1 - i) / Math.min(6, n / 3));
          const r = (w / 2) * (0.25 + 1.1 * press[i]) * (0.12 + 0.88 * ends),
            o = new this.scope.Point(-t.y, t.x).multiply(r);
          left.push(q.add(o));
          right.unshift(q.subtract(o));
        });
        line.remove();
        const shape = this.add(new this.scope.Path({ segments: [...left, ...right], closed: true, fillColor: col }));
        shape.simplify(6 / this.view.zoom ** 2 + 0.1);
        this.sel = [shape];
        this.commit('Brush');
      },
    ];
  }
  private startShape(a: Pt): ReturnType<Illustrator['start']> {
    this.select([]);
    let item: Item | null = null;
    const S = this.scope,
      t = this.tool,
      make = (p: Pt, e: PointerEvent) => {
        item?.remove();
        if (t === 'line') {
          let b = p;
          if (e.shiftKey) {
            const v = p.subtract(a);
            v.angle = Math.round(v.angle / 45) * 45;
            b = a.add(v);
          }
          item = new S.Path.Line(a, b);
          this.paint(item);
          item.fillColor = null as unknown as paper.Color;
          item.strokeColor ??= new S.Color(this.style.fill ?? '#11151a');
          item.strokeCap = 'round';
          return;
        }
        let d = p.subtract(a);
        if (e.shiftKey || t === 'polygon' || t === 'star') {
          const m = Math.max(Math.abs(d.x), Math.abs(d.y));
          d = new S.Point(m * (Math.sign(d.x) || 1), m * (Math.sign(d.y) || 1));
        }
        const r = e.altKey ? new S.Rectangle(a.subtract(d), a.add(d)) : new S.Rectangle(a, a.add(d));
        if (t === 'ellipse') item = new S.Path.Ellipse(r);
        else {
          const sh: Shape = t === 'rect' ? { type: 'rect', r: 0 } : t === 'star' ? { type: 'star', n: 5, inner: 45 } : { type: 'polygon', n: 6 };
          item = this.build(sh, r);
          item.data.shape = sh;
        }
        this.paint(item);
      };
    return [
      (p, e) => {
        const q = this.snap(p);
        if (q.getDistance(a) * this.view.zoom > 3) make(q, e);
      },
      () => {
        if (!item) return;
        this.add(item);
        this.sel = [item];
        this.commit(title(t));
        this.setTool('select');
      },
    ];
  }
  private build(s: Shape, r: paper.Rectangle): paper.Path {
    const S = this.scope;
    if (s.type === 'rect') {
      const q = Math.min(s.r ?? 0, r.width / 2, r.height / 2);
      return new S.Path.Rectangle(r, new S.Size(q, q));
    }
    const n = s.n ?? 5,
      pts: Pt[] = [],
      k = s.type === 'star' ? 2 : 1;
    for (let i = 0; i < n * k; i++) {
      const a = (i / (n * k)) * Math.PI * 2 - Math.PI / 2,
        q = k === 2 && i % 2 ? (s.inner ?? 45) / 100 : 1;
      pts.push(new S.Point(Math.cos(a) * q, Math.sin(a) * q));
    }
    const p = new S.Path({ segments: pts, closed: true });
    p.bounds = r;
    return p;
  }
  /** Rebuilds a live shape in place, for example with rounder corners. */
  private reshape(p: paper.Path, s: Shape) {
    const n = this.build(s, p.bounds);
    p.segments = n.segments.map((q) => q.clone());
    n.remove();
    p.data.shape = s;
  }

  // ---------- Object commands ----------
  private objectMenu(): (MenuItem | false)[] {
    const n = this.sel.length,
      one = this.sel[0],
      group = n === 1 && one instanceof this.scope.Group && !(one instanceof this.scope.Layer),
      I = one instanceof this.scope.Raster,
      T = one instanceof this.scope.PointText;
    if (!n)
      return [
        { label: 'Paste', icon: 'clipboard-paste', key: `${modKey}+V`, disabled: !this.clipboard.length, run: () => this.paste() },
        { label: 'Select all', key: `${modKey}+A`, run: () => this.select(this.all()) },
        { label: 'Page settings', run: () => this.newDialog(true) },
      ];
    return [
      {
        label: 'Cut',
        icon: 'scissors',
        key: `${modKey}+X`,
        run: () => {
          this.copy();
          this.del();
        },
      },
      { label: 'Copy', icon: 'copy', key: `${modKey}+C`, run: () => this.copy() },
      { label: 'Paste', icon: 'clipboard-paste', key: `${modKey}+V`, disabled: !this.clipboard.length, run: () => this.paste() },
      { label: 'Duplicate', key: `${modKey}+D`, run: () => this.duplicate() },
      { sep: true, label: '' },
      n > 1 && { label: 'Group', icon: 'group', key: `${modKey}+G`, run: () => this.group() },
      group && { label: one.data.mask ? 'Release the mask' : 'Ungroup', icon: 'ungroup', key: `${modKey}+Shift+G`, run: () => this.ungroup() },
      n > 1 && { label: 'Mask with the top shape', run: () => this.mask() },
      I && { label: 'Trace into shapes', icon: 'wand-sparkles', run: () => this.traceDialog() },
      T && { label: 'Turn text into shapes', run: () => void this.outlineText().catch(fail('Could not turn the text into shapes.')) },
      !I && !T && { label: 'Turn the outline into a shape', run: () => this.expand() },
      { sep: true, label: '' },
      { label: 'Bring to front', key: `${modKey}+Shift+]`, run: () => this.order('front') },
      { label: 'Bring forward', key: `${modKey}+]`, run: () => this.order('up') },
      { label: 'Send backward', key: `${modKey}+[`, run: () => this.order('down') },
      { label: 'Send to back', key: `${modKey}+Shift+[`, run: () => this.order('back') },
      { sep: true, label: '' },
      { label: 'Flip left to right', icon: 'flip-horizontal-2', run: () => this.flip(-1, 1) },
      { label: 'Flip top to bottom', icon: 'flip-vertical-2', run: () => this.flip(1, -1) },
      { sep: true, label: '' },
      {
        label: 'Lock',
        icon: 'lock',
        run: () =>
          this.change('Lock', () => {
            this.sel.forEach((i) => {
              i.locked = true;
            });
            this.sel = [];
          }),
      },
      { label: 'Delete', icon: 'trash-2', key: 'Delete', danger: true, run: () => this.del() },
    ];
  }
  del() {
    if (this.nodes.size && this.tool === 'node') {
      this.change('Delete points', () => {
        this.nodes.forEach((s) => {
          const p = s.path;
          delete this.top(p)?.data.shape;
          s.remove();
          if (p.segments.length < 2) p.remove();
        });
        this.nodes.clear();
      });
      return;
    }
    if (this.sel.length)
      this.change('Delete', () => {
        this.sel.forEach((i) => i.remove());
        this.sel = [];
      });
  }
  copy() {
    if (this.sel.length) this.clipboard = this.ordered().map((i) => i.exportJSON() as string);
  }
  paste() {
    if (this.clipboard.length)
      this.change('Paste', () => {
        this.sel = this.clipboard.map((j) => {
          const i = this.add(this.layer.importJSON(j) as Item);
          i.translate(new this.scope.Point(20, 20));
          return i;
        });
        this.clipboard = this.sel.map((i) => i.exportJSON() as string);
      });
  }
  duplicate() {
    if (this.sel.length)
      this.change('Duplicate', () => {
        this.sel = this.ordered().map((i) => {
          const c = this.add(i.clone() as Item);
          c.translate(new this.scope.Point(20, 20));
          return c;
        });
      });
  }
  private ordered() {
    return [...this.sel].sort((a, b) => a.layer.index - b.layer.index || a.index - b.index);
  }
  group() {
    if (this.sel.length < 2) return;
    this.change('Group', () => {
      const l = this.ordered(),
        g = this.add(new this.scope.Group());
      g.name = 'Group';
      g.insertAbove(l[l.length - 1]);
      g.addChildren(l);
      this.sel = [g];
    });
  }
  ungroup() {
    const gs = this.sel.filter((i): i is paper.Group => i instanceof this.scope.Group);
    if (!gs.length) return;
    this.change('Ungroup', () => {
      this.sel = gs.flatMap((g) => {
        if (g.clipped) g.clipped = false;
        const c = g.removeChildren();
        c.forEach((i) => {
          i.data.id ??= uid('o');
          i.clipMask = false;
        });
        g.parent.insertChildren(g.index, c);
        g.remove();
        return c;
      });
    });
  }
  mask() {
    const l = this.ordered(),
      m = l[l.length - 1];
    if (l.length < 2 || !(m instanceof this.scope.PathItem)) {
      toast('Put a shape on top of what it should mask, then select both.');
      return;
    }
    this.change('Mask', () => {
      const g = this.add(new this.scope.Group());
      g.name = 'Masked';
      g.data.mask = true;
      g.insertAbove(m);
      g.addChildren([m, ...l.slice(0, -1)]);
      g.clipped = true;
      this.sel = [g];
    });
  }
  bool(op: 'unite' | 'subtract' | 'intersect' | 'exclude' | 'divide') {
    const l = this.ordered().filter((i) => i instanceof this.scope.PathItem) as paper.PathItem[];
    if (l.length < 2) {
      toast('Select two or more shapes first.');
      return;
    }
    this.change(title(op), () => {
      let out: paper.PathItem;
      const top = l[l.length - 1],
        style = l[0].style;
      if (op === 'subtract')
        out = l.slice(1).reduce((a, b) => {
          const r = a.subtract(b, { insert: false });
          return r;
        }, l[0] as paper.PathItem);
      else
        out = l
          .slice(1)
          .reduce(
            (a, b) => (op === 'divide' ? (a.divide(b, { insert: false }) as paper.PathItem) : a[op](b, { insert: false })),
            l[0] as paper.PathItem,
          );
      out.style = style;
      out.data = {};
      out.insertAbove(top);
      this.add(out);
      l.forEach((i) => i.remove());
      this.sel = out.isEmpty() ? (out.remove(), []) : [out];
    });
    if (!this.sel.length) toast('Those shapes do not overlap, so nothing was left.');
  }
  align(k: 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom' | 'spreadx' | 'spready') {
    if (!this.sel.length) return;
    this.change('Align', () => {
      const S = this.scope,
        to = this.sel.length > 1 ? this.bounds()! : new S.Rectangle(0, 0, this.board.w, this.board.h);
      if (k === 'spreadx' || k === 'spready') {
        const a = k === 'spreadx' ? 'x' : 'y',
          d = k === 'spreadx' ? 'width' : 'height',
          l = [...this.sel].sort((p, q) => p.bounds[a] - q.bounds[a]),
          gap = (to[d] - l.reduce((s, i) => s + i.bounds[d], 0)) / Math.max(1, l.length - 1);
        let at = to[a];
        l.forEach((i) => {
          i.translate(k === 'spreadx' ? new S.Point(at - i.bounds.x, 0) : new S.Point(0, at - i.bounds.y));
          at += i.bounds[d] + gap;
        });
        return;
      }
      for (const i of this.sel) {
        const b = i.bounds;
        i.translate(
          new S.Point(
            k === 'left' ? to.left - b.left : k === 'center' ? to.center.x - b.center.x : k === 'right' ? to.right - b.right : 0,
            k === 'top' ? to.top - b.top : k === 'middle' ? to.center.y - b.center.y : k === 'bottom' ? to.bottom - b.bottom : 0,
          ),
        );
      }
    });
  }
  order(k: 'front' | 'back' | 'up' | 'down') {
    this.change('Order', () => {
      const l = this.ordered();
      if (k === 'front') l.forEach((i) => i.bringToFront());
      else if (k === 'back') l.reverse().forEach((i) => i.sendToBack());
      else if (k === 'up') l.reverse().forEach((i) => i.nextSibling && i.insertAbove(i.nextSibling));
      else l.forEach((i) => i.previousSibling && i.insertBelow(i.previousSibling));
    });
  }
  private flip(x: number, y: number) {
    const c = this.bounds()!.center;
    this.change('Flip', () => this.sel.forEach((i) => i.scale(x, y, c)));
  }
  /** Replaces a stroked line by the filled shape it covers. */
  expand() {
    const l = this.paths(this.sel).filter((p) => p.strokeColor && p.strokeWidth);
    if (!l.length) {
      toast('This shape has no outline.');
      return;
    }
    this.change('Outline to shape', () => {
      const made = l.map((p) => {
        const o = this.strokeShape(p);
        o.fillColor = p.strokeColor;
        o.insertAbove(p);
        this.add(o);
        if (p.fillColor) {
          p.strokeColor = null as unknown as paper.Color;
        } else p.remove();
        return o;
      });
      this.sel = made;
    });
  }
  private strokeShape(p: paper.Path): paper.PathItem {
    const S = this.scope,
      r = p.strokeWidth / 2,
      step = Math.max(0.5, Math.min(r / 2, 4)),
      pieces: paper.PathItem[] = [];
    for (const c of p.curves) {
      const len = c.length;
      if (!len) continue;
      const k = c.isStraight() ? 1 : Math.max(4, Math.ceil(len / step)),
        A: Pt[] = [],
        B: Pt[] = [];
      for (let i = 0; i <= k; i++) {
        const o = (len * i) / k,
          q = c.getPointAt(o),
          m = c.getNormalAt(o).multiply(r);
        A.push(q.add(m));
        B.unshift(q.subtract(m));
      }
      pieces.push(new S.Path({ segments: [...A, ...B], closed: true, insert: false }));
    }
    p.segments.forEach((s, i) => {
      const end = !p.closed && (i === 0 || i === p.segments.length - 1);
      if (!end || p.strokeCap === 'round') pieces.push(new S.Path.Circle({ center: s.point, radius: r, insert: false }));
    });
    const out = pieces.reduce((a, b) => a.unite(b, { insert: false }));
    if (out instanceof S.Path) out.simplify(0.05);
    else out.children?.forEach((c) => (c as paper.Path).simplify(0.05));
    return out;
  }
  async outlineText() {
    const texts = this.sel.filter((i): i is paper.PointText => i instanceof this.scope.PointText);
    const made: [paper.PointText, string][] = [];
    for (const t of texts) {
      const f = await fontFile(t.fontFamily as string, Number(t.fontWeight) || 400),
        size = t.fontSize as number;
      const lines = t.content.split('\n').map((s, i) => {
        const w = f.getAdvanceWidth(s, size),
          x = t.justification === 'center' ? -w / 2 : t.justification === 'right' ? -w : 0;
        return f.getPath(s, x, i * (t.leading as number), size).toPathData(3);
      });
      made.push([t, lines.join(' ')]);
    }
    this.change('Text to shapes', () => {
      this.sel = made.map(([t, d]) => {
        const p = this.add(new this.scope.CompoundPath({ pathData: d, fillRule: 'nonzero' }));
        p.transform(t.matrix);
        p.fillColor = t.fillColor;
        p.strokeColor = t.strokeColor;
        p.strokeWidth = t.strokeWidth;
        p.opacity = t.opacity;
        p.name = t.content.split('\n')[0];
        p.insertAbove(t);
        t.remove();
        return p;
      });
    });
  }

  // ---------- Pictures ----------
  private raster(url: string, at: Pt | null, w: number, ht: number): Promise<paper.Raster> {
    return new Promise((res, rej) => {
      this.scope.activate();
      const r = this.add(new this.scope.Raster(url));
      r.onLoad = () => {
        this.scope.activate();
        const k = Math.min(1, (this.board.w * 0.9) / w, (this.board.h * 0.9) / ht);
        r.scale(k);
        r.position = at ?? new this.scope.Point(this.board.w / 2, this.board.h / 2);
        r.data.orig = url;
        res(r);
      };
      r.onError = () => {
        r.remove();
        rej(new Error('The picture could not be read.'));
      };
    });
  }
  private async place(refs: FileRef[], at: Pt | null = null) {
    const own = refs.find((r) => ext(r.name) === 'ppart');
    if (own) {
      await this.restore(await textOf(own)).catch(fail('Could not open the drawing.'));
      return;
    }
    const made: Item[] = [];
    for (const r of refs)
      try {
        if (r.kind === 'vector' && /svg$/i.test(r.name)) {
          this.scope.activate();
          const empty = !this.all().length,
            g = this.add(this.project.importSVG(await textOf(r), { expandShapes: true, insert: true } as any) as paper.Group);
          g.name = r.name.replace(/\.[^.]+$/, '');
          if (g.clipped && g.children[0]?.clipMask) {
            g.clipped = false;
            g.children[0].remove();
          }
          const b = g.bounds;
          if (empty && this.hist.length === 1) {
            const v = /viewBox="\s*[-\d.]+[ ,]+[-\d.]+[ ,]+([\d.]+)[ ,]+([\d.]+)/.exec(await textOf(r));
            this.board = { name: g.name, w: Math.round(v ? +v[1] : b.right), h: Math.round(v ? +v[2] : b.bottom), back: this.board.back };
            this.fit();
          } else {
            const k = Math.min(1, this.board.w / b.width, this.board.h / b.height);
            g.scale(k);
            g.position = at ?? new this.scope.Point(this.board.w / 2, this.board.h / 2);
          }
          made.push(g);
        } else if (['image', 'raw', 'vector'].includes(r.kind)) {
          const c = await renderRef(r, 4096),
            blob = await c.convertToBlob({ type: 'image/png' }),
            url = URL.createObjectURL(blob);
          this.pics.set(url, { blob, from: r.name });
          const i = await this.raster(url, at, c.width, c.height);
          i.name = r.name;
          made.push(i);
        } else toast(`Illustrator opens pictures and SVG drawings, not ${r.name}.`, { kind: 'bad' });
      } catch (e) {
        fail(`Could not place ${r.name}.`)(e);
      }
    if (made.length) {
      this.sel = made;
      this.setTool('select');
      this.commit('Place');
    }
  }
  open = (refs: FileRef[]) => {
    void this.place(refs);
  };
  private async pick() {
    await this.place(
      await pickFiles({ filters: [{ name: 'Drawings and pictures', extensions: ['ppart', ...FILTERS.pictures.extensions] }, FILTERS.all] }),
    );
  }

  private engine: Engine | null = null;
  private devTimer = 0;
  private adjust(r: paper.Raster, d: Develop, done: boolean) {
    r.data.dev = d;
    clearTimeout(this.devTimer);
    this.devTimer = window.setTimeout(
      async () => {
        const src = this.pics.get(r.data.orig);
        if (!src) return;
        this.engine ??= new Engine(new OffscreenCanvas(8, 8));
        const b = await createImageBitmap(src.blob);
        this.engine.setSource(b, b.width, b.height);
        const c = isNeutral(d) ? null : this.engine.exportCanvas(d);
        b.close();
        const blob = c ? await c.convertToBlob({ type: 'image/png' }) : null,
          url = blob ? URL.createObjectURL(blob) : (r.data.orig as string);
        if (blob) this.pics.set(url, { blob, from: src.from });
        const m = r.matrix.clone();
        await new Promise<void>((ok) => {
          r.onLoad = () => ok();
          r.source = url;
        });
        r.matrix = m;
        if (done) this.commit('Adjust the picture');
      },
      done ? 0 : 90,
    );
  }
  private traceDialog() {
    const r = this.sel[0];
    if (!(r instanceof this.scope.Raster)) return;
    let n = 8,
      detail = 60;
    dialog(
      'Trace into shapes',
      [
        h(
          'div',
          { class: 'form' },
          h('p', { class: 'dim' }, 'Makes clean shapes from the picture, one set for each colour. Logos and drawings work best.'),
          slider('Colours', { min: 2, max: 24, value: n, def: 8, onInput: (v) => (n = v) }),
          slider('Detail', { min: 10, max: 100, value: detail, def: 60, onInput: (v) => (detail = v) }),
        ),
      ],
      {
        actions: (close) => [
          btn('Cancel', close),
          btn(
            'Trace',
            () => {
              close();
              this.traceNow(r, n, detail);
            },
            { kind: 'solid' },
          ),
        ],
      },
    );
  }
  traceNow(r: paper.Raster, colours: number, detail: number) {
    const k = Math.min(1, (300 + detail * 12) / Math.max(r.width, r.height)),
      c = new OffscreenCanvas(Math.max(1, Math.round(r.width * k)), Math.max(1, Math.round(r.height * k))),
      x = c.getContext('2d')!;
    x.imageSmoothingQuality = 'high';
    x.drawImage(r.canvas ?? (r.image as CanvasImageSource), 0, 0, c.width, c.height);
    const found = trace(x.getImageData(0, 0, c.width, c.height), colours, 4 + (100 - detail) / 2);
    this.change('Trace', () => {
      const S = this.scope,
        g = this.add(new S.Group());
      g.name = 'Traced';
      // The main colour fills the whole area first, so no gaps show between shapes.
      if (found[0]?.solid) {
        const q = new S.Path.Rectangle(new S.Rectangle(0, 0, c.width, c.height));
        q.fillColor = new S.Color(found[0].color);
        q.name = 'Backing';
        g.addChild(q);
      }
      for (const f of found) {
        const p = new S.CompoundPath({ fillColor: f.color, fillRule: 'nonzero', strokeColor: f.color, strokeWidth: 0.6, strokeJoin: 'round' });
        for (const l of f.loops) {
          const q = new S.Path({ segments: l.filter((_, i) => l.length < 12 || i % 2 === 0), closed: true, insert: false });
          if (Math.abs(area(l)) > 6) q.simplify(0.4 + (100 - detail) / 60);
          p.addChild(q);
        }
        p.name = f.color;
        g.addChild(p);
      }
      g.applyMatrix = true;
      const m = r.matrix
        .clone()
        .scale(1 / k, 1 / k)
        .translate(new S.Point(-c.width / 2, -c.height / 2));
      g.transform(m);
      g.insertAbove(r);
      r.remove();
      this.sel = [g];
    });
    toast(`Made ${found.reduce((s, f) => s + f.loops.length, 0)} shapes in ${found.length} colours.`, { kind: 'ok' });
  }

  // ---------- Panels ----------
  private hex(c: paper.Color | null | undefined) {
    return c ? (c.type === 'gradient' ? c.gradient!.stops[0].color.toCSS(true) : c.toCSS(true)) : null;
  }
  private targets(): Item[] {
    return this.sel
      .flatMap((i) => (i.children && !(i instanceof this.scope.CompoundPath) ? this.leaves(i) : [i]))
      .filter((i) => !(i instanceof this.scope.Raster) && !i.clipMask);
  }
  private leaves(i: Item): Item[] {
    return i.children && !(i instanceof this.scope.CompoundPath) ? i.children.flatMap((c) => this.leaves(c)) : [i];
  }
  private editText() {
    requestAnimationFrame(() => {
      const t = this.props.querySelector('textarea');
      t?.focus();
      t?.select();
    });
  }

  private paintSection(kind: 'fill' | 'stroke') {
    const key = kind === 'fill' ? 'fillColor' : 'strokeColor',
      l = this.targets(),
      c = l.length ? l[0][key] : null,
      now = l.length ? this.hex(c) : this.style[kind],
      S = this.scope;
    const type = c?.type === 'gradient' ? (c.gradient!.radial ? 'radial' : 'linear') : now ? 'solid' : 'none';
    const set = (v: string | null, done = true) => {
      this.style[kind] = v;
      l.forEach((i) => {
        i[key] = (v ? new S.Color(v) : null) as paper.Color;
        if (kind === 'stroke' && v && !i.strokeWidth) i.strokeWidth = this.style.width;
      });
      if (done) {
        if (l.length) this.commit(kind === 'fill' ? 'Fill' : 'Outline');
        else this.drawProps();
      }
    };
    const input = (v: string, on: (v: string, done: boolean) => void, label: string) =>
      h('input', {
        type: 'color',
        value: v,
        'aria-label': label,
        oninput: (e: Event) => on((e.target as HTMLInputElement).value, false),
        onchange: (e: Event) => on((e.target as HTMLInputElement).value, true),
      });
    const grad = (stops: [string, number][], radial: boolean, angle: number) =>
      l.forEach((i) => {
        const b = i.bounds,
          v = new S.Point({ angle, length: 1 } as any),
          half = (Math.abs(v.x) * b.width + Math.abs(v.y) * b.height) / 2;
        i[key] = new S.Color({
          gradient: { stops: stops.map(([a, o]) => [new S.Color(a), o]), radial },
          origin: radial ? b.center : b.center.subtract(v.multiply(half)),
          destination: radial ? b.center.add(new S.Point(Math.max(b.width, b.height) / 2, 0)) : b.center.add(v.multiply(half)),
        } as any);
        i.data['a' + kind] = angle;
      });
    const body: (Node | false | null)[] = [
      segmented(
        [
          { id: 'none', label: 'None' },
          { id: 'solid', label: 'Colour' },
          ...(l.length
            ? [
                { id: 'linear', label: 'Gradient' },
                { id: 'radial', label: 'Round' },
              ]
            : []),
        ],
        () => type,
        (v) => {
          if (v === 'none') set(null);
          else if (v === 'solid') set(now ?? (kind === 'fill' ? '#4483ff' : '#11151a'));
          else {
            this.change('Gradient', () =>
              grad(
                [
                  [now ?? '#4483ff', 0],
                  ['#11151a', 1],
                ],
                v === 'radial',
                90,
              ),
            );
          }
        },
      ),
    ];
    if (type === 'solid')
      body.push(
        h(
          'div',
          { class: 'row il-col' },
          input(now!, (v, d) => set(v, d), kind === 'fill' ? 'Fill colour' : 'Outline colour'),
          h('input', {
            class: 'text num',
            value: now!,
            'aria-label': 'Colour code',
            onchange: (e: Event) => {
              const v = (e.target as HTMLInputElement).value.trim();
              if (/^#?[\da-f]{3}([\da-f]{3})?$/i.test(v)) set(v[0] === '#' ? v : '#' + v);
              else this.drawProps();
            },
          }),
        ),
      );
    if (type === 'linear' || type === 'radial') {
      const stops = c!.gradient!.stops.map((s, i, a) => [s.color.toCSS(true), s.offset ?? i / (a.length - 1)] as [string, number]);
      let angle = Number(l[0].data['a' + kind] ?? 90);
      const put = (done: boolean) => {
        this.scope.activate();
        grad(stops, type === 'radial', angle);
        if (done) this.commit('Gradient');
      };
      body.push(
        h('div', { class: 'il-grad', style: { background: `linear-gradient(90deg, ${stops.map(([a, o]) => `${a} ${o * 100}%`).join(', ')})` } }),
      );
      stops.forEach((s, i) =>
        body.push(
          h(
            'div',
            { class: 'il-stop' },
            input(
              s[0],
              (v, d) => {
                s[0] = v;
                put(d);
              },
              `Colour ${i + 1}`,
            ),
            slider(`Colour ${i + 1}`, {
              min: 0,
              max: 100,
              value: Math.round(s[1] * 100),
              def: Math.round(s[1] * 100),
              unit: '%',
              onInput: (v) => {
                s[1] = v / 100;
                put(false);
              },
              onCommit: () => put(true),
            }),
            stops.length > 2
              ? btn(
                  'Remove this colour',
                  () => {
                    stops.splice(i, 1);
                    put(true);
                  },
                  { icon: 'x', iconOnly: true },
                )
              : null,
          ),
        ),
      );
      if (stops.length < 6)
        body.push(
          btn(
            'Add a colour',
            () => {
              stops.push([stops[stops.length - 1][0], 1]);
              stops.sort((a, b) => a[1] - b[1]);
              stops.forEach((s, i) => (s[1] = i / (stops.length - 1)));
              put(true);
            },
            { icon: 'plus', cls: 'small' },
          ),
        );
      if (type === 'linear')
        body.push(
          slider('Angle', {
            min: 0,
            max: 360,
            value: angle,
            def: 90,
            unit: '°',
            onInput: (v) => {
              angle = v;
              put(false);
            },
            onCommit: () => put(true),
          }),
        );
    }
    if (kind === 'fill' && type !== 'linear' && type !== 'radial')
      body.push(
        h(
          'div',
          { class: 'il-sw' },
          SWATCHES.map((s) =>
            h('button', {
              type: 'button',
              style: { background: s },
              'aria-label': s,
              'data-tip': s,
              onclick: (e: MouseEvent) => {
                if (e.altKey || e.shiftKey) {
                  this.style.stroke = s;
                  l.forEach((i) => {
                    i.strokeColor = new S.Color(s);
                    if (!i.strokeWidth) i.strokeWidth = this.style.width;
                  });
                  if (l.length) this.commit('Outline');
                  else this.drawProps();
                } else set(s);
              },
            }),
          ),
        ),
      );
    if (kind === 'stroke' && type !== 'none') {
      const w = l.length ? l[0].strokeWidth : this.style.width,
        live = (what: string, f: (i: Item) => void) => ({ go: () => l.forEach(f), end: () => l.length && this.commit(what) });
      body.push(
        slider('Width', {
          min: 0.5,
          max: Math.max(60, Math.ceil(w)),
          step: 0.5,
          value: w,
          def: 4,
          onInput: (v) => {
            this.style.width = v;
            live('Width', (i) => (i.strokeWidth = v)).go();
          },
          onCommit: () => live('Width', () => {}).end(),
        }),
      );
      if (l.length && this.ctx.pro)
        body.push(
          h(
            'div',
            { class: 'field' },
            h('span', null, 'Ends'),
            segmented(
              [
                { id: 'butt', label: 'Flat' },
                { id: 'round', label: 'Round' },
                { id: 'square', label: 'Square' },
              ],
              () => (l[0].strokeCap ?? 'butt') as string,
              (v) => this.change('Ends', () => l.forEach((i) => (i.strokeCap = v))),
            ),
          ),
          h(
            'div',
            { class: 'field' },
            h('span', null, 'Corners'),
            segmented(
              [
                { id: 'miter', label: 'Sharp' },
                { id: 'round', label: 'Round' },
                { id: 'bevel', label: 'Cut' },
              ],
              () => (l[0].strokeJoin ?? 'miter') as string,
              (v) => this.change('Corners', () => l.forEach((i) => (i.strokeJoin = v))),
            ),
          ),
          h(
            'div',
            { class: 'field' },
            h('span', null, 'Dashes'),
            select(
              'Dashes',
              [
                { id: '', label: 'None' },
                { id: '1 2', label: 'Dots' },
                { id: '3 2', label: 'Short' },
                { id: '6 3', label: 'Long' },
                { id: '6 2 1 2', label: 'Dash and dot' },
              ],
              String(l[0].data.dash ?? ''),
              (v) =>
                this.change('Dashes', () =>
                  l.forEach((i) => {
                    i.data.dash = v;
                    i.dashArray = v ? v.split(' ').map((q) => Number(q) * Math.max(1, i.strokeWidth)) : [];
                    if (v === '1 2') i.strokeCap = 'round';
                  }),
                ),
            ),
          ),
        );
    }
    return section(kind === 'fill' ? 'Fill' : 'Outline', body, { id: 'il-' + kind });
  }

  private drawProps() {
    const n = this.sel.length,
      one = n === 1 ? this.sel[0] : null,
      S = this.scope,
      P: Node[] = [],
      pro = this.ctx.pro,
      b = this.bounds();
    const pic = one instanceof S.Raster ? one : null,
      text = one instanceof S.PointText ? one : null,
      shape = one?.data.shape as Shape | undefined;
    if (!n && this.tool === 'select' && !this.all().length)
      P.push(
        h(
          'div',
          { class: 'empty small' },
          art('illustrator'),
          h('h2', null, 'Start drawing'),
          h('p', null, 'Pick a shape or the pen on the left, or bring in a picture.'),
          btn('Choose a page size', () => this.newDialog(true)),
        ),
      );
    if (text) {
      const ta = h('textarea', { class: 'text', rows: 3, 'aria-label': 'Text' }) as HTMLTextAreaElement;
      ta.value = text.content;
      ta.oninput = () => {
        text.content = ta.value;
        this.redraw();
      };
      ta.onchange = () => this.commit('Text');
      ta.onkeydown = (e) => {
        if (e.key === 'Escape') ta.blur();
      };
      const fam = select(
        'Font',
        [...new Set([text.fontFamily as string, ...this.fonts])].map((f) => ({ id: f, label: f })),
        text.fontFamily as string,
        (v) =>
          this.change('Font', () => {
            text.fontFamily = v;
          }),
      );
      P.push(
        section('Text', [
          ta,
          h(
            'div',
            { class: 'row' },
            fam,
            btn(
              'Show every font on this computer',
              () =>
                void fontFamilies().then((f) => {
                  this.fonts = f;
                  this.drawProps();
                  toast(`${f.length} fonts ready.`);
                }),
              { icon: 'list-plus', iconOnly: true },
            ),
          ),
          slider('Size', {
            min: 4,
            max: Math.max(400, Math.round(this.board.h / 2)),
            value: Math.round(text.fontSize as number),
            def: Math.round(text.fontSize as number),
            onInput: (v) => {
              text.leading = ((text.leading as number) / (text.fontSize as number)) * v;
              text.fontSize = v;
              this.redraw();
            },
            onCommit: () => this.commit('Text size'),
          }),
          slider('Weight', {
            min: 100,
            max: 900,
            step: 100,
            value: Number(text.fontWeight) || 400,
            def: 400,
            onInput: (v) => {
              text.fontWeight = v;
              this.redraw();
            },
            onCommit: () => this.commit('Weight'),
          }),
          slider('Line spacing', {
            min: 70,
            max: 250,
            value: Math.round(((text.leading as number) / (text.fontSize as number)) * 100),
            def: 115,
            unit: '%',
            onInput: (v) => {
              text.leading = ((text.fontSize as number) * v) / 100;
              this.redraw();
            },
            onCommit: () => this.commit('Line spacing'),
          }),
          h(
            'div',
            { class: 'row' },
            segmented(
              [
                { id: 'left', label: 'Left', icon: 'text-align-start' },
                { id: 'center', label: 'Centre', icon: 'text-align-center' },
                { id: 'right', label: 'Right', icon: 'text-align-end' },
              ],
              () => (text.justification as string) ?? 'left',
              (v) =>
                this.change('Align text', () => {
                  const c = text.bounds.center;
                  text.justification = v;
                  text.bounds.center = c;
                  text.position = c;
                }),
            ),
            btn('Turn into shapes', () => void this.outlineText().catch(fail('Could not turn the text into shapes.')), { cls: 'small' }),
          ),
        ]),
      );
    }
    if (shape && one instanceof S.Path) {
      const up = (f: () => void) => {
        f();
        this.reshape(one, shape);
        this.redraw();
      };
      P.push(
        section('Shape', [
          shape.type === 'rect' &&
            slider('Round corners', {
              min: 0,
              max: Math.round(Math.min(one.bounds.width, one.bounds.height) / 2),
              value: shape.r ?? 0,
              onInput: (v) => up(() => (shape.r = v)),
              onCommit: () => this.commit('Round corners'),
            }),
          shape.type !== 'rect' &&
            slider(shape.type === 'star' ? 'Points' : 'Sides', {
              min: 3,
              max: 24,
              value: shape.n ?? 5,
              def: shape.type === 'star' ? 5 : 6,
              onInput: (v) => up(() => (shape.n = v)),
              onCommit: () => this.commit('Shape'),
            }),
          shape.type === 'star' &&
            slider('Depth', {
              min: 5,
              max: 95,
              value: 100 - (shape.inner ?? 45),
              def: 55,
              onInput: (v) => up(() => (shape.inner = 100 - v)),
              onCommit: () => this.commit('Shape'),
            }),
        ]),
      );
    }
    if (this.tool === 'node' && n)
      P.push(
        section('Points', [
          h(
            'p',
            { class: 'dim' },
            this.nodes.size ? `${this.nodes.size} selected` : 'Click a point to select it. Hold Alt and click the line to add one.',
          ),
          this.nodes.size > 0 &&
            h(
              'div',
              { class: 'row il-wrap' },
              btn('Smooth', () => this.nodeOp('Smooth points', (s) => s.smooth({ type: 'catmull-rom', factor: 0.5 } as any)), { cls: 'small' }),
              btn('Corner', () => this.nodeOp('Corner points', (s) => s.clearHandles()), { cls: 'small' }),
              btn('Delete', () => this.del(), { cls: 'small' }),
            ),
          h(
            'div',
            { class: 'row il-wrap' },
            btn(
              'Simplify the path',
              () =>
                this.change('Simplify', () => {
                  this.paths(this.sel).forEach((p) => p.simplify(2.5 / this.view.zoom));
                  this.nodes.clear();
                }),
              { cls: 'small' },
            ),
            btn('Open or close', () => this.change('Open or close', () => this.paths(this.sel).forEach((p) => (p.closed = !p.closed))), {
              cls: 'small',
            }),
          ),
        ]),
      );
    if (n > 1 && this.sel.filter((i) => i instanceof S.PathItem).length > 1) {
      const o = (l: string, i: string, k: Parameters<Illustrator['bool']>[0]) => btn(l, () => this.bool(k), { icon: i, iconOnly: true });
      P.push(
        section('Combine shapes', [
          h(
            'div',
            { class: 'row' },
            o('Join together', 'squares-unite', 'unite'),
            o('Cut out the shapes on top', 'squares-subtract', 'subtract'),
            o('Keep only the overlap', 'squares-intersect', 'intersect'),
            o('Remove the overlap', 'squares-exclude', 'exclude'),
            o('Split along every edge', 'grid-2x2', 'divide'),
          ),
        ]),
      );
    }
    if (!pic) {
      P.push(this.paintSection('fill'), this.paintSection('stroke'));
    }
    if (pic) {
      const adj = adjustPanel({
        get: () => (pic.data.dev as Develop) ?? defaults(),
        set: (d, done) => this.adjust(pic, clone(d), done),
        engine: () => (this.engine ??= new Engine(new OffscreenCanvas(8, 8))),
        parts: ['looks', 'light', 'color', 'curve', 'effects'],
      });
      adj.setPro(pro);
      P.push(section('Picture', [btn('Trace into shapes', () => this.traceDialog(), { icon: 'wand-sparkles' })]), adj.el);
    }
    if (n && b) {
      const num = (l: string, v: number, f: (v: number) => void) =>
          h(
            'label',
            { class: 'il-num' },
            h('span', null, l),
            h('input', {
              class: 'text num',
              value: String(Math.round(v * 100) / 100),
              inputmode: 'decimal',
              'aria-label': l,
              onchange: (e: Event) => {
                const q = Number((e.target as HTMLInputElement).value);
                if (Number.isFinite(q)) this.change('Position', () => f(q));
                else this.drawProps();
              },
            }),
          ),
        all = (f: (i: Item) => void) => this.sel.forEach(f),
        al = (l: string, i: string, k: Parameters<Illustrator['align']>[0]) => btn(l, () => this.align(k), { icon: i, iconOnly: true });
      P.push(
        section(
          'Position',
          [
            h(
              'div',
              { class: 'row' },
              al('Align left', 'align-start-vertical', 'left'),
              al('Align centres', 'align-center-vertical', 'center'),
              al('Align right', 'align-end-vertical', 'right'),
              al('Align top', 'align-start-horizontal', 'top'),
              al('Align middles', 'align-center-horizontal', 'middle'),
              al('Align bottom', 'align-end-horizontal', 'bottom'),
              n > 2 && al('Equal gaps across', 'align-horizontal-space-between', 'spreadx'),
              n > 2 && al('Equal gaps down', 'align-vertical-space-between', 'spready'),
            ),
            pro &&
              h(
                'div',
                { class: 'il-nums' },
                num('X', b.x, (v) => all((i) => i.translate(new S.Point(v - b.x, 0)))),
                num('Y', b.y, (v) => all((i) => i.translate(new S.Point(0, v - b.y)))),
                num('W', b.width, (v) => v > 0 && all((i) => i.scale(v / b.width, 1, b.topLeft))),
                num('H', b.height, (v) => v > 0 && all((i) => i.scale(1, v / b.height, b.topLeft))),
                num('Turn', 0, (v) =>
                  all((i) => {
                    i.rotate(v, b.center);
                    delete i.data.shape;
                  }),
                ),
              ),
            slider('Opacity', {
              min: 0,
              max: 100,
              value: Math.round(this.sel[0].opacity * 100),
              def: 100,
              unit: '%',
              onInput: (v) => all((i) => (i.opacity = v / 100)),
              onCommit: () => this.commit('Opacity'),
            }),
            pro &&
              h(
                'div',
                { class: 'field' },
                h('span', null, 'Blend'),
                select(
                  'Blend',
                  BLENDS.map((q) => ({ id: q, label: title(q) })),
                  this.sel[0].blendMode as string,
                  (v) => this.change('Blend', () => all((i) => (i.blendMode = v))),
                ),
              ),
          ],
          { id: 'il-pos' },
        ),
      );
    }
    fill(this.props, P);
  }

  private nameOf(i: Item): [string, string] {
    const S = this.scope,
      sh = i.data.shape as Shape | undefined;
    if (i instanceof S.PointText) return [i.content.split('\n')[0] || 'Text', 'type'];
    if (i instanceof S.Raster) return [i.name || 'Picture', 'image'];
    if (i instanceof S.CompoundPath) return [i.name || 'Combined shape', 'squares-unite'];
    if (i instanceof S.Group) return [i.name || 'Group', 'group'];
    return [i.name || (sh ? title(sh.type === 'rect' ? 'rectangle' : sh.type) : 'Shape'), 'spline'];
  }
  private drawLayers() {
    const flag = (i: Item, k: 'visible' | 'locked') => {
      const on = k === 'visible' ? i.visible : i.locked;
      return btn(
        k === 'visible' ? (on ? 'Hide' : 'Show') : on ? 'Unlock' : 'Lock',
        (e) => {
          e.stopPropagation();
          this.change(k === 'visible' ? 'Show or hide' : 'Lock', () => {
            i[k] = !i[k];
            if (!i.visible || i.locked) this.sel = this.sel.filter((q) => q !== i && q.layer !== i);
          });
        },
        {
          icon: k === 'visible' ? (on ? 'eye' : 'eye-off') : on ? 'lock' : 'lock-open',
          iconOnly: true,
          cls: on === (k === 'visible') ? 'il-quiet' : '',
        },
      );
    };
    let drag: Item | null = null;
    const row = (i: Item, layer: boolean) => {
      const [nm, ic] = layer ? [i.name || 'Layer', 'layers'] : this.nameOf(i),
        on = layer ? i === this.layer && !this.sel.length : this.sel.includes(i);
      const e = h(
        'div',
        {
          class: 'layer' + (layer ? ' il-lay' : ' il-obj') + (i.visible ? '' : ' off'),
          role: 'option',
          tabindex: '0',
          'aria-selected': String(on),
          draggable: true,
          onclick: (ev: MouseEvent) => {
            if (layer) {
              this.project.layers.forEach((l) => delete l.data.active);
              (i as paper.Layer).activate();
              i.data.active = true;
              this.select([]);
            } else if (!i.locked && i.visible)
              this.select(
                ev.shiftKey || ev.ctrlKey || ev.metaKey ? (this.sel.includes(i) ? this.sel.filter((q) => q !== i) : [...this.sel, i]) : [i],
              );
          },
          ondblclick: () =>
            void prompt('Rename', nm).then(
              (v) =>
                v &&
                this.change('Rename', () => {
                  i.name = v;
                }),
            ),
          ondragstart: (ev: DragEvent) => {
            drag = i;
            ev.dataTransfer!.setData('text/x-obj', '1');
          },
          ondragover: (ev: DragEvent) => {
            if (drag && drag !== i) {
              ev.preventDefault();
              e.classList.add('over');
            }
          },
          ondragleave: () => e.classList.remove('over'),
          ondrop: (ev: DragEvent) => {
            ev.preventDefault();
            ev.stopPropagation();
            const d = drag;
            drag = null;
            if (!d || d === i) return;
            const isLay = d instanceof this.scope.Layer;
            if (isLay && !layer) return;
            this.change('Reorder', () => {
              if (layer && !isLay) (i as paper.Layer).addChild(d);
              else d.insertAbove(i);
            });
          },
          oncontextmenu: (ev: MouseEvent) => {
            ev.preventDefault();
            if (layer)
              menu({ x: ev.clientX, y: ev.clientY }, [
                {
                  label: 'Delete layer',
                  icon: 'trash-2',
                  danger: true,
                  disabled: this.project.layers.length < 2,
                  run: () =>
                    this.change('Delete layer', () => {
                      i.remove();
                      this.project.layers[this.project.layers.length - 1].activate();
                    }),
                },
              ]);
            else {
              if (!this.sel.includes(i)) this.select([i]);
              menu({ x: ev.clientX, y: ev.clientY }, this.objectMenu());
            }
          },
        },
        icon(ic),
        h('span', null, nm),
        h('i', { class: 'grow' }),
        flag(i, 'locked'),
        flag(i, 'visible'),
      );
      return e;
    };
    fill(
      this.list,
      [...this.project.layers].reverse().map((l) => [
        row(l, true),
        [...l.children]
          .reverse()
          .slice(0, 300)
          .map((c) => row(c, false)),
      ]),
    );
  }

  // ---------- Files ----------
  private newDialog(change = false) {
    let w = this.board.w,
      ht = this.board.h,
      back: string | null = this.board.back;
    const wi = h('input', { class: 'text num', type: 'number', min: 1, max: 30000, value: String(w), 'aria-label': 'Width' }) as HTMLInputElement,
      hi = h('input', { class: 'text num', type: 'number', min: 1, max: 30000, value: String(ht), 'aria-label': 'Height' }) as HTMLInputElement;
    const col = h('input', {
        type: 'color',
        value: back ?? '#ffffff',
        'aria-label': 'Paper colour',
        oninput: () => (back = col.value),
      }) as HTMLInputElement,
      clear = toggle(
        'See-through paper',
        () => back === null,
        (v) => {
          back = v ? null : col.value;
        },
      );
    const name = h('input', { class: 'text', value: change ? this.board.name : 'Untitled drawing', 'aria-label': 'Name' }) as HTMLInputElement;
    dialog(
      change ? 'Page settings' : 'New drawing',
      [
        h(
          'div',
          { class: 'form' },
          h(
            'div',
            { class: 'il-sizes' },
            SIZES.map(([n, a, b, note]) =>
              h(
                'button',
                {
                  type: 'button',
                  class: 'choice',
                  onclick: () => {
                    wi.value = String(a);
                    hi.value = String(b);
                  },
                },
                h('i', { style: { aspectRatio: `${a} / ${b}` } }),
                n,
                h('small', { class: 'dim' }, note),
              ),
            ),
          ),
          h('div', { class: 'field' }, h('span', null, 'Name'), name),
          h('div', { class: 'field' }, h('span', null, 'Size in pixels'), h('div', { class: 'row' }, wi, h('span', null, '×'), hi)),
          h('div', { class: 'field' }, h('span', null, 'Paper colour'), col),
          clear,
        ),
      ],
      {
        wide: true,
        actions: (close) => [
          btn('Cancel', close),
          btn(
            change ? 'Use this page' : 'Start',
            async () => {
              w = clamp(Math.round(+wi.value) || 1000, 1, 30000);
              ht = clamp(Math.round(+hi.value) || 1000, 1, 30000);
              if (
                !change &&
                this.all().length &&
                !(await ask('Start a new drawing?', 'Save the current one first if you want to keep it.', 'Start new'))
              )
                return;
              close();
              this.scope.activate();
              if (!change) {
                this.project.clear();
                new this.scope.Layer({ name: 'Layer 1' });
                this.sel = [];
                this.hist = [];
                this.at = -1;
              }
              this.board = { name: name.value.trim() || 'Untitled drawing', w, h: ht, back };
              this.fit();
              this.commit(change ? 'Page settings' : 'New drawing');
            },
            { kind: 'solid' },
          ),
        ],
      },
    );
  }
  /** The whole drawing as text. Pictures go inside it, so a saved file works on any device. */
  async serialize(): Promise<string> {
    const json = this.project.exportJSON({ precision: 4 }) as string,
      used = [...this.pics].filter(([u]) => json.includes(u)),
      pics: Record<string, { data: string; from: string }> = {};
    for (const [u, p] of used)
      pics[u] = {
        from: p.from,
        data: await new Promise<string>((ok) => {
          const f = new FileReader();
          f.onload = () => ok(f.result as string);
          f.readAsDataURL(p.blob);
        }),
      };
    return JSON.stringify({ propixel: 'art', version: 1, board: this.board, pics, art: json });
  }
  async restore(text: string) {
    const j = JSON.parse(text);
    if (j.propixel !== 'art') throw new Error('This is not an Illustrator drawing.');
    let artText = j.art as string;
    for (const [u, p] of Object.entries(j.pics as Record<string, { data: string; from: string }>)) {
      const blob = await (await fetch(p.data)).blob(),
        n = URL.createObjectURL(blob);
      this.pics.set(n, { blob, from: p.from });
      artText = artText.split(u).join(n);
    }
    this.read(artText, j.board);
    this.hist = [];
    this.at = -1;
    this.fit();
    this.commit('Open');
  }
  private async save() {
    try {
      const f = await saveAs(this.board.name + '.ppart', await this.serialize());
      if (f) {
        this.board.name = f.name.replace(/\.ppart$/, '');
        this.ctx.setTitle(this.board.name);
        toast(`Saved ${f.name}.`, { kind: 'ok' });
      }
    } catch (e) {
      fail('Could not save.')(e);
    }
  }

  async svg(): Promise<string> {
    this.scope.activate();
    const S = this.scope,
      el = this.project.exportSVG({ bounds: new S.Rectangle(0, 0, this.board.w, this.board.h), precision: 3 } as any) as SVGElement;
    el.setAttribute('viewBox', `0 0 ${this.board.w} ${this.board.h}`);
    el.setAttribute('width', String(this.board.w));
    el.setAttribute('height', String(this.board.h));
    if (this.board.back) {
      const r = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      r.setAttribute('width', '100%');
      r.setAttribute('height', '100%');
      r.setAttribute('fill', this.board.back);
      el.prepend(r);
    }
    for (const i of el.querySelectorAll('image')) {
      const u = i.getAttribute('href') ?? i.getAttribute('xlink:href') ?? '',
        p = this.pics.get(u);
      if (!p) continue;
      const d = await new Promise<string>((ok) => {
        const f = new FileReader();
        f.onload = () => ok(f.result as string);
        f.readAsDataURL(p.blob);
      });
      i.setAttribute('href', d);
      i.removeAttribute('xlink:href');
    }
    return new XMLSerializer().serializeToString(el);
  }
  async render(k: number, clear = false): Promise<OffscreenCanvas> {
    this.scope.activate();
    const w = Math.max(1, Math.round(this.board.w * k)),
      ht = Math.max(1, Math.round(this.board.h * k)),
      c = document.createElement('canvas'),
      out = new OffscreenCanvas(w, ht),
      x = out.getContext('2d')!;
    // A second paper project draws the page at the chosen size, without the view on screen moving.
    const s = new paper.PaperScope();
    s.setup(c);
    s.view.viewSize = new s.Size(w, ht);
    const ratio = c.width / w;
    s.project.importJSON(this.project.exportJSON({ precision: 5 }) as string);
    await Promise.all(
      s.project.getItems({ class: s.Raster }).map(
        (r) =>
          new Promise<void>((ok) => {
            if ((r as paper.Raster).loaded) ok();
            else {
              (r as paper.Raster).onLoad = () => ok();
              (r as paper.Raster).onError = () => ok();
            }
          }),
      ),
    );
    s.view.zoom = k;
    s.view.center = new s.Point(this.board.w / 2, this.board.h / 2);
    s.view.update();
    if (this.board.back && !clear) {
      x.fillStyle = this.board.back;
      x.fillRect(0, 0, w, ht);
    }
    x.imageSmoothingQuality = 'high';
    x.drawImage(c, 0, 0, w * ratio, ht * ratio, 0, 0, w, ht);
    s.project.remove();
    this.scope.activate();
    return out;
  }
  async exportAs(type: 'svg' | 'pdf' | 'png' | 'jpeg' | 'webp', k = 1, clear = false): Promise<{ name: string; data: Blob | string }> {
    const n = this.board.name;
    if (type === 'svg') return { name: n + '.svg', data: await this.svg() };
    if (type === 'pdf')
      return {
        name: n + '.pdf',
        data: new Blob([await desktop!.call('svg-pdf', await this.svg(), this.board.w, this.board.h)], { type: 'application/pdf' }),
      };
    return {
      name: `${n}.${type === 'jpeg' ? 'jpg' : type}`,
      data: await encodeCanvas(await this.render(k, clear && type !== 'jpeg'), { type, quality: 94 }),
    };
  }
  private exportDialog() {
    const o = { type: 'svg' as 'svg' | 'pdf' | 'png' | 'jpeg' | 'webp', k: '1', clear: false, ...load('art.export', {}) };
    const note = h('p', { class: 'dim' }),
      size = h(
        'div',
        { class: 'field' },
        h('span', null, 'Size'),
        select(
          'Size',
          [1, 2, 4, 8].map((k) => ({ id: String(k), label: `${this.board.w * k} × ${this.board.h * k}` })),
          o.k,
          (v) => (o.k = v),
        ),
      ),
      clear = toggle(
        'Leave out the paper colour',
        () => o.clear,
        (v) => (o.clear = v),
      );
    const sync = () => {
      const px = !['svg', 'pdf'].includes(o.type);
      size.hidden = !px;
      clear.hidden = !px || o.type === 'jpeg';
      note.textContent = {
        svg: 'Stays sharp at any size. For websites, cutters and other drawing apps.',
        pdf: 'Stays sharp at any size. For print shops.',
        png: 'A picture that can be see-through.',
        jpeg: 'A small picture that opens everywhere.',
        webp: 'A small picture for websites. Can be see-through.',
      }[o.type];
    };
    dialog(
      'Export drawing',
      [
        h(
          'div',
          { class: 'form' },
          segmented(
            [
              { id: 'svg', label: 'SVG' },
              ...(desktop ? [{ id: 'pdf', label: 'PDF' }] : []),
              { id: 'png', label: 'PNG' },
              { id: 'jpeg', label: 'JPEG' },
              { id: 'webp', label: 'WebP' },
            ],
            () => o.type as string,
            (v) => {
              o.type = v as typeof o.type;
              sync();
            },
          ),
          note,
          size,
          clear,
        ),
      ],
      {
        actions: (close) => [
          btn('Send to another app', async (e) => {
            const at = e.currentTarget as HTMLElement,
              r = at.getBoundingClientRect(),
              c = await this.render(Number(o.k), o.clear),
              b = await c.convertToBlob({ type: 'image/png' }),
              { refFromBlob } = await import('../core/platform');
            close();
            sendMenu({ x: r.x, y: r.y }, [refFromBlob(b, this.board.name + '.png')], 'illustrator');
          }),
          btn(
            'Export',
            async () => {
              store('art.export', o);
              close();
              const j = progress('Exporting the drawing');
              try {
                const x = await this.exportAs(o.type, Number(o.k), o.clear),
                  f = await saveAs(x.name, x.data);
                if (f) {
                  shelf.add([f], true);
                  toast(`Exported ${f.name}. It is also on the Shelf.`, {
                    kind: 'ok',
                    action: desktop && f.path ? { label: 'Show in folder', run: () => desktop!.call('reveal', f.path) } : undefined,
                  });
                }
              } catch (e) {
                fail('Could not export.')(e);
              } finally {
                j.done();
              }
            },
            { kind: 'solid' },
          ),
        ],
      },
    );
    sync();
  }

  // ---------- App ----------
  commands(): Command[] {
    return [
      { id: 'new', label: 'New drawing', run: () => this.newDialog() },
      { id: 'page', label: 'Page settings', run: () => this.newDialog(true) },
      { id: 'open', label: 'Open or place a file', key: `${modKey}+O`, run: () => void this.pick() },
      { id: 'save', label: 'Save the drawing', key: `${modKey}+S`, run: () => void this.save() },
      { id: 'exp', label: 'Export', key: `${modKey}+E`, run: () => this.exportDialog() },
      ...TOOLS.map(([id, l, , k]) => ({ id: 't-' + id, label: l, key: k, run: () => this.setTool(id) })),
      { id: 'grp', label: 'Group', key: `${modKey}+G`, run: () => this.group() },
      { id: 'ungrp', label: 'Ungroup', key: `${modKey}+Shift+G`, run: () => this.ungroup() },
      { id: 'uni', label: 'Join shapes together', run: () => this.bool('unite') },
      { id: 'sub', label: 'Cut out the shapes on top', run: () => this.bool('subtract') },
      { id: 'int', label: 'Keep only the overlap', run: () => this.bool('intersect') },
      { id: 'exc', label: 'Remove the overlap', run: () => this.bool('exclude') },
      { id: 'msk', label: 'Mask with the top shape', run: () => this.mask() },
      { id: 'exs', label: 'Turn the outline into a shape', run: () => this.expand() },
      {
        id: 'unl',
        label: 'Unlock everything',
        run: () => this.change('Unlock', () => this.project.layers.forEach((l) => l.children.forEach((c) => (c.locked = false)))),
      },
      { id: 'fit', label: 'Fit the page', key: '0', run: () => this.fit() },
    ];
  }
  setPro(p: boolean) {
    this.ctx.pro = p;
    this.drawProps();
  }
  keyup(e: KeyboardEvent) {
    if (e.key === ' ') {
      this.space = false;
      this.stage.classList.remove('hand');
    }
  }
  key(e: KeyboardEvent): boolean {
    const m = e.ctrlKey || e.metaKey,
      k = e.key.toLowerCase(),
      done = (f: () => void) => {
        f();
        return true;
      };
    if (m) {
      const f: Record<string, () => void> = {
        z: () => this.step(e.shiftKey ? 1 : -1),
        y: () => this.step(1),
        s: () => void this.save(),
        e: () => this.exportDialog(),
        a: () => this.select(this.all()),
        c: () => this.copy(),
        x: () => {
          this.copy();
          this.del();
        },
        v: () => this.paste(),
        d: () => this.duplicate(),
        g: () => (e.shiftKey ? this.ungroup() : this.group()),
        ']': () => this.order('up'),
        '[': () => this.order('down'),
        '}': () => this.order('front'),
        '{': () => this.order('back'),
      };
      return f[k] ? done(f[k]) : false;
    }
    if (e.key === ' ')
      return done(() => {
        this.space = true;
        this.stage.classList.add('hand');
      });
    if (e.key === 'Delete' || e.key === 'Backspace')
      return done(() => {
        if (this.draft && this.draft.segments.length > 1) {
          this.draft.lastSegment.remove();
          this.redraw();
        } else if (this.draft) this.endDraft(false);
        else this.del();
      });
    if (e.key === 'Enter' && this.draft) return done(() => this.endDraft(true));
    if (e.key === 'Escape')
      return done(() => {
        if (this.draft) this.endDraft(true);
        else if (this.tool !== 'select') this.setTool('select');
        else this.select([]);
      });
    if (e.key.startsWith('Arrow') && this.sel.length)
      return done(() => {
        const d = e.shiftKey ? 10 : 1,
          v = new this.scope.Point(
            e.key === 'ArrowLeft' ? -d : e.key === 'ArrowRight' ? d : 0,
            e.key === 'ArrowUp' ? -d : e.key === 'ArrowDown' ? d : 0,
          );
        this.change('Nudge', () => {
          if (this.nodes.size)
            this.nodes.forEach((s) => {
              s.point = s.point.add(v);
            });
          else this.sel.forEach((i) => i.translate(v));
        });
      });
    if (k === '0') return done(() => this.fit());
    if (k === '+' || k === '=') return done(() => this.setZoom(this.view.zoom * 1.25));
    if (k === '-') return done(() => this.setZoom(this.view.zoom / 1.25));
    const t = TOOLS.find((q) => q[3].toLowerCase() === k);
    return t && !e.altKey && !e.shiftKey ? done(() => this.setTool(t[0])) : false;
  }
  destroy() {
    this.ro.disconnect();
    this.project.remove();
    this.engine?.dispose();
    this.pics.forEach((_, u) => URL.revokeObjectURL(u));
  }
}
