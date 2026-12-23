import { Clip as SClip, Fx, newFx, SoundDoc, Track as STrack } from '../core/audio';
import { Develop, Engine, isNeutral, outputSize } from '../core/engine';
import type { FileRef } from '../core/platform';
import { clamp } from '../core/ui';

export type Prop = 'x' | 'y' | 's' | 'r' | 'op';
export type Key = [t: number, v: number, ease: 'line' | 'soft' | 'hold'];
export interface TitleStyle {
  text: string;
  font: string;
  size: number;
  weight: number;
  italic: boolean;
  color: string;
  align: 'left' | 'center' | 'right';
  box: string | null;
  outline: number;
  outlineColor: string;
  shadow: number;
  spacing: number;
  anim: string;
  roll: boolean;
}
export interface Trans {
  id: string;
  dur: number;
}
export interface FClip {
  id: string;
  name: string;
  kind: 'media' | 'title' | 'solid' | 'adjust';
  ref?: FileRef;
  media?: 'video' | 'image' | 'audio';
  w?: number;
  h?: number;
  len?: number;
  hasAudio?: boolean;
  t: number;
  dur: number;
  off: number;
  rate: number;
  gain: number;
  fadeIn: number;
  fadeOut: number;
  mute: boolean;
  off2?: boolean;
  sfx: Fx[];
  xf: Record<Prop, number>;
  kf: Partial<Record<Prop, Key[]>>;
  crop: { l: number; t: number; r: number; b: number };
  fit: 'fit' | 'fill';
  blend: GlobalCompositeOperation;
  round: number;
  dev: Develop | null;
  key: { on: boolean; color: string; tol: number; soft: number; spill: number } | null;
  tin: Trans | null;
  tout: Trans | null;
  title?: TitleStyle;
  color?: string;
  color2?: string;
}
export interface FTrack {
  id: string;
  name: string;
  kind: 'video' | 'audio';
  clips: FClip[];
  hide: boolean;
  mute: boolean;
  lock: boolean;
  vol: number;
  solo: boolean;
}
export interface FilmDoc {
  name: string;
  w: number;
  h: number;
  fps: number;
  tracks: FTrack[];
  markers: { t: number; name: string; color?: string }[];
  bin: FileRef[];
  vol: number;
}
export const filmLength = (d: FilmDoc) => Math.max(0, ...d.tracks.flatMap((t) => t.clips.map((c) => c.t + c.dur)));

export const TRANS: { id: string; name: string; pro?: boolean }[] = [
  { id: 'dissolve', name: 'Dissolve' },
  { id: 'black', name: 'Through black' },
  { id: 'white', name: 'Through white' },
  { id: 'wipe', name: 'Wipe right' },
  { id: 'wipel', name: 'Wipe left' },
  { id: 'wiped', name: 'Wipe down' },
  { id: 'push', name: 'Push left' },
  { id: 'pushu', name: 'Push up' },
  { id: 'slide', name: 'Slide over' },
  { id: 'zoom', name: 'Zoom through' },
  { id: 'iris', name: 'Iris' },
  { id: 'clock', name: 'Clock' },
  { id: 'blinds', name: 'Blinds' },
  { id: 'blur', name: 'Blur' },
  { id: 'spin', name: 'Spin' },
  { id: 'whip', name: 'Whip pan' },
  { id: 'luma', name: 'Diagonal' },
  { id: 'glitch', name: 'Glitch' },
];
export const ANIMS: { id: string; name: string }[] = [
  { id: 'none', name: 'None' },
  { id: 'fade', name: 'Fade' },
  { id: 'rise', name: 'Rise' },
  { id: 'slide', name: 'Slide in' },
  { id: 'zoom', name: 'Zoom' },
  { id: 'type', name: 'Typewriter' },
  { id: 'words', name: 'Word by word' },
  { id: 'blur', name: 'Out of blur' },
  { id: 'track', name: 'Spread out' },
];

