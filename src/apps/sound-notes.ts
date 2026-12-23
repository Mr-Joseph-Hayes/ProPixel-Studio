import { Clip, DRUMS, instOf, Note, Track } from '../core/audio';
import { clamp, frame, h } from '../core/ui';

export const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const noteName = (p: number) => NAMES[p % 12] + (Math.floor(p / 12) - 1);
export const SCALES: Record<string, { name: string; n: number[] }> = {
  happy: { name: 'Happy', n: [0, 2, 4, 7, 9] },
  sad: { name: 'Sad', n: [0, 3, 5, 7, 10] },
  major: { name: 'Major', n: [0, 2, 4, 5, 7, 9, 11] },
  minor: { name: 'Minor', n: [0, 2, 3, 5, 7, 8, 10] },
  dorian: { name: 'Dorian', n: [0, 2, 3, 5, 7, 9, 10] },
  blues: { name: 'Blues', n: [0, 3, 5, 6, 7, 10] },
  harmonic: { name: 'Harmonic minor', n: [0, 2, 3, 5, 7, 8, 11] },
  all: { name: 'All notes', n: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] },
};

export interface NotesHost {
  clip(): Clip | null;
  track(): Track | null;
  bpm(): number;
  beats(): number;
  scale(): { key: number; n: number[] };
  time(): number;
  edit(what: string, live?: boolean): void;
  hit(p: number, v: number): void;
  snap(): number;
}
/** Piano roll and drum grid for one clip of notes. Click adds, drag moves, the right edge changes length. */
export class NotesView {
  el: HTMLElement;
  private c = h('canvas', { class: 'nv' });
  private sx = 44;
  private ox = 0;
  private top = 84;
  private rh = 14;
  private sel = new Set<Note>();
  private box: [number, number, number, number] | null = null;
  private ro: ResizeObserver;
  private clipId = '';
  private lastLen = 0.5;
  private KW = 62;
  private VH = 54;
  constructor(private host: NotesHost) {
    this.el = h('div', { class: 'nv-w' }, this.c);
    this.ro = new ResizeObserver(() => this.draw());
    this.ro.observe(this.el);
    this.events();
  }
  destroy() {
    this.ro.disconnect();
  }
  private get drums() {
    const t = this.host.track();
    return !!t && instOf(t.inst).kind === 'drums';
  }
  private rows() {
    return this.drums ? DRUMS.map((d) => d.p) : null;
  }
  private rowH() {
    return this.drums ? Math.max(16, (this.hgt() - this.VH) / DRUMS.length) : this.rh;
  }
  private hgt() {
    return this.el.clientHeight;
  }
  private y(p: number) {
    const r = this.rows();
    return r ? r.indexOf(p) * this.rowH() : (this.top - p) * this.rh;
  }
  private pitch(y: number) {
    const r = this.rows();
    return r ? r[clamp(Math.floor(y / this.rowH()), 0, r.length - 1)] : clamp(Math.ceil(this.top - y / this.rh), 0, 127);
  }
  private x(b: number) {
    return this.KW + (b - this.ox) * this.sx;
  }
  private beat(x: number) {
    return this.ox + (x - this.KW) / this.sx;
  }
  private snapB(b: number) {
    const s = this.host.snap() || 1 / 32;
    return Math.round(b / s) * s;
  }
  focus() {
    const k = this.host.clip();
    if (k && k.id !== this.clipId) {
      this.clipId = k.id;
      this.sel.clear();
      this.ox = 0;
      if (k.notes?.length && !this.drums) {
        const hi = Math.max(...k.notes.map((n) => n.p)),
          lo = Math.min(...k.notes.map((n) => n.p));
        this.top = Math.round((hi + lo) / 2 + (this.hgt() - this.VH) / this.rh / 2);
      }
    }
    this.draw();
  }
  draw = frame(() => {
    const w = this.el.clientWidth,
      H = this.el.clientHeight,
      k = devicePixelRatio || 1;
    if (!w || !H) return;
    if (this.c.width !== Math.round(w * k) || this.c.height !== Math.round(H * k)) {
      this.c.width = Math.round(w * k);
      this.c.height = Math.round(H * k);
    }
    const x = this.c.getContext('2d')!;
    x.setTransform(k, 0, 0, k, 0, 0);
    x.fillStyle = '#0a0b0c';
    x.fillRect(0, 0, w, H);
    const clip = this.host.clip(),
      tr = this.host.track();
    x.font = '11px "B612 Mono", monospace';
    x.textBaseline = 'middle';
    if (!clip?.notes || !tr) return;
    const gh = H - this.VH,
      rh = this.rowH(),
      len = clip.dur / (60 / this.host.bpm()),
      sc = this.host.scale(),
      drums = this.drums;
    if (drums)
      DRUMS.forEach((d, i) => {
        x.fillStyle = i % 2 ? '#101213' : '#141718';
        x.fillRect(this.KW, i * rh, w, rh);
      });
    else
      for (let p = this.top; (this.top - p) * rh < gh; p--) {
        const inS = sc.n.includes((p - sc.key + 120) % 12);
        x.fillStyle = [1, 3, 6, 8, 10].includes(p % 12) ? '#0e1011' : inS ? '#171a1c' : '#121415';
        x.fillRect(this.KW, this.y(p), w, rh - 1);
        if (p % 12 === 0) {
          x.fillStyle = '#2b3033';
          x.fillRect(this.KW, this.y(p) + rh - 1, w, 1);
        }
      }
    const step = this.sx >= 34 ? 0.25 : this.sx >= 15 ? 1 : this.host.beats();
    for (let b = Math.max(0, Math.floor(this.ox / step) * step); this.x(b) < w; b += step) {
      const bar = b % this.host.beats() === 0;
      x.fillStyle = bar ? '#474e52' : b % 1 === 0 ? '#282d2f' : '#191c1e';
      x.fillRect(this.x(b), 0, 1, H);
      if (bar) {
        x.fillStyle = '#6d757a';
        x.fillText(String(b / this.host.beats() + 1), this.x(b) + 4, gh + 9);
      }
    }
    x.fillStyle = 'rgba(0,0,0,.55)';
    if (this.x(len) < w) x.fillRect(Math.max(this.KW, this.x(len)), 0, w, H);
    x.fillStyle = '#000';
    x.fillRect(0, gh, w, 1);
    for (const n of clip.notes) {
      const X = this.x(n.t),
        W = drums ? Math.max(6, this.sx * 0.22) : Math.max(3, n.d * this.sx - 1);
      if (X + W < this.KW || X > w) continue;
      const y = this.y(n.p);
      const on = this.sel.has(n);
      if (y > -rh && y < gh) {
        x.globalAlpha = 0.45 + n.v * 0.55;
        x.fillStyle = on ? '#fff' : tr.color;
        x.fillRect(X, y + 1, W, Math.min(rh - 3, gh - y - 1));
        x.globalAlpha = 1;
      }
      x.fillStyle = on ? '#fff' : tr.color;
      const vh = n.v * (this.VH - 18);
      x.fillRect(X, H - vh, 3, vh);
    }
    x.fillStyle = '#131516';
    x.fillRect(0, 0, this.KW, H);
    if (drums)
      DRUMS.forEach((d, i) => {
        x.fillStyle = '#b9c0c4';
        x.font = '12px \"Segoe UI\", Selawik, sans-serif';
        x.fillText(d.name, 6, i * rh + rh / 2);
      });
    else
      for (let p = this.top; (this.top - p) * rh < gh; p--) {
        const bl = [1, 3, 6, 8, 10].includes(p % 12);
        x.fillStyle = bl ? '#1d2123' : '#c4cbce';
        x.fillRect(0, this.y(p), bl ? this.KW * 0.62 : this.KW - 2, rh - 1);
        if (p % 12 === 0) {
          x.fillStyle = '#0d0f10';
          x.fillText(noteName(p), 28, this.y(p) + rh / 2);
        }
      }
    x.fillStyle = '#131516';
    x.fillRect(0, gh, this.KW, this.VH);
    x.fillStyle = '#8c9499';
    x.font = '12px \"Segoe UI\", Selawik, sans-serif';
    x.fillText('Strength', 6, gh + this.VH / 2);
    const pt = (this.host.time() - clip.t + clip.off) / (60 / this.host.bpm());
    if (pt >= 0 && pt <= len) {
      x.fillStyle = '#fff';
      x.fillRect(this.x(pt), 0, 1.5, H);
    }
    if (this.box) {
      x.strokeStyle = '#fff';
      x.strokeRect(...this.box);
    }
  });
  private find(X: number, Y: number) {
    const c = this.host.clip();
    if (!c?.notes || X < this.KW) return null;
    const b = this.beat(X),
      p = this.pitch(Y),
      w = this.drums ? Math.max(6, this.sx * 0.22) / this.sx : 0;
    return [...c.notes].reverse().find((n) => n.p === p && b >= n.t && b <= n.t + (w || Math.max(n.d, 5 / this.sx))) ?? null;
  }
  private events() {
    const pos = (e: PointerEvent | WheelEvent) => {
      const r = this.c.getBoundingClientRect();
      return [e.clientX - r.left, e.clientY - r.top];
    };
    let mv: null | ((x: number, y: number, e: PointerEvent) => void) = null,
      up: null | (() => void) = null;
    this.c.style.touchAction = 'none';
    this.c.onpointerdown = (e) => {
      const c = this.host.clip();
      if (!c?.notes) return;
      const [X, Y] = pos(e),
        gh = this.hgt() - this.VH;
      this.c.setPointerCapture(e.pointerId);
      if (X < this.KW) {
        if (Y < gh) this.host.hit(this.pitch(Y), clamp(X / this.KW, 0.35, 1));
        mv = (x, y) => {
          void x;
          const p = this.pitch(y);
          if (p !== last) {
            last = p;
            this.host.hit(p, 0.8);
          }
        };
        let last = this.pitch(Y);
        return;
      }
      if (Y > gh) {
        const set = (x: number, y: number) => {
          const b = this.beat(x),
            near = c.notes!.filter((n) => Math.abs(n.t - b) * this.sx < 7);
          near.forEach((n) => (n.v = clamp((this.hgt() - y) / (this.VH - 18), 0.05, 1)));
          this.draw();
        };
        set(X, Y);
        mv = set;
        up = () => this.host.edit('Note strength');
        return;
      }
      const hit = this.find(X, Y);
      if (e.button === 2 || (hit && e.altKey)) {
        if (hit) {
          c.notes = c.notes.filter((n) => n !== hit);
          this.sel.delete(hit);
          this.host.edit('Delete note');
        }
        return;
      }
      if (e.shiftKey && !hit) {
        mv = (x, y) => {
          this.box = [Math.min(x, X), Math.min(y, Y), Math.abs(x - X), Math.abs(y - Y)];
          this.draw();
        };
        up = () => {
          const b = this.box;
          this.box = null;
          if (b) {
            this.sel = new Set(
              c.notes!.filter(
                (n) => this.x(n.t) < b[0] + b[2] && this.x(n.t + n.d) > b[0] && this.y(n.p) < b[1] + b[3] && this.y(n.p) + this.rowH() > b[1],
              ),
            );
          }
          this.draw();
        };
        return;
      }
      if (hit) {
        if (!this.sel.has(hit)) {
          if (!e.shiftKey) this.sel.clear();
          this.sel.add(hit);
        }
        this.host.hit(hit.p, hit.v);
        const st = [...this.sel].map((n) => ({ n, t: n.t, p: n.p, d: n.d })),
          edge = !this.drums && X > this.x(hit.t + hit.d) - 7,
          b0 = this.beat(X),
          p0 = hit.p;
        let moved = false,
          lp = p0;
        const rs = this.rows();
        mv = (x, y) => {
          const db = this.beat(x) - b0;
          if (!moved && Math.abs(x - X) + Math.abs(y - Y) < 3) return;
          moved = true;
          if (edge)
            st.forEach((s) => {
              s.n.d = Math.max(this.host.snap() || 0.05, this.snapB(s.t + s.d + db) - s.t);
              this.lastLen = hit.d;
            });
          else {
            const dp = this.pitch(y);
            st.forEach((s) => {
              s.n.t = Math.max(0, this.snapB(s.t + db));
              s.n.p = rs ? rs[clamp(rs.indexOf(s.p) + rs.indexOf(dp) - rs.indexOf(p0), 0, rs.length - 1)] : clamp(s.p + dp - p0, 0, 127);
            });
            if (dp !== lp) {
              lp = dp;
              this.host.hit(hit.p, hit.v);
            }
          }
          this.draw();
        };
        up = () => {
          if (moved) this.host.edit(edge ? 'Note length' : 'Move notes');
        };
        this.draw();
        return;
      }
      const s = this.host.snap() || 0.25,
        n: Note = { t: Math.max(0, Math.floor(this.beat(X) / s) * s), d: this.drums ? 0.25 : this.lastLen, p: this.pitch(Y), v: 0.8 };
      c.notes.push(n);
      this.sel = new Set([n]);
      this.host.hit(n.p, n.v);
      if (!this.drums)
        mv = (x) => {
          n.d = Math.max(s, this.snapB(this.beat(x)) - n.t || s);
          this.lastLen = n.d;
          this.draw();
        };
      up = () => this.host.edit('Add note');
      this.draw();
    };
    this.c.onpointermove = (e) => {
      const [X, Y] = pos(e);
      if (mv) mv(X, Y, e);
      else {
        const n = this.find(X, Y);
        this.c.style.cursor = !n ? 'crosshair' : !this.drums && X > this.x(n.t + n.d) - 7 ? 'ew-resize' : 'grab';
      }
    };
    this.c.onpointerup = this.c.onpointercancel = () => {
      up?.();
      mv = up = null;
    };
    this.c.oncontextmenu = (e) => e.preventDefault();
    this.c.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const [X] = pos(e);
        if (e.ctrlKey) {
          const b = this.beat(X);
          this.sx = clamp(this.sx * Math.exp(-e.deltaY * 0.002), 5, 300);
          this.ox = Math.max(0, b - (X - this.KW) / this.sx);
        } else if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) this.ox = Math.max(0, this.ox + (e.deltaX || e.deltaY) / this.sx);
        else if (!this.drums) this.top = clamp(this.top - Math.sign(e.deltaY) * 3, 20, 127);
        this.draw();
      },
      { passive: false },
    );
  }
  key(e: KeyboardEvent): boolean {
    const c = this.host.clip();
    if (!c?.notes) return false;
    const k = e.key,
      m = e.ctrlKey || e.metaKey;
    if (m && k.toLowerCase() === 'a') {
      this.sel = new Set(c.notes);
      this.draw();
      return true;
    }
    if (!this.sel.size) return false;
    const s = [...this.sel];
    if (k === 'Delete' || k === 'Backspace') {
      c.notes = c.notes.filter((n) => !this.sel.has(n));
      this.sel.clear();
      this.host.edit('Delete notes');
      return true;
    }
    if (k.startsWith('Arrow') && !m) {
      const up2 = k === 'ArrowUp' ? 1 : k === 'ArrowDown' ? -1 : 0,
        x = k === 'ArrowRight' ? 1 : k === 'ArrowLeft' ? -1 : 0;
      s.forEach((n) => {
        n.p = clamp(n.p + up2 * (e.shiftKey ? 12 : 1), 0, 127);
        n.t = Math.max(0, n.t + x * (this.host.snap() || 0.25));
      });
      this.host.edit('Move notes');
      return true;
    }
    if (m && k.toLowerCase() === 'd') {
      const a = Math.min(...s.map((n) => n.t)),
        b = Math.max(...s.map((n) => n.t + n.d)),
        w = Math.ceil((b - a) / 1 - 1e-6);
      const add = s.map((n) => ({ ...n, t: n.t + w }));
      c.notes.push(...add);
      this.sel = new Set(add);
      this.host.edit('Repeat notes');
      return true;
    }
    if (k.toLowerCase() === 'q' && !m) {
      const q = this.host.snap() || 0.25;
      s.forEach((n) => (n.t = Math.round(n.t / q) * q));
      this.host.edit('Line up notes');
      return true;
    }
    return false;
  }
}
