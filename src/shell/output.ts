import { bus, desktop, FileRef, urlOf } from '../core/platform';
import { loadPicture } from '../core/images';
import { Engine, merge } from '../core/engine';
import { devOf, libraryReady } from '../core/library';
import { h, icon } from '../core/ui';
import type { Frame } from '../core/slideshow';
interface Wall {
  x: number;
  y: number;
  w: number;
  h: number;
}
/** Draws one monitor's part of a slideshow. */
export class ShowStage {
  el = h('div', { class: 'show' });
  hud = h('div', { class: 'show-hud' });
  cmd: (c: string) => void = () => {};
  private seq = 0;
  private engine: Engine | null = null;
  private cache = new Map<string, Promise<HTMLElement>>();
  private hideT = 0;
  private key: (e: KeyboardEvent) => void;
  private last = '';
  constructor(
    host: HTMLElement,
    private index: number,
    private count: number,
    private wall: Wall | null,
    private refs: FileRef[] | null = null,
  ) {
    const b = (i: string, l: string, c: string) =>
      h(
        'button',
        {
          type: 'button',
          class: 'btn icon-only',
          'aria-label': l,
          onclick: (e: Event) => {
            e.stopPropagation();
            this.cmd(c);
          },
        },
        icon(i),
      );
    this.hud.append(
      b('chevron-left', 'Previous', 'prev'),
      b('pause', 'Pause or play', 'pause'),
      b('chevron-right', 'Next', 'next'),
      b('x', 'End slideshow', 'end'),
    );
    host.append(this.el);
    this.el.append(this.hud);
    this.el.onpointermove = () => {
      this.el.classList.add('hud-on');
      clearTimeout(this.hideT);
      this.hideT = window.setTimeout(() => this.el.classList.remove('hud-on'), 1800);
    };
    this.el.onclick = () => this.cmd('next');
    this.key = (e) => {
      const c = (
        {
          Escape: 'end',
          ArrowRight: 'next',
          PageDown: 'next',
          ArrowLeft: 'prev',
          PageUp: 'prev',
          ' ': 'pause',
          ArrowUp: 'slower',
          ArrowDown: 'faster',
          q: 'end',
        } as Record<string, string>
      )[e.key];
      if (c) {
        e.preventDefault();
        e.stopPropagation();
        this.cmd(c);
      }
    };
    addEventListener('keydown', this.key, true);
  }
  private box() {
    const w = this.el.clientWidth,
      hh = this.el.clientHeight;
    return this.wall ? { ...this.wall, k: w / innerWidth } : { x: 0, y: 0, w, h: hh, k: 1 };
  }
  private make(r: FileRef, f: Frame): Promise<HTMLElement> {
    const key = r.id + f.o.fit + f.o.mode + f.o.backdrop;
    const hit = this.cache.get(key);
    if (hit) return hit;
    const p = (async () => {
      const wall = f.o.mode === 'wall' && this.wall ? this.wall : { x: 0, y: 0, w: this.el.clientWidth, h: this.el.clientHeight };
      const s = h('div', { class: 'show-s' }),
        plane = h('div', { class: 'show-p', style: { left: -wall.x + 'px', top: -wall.y + 'px', width: wall.w + 'px', height: wall.h + 'px' } });
      s.append(plane);
      if (r.kind === 'video') {
        const v = h('video', {
          src: urlOf(r),
          muted: this.index > 0 || f.o.mode === 'each',
          playsinline: true,
          class: 'show-m',
          style: { objectFit: f.o.fit === 'fill' ? 'cover' : 'contain' },
        }) as HTMLVideoElement;
        v.preload = 'auto';
        plane.append(v);
        await new Promise((res) => {
          v.onloadeddata = res;
          v.onerror = res;
          setTimeout(res, 4000);
        });
        return s;
      }
      const pic = await loadPicture(r, Math.max(wall.w, wall.h) * devicePixelRatio < 3200);
      this.engine ??= new Engine();
      this.engine.setSource(pic.source, pic.width, pic.height, { linear: pic.linear });
      const need = Math.max(wall.w, wall.h) * devicePixelRatio * 1.15;
      const c = this.engine.exportCanvas(merge(devOf(r)), Math.min(8192, need * 1.5));
      if (pic.source instanceof ImageBitmap) pic.source.close();
      const cv = document.createElement('canvas');
      const fit = f.o.fit === 'fill' ? Math.max(wall.w / c.width, wall.h / c.height) : Math.min(wall.w / c.width, wall.h / c.height);
      cv.width = c.width;
      cv.height = c.height;
      cv.getContext('2d')!.drawImage(c, 0, 0);
      cv.className = 'show-m';
      Object.assign(cv.style, {
        width: c.width * fit + 'px',
        height: c.height * fit + 'px',
        left: (wall.w - c.width * fit) / 2 + 'px',
        top: (wall.h - c.height * fit) / 2 + 'px',
      });
      if (f.o.backdrop === 'blur' && f.o.fit === 'fit') {
        const b = document.createElement('canvas');
        b.width = 64;
        b.height = Math.max(1, Math.round((64 * wall.h) / wall.w));
        const x = b.getContext('2d')!,
          k = Math.max(b.width / c.width, b.height / c.height);
        x.filter = 'blur(3px) brightness(.42)';
        x.drawImage(c, (b.width - c.width * k) / 2, (b.height - c.height * k) / 2, c.width * k, c.height * k);
        b.className = 'show-b';
        plane.append(b);
      }
      plane.append(cv);
      return s;
    })();
    p.catch(() => this.cache.delete(key));
    this.cache.set(key, p);
    if (this.cache.size > 5) this.cache.delete(this.cache.keys().next().value!);
    return p;
  }
  private pick(f: Frame, i: number): FileRef {
    const n = f.items.length,
      k = ((i % n) + n) % n;
    return this.refs?.[k] && !f.o.shuffle ? this.refs[k] : this.refs ? this.refs.find((r) => r.id === f.items[k].id)! : (f.items[k] as FileRef);
  }
  async show(f: Frame) {
    const me = ++this.seq;
    const off = f.o.mode === 'each' ? this.index : 0,
      r = this.pick(f, f.i + off);
    this.el.classList.toggle('paused', f.paused);
    const same = this.last === r.id && !f.dir;
    if (same) return;
    let s: HTMLElement;
    try {
      s = await this.make(r, f);
    } catch (e) {
      console.warn(e);
      s = h('div', { class: 'show-s' }, h('p', { class: 'show-err' }, `${r.name} could not be shown.`));
    }
    if (me !== this.seq) return;
    this.last = r.id;
    if (s.isConnected) s = await (this.cache.delete(r.id + f.o.fit + f.o.mode + f.o.backdrop), this.make(r, f));
    if (me !== this.seq) return;
    const old = [...this.el.querySelectorAll<HTMLElement>('.show-s')];
    const d = f.o.trans === 'cut' || !old.length ? 0 : 900;
    this.el.insertBefore(s, this.hud);
    const back = f.dir < 0;
    if (f.o.caption && (f.o.mode !== 'wall' || this.index === 0)) s.append(h('div', { class: 'show-c' }, r.name));
    const v = s.querySelector('video');
    if (v) {
      v.currentTime = 0;
      void v.play().catch(() => {});
      if (this.index === 0 || f.o.mode === 'each') {
        v.onloadedmetadata = null;
        if (this.index === 0 && v.duration > f.o.secs && !f.paused) {
          this.cmd('hold');
          v.onended = () => {
            if (me === this.seq) this.cmd('next');
          };
        }
      }
    }
    if (f.o.motion && !v) {
      const m = s.querySelector('.show-m');
      const z = f.i % 2 ? ['scale(1.0)', 'scale(1.07) translate(.6%,-.6%)'] : ['scale(1.07) translate(-.6%,.5%)', 'scale(1.0)'];
      m?.animate({ transform: z }, { duration: (f.o.secs + 2) * 1000, fill: 'both', easing: 'linear' });
    }
    const e = 'cubic-bezier(.4,0,.2,1)',
      a = (
        {
          fade: [{ opacity: 0 }, { opacity: 1 }],
          cut: [{ opacity: 1 }, { opacity: 1 }],
          slide: [{ transform: `translateX(${back ? -100 : 100}%)` }, { transform: 'none' }],
          push: [{ transform: `translateX(${back ? -100 : 100}%)` }, { transform: 'none' }],
          zoom: [
            { opacity: 0, transform: 'scale(1.25)' },
            { opacity: 1, transform: 'none' },
          ],
          wipe: [{ clipPath: `inset(0 ${back ? 0 : 100}% 0 ${back ? 100 : 0}%)` }, { clipPath: 'inset(0 0 0 0)' }],
        } as Record<string, Keyframe[]>
      )[f.o.trans];
    s.animate(a, { duration: d, easing: e });
    if (f.o.trans === 'push')
      old.forEach((o) =>
        o.animate([{ transform: 'none' }, { transform: `translateX(${back ? 100 : -100}%)` }], { duration: d, easing: e, fill: 'forwards' }),
      );
    setTimeout(
      () =>
        old.forEach((o) => {
          o.querySelector('video')?.pause();
          o.remove();
        }),
      d + 40,
    );
    const step = f.o.mode === 'each' ? this.count : 1;
    void this.make(this.pick(f, f.i + off + (back ? -step : step)), f).catch(() => {});
  }
  destroy() {
    removeEventListener('keydown', this.key, true);
    this.engine?.dispose();
    this.el.remove();
    this.seq = -1;
  }
}
export async function output(host: HTMLElement, q: URLSearchParams) {
  await libraryReady;
  const s = new ShowStage(host, Number(q.get('index')), Number(q.get('count')), JSON.parse(q.get('wall') ?? 'null'));
  s.cmd = (cmd) => {
    bus.send('show-cmd', { cmd });
    if (cmd === 'end') setTimeout(() => void desktop?.call('show-close'), 400);
  };
  bus.on('show', (f) => void s.show(f as Frame));
  bus.send('show-hello');
}