const soft = (k: number) => k * k * (3 - 2 * k);
export function valueAt(c: FClip, p: Prop, t: number): number {
  const k = c.kf[p];
  if (!k?.length) return c.xf[p];
  if (t <= k[0][0]) return k[0][1];
  for (let i = 1; i < k.length; i++)
    if (t < k[i][0]) {
      const [a, b] = [k[i - 1], k[i]];
      if (a[2] === 'hold') return a[1];
      const q = (t - a[0]) / (b[0] - a[0] || 1);
      return a[1] + (b[1] - a[1]) * (a[2] === 'soft' ? soft(q) : q);
    }
  return k[k.length - 1][1];
}
/** Seconds into the source file for project second `t`. */
export const srcTime = (c: FClip, t: number) => c.off + (t - c.t) * c.rate;
export const prevOf = (tr: FTrack, c: FClip) =>
  tr.clips.find((x) => x !== c && !x.off2 && Math.abs(x.t + x.dur - c.t) < 0.012 && x.kind !== 'adjust');
/** What must be drawn at time t, bottom track first. A clip that is going out keeps running through the transition. */
export interface Live {
  c: FClip;
  from?: FClip;
  k: number;
  tr?: Trans;
  out?: boolean;
}
export function liveAt(d: FilmDoc, t: number): Live[] {
  const out: Live[] = [];
  for (const tr of d.tracks) {
    if (tr.kind !== 'video' || tr.hide) continue;
    const c = tr.clips.find((x) => !x.off2 && t >= x.t - 1e-6 && t < x.t + x.dur - 1e-6);
    if (!c) continue;
    if (c.tin && t < c.t + c.tin.dur) out.push({ c, from: prevOf(tr, c), k: clamp((t - c.t) / c.tin.dur, 0, 1), tr: c.tin });
    else if (c.tout && t > c.t + c.dur - c.tout.dur)
      out.push({ c, k: clamp((t - (c.t + c.dur - c.tout.dur)) / c.tout.dur, 0, 1), tr: c.tout, out: true });
    else out.push({ c, k: 1 });
  }
  return out;
}

export interface Pic {
  src: CanvasImageSource;
  w: number;
  h: number;
  video?: boolean;
  id: string;
}
type Ctx = OffscreenCanvasRenderingContext2D;
const mk = (w: number, h: number) => {
  const c = new OffscreenCanvas(w, h);
  return [c, c.getContext('2d') as Ctx] as const;
};

