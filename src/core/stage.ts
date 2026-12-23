import { apply, defaults, Develop, Engine, invert3, outputSize, outputToUv } from './engine';
import type { Picture } from './images';
import { clamp, frame } from './ui';

/** A zoomable, pannable picture drawn by the engine. Shared by the viewer and Image Editor. */
export class Stage {
  canvas = document.createElement('canvas');
  engine: Engine;
  dev: Develop = defaults();
  pic: Picture | null = null;
  fitMode: 'fit' | 'fill' | null = 'fit';
  scale = 1;
  cx = 0;
  cy = 0;
  split = -1;
  before = false;
  showMask = -1;
  pad = 0;
  time = 0;
  onView: (() => void)[] = [];
  dpr = 1;
  /** Return true to take over the drag, for example to paint a mask. */
  onDown: ((e: PointerEvent) => boolean | void) | null = null;
  onMove: ((e: PointerEvent) => void) | null = null;
  onUp: ((e: PointerEvent) => void) | null = null;
  onTap: ((e: PointerEvent) => void) | null = null;
  onSwipe: ((d: number) => void) | null = null;
  wheelBrowse: ((d: number) => boolean) | null = null;
  draw = frame(() => this.paint());
  private ro: ResizeObserver;
  private pts = new Map<number, { x: number; y: number }>();
  private engineB: Engine | null = null;
  private anim = 0;
  constructor(public host: HTMLElement) {
    this.engine = new Engine(this.canvas);
    this.canvas.className = 'stage-canvas';
    host.append(this.canvas);
    this.ro = new ResizeObserver(() => {
      this.layout();
      this.paint();
    });
    this.ro.observe(host);
    const c = this.canvas;
    c.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        if (!e.ctrlKey && this.wheelBrowse?.(e.deltaY)) return;
        const k = Math.exp(-clamp(e.deltaY, -120, 120) * (e.ctrlKey && Math.abs(e.deltaY) < 50 ? 0.01 : 0.0022));
        this.zoomAt(this.scale * k, e.clientX, e.clientY);
      },
      { passive: false },
    );
    let mode: 'pan' | 'own' | null = null,
      sx = 0,
      sy = 0,
      c0 = [0, 0],
      moved = 0,
      pinch = 0,
      s0 = 1,
      t0 = 0;
    c.addEventListener('pointerdown', (e) => {
      c.setPointerCapture(e.pointerId);
      this.pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.pts.size === 2) {
        const [a, b] = [...this.pts.values()];
        pinch = Math.hypot(a.x - b.x, a.y - b.y);
        s0 = this.scale;
        mode = 'pan';
        return;
      }
      moved = 0;
      t0 = performance.now();
      sx = e.clientX;
      sy = e.clientY;
      c0 = [this.cx, this.cy];
      mode = e.button === 1 || (e as any).pp_pan ? 'pan' : e.button === 0 && this.onDown?.(e) ? 'own' : e.button === 0 ? 'pan' : null;
    });
    c.addEventListener('pointermove', (e) => {
      const p = this.pts.get(e.pointerId);
      if (!p) {
        this.onMove?.(e);
        return;
      }
      p.x = e.clientX;
      p.y = e.clientY;
      if (this.pts.size === 2) {
        const [a, b] = [...this.pts.values()];
        this.zoomAt((s0 * Math.hypot(a.x - b.x, a.y - b.y)) / pinch, (a.x + b.x) / 2, (a.y + b.y) / 2);
        moved = 99;
        return;
      }
      moved = Math.max(moved, Math.hypot(e.clientX - sx, e.clientY - sy));
      if (mode === 'own') this.onMove?.(e);
      else if (mode === 'pan' && moved > 3 && this.zoomed) {
        this.cx = c0[0] - ((e.clientX - sx) * this.dpr) / this.scale;
        this.cy = c0[1] - ((e.clientY - sy) * this.dpr) / this.scale;
        this.fitMode = null;
        this.bound();
        this.view();
      }
    });
    const end = (e: PointerEvent) => {
      const had = this.pts.delete(e.pointerId);
      if (!had) return;
      if (mode === 'own') this.onUp?.(e);
      else if (mode === 'pan' && moved < 4) this.onTap?.(e);
      else if (
        mode === 'pan' &&
        !this.zoomed &&
        this.pts.size === 0 &&
        e.pointerType === 'touch' &&
        Math.abs(e.clientX - sx) > 50 &&
        performance.now() - t0 < 600
      )
        this.onSwipe?.(e.clientX < sx ? 1 : -1);
      if (!this.pts.size) mode = null;
    };
    c.addEventListener('pointerup', end);
    c.addEventListener('pointercancel', end);
  }
  get out() {
    return this.pic ? outputSize(this.pic.width, this.pic.height, this.dev) : { w: 1, h: 1 };
  }
  get zoomed() {
    return this.scale > this.fitScale('fit') * 1.001;
  }
  fitScale(m: 'fit' | 'fill') {
    const o = this.out,
      w = Math.max(1, this.w - this.pad * 2 * this.dpr),
      h = Math.max(1, this.h - this.pad * 2 * this.dpr);
    const a = w / o.w,
      b = h / o.h;
    return m === 'fill' ? Math.max(a, b) : Math.min(a, b);
  }
  w = 1;
  h = 1;
  layout() {
    this.dpr = devicePixelRatio || 1;
    this.w = Math.max(1, Math.round(this.host.clientWidth * this.dpr));
    this.h = Math.max(1, Math.round(this.host.clientHeight * this.dpr));
    if (this.fitMode) this.refit();
    else this.bound();
  }
  refit() {
    const o = this.out;
    let s = this.fitScale(this.fitMode ?? 'fit');
    if (this.fitMode === 'fit' && !this.pad) s = Math.min(s, Math.max(1, 4 * this.dpr));
    this.scale = s;
    this.cx = o.w / 2;
    this.cy = o.h / 2;
  }
  setPicture(p: Picture, dev?: Develop) {
    this.pic = p;
    if (dev) this.dev = dev;
    this.engine.setSource(p.source, p.width, p.height, { linear: p.linear });
    this.layout();
    this.view();
  }
  bound() {
    const o = this.out,
      hw = this.w / 2 / this.scale,
      hh = this.h / 2 / this.scale;
    this.cx = o.w <= hw * 2 ? o.w / 2 : clamp(this.cx, hw, o.w - hw);
    this.cy = o.h <= hh * 2 ? o.h / 2 : clamp(this.cy, hh, o.h - hh);
  }
  view() {
    this.onView.forEach((f) => f());
    this.draw();
  }
  setFit(m: 'fit' | 'fill') {
    this.fitMode = m;
    this.refit();
    this.view();
  }
  zoomAt(s: number, x?: number, y?: number) {
    const r = this.canvas.getBoundingClientRect();
    const px = ((x ?? r.left + r.width / 2) - r.left) * this.dpr,
      py = ((y ?? r.top + r.height / 2) - r.top) * this.dpr;
    const fit = this.fitScale('fit');
    s = clamp(s, Math.min(fit, 1) * 0.5, 40);
    const [ix, iy] = [this.cx + (px - this.w / 2) / this.scale, this.cy + (py - this.h / 2) / this.scale];
    this.scale = s;
    this.cx = ix - (px - this.w / 2) / s;
    this.cy = iy - (py - this.h / 2) / s;
    this.fitMode = Math.abs(s / fit - 1) < 0.004 ? 'fit' : null;
    this.bound();
    this.view();
  }
  /** Animated zoom for buttons and double-clicks. */
  zoomTo(s: number, x?: number, y?: number) {
    cancelAnimationFrame(this.anim);
    const s0 = this.scale,
      t0 = performance.now(),
      step = () => {
        const t = Math.min(1, (performance.now() - t0) / 160),
          e = 1 - (1 - t) ** 3;
        this.zoomAt(s0 * (s / s0) ** e, x, y);
        if (t < 1) this.anim = requestAnimationFrame(step);
      };
    step();
  }
  toggleZoom(x?: number, y?: number) {
    if (this.zoomed) this.setFit('fit');
    else this.zoomTo(this.scale < 0.98 ? 1 : this.scale * 2.5, x, y);
  }
  origin() {
    return { x: this.w / 2 - this.cx * this.scale, y: this.h / 2 - this.cy * this.scale };
  }
  /** Screen point to output pixels. */
  toOut(e: { clientX: number; clientY: number }): [number, number] {
    const r = this.canvas.getBoundingClientRect(),
      o = this.origin();
    return [((e.clientX - r.left) * this.dpr - o.x) / this.scale, ((e.clientY - r.top) * this.dpr - o.y) / this.scale];
  }
  /** Screen point to source coordinates (0-1). */
  toUv(e: { clientX: number; clientY: number }): [number, number] {
    const [x, y] = this.toOut(e);
    return this.pic ? apply(outputToUv(this.pic.width, this.pic.height, this.dev), x, y) : [0, 0];
  }
  uvToCss(u: number, v: number): [number, number] {
    const [x, y] = apply(invert3(outputToUv(this.pic!.width, this.pic!.height, this.dev)), u, v),
      o = this.origin();
    return [(o.x + x * this.scale) / this.dpr, (o.y + y * this.scale) / this.dpr];
  }
  bare(): Develop {
    const d = defaults(),
      s = this.dev;
    return { ...d, angle: s.angle, rot: s.rot, flipH: s.flipH, flipV: s.flipV, crop: s.crop, keyV: s.keyV, keyH: s.keyH, distort: s.distort };
  }
  private paint() {
    if (!this.pic) return;
    const o = this.origin(),
      v = { w: this.w, h: this.h, scale: this.scale, x: o.x, y: o.y };
    this.engine.render(this.before ? this.bare() : this.dev, v, { showMask: this.showMask, time: this.time });
    if (this.split >= 0) {
      this.over ??= (() => {
        const c = document.createElement('canvas');
        c.className = 'stage-canvas split';
        this.canvas.after(c);
        return c;
      })();
      const c = this.over;
      c.width = this.w;
      c.height = this.h;
      const x = c.getContext('2d')!;
      this.engine.render(this.bare(), v);
      x.drawImage(this.canvas, 0, 0);
      this.engine.render(this.dev, v, { showMask: this.showMask, time: this.time });
      c.style.clipPath = `inset(0 ${100 - this.split * 100}% 0 0)`;
    } else if (this.over) {
      this.over.remove();
      this.over = null;
    }
    void this.engineB;
  }
  private over: HTMLCanvasElement | null = null;
  destroy() {
    this.ro.disconnect();
    cancelAnimationFrame(this.anim);
    this.engine.dispose();
    this.canvas.remove();
    this.over?.remove();
  }
}