/** Removes a screen colour. Works on colour difference, so shadows on the screen go too. */
export class Keyer {
  c = new OffscreenCanvas(8, 8);
  private gl = this.c.getContext('webgl2', { premultipliedAlpha: true, preserveDrawingBuffer: true })!;
  private p: WebGLProgram;
  private t: WebGLTexture;
  constructor() {
    const g = this.gl,
      p = (this.p = g.createProgram()!);
    for (const [ty, s] of [
      [g.VERTEX_SHADER, '#version 300 es\nin vec2 p;out vec2 v;void main(){v=vec2(p.x*.5+.5,.5-p.y*.5);gl_Position=vec4(p,0.,1.);}'],
      [
        g.FRAGMENT_SHADER,
        `#version 300 es
precision highp float;in vec2 v;out vec4 o;uniform sampler2D s;uniform vec3 k,q;uniform vec2 px;
vec2 cc(vec3 c){return vec2(-.1146*c.r-.3854*c.g+.5*c.b,.5*c.r-.4542*c.g-.0458*c.b);}
float a(vec2 u){vec3 c=texture(s,u).rgb;float d=distance(cc(c),cc(k));return smoothstep(q.x,q.x+q.y+.001,d);}
void main(){vec4 t=texture(s,v);float m=a(v)*.4;for(int i=0;i<4;i++){float r=float(i)*1.5708;m+=a(v+px*vec2(cos(r),sin(r)))*.15;}
vec3 c=t.rgb;vec2 kc=normalize(cc(k)+1e-5),x=cc(c);float pr=max(0.,dot(x,kc))*q.z;x-=kc*pr;float y=dot(c,vec3(.2126,.7152,.0722));c=vec3(y+1.5748*x.y,y-.1873*x.x-.4681*x.y,y+1.8556*x.x);c=clamp(c,0.,1.);m*=t.a;o=vec4(c*m,m);}`,
      ],
    ] as const) {
      const sh = g.createShader(ty)!;
      g.shaderSource(sh, s);
      g.compileShader(sh);
      if (!g.getShaderParameter(sh, g.COMPILE_STATUS)) throw new Error(g.getShaderInfoLog(sh) ?? 'Keyer');
      g.attachShader(p, sh);
    }
    g.bindAttribLocation(p, 0, 'p');
    g.linkProgram(p);
    g.useProgram(p);
    const b = g.createBuffer();
    g.bindBuffer(g.ARRAY_BUFFER, b);
    g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), g.STATIC_DRAW);
    g.enableVertexAttribArray(0);
    g.vertexAttribPointer(0, 2, g.FLOAT, false, 0, 0);
    this.t = g.createTexture()!;
    g.bindTexture(g.TEXTURE_2D, this.t);
    for (const [a, v] of [
      [g.TEXTURE_MIN_FILTER, g.LINEAR],
      [g.TEXTURE_MAG_FILTER, g.LINEAR],
      [g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE],
      [g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE],
    ])
      g.texParameteri(g.TEXTURE_2D, a, v);
  }
  run(src: TexImageSource, w: number, h: number, k: NonNullable<FClip['key']>) {
    const g = this.gl;
    if (this.c.width !== w || this.c.height !== h) {
      this.c.width = w;
      this.c.height = h;
    }
    g.viewport(0, 0, w, h);
    g.pixelStorei(g.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, g.RGBA, g.UNSIGNED_BYTE, src);
    const n = parseInt(k.color.slice(1), 16),
      u = (s: string) => g.getUniformLocation(this.p, s);
    g.uniform3f(u('k'), (n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
    g.uniform3f(u('q'), (k.tol / 100) * 0.45, (k.soft / 100) * 0.35, k.spill / 100);
    g.uniform2f(u('px'), 1 / w, 1 / h);
    g.clearColor(0, 0, 0, 0);
    g.clear(g.COLOR_BUFFER_BIT);
    g.drawArrays(g.TRIANGLES, 0, 3);
    return this.c;
  }
}

/** Draws one frame of a film. The preview and the export both use this, so they match. */
export class Compositor {
  private engine: Engine | null = null;
  private keyer: Keyer | null = null;
  private bufs: (readonly [OffscreenCanvas, Ctx])[] = [];
  private buf(i: number, W: number, H: number) {
    let b = this.bufs[i];
    if (!b || b[0].width !== W || b[0].height !== H) this.bufs[i] = b = mk(W, H);
    const x = b[1];
    x.setTransform(1, 0, 0, 1, 0, 0);
    x.globalAlpha = 1;
    x.globalCompositeOperation = 'source-over';
    x.filter = 'none';
    x.clearRect(0, 0, W, H);
    return b;
  }
  private grade(p: Pic, dev: Develop, max: number, time: number): { src: CanvasImageSource; w: number; h: number } {
    const e = (this.engine ??= new Engine(new OffscreenCanvas(8, 8)));
    e.setSource(p.src as TexImageSource, p.w, p.h, { video: p.video });
    const o = outputSize(p.w, p.h, dev),
      s = Math.min(1, max / Math.max(o.w, o.h)),
      w = Math.max(2, Math.round(o.w * s)),
      h = Math.max(2, Math.round(o.h * s));
    e.render(dev, { w, h, scale: s, x: 0, y: 0 }, { time });
    return { src: e.canvas as OffscreenCanvas, w, h };
  }
  get gradeEngine() {
    return this.engine;
  }
  /** Draws a clip with its colour, key, crop and position. `ex` moves it for a transition. */
  private clip(
    x: Ctx,
    c: FClip,
    t: number,
    W: number,
    H: number,
    pic: Pic | null,
    ex: { a?: number; dx?: number; dy?: number; s?: number; r?: number } = {},
  ) {
    const lt = t - c.t,
      v = (p: Prop) => valueAt(c, p, lt),
      K = H / 1080;
    x.save();
    x.globalAlpha *= clamp((v('op') / 100) * (ex.a ?? 1), 0, 1);
    x.globalCompositeOperation = c.blend;
    x.translate(W / 2 + (v('x') / 100) * W + (ex.dx ?? 0) * W, H / 2 + (v('y') / 100) * H + (ex.dy ?? 0) * H);
    x.rotate(((v('r') + (ex.r ?? 0)) * Math.PI) / 180);
    const s = Math.max(0.0001, (v('s') / 100) * (ex.s ?? 1));
    x.scale(s, s);
    if (c.kind === 'title') this.title(x, c, lt, W, H, K);
    else if (c.kind === 'solid') {
      if (c.color2) {
        const g = x.createLinearGradient(0, -H / 2, 0, H / 2);
        g.addColorStop(0, c.color!);
        g.addColorStop(1, c.color2);
        x.fillStyle = g;
      } else x.fillStyle = c.color ?? '#000';
      if (c.round) {
        x.beginPath();
        x.roundRect(
          -W / 2 + (c.crop.l / 100) * W,
          -H / 2 + (c.crop.t / 100) * H,
          W * (1 - (c.crop.l + c.crop.r) / 100),
          H * (1 - (c.crop.t + c.crop.b) / 100),
          (c.round / 100) * H * 0.5,
        );
        x.fill();
      } else
        x.fillRect(
          -W / 2 + (c.crop.l / 100) * W,
          -H / 2 + (c.crop.t / 100) * H,
          W * (1 - (c.crop.l + c.crop.r) / 100),
          H * (1 - (c.crop.t + c.crop.b) / 100),
        );
    } else if (pic) {
      let q: { src: CanvasImageSource; w: number; h: number } = pic;
      if (c.key?.on) {
        const k = (this.keyer ??= new Keyer()),
          m = Math.min(1, (Math.max(W, H) * Math.max(1, s)) / Math.max(pic.w, pic.h));
        void m;
        q = { src: k.run(pic.src as TexImageSource, pic.w, pic.h, c.key), w: pic.w, h: pic.h };
      }
      if (c.dev && !isNeutral(c.dev))
        q = this.grade({ ...q, id: c.id, video: pic.video && !c.key?.on }, c.dev, Math.max(W, H) * Math.max(1, Math.min(3, s)), t);
      const f = (c.fit === 'fill' ? Math.max : Math.min)(W / q.w, H / q.h),
        w = q.w * f,
        h = q.h * f,
        l = (c.crop.l / 100) * w,
        tp = (c.crop.t / 100) * h,
        cw = Math.max(1, w * (1 - (c.crop.l + c.crop.r) / 100)),
        ch = Math.max(1, h * (1 - (c.crop.t + c.crop.b) / 100));
      if (c.round || c.crop.l || c.crop.t || c.crop.r || c.crop.b) {
        x.beginPath();
        x.roundRect(-w / 2 + l, -h / 2 + tp, cw, ch, (c.round / 100) * Math.min(cw, ch) * 0.5);
        x.clip();
      }
      x.imageSmoothingQuality = 'high';
      x.drawImage(q.src, -w / 2, -h / 2, w, h);
    }
    x.restore();
  }
  private title(x: Ctx, c: FClip, lt: number, W: number, H: number, K: number) {
    const s = c.title!,
      z = s.size * K,
      lh = z * 1.18;
    let lines = s.text.split('\n');
    const inn = clamp(lt / 0.55, 0, 1),
      out = clamp((c.dur - lt) / 0.4, 0, 1),
      e = 1 - Math.pow(1 - inn, 3);
    let a = s.anim === 'none' ? 1 : Math.min(s.anim === 'type' || s.anim === 'words' ? 1 : e, out),
      dy = 0,
      dx = 0,
      sc = 1,
      sp = s.spacing * K;
    x.font = `${s.italic ? 'italic ' : ''}${s.weight} ${z}px "${s.font}", Barlow, sans-serif`;
    x.textBaseline = 'middle';
    x.textAlign = s.align;
    if (s.anim === 'rise') dy = (1 - e) * z * 0.7;
    if (s.anim === 'slide') dx = (e - 1) * W * 0.12;
    if (s.anim === 'zoom') sc = 0.8 + 0.2 * e;
    if (s.anim === 'track') sp += (lt / Math.max(1, c.dur)) * z * 0.18 - (1 - e) * z * 0.1;
    if (s.anim === 'blur' && inn < 1) x.filter = `blur(${(1 - e) * z * 0.3}px)`;
    (x as any).letterSpacing = sp + 'px';
    // Text keeps its full layout while it is being typed, so nothing jumps.
    const full = lines,
      wide = Math.max(...full.map((l) => x.measureText(l).width));
    if (s.anim === 'type') {
      let n = Math.floor(lt * 22);
      lines = lines.map((l) => {
        const r = l.slice(0, Math.max(0, n));
        n -= l.length;
        return r;
      });
    }
    if (s.anim === 'words') {
      let n = Math.floor(lt * 5) + 1;
      lines = lines.map((l) => {
        const w = l.split(' '),
          r = w.slice(0, Math.max(0, n)).join(' ');
        n -= w.length;
        return r;
      });
    }
    const hh = lh * full.length;
    if (s.roll) dy = H / 2 + hh / 2 - (lt / c.dur) * (H + hh);
    x.globalAlpha *= a;
    x.translate(dx, dy);
    x.scale(sc, sc);
    const ax = s.align === 'left' ? -wide / 2 : s.align === 'right' ? wide / 2 : 0;
    if (s.box) {
      x.fillStyle = s.box;
      x.fillRect(-wide / 2 - z * 0.32, -hh / 2 - z * 0.1, wide + z * 0.64, hh + z * 0.2);
    }
    if (s.shadow) {
      x.shadowColor = `rgba(0,0,0,${Math.min(0.9, s.shadow / 70)})`;
      x.shadowBlur = z * 0.004 * s.shadow;
      x.shadowOffsetY = z * 0.0012 * s.shadow;
    }
    const left = s.align === 'left' || !(s.anim === 'type' || s.anim === 'words');
    lines.forEach((l, i) => {
      const y = -hh / 2 + lh * (i + 0.5);
      let X = ax;
      if (!left) {
        const w = x.measureText(full[i]).width;
        X = s.align === 'center' ? -w / 2 : wide / 2 - w;
        x.textAlign = 'left';
      }
      if (s.outline) {
        x.lineJoin = 'round';
        x.lineWidth = s.outline * K * 2;
        x.strokeStyle = s.outlineColor;
        x.strokeText(l, X, y);
      }
      x.fillStyle = s.color;
      x.fillText(l, X, y);
    });
  }
  /** @param get returns the picture of a clip at a project time, or null while it is still loading. */
  render(
    d: FilmDoc,
    t: number,
    out: Ctx,
    W: number,
    H: number,
    get: (c: FClip, t: number) => Pic | null,
    o: { alpha?: boolean; skip?: string } = {},
  ) {
    out.setTransform(1, 0, 0, 1, 0, 0);
    out.globalAlpha = 1;
    out.globalCompositeOperation = 'source-over';
    out.filter = 'none';
    out.clearRect(0, 0, W, H);
    if (!o.alpha) {
      out.fillStyle = '#000';
      out.fillRect(0, 0, W, H);
    }
    for (const l of liveAt(d, t)) {
      if (l.c.id === o.skip) continue;
      const pic = (c: FClip) => (c.kind === 'media' ? get(c, t) : null);
      if (l.c.kind === 'adjust') {
        if (!l.c.dev || isNeutral(l.c.dev)) continue;
        const [b, bx] = this.buf(3, W, H);
        bx.drawImage(out.canvas, 0, 0);
        const g = this.grade({ src: b, w: W, h: H, id: l.c.id }, l.c.dev, Math.max(W, H), t);
        out.save();
        out.globalAlpha = clamp((valueAt(l.c, 'op', t - l.c.t) / 100) * (l.tr ? (l.out ? 1 - l.k : l.k) : 1), 0, 1);
        out.drawImage(g.src, 0, 0, W, H);
        out.restore();
        continue;
      }
      if (!l.tr) {
        this.clip(out, l.c, t, W, H, pic(l.c));
        continue;
      }
      this.trans(out, l, t, W, H, pic);
    }
  }
  private trans(x: Ctx, l: Live, t: number, W: number, H: number, pic: (c: FClip) => Pic | null) {
    // `b` arrives and `a` leaves. With no neighbour, the clip arrives from nothing or leaves to nothing.
    const a = l.out ? l.c : l.from,
      b = l.out ? undefined : l.c,
      k = soft(l.k),
      A = (e = {}) => a && this.clip(x, a, t, W, H, pic(a), e),
      B = (e = {}) => b && this.clip(x, b, t, W, H, pic(b), e);
    const clipTo = (f: () => void, g: () => void) => {
      x.save();
      x.beginPath();
      f();
      x.clip();
      g();
      x.restore();
    };
    switch (l.tr!.id) {
      case 'black':
      case 'white': {
        if (k < 0.5) A();
        else B();
        x.save();
        x.globalAlpha = 1 - Math.abs(k * 2 - 1);
        x.fillStyle = l.tr!.id === 'black' ? '#000' : '#fff';
        x.fillRect(0, 0, W, H);
        x.restore();
        break;
      }
      case 'wipe':
        A();
        clipTo(() => x.rect(0, 0, W * k, H), B);
        if (!b) this.erase(x, () => x.rect(0, 0, W * k, H));
        break;
      case 'wipel':
        A();
        clipTo(() => x.rect(W * (1 - k), 0, W * k, H), B);
        if (!b) this.erase(x, () => x.rect(W * (1 - k), 0, W * k, H));
        break;
      case 'wiped':
        A();
        clipTo(() => x.rect(0, 0, W, H * k), B);
        if (!b) this.erase(x, () => x.rect(0, 0, W, H * k));
        break;
      case 'push':
        A({ dx: -k });
        B({ dx: 1 - k });
        break;
      case 'pushu':
        A({ dy: -k });
        B({ dy: 1 - k });
        break;
      case 'slide':
        A(b ? {} : { dx: -k });
        B({ dx: 1 - k });
        break;
      case 'zoom':
        A({ s: 1 + k * 1.6, a: 1 - k });
        B({ s: 0.6 + 0.4 * k, a: k });
        break;
      case 'iris':
        A();
        clipTo(() => x.arc(W / 2, H / 2, Math.hypot(W, H) * 0.51 * k, 0, 7), B);
        if (!b) this.erase(x, () => x.arc(W / 2, H / 2, Math.hypot(W, H) * 0.51 * k, 0, 7));
        break;
      case 'clock': {
        const f = () => {
          x.moveTo(W / 2, H / 2);
          x.arc(W / 2, H / 2, Math.hypot(W, H), -Math.PI / 2, -Math.PI / 2 + k * 6.28319);
          x.closePath();
        };
        A();
        clipTo(f, B);
        if (!b) this.erase(x, f);
        break;
      }
      case 'blinds': {
        const f = () => {
          for (let i = 0; i < 10; i++) x.rect(0, (i * H) / 10, W, (H / 10) * k + 0.5);
        };
        A();
        clipTo(f, B);
        if (!b) this.erase(x, f);
        break;
      }
      case 'luma': {
        const f = () => {
          const p = k * (W + H);
          x.moveTo(0, 0);
          x.lineTo(p, 0);
          x.lineTo(p - H, H);
          x.lineTo(0, H);
          x.closePath();
        };
        A();
        clipTo(f, B);
        if (!b) this.erase(x, f);
        break;
      }
      case 'spin':
        A({ r: k * 90, s: 1 + k, a: 1 - k });
        B({ r: (k - 1) * 90, s: 2 - k, a: k });
        break;
      case 'blur':
      case 'whip': {
        const w = l.tr!.id === 'whip',
          m = 1 - Math.abs(k * 2 - 1),
          [c, q] = this.buf(0, W, H);
        const back = x;
        {
          const x2 = q;
          if (w) {
            if (a) this.clip(x2, a, t, W, H, pic(a), { dx: -k * 1.0 });
            if (b) this.clip(x2, b, t, W, H, pic(b), { dx: 1 - k });
          } else {
            if (a) this.clip(x2, a, t, W, H, pic(a), { a: b ? 1 : 1 - k });
            if (b) this.clip(x2, b, t, W, H, pic(b), { a: k });
          }
        }
        back.save();
        if (w) {
          const n = 9;
          for (let i = 0; i < n; i++) {
            back.globalAlpha = 1 / (i + 1);
            back.drawImage(c, (i - n / 2) * m * W * 0.014, 0);
          }
        } else {
          back.filter = m > 0.01 ? `blur(${m * W * 0.022}px)` : 'none';
          back.drawImage(c, 0, 0);
        }
        back.restore();
        break;
      }
      case 'glitch': {
        const [c, q] = this.buf(0, W, H),
          u = k < 0.5 ? a : b;
        if (u) this.clip(q, u, t, W, H, pic(u));
        const m = 1 - Math.abs(k * 2 - 1);
        x.drawImage(c, 0, 0);
        let s = Math.floor(t * 24) + 7;
        const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
        for (let i = 0; i < 14; i++) {
          const y = r() * H,
            h = r() * H * 0.12;
          x.drawImage(c, 0, y, W, h, (r() - 0.5) * W * 0.22 * m, y, W, h);
        }
        x.save();
        x.globalCompositeOperation = 'lighter';
        x.globalAlpha = 0.35 * m;
        x.drawImage(c, W * 0.02 * m, 0);
        x.restore();
        break;
      }
      default:
        if (a && b) {
          const [c, q] = this.buf(1, W, H);
          this.clip(q, b, t, W, H, pic(b));
          A();
          x.save();
          x.globalAlpha = k;
          x.drawImage(c, 0, 0);
          x.restore();
        } else {
          A({ a: 1 - k });
          B({ a: k });
        }
    }
  }
  private erase(x: Ctx, f: () => void) {
    x.save();
    x.globalCompositeOperation = 'destination-out';
    x.beginPath();
    f();
    x.fill();
    x.restore();
  }
  dispose() {
    this.engine?.dispose();
    this.engine = null;
  }
}

/** The film's sound as a Sound Studio project, so playback and export share one sound engine. */
export function soundOf(d: FilmDoc): SoundDoc {
  const tracks: STrack[] = [],
    solo = d.tracks.some((t) => t.solo);
  const base = (id: string, t: FTrack): STrack => ({
    id,
    name: t.name,
    color: '#fff',
    kind: 'audio',
    inst: 'piano',
    vol: t.vol,
    pan: 0,
    mute: t.mute || (solo && !t.solo),
    solo: false,
    arm: false,
    fx: [],
    clips: [],
    auto: [],
    pos: null,
  });
  for (const t of d.tracks) {
    const m = base(t.id, t);
    tracks.push(m);
    for (const c of t.clips) {
      if (!c.ref || !c.hasAudio || c.mute || c.off2) continue;
      const nx = t.clips.find((x) => x.tin && prevOf(t, x) === c),
        pv = c.tin && prevOf(t, c),
        more = nx ? Math.min(nx.tin!.dur, Math.max(0, ((c.len ?? 1e9) - c.off) / c.rate - c.dur)) : 0;
      const s: SClip = {
        id: c.id,
        name: c.name,
        t: c.t,
        dur: c.dur + more,
        ref: c.ref,
        off: c.off,
        gain: c.gain,
        fadeIn: Math.max(c.fadeIn, pv ? c.tin!.dur : 0),
        fadeOut: Math.max(c.fadeOut, more),
        rate: c.rate,
      };
      if (c.sfx.length) tracks.push({ ...base(c.id, t), fx: c.sfx, clips: [s] });
      else m.clips.push(s);
    }
  }
  return {
    name: d.name,
    bpm: 120,
    beats: 4,
    tracks,
    vol: d.vol,
    fx: [newFx('limit')],
    loop: null,
    loopOn: false,
    markers: [],
    key: 0,
    scale: 'happy',
  };
}
