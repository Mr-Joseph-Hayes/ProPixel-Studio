import { bytesOf, desktop, ffmpegBytes, FileRef, uid } from './platform';
import { mediaInfo } from './media';

/** Sound engine shared by Sound Studio and Video Editor. The same graph plays live and renders exports. */
export type AC = BaseAudioContext;
export const db = (v: number) => Math.pow(10, v / 20);
export const toDb = (v: number) => 20 * Math.log10(Math.max(1e-6, v));

// ---------- Sources ----------
/** Long recordings are read in pieces of this length, so there is no size limit. */
const CHUNK = 20,
  WHOLE = 180,
  RATE = 48000;
export interface Peaks {
  rate: number;
  data: Int8Array;
}
export class Source {
  private chunks = new Map<number, Promise<AudioBuffer | null>>();
  whole: AudioBuffer | null = null;
  peaks: Peaks | null = null;
  constructor(
    public ref: FileRef,
    public duration: number,
    public channels: number,
    private stream = 0,
  ) {}
  static fromBuffer(ref: FileRef, b: AudioBuffer) {
    const s = new Source(ref, b.duration, b.numberOfChannels);
    s.whole = b;
    s.peaks = peaksOf(b);
    return s;
  }
  /** The piece that covers second `i * CHUNK`. */
  chunk(i: number): Promise<AudioBuffer | null> {
    let p = this.chunks.get(i);
    if (p) {
      this.chunks.delete(i);
      this.chunks.set(i, p);
      return p;
    }
    const ch = Math.min(this.channels, 2);
    p = ffmpegBytes([
      '-ss',
      String(i * CHUNK),
      '-t',
      String(CHUNK),
      '-i',
      'in:' + this.ref.path,
      '-map',
      `0:a:${this.stream}`,
      '-ac',
      String(ch),
      '-ar',
      String(RATE),
      '-f',
      'f32le',
    ]).then((raw) => {
      const f = new Float32Array(raw),
        n = Math.floor(f.length / ch);
      if (!n) return null;
      const b = new AudioBuffer({ length: n, numberOfChannels: ch, sampleRate: RATE });
      for (let c = 0; c < ch; c++) {
        const d = b.getChannelData(c);
        for (let k = 0; k < n; k++) d[k] = f[k * ch + c];
      }
      return b;
    });
    p.catch(() => this.chunks.delete(i));
    this.chunks.set(i, p);
    if (this.chunks.size > 14) this.chunks.delete(this.chunks.keys().next().value!);
    return p;
  }
  /** Pieces needed to play from `a` to `b` seconds of the source. */
  async range(a: number, b: number): Promise<{ at: number; buf: AudioBuffer }[]> {
    if (this.whole) return [{ at: 0, buf: this.whole }];
    const out: { at: number; buf: AudioBuffer }[] = [];
    for (let i = Math.max(0, Math.floor(a / CHUNK)); i * CHUNK < Math.min(b, this.duration); i++) {
      const buf = await this.chunk(i);
      if (buf) out.push({ at: i * CHUNK, buf });
    }
    return out;
  }
}
const sources = new Map<string, Promise<Source>>();
export function loadSource(r: FileRef, stream = 0, onPeaks?: () => void): Promise<Source> {
  const k = r.id + '|' + r.mtime + '|' + stream;
  let p = sources.get(k);
  if (!p) {
    p = open(r, stream, onPeaks);
    p.catch(() => sources.delete(k));
    sources.set(k, p);
  } else if (onPeaks)
    p.then(
      (s) => {
        if (!s.peaks) setTimeout(onPeaks, 1500);
      },
      () => {},
    );
  return p;
}
async function open(r: FileRef, stream: number, onPeaks?: () => void): Promise<Source> {
  if (desktop && r.path) {
    const i = await mediaInfo(r);
    if (!i.hasAudio) throw new Error(`${r.name} has no sound in it.`);
    const s = new Source(r, i.duration, i.audio[stream]?.channels ?? 2, stream);
    if (i.duration && i.duration <= WHOLE) {
      const ch = Math.min(2, s.channels),
        raw = new Float32Array(
          await ffmpegBytes(['-i', 'in:' + r.path, '-map', `0:a:${stream}`, '-ac', String(ch), '-ar', String(RATE), '-f', 'f32le']),
        ),
        n = Math.floor(raw.length / ch);
      if (!n) throw new Error(`${r.name} has no readable sound.`);
      const b = new AudioBuffer({ length: n, numberOfChannels: ch, sampleRate: RATE });
      for (let c = 0; c < ch; c++) {
        const d = b.getChannelData(c);
        for (let q = 0; q < n; q++) d[q] = raw[q * ch + c];
      }
      s.whole = b;
      s.duration = b.duration;
      s.peaks = peaksOf(b);
    } else
      void desktop
        .call('peaks', uid('p'), r.path, stream, 50)
        .then((p: { rate: number; data: ArrayBuffer }) => {
          s.peaks = { rate: p.rate, data: new Int8Array(p.data) };
          if (!s.duration) s.duration = s.peaks.data.length / 2 / p.rate;
          onPeaks?.();
        })
        .catch(() => {});
    return s;
  }
  const c = new OfflineAudioContext(2, 1, RATE);
  return Source.fromBuffer(r, await c.decodeAudioData(await bytesOf(r)));
}
export function peaksOf(b: AudioBuffer, rate = 200): Peaks {
  const step = Math.floor(b.sampleRate / rate),
    n = Math.ceil(b.length / step),
    d = new Int8Array(n * 2),
    ch = [...Array(b.numberOfChannels)].map((_, i) => b.getChannelData(i));
  for (let i = 0; i < n; i++) {
    let lo = 0,
      hi = 0;
    for (let k = i * step, e = Math.min(b.length, k + step); k < e; k++)
      for (const c of ch) {
        const v = c[k];
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
    d[i * 2] = Math.max(-127, Math.round(lo * 127));
    d[i * 2 + 1] = Math.min(127, Math.round(hi * 127));
  }
  return { rate: b.sampleRate / step, data: d };
}
/** Draws a waveform for source seconds a..b into the rectangle. */
export function drawPeaks(
  x: CanvasRenderingContext2D,
  p: Peaks,
  a: number,
  b: number,
  X: number,
  Y: number,
  w: number,
  h: number,
  gain = 1,
  from = 0,
  to = w,
) {
  const mid = Y + h / 2,
    k = (h / 2 / 127) * gain,
    per = ((b - a) * p.rate) / w;
  x.beginPath();
  for (let i = Math.max(0, Math.floor(from)); i < Math.min(w, to); i++) {
    const s = a * p.rate + i * per;
    let lo = 0,
      hi = 0;
    for (let q = Math.floor(s), e = Math.max(q + 1, Math.floor(s + per)); q < e; q++) {
      if (p.data[q * 2] < lo) lo = p.data[q * 2];
      if (p.data[q * 2 + 1] > hi) hi = p.data[q * 2 + 1];
    }
    const t = Math.max(Y, mid - hi * k),
      u = Math.min(Y + h, mid - lo * k);
    x.rect(X + i, t, 1, Math.max(1, u - t));
  }
  x.fill();
}
export function wavBlob(ch: Float32Array[], rate: number): Blob {
  const n = ch[0].length,
    c = ch.length,
    v = new DataView(new ArrayBuffer(44 + n * c * 4)),
    s = (o: number, t: string) => [...t].forEach((q, i) => v.setUint8(o + i, q.charCodeAt(0)));
  s(0, 'RIFF');
  v.setUint32(4, 36 + n * c * 4, true);
  s(8, 'WAVEfmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 3, true);
  v.setUint16(22, c, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * c * 4, true);
  v.setUint16(32, c * 4, true);
  v.setUint16(34, 32, true);
  s(36, 'data');
  v.setUint32(40, n * c * 4, true);
  const f = new Float32Array(v.buffer, 44);
  for (let i = 0; i < n; i++) for (let k = 0; k < c; k++) f[i * c + k] = ch[k][i];
  return new Blob([v.buffer], { type: 'audio/wav' });
}
export const bufferWav = (b: AudioBuffer) =>
  wavBlob(
    [...Array(b.numberOfChannels)].map((_, i) => b.getChannelData(i)),
    b.sampleRate,
  );

// ---------- Effects ----------
export interface Fx {
  id: string;
  on: boolean;
  p: Record<string, number>;
}
export interface FxParam {
  id: string;
  name: string;
  min: number;
  max: number;
  def: number;
  step?: number;
  unit?: string;
}
interface FxDef {
  id: string;
  name: string;
  note: string;
  params: FxParam[];
  make(c: AC, p: Record<string, number>): { in: AudioNode; out: AudioNode; set(p: Record<string, number>): void };
}
const P = (id: string, name: string, min: number, max: number, def: number, unit = '', step = 1): FxParam => ({
  id,
  name,
  min,
  max,
  def,
  unit,
  step,
});
const T = 0.02;
const set = (a: AudioParam, v: number, c: AC) => (c instanceof OfflineAudioContext ? (a.value = v) : a.setTargetAtTime(v, c.currentTime, T));
const bq = (c: AC, type: BiquadFilterType, f: number, q = 0.7, g = 0) => {
  const b = c.createBiquadFilter();
  b.type = type;
  b.frequency.value = f;
  b.Q.value = q;
  b.gain.value = g;
  return b;
};
const chain = (...n: AudioNode[]) => {
  for (let i = 1; i < n.length; i++) n[i - 1].connect(n[i]);
  return n[n.length - 1];
};
/** Dry and wet paths with one mix control. */
function mixer(c: AC, wet: (i: AudioNode) => AudioNode) {
  const i = c.createGain(),
    o = c.createGain(),
    d = c.createGain(),
    w = c.createGain();
  i.connect(d);
  d.connect(o);
  wet(i).connect(w);
  w.connect(o);
  return {
    i,
    o,
    mix: (v: number) => {
      set(d.gain, Math.cos((v * Math.PI) / 200), c);
      set(w.gain, Math.sin((v * Math.PI) / 200), c);
    },
  };
}
const irs = new Map<string, AudioBuffer>();
function impulse(c: AC, secs: number, damp: number): AudioBuffer {
  const k = `${secs.toFixed(1)}|${Math.round(damp / 5)}|${c.sampleRate}`;
  const hit = irs.get(k);
  if (hit) return hit;
  const n = Math.max(1, Math.round(c.sampleRate * secs)),
    b = new AudioBuffer({ length: n, numberOfChannels: 2, sampleRate: c.sampleRate });
  let seed = 4242;
  const rnd = () => ((seed = (seed * 48271) % 2147483647) / 2147483647) * 2 - 1;
  for (let ch = 0; ch < 2; ch++) {
    const d = b.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < n; i++) {
      const t = i / n,
        a = 1 - Math.min(0.96, (damp / 100) * (0.35 + t * 0.62));
      lp += (rnd() - lp) * a;
      d[i] = lp * Math.pow(1 - t, 2.4) * (i < 90 ? i / 90 : 1) * (1 / Math.sqrt(a));
    }
    for (let r = 0; r < 7; r++) {
      const q = Math.round(c.sampleRate * (0.007 + 0.011 * r + rnd() * 0.004));
      if (q < n) d[q] += (0.8 - r * 0.1) * Math.sign(rnd());
    }
  }
  if (irs.size > 24) irs.clear();
  irs.set(k, b);
  return b;
}
const drive = (amt: number) => {
  const n = 2048,
    a = new Float32Array(n),
    k = 1 + (amt / 100) * 40;
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    a[i] = Math.tanh(x * k) / Math.tanh(k);
  }
  return a;
};
const crush = (bits: number) => {
  const n = 4096,
    a = new Float32Array(n),
    s = Math.pow(2, bits - 1);
  for (let i = 0; i < n; i++) a[i] = Math.round(((i / (n - 1)) * 2 - 1) * s) / s;
  return a;
};
export const FXS: FxDef[] = [
  {
    id: 'eq',
    name: 'Equaliser',
    note: 'Shape bass, middle and treble',
    params: [
      P('lowcut', 'Low cut', 10, 400, 10, ' Hz'),
      P('low', 'Bass', -18, 18, 0, ' dB', 0.5),
      P('lowf', 'Bass frequency', 40, 400, 110, ' Hz'),
      P('lm', 'Low middle', -18, 18, 0, ' dB', 0.5),
      P('lmf', 'Low middle frequency', 120, 1500, 450, ' Hz'),
      P('hm', 'High middle', -18, 18, 0, ' dB', 0.5),
      P('hmf', 'High middle frequency', 1000, 8000, 2800, ' Hz'),
      P('q', 'Width', 0.3, 6, 1, '', 0.1),
      P('high', 'Treble', -18, 18, 0, ' dB', 0.5),
      P('highf', 'Treble frequency', 3000, 16000, 8000, ' Hz'),
      P('highcut', 'High cut', 2000, 20000, 20000, ' Hz'),
    ],
    make(c, p) {
      const n = [
        bq(c, 'highpass', p.lowcut),
        bq(c, 'lowshelf', p.lowf, 0.7, p.low),
        bq(c, 'peaking', p.lmf, p.q, p.lm),
        bq(c, 'peaking', p.hmf, p.q, p.hm),
        bq(c, 'highshelf', p.highf, 0.7, p.high),
        bq(c, 'lowpass', p.highcut),
      ];
      chain(...n);
      return {
        in: n[0],
        out: n[5],
        set(q) {
          ([['lowcut'], ['lowf', 'low'], ['lmf', 'lm'], ['hmf', 'hm'], ['highf', 'high'], ['highcut']] as string[][]).forEach(([f, g], i) => {
            set(n[i].frequency, Math.min(q[f], c.sampleRate / 2 - 100), c);
            if (g) set(n[i].gain, q[g], c);
          });
          set(n[2].Q, q.q, c);
          set(n[3].Q, q.q, c);
        },
      };
    },
  },
  {
    id: 'comp',
    name: 'Compressor',
    note: 'Evens out loud and quiet',
    params: [
      P('th', 'Threshold', -60, 0, -22, ' dB'),
      P('ratio', 'Ratio', 1, 20, 3.5, ':1', 0.1),
      P('att', 'Attack', 0, 200, 8, ' ms'),
      P('rel', 'Release', 10, 1000, 160, ' ms'),
      P('knee', 'Knee', 0, 40, 8, ' dB'),
      P('gain', 'Make-up', -12, 24, 0, ' dB', 0.5),
    ],
    make(c, p) {
      const k = c.createDynamicsCompressor(),
        g = c.createGain();
      k.connect(g);
      const s = (q: typeof p) => {
        set(k.threshold, q.th, c);
        set(k.ratio, q.ratio, c);
        set(k.attack, q.att / 1000, c);
        set(k.release, q.rel / 1000, c);
        set(k.knee, q.knee, c);
        /* The browser compressor adds its own make-up gain; this takes it back out. */ const full = q.th - q.th / q.ratio;
        set(g.gain, db(q.gain + full * 0.6), c);
      };
      s(p);
      return { in: k, out: g, set: s };
    },
  },
  {
    id: 'gate',
    name: 'Noise gate',
    note: 'Silences quiet background noise',
    params: [P('th', 'Threshold', -80, -10, -48, ' dB'), P('floor', 'Turn down by', -80, 0, -40, ' dB')],
    make(c, p) {
      // A rectified, smoothed copy of the signal opens the gate.
      const i = c.createGain(),
        o = c.createGain(),
        det = c.createWaveShaper(),
        lp = bq(c, 'lowpass', 18, 0.5),
        sh = c.createWaveShaper();
      det.curve = new Float32Array(1025).map((_, k) => Math.abs(k / 512 - 1));
      i.connect(o);
      i.connect(det);
      det.connect(lp);
      lp.connect(sh);
      sh.connect(o.gain);
      o.gain.value = 0;
      const s = (q: typeof p) => {
        const t = db(q.th),
          f = db(q.floor),
          n = 4097;
        sh.curve = new Float32Array(n).map((_, k) => {
          const v = Math.max(0, (k / (n - 1)) * 2 - 1),
            r = Math.min(1, Math.max(0, (v / t - 0.6) / 0.8));
          return f + (1 - f) * r * r * (3 - 2 * r);
        });
      };
      s(p);
      return { in: i, out: o, set: s };
    },
  },
  {
    id: 'reverb',
    name: 'Reverb',
    note: 'Puts the sound in a room',
    params: [
      P('size', 'Size', 0.2, 10, 1.8, ' s', 0.1),
      P('damp', 'Softness', 0, 100, 45),
      P('pre', 'Delay before', 0, 200, 12, ' ms'),
      P('mix', 'Amount', 0, 100, 28, '%'),
    ],
    make(c, p) {
      const v = c.createConvolver(),
        d = c.createDelay(0.3),
        hp = bq(c, 'highpass', 130);
      v.buffer = impulse(c, p.size, p.damp);
      const m = mixer(c, (i) => chain(i, d, hp, v));
      let key = p.size + '|' + p.damp;
      const s = (q: typeof p) => {
        const k = q.size + '|' + q.damp;
        if (k !== key) {
          key = k;
          v.buffer = impulse(c, q.size, q.damp);
        }
        set(d.delayTime, q.pre / 1000, c);
        m.mix(q.mix);
      };
      s(p);
      return { in: m.i, out: m.o, set: s };
    },
  },
  {
    id: 'delay',
    name: 'Echo',
    note: 'Repeats that fade away',
    params: [
      P('time', 'Time', 20, 2000, 340, ' ms'),
      P('fb', 'Repeats', 0, 95, 38, '%'),
      P('tone', 'Tone', 500, 16000, 5200, ' Hz'),
      P('wide', 'Side to side', 0, 100, 40),
      P('mix', 'Amount', 0, 100, 28, '%'),
    ],
    make(c, p) {
      const a = c.createDelay(4),
        b = c.createDelay(4),
        f = c.createGain(),
        lp = bq(c, 'lowpass', p.tone),
        pa = c.createStereoPanner(),
        pb = c.createStereoPanner(),
        o2 = c.createGain();
      const m = mixer(c, (i) => {
        i.connect(a);
        a.connect(pa);
        a.connect(b);
        b.connect(pb);
        b.connect(lp);
        lp.connect(f);
        f.connect(a);
        pa.connect(o2);
        pb.connect(o2);
        return o2;
      });
      const s = (q: typeof p) => {
        set(a.delayTime, q.time / 1000, c);
        set(b.delayTime, q.time / 1000, c);
        set(f.gain, Math.pow(q.fb / 100, 2) + (q.fb / 100) * 0.0, c);
        set(lp.frequency, q.tone, c);
        set(pa.pan, -q.wide / 100, c);
        set(pb.pan, q.wide / 100, c);
        m.mix(q.mix);
      };
      s(p);
      return { in: m.i, out: m.o, set: s };
    },
  },
  {
    id: 'chorus',
    name: 'Chorus',
    note: 'Thicker and wider',
    params: [P('rate', 'Speed', 0.05, 8, 0.8, ' Hz', 0.05), P('depth', 'Depth', 0, 100, 35), P('mix', 'Amount', 0, 100, 40, '%')],
    make(c, p) {
      const o2 = c.createGain(),
        ls: OscillatorNode[] = [],
        gs: GainNode[] = [];
      const m = mixer(c, (i) => {
        [-1, 1].forEach((side) => {
          const d = c.createDelay(0.1),
            l = c.createOscillator(),
            g = c.createGain(),
            pn = c.createStereoPanner();
          d.delayTime.value = 0.018 + side * 0.004;
          l.connect(g);
          g.connect(d.delayTime);
          l.start();
          pn.pan.value = side * 0.8;
          i.connect(d);
          d.connect(pn);
          pn.connect(o2);
          ls.push(l);
          gs.push(g);
        });
        return o2;
      });
      const s = (q: typeof p) => {
        ls.forEach((l, i) => set(l.frequency, q.rate * (1 + i * 0.13), c));
        gs.forEach((g, i) => set(g.gain, (q.depth / 100) * 0.007 * (i ? -1 : 1), c));
        m.mix(q.mix);
      };
      s(p);
      return { in: m.i, out: m.o, set: s };
    },
  },
  {
    id: 'drive',
    name: 'Distortion',
    note: 'From warm to broken',
    params: [
      P('amt', 'Drive', 0, 100, 25),
      P('tone', 'Tone', 500, 18000, 9000, ' Hz'),
      P('mix', 'Amount', 0, 100, 100, '%'),
      P('out', 'Level', -24, 6, -4, ' dB', 0.5),
    ],
    make(c, p) {
      const w = c.createWaveShaper(),
        lp = bq(c, 'lowpass', p.tone),
        g = c.createGain();
      w.oversample = '4x';
      let k = -1;
      const m = mixer(c, (i) => chain(i, w, lp, g));
      const s = (q: typeof p) => {
        if (q.amt !== k) {
          k = q.amt;
          w.curve = drive(k);
        }
        set(lp.frequency, q.tone, c);
        set(g.gain, db(q.out), c);
        m.mix(q.mix);
      };
      s(p);
      return { in: m.i, out: m.o, set: s };
    },
  },
  {
    id: 'crush',
    name: 'Retro game',
    note: 'Low quality on purpose',
    params: [P('bits', 'Bits', 1, 12, 5), P('tone', 'Tone', 400, 16000, 5000, ' Hz'), P('mix', 'Amount', 0, 100, 100, '%')],
    make(c, p) {
      const w = c.createWaveShaper(),
        lp = bq(c, 'lowpass', p.tone);
      let k = -1;
      const m = mixer(c, (i) => chain(i, w, lp));
      const s = (q: typeof p) => {
        if (q.bits !== k) {
          k = q.bits;
          w.curve = crush(k);
        }
        set(lp.frequency, q.tone, c);
        m.mix(q.mix);
      };
      s(p);
      return { in: m.i, out: m.o, set: s };
    },
  },
  {
    id: 'trem',
    name: 'Tremolo',
    note: 'Volume that wobbles',
    params: [P('rate', 'Speed', 0.1, 40, 5, ' Hz', 0.1), P('depth', 'Depth', 0, 100, 60)],
    make(c, p) {
      const g = c.createGain(),
        l = c.createOscillator(),
        d = c.createGain();
      l.connect(d);
      d.connect(g.gain);
      l.start();
      const s = (q: typeof p) => {
        set(l.frequency, q.rate, c);
        set(d.gain, q.depth / 200, c);
        set(g.gain, 1 - q.depth / 200, c);
      };
      s(p);
      return { in: g, out: g, set: s };
    },
  },
  {
    id: 'ring',
    name: 'Robot',
    note: 'Metal voice',
    params: [P('freq', 'Pitch', 10, 1200, 60, ' Hz'), P('mix', 'Amount', 0, 100, 80, '%')],
    make(c, p) {
      const g = c.createGain(),
        l = c.createOscillator();
      g.gain.value = 0;
      l.connect(g.gain);
      l.start();
      const m = mixer(c, (i) => {
        i.connect(g);
        return g;
      });
      const s = (q: typeof p) => {
        set(l.frequency, q.freq, c);
        m.mix(q.mix);
      };
      s(p);
      return { in: m.i, out: m.o, set: s };
    },
  },
  {
    id: 'phone',
    name: 'Telephone',
    note: 'Thin, like a small speaker',
    params: [P('low', 'From', 100, 1200, 420, ' Hz'), P('high', 'To', 1200, 8000, 3000, ' Hz')],
    make(c, p) {
      const n = [bq(c, 'highpass', p.low, 0.9), bq(c, 'highpass', p.low, 0.6), bq(c, 'lowpass', p.high, 0.9), bq(c, 'lowpass', p.high, 0.6)];
      chain(...n);
      const s = (q: typeof p) => {
        set(n[0].frequency, q.low, c);
        set(n[1].frequency, q.low, c);
        set(n[2].frequency, q.high, c);
        set(n[3].frequency, q.high, c);
      };
      return { in: n[0], out: n[3], set: s };
    },
  },
  {
    id: 'wide',
    name: 'Stereo width',
    note: 'Narrower or wider',
    params: [P('w', 'Width', 0, 200, 130, '%')],
    make(c, p) {
      const i = c.createGain(),
        sp = c.createChannelSplitter(2),
        mg = c.createChannelMerger(2);
      i.channelCount = 2;
      i.channelCountMode = 'explicit';
      i.connect(sp);
      const g = [0, 1, 2, 3].map(() => c.createGain());
      sp.connect(g[0], 0);
      sp.connect(g[1], 1);
      sp.connect(g[2], 0);
      sp.connect(g[3], 1);
      g[0].connect(mg, 0, 0);
      g[1].connect(mg, 0, 0);
      g[2].connect(mg, 0, 1);
      g[3].connect(mg, 0, 1);
      const s = (q: typeof p) => {
        const a = (1 + q.w / 100) / 2,
          b = (1 - q.w / 100) / 2;
        set(g[0].gain, a, c);
        set(g[1].gain, b, c);
        set(g[2].gain, b, c);
        set(g[3].gain, a, c);
      };
      s(p);
      return { in: i, out: mg, set: s };
    },
  },
  {
    id: 'limit',
    name: 'Limiter',
    note: 'Stops the sound from clipping',
    params: [P('ceil', 'Ceiling', -12, 0, -1, ' dB', 0.1), P('push', 'Push', 0, 24, 0, ' dB', 0.5)],
    make(c, p) {
      const g = c.createGain(),
        k = c.createDynamicsCompressor(),
        o = c.createGain(),
        w = c.createWaveShaper();
      k.ratio.value = 20;
      k.attack.value = 0.001;
      k.release.value = 0.09;
      k.knee.value = 0;
      chain(g, k, o, w);
      const s = (q: typeof p) => {
        set(g.gain, db(q.push), c);
        set(k.threshold, q.ceil - 0.5, c);
        const full = (q.ceil - 0.5) * 0.95;
        set(o.gain, db(full * 0.6), c);
        const lim = db(q.ceil);
        w.curve = new Float32Array(4097).map((_, i) => {
          const x = i / 2048 - 1;
          return Math.max(-lim, Math.min(lim, x));
        });
      };
      s(p);
      return { in: g, out: w, set: s };
    },
  },
];
export const fxDef = (id: string) => FXS.find((f) => f.id === id)!;
export const newFx = (id: string, p: Record<string, number> = {}): Fx => ({
  id,
  on: true,
  p: { ...Object.fromEntries(fxDef(id).params.map((q) => [q.id, q.def])), ...p },
});
export class Chain {
  in: GainNode;
  out: GainNode;
  private nodes: { fx: Fx; n: ReturnType<FxDef['make']> }[] = [];
  private key = '';
  constructor(
    private c: AC,
    fx: Fx[],
  ) {
    this.in = c.createGain();
    this.out = c.createGain();
    this.set(fx);
  }
  set(fx: Fx[]) {
    const on = fx.filter((f) => f.on),
      k = on.map((f) => f.id).join();
    if (k !== this.key || !this.nodes.length) {
      this.key = k;
      this.in.disconnect();
      this.nodes.forEach((n) => n.n.out.disconnect());
      this.nodes = on.map((f) => ({ fx: f, n: fxDef(f.id).make(this.c, { ...newFx(f.id).p, ...f.p }) }));
      let p: AudioNode = this.in;
      for (const n of this.nodes) {
        p.connect(n.n.in);
        p = n.n.out;
      }
      p.connect(this.out);
    } else on.forEach((f, i) => this.nodes[i].n.set({ ...newFx(f.id).p, ...f.p }));
  }
}
/** Ready-made voices and rooms, named the way a child would ask for them. */
export const SOUND_LOOKS: { id: string; name: string; group: string; fx: () => Fx[] }[] = [
  { id: 'clean', name: 'Clean', group: 'Basics', fx: () => [] },
  {
    id: 'voice',
    name: 'Clear voice',
    group: 'Basics',
    fx: () => [newFx('eq', { lowcut: 85, lm: -2.5, lmf: 320, hm: 3, hmf: 3600, high: 2 }), newFx('comp', { th: -24, ratio: 3, gain: 3 })],
  },
  {
    id: 'radio',
    name: 'Radio host',
    group: 'Basics',
    fx: () => [newFx('eq', { lowcut: 60, low: 4, lm: -3, hm: 3.5, high: 3 }), newFx('comp', { th: -30, ratio: 6, att: 3, gain: 6 })],
  },
  {
    id: 'warm',
    name: 'Warm tape',
    group: 'Basics',
    fx: () => [newFx('drive', { amt: 6, tone: 8500, out: -3 }), newFx('eq', { low: 2.5, high: -2 })],
  },
  {
    id: 'punch',
    name: 'Punchy drums',
    group: 'Basics',
    fx: () => [newFx('eq', { low: 3, lm: -3, high: 3 }), newFx('comp', { th: -20, ratio: 5, att: 22, rel: 90, gain: 4 })],
  },
  { id: 'robot', name: 'Robot', group: 'Voices', fx: () => [newFx('ring', { freq: 55 }), newFx('crush', { bits: 7, tone: 6000, mix: 50 })] },
  { id: 'phone', name: 'Telephone', group: 'Voices', fx: () => [newFx('phone'), newFx('drive', { amt: 18, tone: 4000 })] },
  {
    id: 'alien',
    name: 'Alien',
    group: 'Voices',
    fx: () => [
      newFx('ring', { freq: 320, mix: 60 }),
      newFx('chorus', { rate: 4, depth: 80, mix: 60 }),
      newFx('delay', { time: 90, fb: 40, mix: 25 }),
    ],
  },
  { id: 'game', name: 'Old game', group: 'Voices', fx: () => [newFx('crush', { bits: 3, tone: 4200 })] },
  { id: 'room', name: 'Small room', group: 'Places', fx: () => [newFx('reverb', { size: 0.6, mix: 22 })] },
  { id: 'hall', name: 'Concert hall', group: 'Places', fx: () => [newFx('reverb', { size: 3.2, pre: 28, mix: 34 })] },
  {
    id: 'cave',
    name: 'Cave',
    group: 'Places',
    fx: () => [newFx('reverb', { size: 6, damp: 65, mix: 52 }), newFx('delay', { time: 420, fb: 35, mix: 18 })],
  },
  { id: 'canyon', name: 'Canyon echo', group: 'Places', fx: () => [newFx('delay', { time: 620, fb: 58, mix: 40 })] },
  {
    id: 'water',
    name: 'Under water',
    group: 'Places',
    fx: () => [newFx('eq', { highcut: 2000, low: 4 }), newFx('chorus', { rate: 0.6, depth: 90, mix: 70 })],
  },
];

// ---------- Instruments ----------
export interface Inst {
  id: string;
  name: string;
  kind: 'drums' | 'keys';
  kit?: string;
}
export const INSTS: Inst[] = [
  { id: 'kit', name: 'Studio drums', kind: 'drums' },
  { id: 'kit808', name: '808 drums', kind: 'drums' },
  { id: 'kittoy', name: 'Toy drums', kind: 'drums' },
  { id: 'piano', name: 'Piano', kind: 'keys' },
  { id: 'epiano', name: 'Electric piano', kind: 'keys' },
  { id: 'organ', name: 'Organ', kind: 'keys' },
  { id: 'bass', name: 'Bass', kind: 'keys' },
  { id: 'sub', name: 'Deep bass', kind: 'keys' },
  { id: 'pluck', name: 'Pluck', kind: 'keys' },
  { id: 'lead', name: 'Lead', kind: 'keys' },
  { id: 'pad', name: 'Soft pad', kind: 'keys' },
  { id: 'strings', name: 'Strings', kind: 'keys' },
  { id: 'brass', name: 'Brass', kind: 'keys' },
  { id: 'bell', name: 'Bells', kind: 'keys' },
  { id: 'marimba', name: 'Marimba', kind: 'keys' },
  { id: 'chip', name: 'Game chip', kind: 'keys' },
];
export const instOf = (id: string) => INSTS.find((i) => i.id === id) ?? INSTS[3];
/** Drum lanes with their General MIDI notes. */
export const DRUMS: { p: number; name: string }[] = [
  { p: 36, name: 'Kick' },
  { p: 38, name: 'Snare' },
  { p: 39, name: 'Clap' },
  { p: 42, name: 'Hi-hat' },
  { p: 46, name: 'Open hat' },
  { p: 45, name: 'Low tom' },
  { p: 50, name: 'High tom' },
  { p: 56, name: 'Cowbell' },
  { p: 70, name: 'Shaker' },
  { p: 49, name: 'Crash' },
];
const noise = new Map<number, AudioBuffer>();
const noiseOf = (c: AC) => {
  let b = noise.get(c.sampleRate);
  if (!b) {
    b = new AudioBuffer({ length: c.sampleRate * 2, numberOfChannels: 1, sampleRate: c.sampleRate });
    const d = b.getChannelData(0);
    let s = 99;
    for (let i = 0; i < d.length; i++) d[i] = ((s = (s * 48271) % 2147483647) / 2147483647) * 2 - 1;
    noise.set(c.sampleRate, b);
  }
  return b;
};
const env = (c: AC, t: number, a: number, v: number, d: number, s = 0.0001) => {
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(Math.max(0.0002, v), t + a);
  g.gain.exponentialRampToValueAtTime(Math.max(0.0001, s), t + a + d);
  return g;
};
type Voice = { stop(t: number): void };
export function playNote(c: AC, out: AudioNode, inst: string, pitch: number, vel: number, t: number, dur: number): Voice {
  t = Math.max(t, c.currentTime);
  const started: AudioScheduledSourceNode[] = [];
  const v = vel * vel;
  const osc = (type: OscillatorType, f: number, to: AudioNode, end: number, det = 0) => {
    const o = c.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f, t);
    o.detune.value = det;
    o.connect(to);
    o.start(t);
    o.stop(end);
    started.push(o);
    return o;
  };
  const hiss = (to: AudioNode, end: number, rate = 1) => {
    const s = c.createBufferSource();
    s.buffer = noiseOf(c);
    s.loop = true;
    s.playbackRate.value = rate;
    s.connect(to);
    s.start(t, (pitch * 0.137) % 1.5);
    s.stop(end);
    started.push(s);
  };
  const voice = {
    stop: (at: number) =>
      started.forEach((s) => {
        try {
          s.stop(at);
        } catch {
          /* already ended */
        }
      }),
  };
  if (instOf(inst).kind === 'drums') {
    const deep = inst === 'kit808',
      toy = inst === 'kittoy';
    const drum = (f0: number, f1: number, drop: number, len: number, lev: number, type: OscillatorType = 'sine') => {
      const g = env(c, t, 0.0015, lev * v, len);
      g.connect(out);
      const o = osc(toy ? 'triangle' : type, f0, g, t + len + 0.05);
      o.frequency.exponentialRampToValueAtTime(f1, t + drop);
    };
    const nz = (type: BiquadFilterType, f: number, q: number, len: number, lev: number, a = 0.001) => {
      const g = env(c, t, a, lev * v, len),
        b = bq(c, type, f, q);
      b.connect(g);
      g.connect(out);
      hiss(b, t + len + 0.05, toy ? 0.4 : 1);
    };
    switch (pitch) {
      case 36:
        deep ? drum(130, 42, 0.09, 0.85, 1.1) : drum(toy ? 260 : 165, toy ? 90 : 48, 0.055, toy ? 0.16 : 0.32, 1.1);
        if (!deep) nz('lowpass', 3500, 0.5, 0.014, 0.4);
        break;
      case 38:
        drum(toy ? 420 : deep ? 190 : 235, deep ? 150 : 175, 0.03, deep ? 0.14 : 0.12, 0.55, 'triangle');
        nz('highpass', deep ? 1500 : 1000, 0.6, deep ? 0.16 : 0.2, 0.6);
        break;
      case 39:
        [0, 0.011, 0.023].forEach((d) => {
          const g = env(c, t + d, 0.001, 0.55 * v, d > 0.02 ? 0.17 : 0.012),
            b = bq(c, 'bandpass', 1300, 1.1);
          b.connect(g);
          g.connect(out);
          hiss(b, t + d + 0.24);
        });
        break;
      case 42:
      case 46: {
        const len = pitch === 42 ? 0.05 : 0.38,
          g = env(c, t, 0.001, 0.34 * v, len),
          b = bq(c, 'highpass', toy ? 4500 : 7600, 0.8);
        b.connect(g);
        g.connect(out);
        hiss(b, t + len + 0.04, 1.4);
        if (deep || toy)
          [2, 3, 4.16, 5.43].forEach((m) => {
            const q = c.createGain();
            q.gain.value = 0.12;
            q.connect(b);
            osc('square', 205 * m, q, t + len + 0.04);
          });
        break;
      }
      case 45:
        drum(150, 80, 0.12, deep ? 0.5 : 0.32, 0.8);
        break;
      case 50:
        drum(260, 150, 0.1, deep ? 0.4 : 0.26, 0.75);
        break;
      case 56: {
        const g = env(c, t, 0.001, 0.32 * v, 0.24),
          b = bq(c, 'bandpass', 900, 1.4);
        b.connect(g);
        g.connect(out);
        osc('square', 560, b, t + 0.3);
        osc('square', 845, b, t + 0.3);
        break;
      }
      case 70:
        nz('bandpass', 6800, 1.6, 0.07, 0.45, 0.018);
        break;
      default:
        nz('highpass', 4200, 0.4, 1.5, 0.42);
        nz('bandpass', 8200, 2, 0.9, 0.3);
    }
    return voice;
  }
  const f = 440 * Math.pow(2, (pitch - 69) / 12),
    end = (r: number) => t + dur + r;
  dur = Math.max(0.04, dur);
  /** Attack, hold and release envelope for sustained sounds. */
  const hold = (a: number, lev: number, rel: number, dec = 0.2, sus = 0.7) => {
    const g = c.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(lev * v, t + a);
    g.gain.setTargetAtTime(lev * v * sus, t + a, dec);
    const e = t + Math.max(dur, a);
    g.gain.cancelScheduledValues(e);
    g.gain.setTargetAtTime(0, e, rel / 4);
    g.connect(out);
    return g;
  };
  switch (inst) {
    case 'piano': {
      const len = Math.min(dur + 0.25, 4.5 * Math.pow(0.975, pitch - 40)),
        lp = bq(c, 'lowpass', Math.min(16000, 1200 + f * 5 * (0.4 + vel)), 0.3);
      const g = env(c, t, 0.002, 0.5 * v, 4.5 * Math.pow(0.975, pitch - 40));
      lp.connect(g);
      const r = c.createGain();
      r.gain.setValueAtTime(1, t);
      r.gain.setTargetAtTime(0, t + dur, 0.07);
      g.connect(r);
      r.connect(out);
      [1, 2, 3, 4, 5, 6].forEach((n, i) => {
        const h = c.createGain();
        h.gain.setValueAtTime([1, 0.55, 0.3, 0.2, 0.1, 0.07][i], t);
        h.gain.setTargetAtTime(0, t, 1.6 / n);
        h.connect(lp);
        osc('sine', f * n * Math.sqrt(1 + 0.0004 * n * n), h, t + len + 0.3, i ? 2 : -2);
      });
      const k = env(c, t, 0.001, 0.16 * v, 0.03),
        kb = bq(c, 'bandpass', 2400, 0.7);
      kb.connect(k);
      k.connect(out);
      hiss(kb, t + 0.05);
      break;
    }
    case 'epiano':
    case 'bell':
    case 'marimba': {
      const [ratio, idx, len, lev] = inst === 'epiano' ? [1, 1.4, 2.6, 0.42] : inst === 'bell' ? [3.53, 3.2, 3.4, 0.28] : [3.98, 0.9, 0.55, 0.6];
      const g = env(c, t, 0.002, lev * v, len),
        r = c.createGain();
      r.gain.setValueAtTime(1, t);
      if (inst === 'epiano') r.gain.setTargetAtTime(0, t + dur, 0.09);
      g.connect(r);
      r.connect(out);
      const e = t + (inst === 'epiano' ? Math.min(len, dur + 0.5) : len) + 0.05;
      const o = osc('sine', f, g, e),
        m = c.createGain();
      m.gain.setValueAtTime(f * ratio * idx * (0.4 + vel), t);
      m.gain.exponentialRampToValueAtTime(Math.max(0.01, f * 0.02), t + len * 0.4);
      m.connect(o.frequency);
      osc('sine', f * ratio, m, e);
      break;
    }
    case 'organ': {
      const g = hold(0.008, 0.2, 0.05, 0.1, 1);
      [0.5, 1, 2, 3, 4, 6].forEach((n, i) => {
        const h = c.createGain();
        h.gain.value = [0.6, 1, 0.7, 0.4, 0.35, 0.15][i];
        h.connect(g);
        osc('sine', f * n, h, end(0.15));
      });
      break;
    }
    case 'bass':
    case 'sub': {
      const g = hold(0.005, 0.62, 0.08, 0.35, 0.65);
      if (inst === 'sub') {
        const o = osc('sine', f * 1.6, g, end(0.2));
        o.frequency.exponentialRampToValueAtTime(f, t + 0.05);
        break;
      }
      const lp = bq(c, 'lowpass', 300, 4);
      lp.frequency.setValueAtTime(Math.min(9000, f * 10 * vel + 200), t);
      lp.frequency.exponentialRampToValueAtTime(Math.max(120, f * 2.2), t + 0.22);
      lp.connect(g);
      osc('sawtooth', f, lp, end(0.2), -4);
      osc('square', f / 2, lp, end(0.2), 3);
      break;
    }
    case 'pluck': {
      const g = env(c, t, 0.002, 0.4 * v, 0.6),
        lp = bq(c, 'lowpass', 1000, 3);
      lp.frequency.setValueAtTime(Math.min(14000, f * 9), t);
      lp.frequency.exponentialRampToValueAtTime(Math.max(150, f * 1.3), t + 0.28);
      lp.connect(g);
      g.connect(out);
      osc('sawtooth', f, lp, t + 0.7, 5);
      osc('triangle', f, lp, t + 0.7, -5);
      break;
    }
    case 'lead': {
      const g = hold(0.01, 0.2, 0.1, 0.3, 0.8),
        lp = bq(c, 'lowpass', Math.min(15000, f * 7), 2);
      lp.connect(g);
      [-9, 0, 9].forEach((d) => osc('sawtooth', f, lp, end(0.3), d));
      break;
    }
    case 'pad':
    case 'strings': {
      const st = inst === 'strings',
        g = hold(st ? 0.09 : 0.35, st ? 0.15 : 0.14, st ? 0.45 : 1.1, 0.5, 0.9),
        lp = bq(c, 'lowpass', Math.min(st ? 7000 : 2600, f * (st ? 8 : 4)), 0.6);
      lp.connect(g);
      [-12, -4, 5, 13].forEach((d) => {
        const o = osc('sawtooth', f, lp, end(st ? 0.8 : 1.8), d);
        if (st) {
          const l = osc(
            'sine',
            5.2,
            (() => {
              const q = c.createGain();
              q.gain.value = 5;
              q.connect(o.detune);
              return q;
            })(),
            end(0.8),
          );
          void l;
        }
      });
      break;
    }
    case 'brass': {
      const g = hold(0.04, 0.24, 0.12, 0.2, 0.85),
        lp = bq(c, 'lowpass', f * 2, 1);
      lp.frequency.setValueAtTime(f * 1.5, t);
      lp.frequency.linearRampToValueAtTime(Math.min(12000, f * (4 + 5 * vel)), t + 0.09);
      lp.connect(g);
      [-6, 6].forEach((d) => osc('sawtooth', f, lp, end(0.3), d));
      break;
    }
    default: {
      const g = hold(0.002, 0.16, 0.03, 0.08, 0.6);
      osc('square', f, g, end(0.08));
    }
  }
  return voice;
}

// ---------- Made-up sound effects ----------
export interface Sfx {
  wave: number;
  start: number;
  slide: number;
  jump: number;
  len: number;
  punch: number;
  noise: number;
  wobble: number;
  wspeed: number;
  tone: number;
  echo: number;
}
export const SFX_PARAMS: FxParam[] = [
  P('start', 'Pitch', 40, 3000, 440, ' Hz'),
  P('slide', 'Slide', -100, 100, 0),
  P('jump', 'Jump', -24, 24, 0),
  P('len', 'Length', 0.05, 4, 0.4, ' s', 0.05),
  P('punch', 'Punch', 0, 100, 30),
  P('noise', 'Noise', 0, 100, 0, '%'),
  P('wobble', 'Wobble', 0, 100, 0),
  P('wspeed', 'Wobble speed', 1, 60, 12, ' Hz'),
  P('tone', 'Brightness', 0, 100, 100),
  P('echo', 'Echo', 0, 100, 0),
  P('wave', 'Shape', 0, 3, 1),
];
const sf = (o: Partial<Sfx>): Sfx => ({
  wave: 1,
  start: 440,
  slide: 0,
  jump: 0,
  len: 0.4,
  punch: 30,
  noise: 0,
  wobble: 0,
  wspeed: 12,
  tone: 100,
  echo: 0,
  ...o,
});
export const SFX: { id: string; name: string; icon: string; make: () => Sfx }[] = [
  { id: 'laser', name: 'Laser', icon: 'zap', make: () => sf({ wave: 2, start: 1700, slide: -78, len: 0.3 }) },
  { id: 'jump', name: 'Jump', icon: 'arrow-up', make: () => sf({ wave: 1, start: 260, slide: 45, len: 0.3 }) },
  { id: 'coin', name: 'Coin', icon: 'circle-dollar-sign', make: () => sf({ wave: 1, start: 990, jump: 5, len: 0.5, punch: 60 }) },
  {
    id: 'boom',
    name: 'Explosion',
    icon: 'bomb',
    make: () => sf({ wave: 3, start: 120, slide: -60, noise: 92, len: 1.6, tone: 32, punch: 80, echo: 15 }),
  },
  { id: 'hit', name: 'Hit', icon: 'hand-fist', make: () => sf({ wave: 1, start: 320, slide: -85, noise: 45, len: 0.18, punch: 70 }) },
  { id: 'power', name: 'Power up', icon: 'chevrons-up', make: () => sf({ wave: 1, start: 220, slide: 55, len: 0.9, wobble: 45, wspeed: 14 }) },
  {
    id: 'magic',
    name: 'Magic',
    icon: 'wand-sparkles',
    make: () => sf({ wave: 0, start: 1200, slide: 22, len: 1.4, wobble: 55, wspeed: 9, echo: 60 }),
  },
  {
    id: 'engine',
    name: 'Engine',
    icon: 'car',
    make: () => sf({ wave: 2, start: 62, slide: 12, len: 2.4, wobble: 40, wspeed: 24, noise: 14, tone: 34 }),
  },
  { id: 'wind', name: 'Wind', icon: 'wind', make: () => sf({ wave: 0, start: 80, noise: 100, len: 3.6, tone: 22, wobble: 60, wspeed: 1, punch: 0 }) },
  { id: 'siren', name: 'Siren', icon: 'siren', make: () => sf({ wave: 2, start: 740, len: 2.6, wobble: 100, wspeed: 1, tone: 60 }) },
  { id: 'drop', name: 'Water drop', icon: 'droplet', make: () => sf({ wave: 0, start: 500, slide: 70, len: 0.14, punch: 10, echo: 45 }) },
  { id: 'ufo', name: 'Spaceship', icon: 'orbit', make: () => sf({ wave: 0, start: 380, len: 2.6, wobble: 85, wspeed: 7, echo: 40 }) },
];
export async function renderSfx(s: Sfx): Promise<AudioBuffer> {
  const len = s.len + 0.05 + (s.echo ? 0.25 + s.echo / 60 : 0),
    c = new OfflineAudioContext(2, Math.ceil(len * RATE), RATE),
    g = c.createGain(),
    lp = bq(c, 'lowpass', 200 * Math.pow(90, s.tone / 100), 0.8);
  g.gain.setValueAtTime(0.0001, 0);
  g.gain.linearRampToValueAtTime(0.5 + s.punch / 200, Math.min(0.01 + (100 - s.punch) / 1500, s.len / 3));
  g.gain.setTargetAtTime(0.42, 0.03, 0.05 + s.len * 0.08);
  g.gain.setValueAtTime(0.42, s.len * 0.45);
  g.gain.linearRampToValueAtTime(0.0001, s.len);
  lp.connect(g);
  const o = c.createOscillator(),
    og = c.createGain();
  o.type = (['sine', 'square', 'sawtooth', 'triangle'] as OscillatorType[])[Math.round(s.wave)];
  og.gain.value = (1 - s.noise / 100) * (s.wave === 0 || s.wave === 3 ? 1 : 0.5);
  o.connect(og);
  og.connect(lp);
  const f1 = Math.max(20, Math.min(12000, s.start * Math.pow(2, s.slide / 22)));
  o.frequency.setValueAtTime(s.start, 0);
  if (s.jump) {
    const k = Math.pow(2, s.jump / 12),
      m = Math.min(0.09, s.len * 0.25);
    o.frequency.setValueAtTime(s.start, m - 0.001);
    o.frequency.setValueAtTime(s.start * k, m);
    o.frequency.exponentialRampToValueAtTime(Math.max(20, f1 * k), s.len);
  } else o.frequency.exponentialRampToValueAtTime(f1, s.len);
  if (s.wobble) {
    const l = c.createOscillator(),
      d = c.createGain();
    l.frequency.value = s.wspeed;
    d.gain.value = s.wobble * 7;
    l.connect(d);
    d.connect(o.detune);
    if (s.noise) {
      const e = c.createGain();
      e.gain.value = lp.frequency.value * (s.wobble / 160);
      l.connect(e);
      e.connect(lp.frequency);
    }
    l.start();
  }
  if (s.noise) {
    const n = c.createBufferSource(),
      ng = c.createGain();
    n.buffer = noiseOf(c);
    n.loop = true;
    n.playbackRate.setValueAtTime(Math.min(1, 0.35 + s.start / 2500), 0);
    n.playbackRate.linearRampToValueAtTime(Math.max(0.1, Math.min(1, 0.35 + f1 / 2500)), s.len);
    ng.gain.value = (s.noise / 100) * 0.95;
    n.connect(ng);
    ng.connect(lp);
    n.start();
  }
  o.start();
  o.stop(s.len);
  const e = s.echo ? new Chain(c, [newFx('reverb', { size: 0.3 + s.echo / 45, mix: s.echo * 0.6 })]) : null;
  if (e) {
    g.connect(e.in);
    e.out.connect(c.destination);
  } else g.connect(c.destination);
  return c.startRendering();
}
export function changeSfx(s: Sfx): Sfx {
  const n = { ...s } as any;
  for (const p of SFX_PARAMS)
    if (p.id !== 'wave' && Math.random() < 0.6 && (n[p.id] || Math.random() < 0.2))
      n[p.id] = Math.max(
        p.min,
        Math.min(
          p.max,
          p.id === 'start' ? n.start * Math.pow(2, Math.random() * 1.6 - 0.8) : n[p.id] + (Math.random() - 0.5) * (p.max - p.min) * 0.28,
        ),
      );
  if (Math.random() < 0.2) n.wave = Math.floor(Math.random() * 4);
  return n;
}

// ---------- Project graph ----------
export interface Note {
  t: number;
  d: number;
  p: number;
  v: number;
}
export interface Clip {
  id: string;
  name: string;
  t: number;
  dur: number;
  ref?: FileRef;
  stream?: number;
  off: number;
  gain: number;
  fadeIn: number;
  fadeOut: number;
  rate: number;
  mute?: boolean;
  notes?: Note[];
}
export interface Track {
  id: string;
  name: string;
  color: string;
  kind: 'audio' | 'notes';
  inst: string;
  vol: number;
  pan: number;
  mute: boolean;
  solo: boolean;
  arm: boolean;
  fx: Fx[];
  clips: Clip[];
  auto: [number, number][];
  pos: { x: number; y: number; z: number; lfe: number } | null;
}
export interface SoundDoc {
  name: string;
  bpm: number;
  beats: number;
  tracks: Track[];
  vol: number;
  fx: Fx[];
  loop: [number, number] | null;
  loopOn: boolean;
  markers: { t: number; name: string }[];
  key: number;
  scale: string;
}
export type OutMode = 'stereo' | 'binaural' | '5.1' | '7.1' | '7.1.4';
/** Speaker directions in ffmpeg channel order: x right, y front, z up. */
const S = (az: number, el = 0) => {
  const a = (az * Math.PI) / 180,
    e = (el * Math.PI) / 180;
  return [Math.sin(a) * Math.cos(e), Math.cos(a) * Math.cos(e), Math.sin(e)];
};
export const LAYOUTS: Record<'5.1' | '7.1' | '7.1.4', { names: string[]; dirs: (number[] | null)[]; ff: string }> = {
  '5.1': { names: ['L', 'R', 'C', 'LFE', 'Ls', 'Rs'], dirs: [S(-30), S(30), S(0), null, S(-110), S(110)], ff: '5.1' },
  '7.1': { names: ['L', 'R', 'C', 'LFE', 'Lb', 'Rb', 'Ls', 'Rs'], dirs: [S(-30), S(30), S(0), null, S(-145), S(145), S(-90), S(90)], ff: '7.1' },
  '7.1.4': {
    names: ['L', 'R', 'C', 'LFE', 'Lb', 'Rb', 'Ls', 'Rs', 'Ltf', 'Rtf', 'Ltr', 'Rtr'],
    dirs: [S(-30), S(30), S(0), null, S(-145), S(145), S(-90), S(90), S(-45, 45), S(45, 45), S(-135, 45), S(135, 45)],
    ff: 'FL+FR+FC+LFE+BL+BR+SL+SR+TFL+TFR+TBL+TBR', // Older ffmpeg versions do not know the name 7.1.4
  },
};
export const chansOf = (m: OutMode) => (m in LAYOUTS ? LAYOUTS[m as '5.1'].names.length : 2);
/** How loud each speaker plays a sound placed at x, y, z (each -1 to 1). Power stays constant. */
export function speakerGains(m: '5.1' | '7.1' | '7.1.4', x: number, y: number, z: number): number[] {
  const L = LAYOUTS[m],
    n = Math.hypot(x, y, z),
    near = Math.min(1, n),
    d = n > 1e-3 ? [x / n, y / n, z / n] : [0, 1, 0];
  const g = L.dirs.map((s) => {
    if (!s) return 0;
    const c = s[0] * d[0] + s[1] * d[1] + s[2] * d[2];
    return near * Math.pow(Math.max(0, c), 9) + (1 - near) * 0.35;
  });
  if (!g.some((v) => v > 1e-3))
    L.dirs.forEach((s, i) => {
      if (s) g[i] = Math.max(0, s[0] * d[0] + s[1] * d[1]) + 0.05;
    });
  const p = Math.hypot(...g) || 1;
  return g.map((v) => v / p);
}
export class TrackNode {
  in: GainNode;
  chain: Chain;
  vol: GainNode;
  auto: GainNode;
  pan: StereoPannerNode;
  meter: AnalyserNode;
  private outs: AudioNode[] = [];
  private place: ((p: NonNullable<Track['pos']>) => void) | null = null;
  constructor(
    private c: AC,
    t: Track,
    dest: AudioNode,
    private mode: OutMode,
  ) {
    this.in = c.createGain();
    this.chain = new Chain(c, t.fx);
    this.auto = c.createGain();
    this.vol = c.createGain();
    this.pan = c.createStereoPanner();
    this.meter = c.createAnalyser();
    this.meter.fftSize = 1024;
    chain(this.in, this.chain.in);
    chain(this.chain.out, this.auto, this.vol, this.pan);
    this.pan.connect(this.meter);
    this.route(t, dest);
  }
  private route(t: Track, dest: AudioNode) {
    const c = this.c;
    if (this.mode === 'binaural' && t.pos) {
      const p = c.createPanner();
      p.panningModel = 'HRTF';
      p.distanceModel = 'linear';
      p.rolloffFactor = 0;
      this.vol.disconnect();
      const m = c.createGain();
      m.channelCount = 1;
      m.channelCountMode = 'explicit';
      this.vol.connect(m);
      m.connect(p);
      p.connect(dest);
      p.connect(this.meter);
      this.place = (q) => {
        p.positionX.value = q.x * 2;
        p.positionY.value = q.z * 2;
        p.positionZ.value = -q.y * 2 || -0.01;
      };
      this.outs = [p];
    } else if (this.mode in LAYOUTS) {
      const mode = this.mode as '5.1',
        n = chansOf(mode),
        mg = c.createChannelMerger(n);
      mg.connect(dest);
      this.outs = [mg];
      if (t.pos) {
        const mono = c.createGain();
        mono.channelCount = 1;
        mono.channelCountMode = 'explicit';
        this.vol.connect(mono);
        const gs = [...Array(n)].map((_, i) => {
          const g = c.createGain();
          mono.connect(g);
          g.connect(mg, 0, i);
          return g;
        });
        this.place = (q) => {
          const s = speakerGains(mode, q.x, q.y, q.z);
          gs.forEach((g, i) => set(g.gain, i === 3 ? (q.lfe / 100) * 0.7 : s[i], c));
        };
      } else {
        const sp = c.createChannelSplitter(2);
        this.pan.connect(sp);
        sp.connect(mg, 0, 0);
        sp.connect(mg, 1, 1);
      }
    } else {
      this.pan.connect(dest);
      this.outs = [this.pan];
      this.place = (q) => set(this.pan.pan, Math.max(-1, Math.min(1, q.x)), c);
    }
    this.update(t, true);
  }
  update(t: Track, audible: boolean) {
    set(this.vol.gain, audible ? db(t.vol) * (t.vol <= -60 ? 0 : 1) : 0, this.c);
    if (t.pos && this.place) this.place(t.pos);
    else set(this.pan.pan, t.pan / 100, this.c);
    this.chain.set(t.fx);
  }
  /** Lays out volume automation from project time `from`, which happens at context time `at`. */
  automate(a: [number, number][], from: number, at: number) {
    const g = this.auto.gain;
    g.cancelScheduledValues(0);
    if (!a.length) {
      g.value = 1;
      return;
    }
    g.setValueAtTime(db(autoAt(a, from)), Math.max(at, 0));
    for (const [t, v] of a) if (t > from) g.linearRampToValueAtTime(db(v), at + t - from);
  }
  level() {
    const b = new Float32Array(this.meter.fftSize);
    this.meter.getFloatTimeDomainData(b);
    let m = 0;
    for (const v of b) {
      const a = Math.abs(v);
      if (a > m) m = a;
    }
    return m;
  }
  dispose() {
    this.outs.forEach((o) => o.disconnect());
    this.in.disconnect();
  }
}
export const autoAt = (a: [number, number][], t: number) => {
  if (!a.length) return 0;
  if (t <= a[0][0]) return a[0][1];
  for (let i = 1; i < a.length; i++)
    if (t < a[i][0]) {
      const [p, q] = [a[i - 1], a[i]];
      return p[1] + ((q[1] - p[1]) * (t - p[0])) / (q[0] - p[0] || 1);
    }
  return a[a.length - 1][1];
};
export const docLength = (d: SoundDoc) => Math.max(0, ...d.tracks.flatMap((t) => t.clips.map((c) => c.t + c.dur)));
export const audible = (d: SoundDoc, t: Track) => !t.mute && (!d.tracks.some((x) => x.solo) || t.solo);
/** Starts everything in project seconds a..b. `at` is the context time of project second `zero`. */
export async function schedule(
  c: AC,
  doc: SoundDoc,
  node: (t: Track) => AudioNode,
  a: number,
  b: number,
  zero: number,
  at: number,
  alive: () => boolean,
  keep: Set<Voice>,
  first: boolean,
  load: (c: Clip) => Promise<Source>,
) {
  const beat = 60 / doc.bpm,
    jobs: Promise<void>[] = [];
  for (const t of doc.tracks)
    for (const k of t.clips) {
      if (k.mute || k.t + k.dur <= a || k.t >= b) continue;
      if (k.notes) {
        for (const n of k.notes) {
          const s = k.t + n.t * beat - k.off,
            dur = n.d * beat,
            e = Math.min(s + dur, k.t + k.dur);
          if (s < k.t - 1e-6 || s >= k.t + k.dur || s >= b) continue;
          const kind = instOf(t.inst).kind;
          if (s < a) {
            if (!first || kind === 'drums' || e <= a + 0.02) continue;
          }
          const when = at + Math.max(s, a) - zero,
            v = playNote(c, node(t), t.inst, n.p, n.v * db(k.gain), when, e - Math.max(s, a));
          keep.add(v);
        }
        continue;
      }
      if (!k.ref) continue;
      // A clip is started in step with the source pieces it covers.
      const from = Math.max(a, k.t),
        to = Math.min(b, k.t + k.dur),
        sa = k.off + (from - k.t) * k.rate,
        sb = k.off + (to - k.t) * k.rate;
      jobs.push(
        load(k)
          .then((src) => src.range(sa, sb))
          .then((ps) => {
            if (!alive()) return;
            for (const p of ps) {
              const s0 = Math.max(sa, p.at),
                s1 = Math.min(sb, p.at + p.buf.duration);
              if (s1 - s0 < 1e-5) continue;
              const pt = k.t + (s0 - k.off) / k.rate,
                len = (s1 - s0) / k.rate,
                n = c.createBufferSource(),
                g = c.createGain();
              n.buffer = p.buf;
              n.playbackRate.value = k.rate;
              n.connect(g);
              g.connect(node(t));
              let when = at + pt - zero,
                skip = 0;
              if (when < c.currentTime) {
                skip = c.currentTime - when;
                when = c.currentTime;
              }
              if (skip >= len) continue;
              const base = db(k.gain),
                T0 = pt + skip,
                T1 = pt + len,
                x = (q: number) => at + q - zero,
                fi = k.t + k.fadeIn,
                fo = k.t + k.dur - k.fadeOut,
                lv = (q: number) =>
                  base *
                  Math.min(1, k.fadeIn ? Math.max(0, (q - k.t) / k.fadeIn) : 1) *
                  Math.min(1, k.fadeOut ? Math.max(0, (k.t + k.dur - q) / k.fadeOut) : 1);
              g.gain.setValueAtTime(lv(T0), when);
              for (const q of [fi, fo].sort((u, w) => u - w)) if (q > T0 && q < T1) g.gain.linearRampToValueAtTime(lv(q), x(q));
              if (fi > T0 || fo < T1) g.gain.linearRampToValueAtTime(lv(T1), Math.max(when + 0.001, x(T1)));
              n.start(when, s0 - p.at + skip * k.rate, (len - skip) * k.rate);
              const v = {
                stop: (z: number) => {
                  try {
                    n.stop(z);
                  } catch {
                    /* ended */
                  }
                },
              };
              keep.add(v);
              n.onended = () => {
                keep.delete(v);
                g.disconnect();
              };
            }
          }),
      );
    }
  await Promise.all(jobs);
}
/** Renders the project in blocks and hands over interleaved samples, so length is only limited by disk space. */
export async function renderDoc(
  doc: SoundDoc,
  a: number,
  b: number,
  mode: OutMode,
  load: (c: Clip) => Promise<Source>,
  write: (f: Float32Array) => Promise<unknown> | void,
  o: { rate?: number; on?: (p: number) => void; signal?: AbortSignal; only?: string } = {},
) {
  const BLOCK = 30,
    PRE = 4,
    rate = o.rate ?? RATE,
    n = chansOf(mode);
  for (let s = a; s < b - 1e-6; s += BLOCK) {
    if (o.signal?.aborted) throw new DOMException('Stopped', 'AbortError');
    const e = Math.min(b, s + BLOCK),
      pre = Math.min(PRE, s - Math.max(0, a - PRE)),
      from = s - pre,
      len = Math.round((e - s) * rate),
      skip = Math.round(pre * rate),
      c = new OfflineAudioContext(n, skip + len, rate);
    if (n > 2) {
      c.destination.channelCountMode = 'explicit';
      c.destination.channelInterpretation = 'discrete';
    }
    const bus = c.createGain();
    bus.channelInterpretation = 'discrete';
    const out = c.createGain();
    out.gain.value = db(doc.vol);
    if (n === 2) {
      const m = new Chain(c, doc.fx);
      bus.connect(m.in);
      m.out.connect(out);
    } else bus.connect(out);
    out.connect(c.destination);
    const nodes = new Map<string, TrackNode>();
    for (const t of doc.tracks) {
      const k = new TrackNode(c, t, bus, mode);
      k.update(t, audible(doc, t) && (!o.only || o.only === t.id));
      k.automate(t.auto, from, 0);
      nodes.set(t.id, k);
    }
    await schedule(
      c,
      doc,
      (t) => nodes.get(t.id)!.in,
      from,
      e,
      from,
      0,
      () => true,
      new Set(),
      true,
      load,
    );
    const r = await c.startRendering(),
      f = new Float32Array(len * n);
    for (let k = 0; k < n; k++) {
      const d = r.getChannelData(k);
      for (let i = 0; i < len; i++) f[i * n + k] = d[skip + i];
    }
    await write(f);
    o.on?.((e - a) / (b - a));
  }
}

/** Loudness to the ITU-R BS.1770 method, measured on what is playing. */
export class Loudness {
  private an: AnalyserNode[];
  private last = -1;
  private blocks: number[] = [];
  momentary = -70;
  integrated = -70;
  peak = -70;
  private acc = 0;
  private n = 0;
  constructor(
    private c: AudioContext,
    from: AudioNode,
  ) {
    const sp = c.createChannelSplitter(2),
      hs = bq(c, 'highshelf', 1681.97, 0.71, 4),
      hp = bq(c, 'highpass', 38.13, 0.5);
    from.connect(hs);
    hs.connect(hp);
    hp.connect(sp);
    this.an = [0, 1].map((i) => {
      const a = c.createAnalyser();
      a.fftSize = 4096;
      sp.connect(a, i);
      return a;
    });
    this.raw = c.createAnalyser();
    this.raw.fftSize = 4096;
    from.connect(this.raw);
  }
  private raw: AnalyserNode;
  private win: number[] = [];
  reset() {
    this.blocks = [];
    this.win = [];
    this.integrated = this.momentary = this.peak = -70;
    this.acc = this.n = 0;
  }
  tick() {
    const t = this.c.currentTime;
    if (this.last < 0 || t - this.last > 0.4) {
      this.last = t;
      return;
    }
    const k = Math.min(4096, Math.round((t - this.last) * this.c.sampleRate));
    if (k < 512) return;
    this.last = t;
    const b = new Float32Array(4096);
    let e = 0;
    for (const a of this.an) {
      a.getFloatTimeDomainData(b);
      let s = 0;
      for (let i = 4096 - k; i < 4096; i++) s += b[i] * b[i];
      e += s / k;
    }
    this.raw.getFloatTimeDomainData(b);
    let p = 0;
    for (const v of b) p = Math.max(p, Math.abs(v));
    this.peak = Math.max(this.peak, toDb(p));
    this.acc += e * k;
    this.n += k;
    if (this.n < this.c.sampleRate * 0.1) return;
    this.win.push(this.acc / this.n);
    this.acc = this.n = 0;
    if (this.win.length > 4) this.win.shift();
    const m = this.win.reduce((x, y) => x + y, 0) / this.win.length,
      L = (v: number) => -0.691 + 10 * Math.log10(Math.max(1e-10, v));
    this.momentary = L(m);
    if (this.win.length === 4) this.blocks.push(m);
    if (this.blocks.length > 36000) this.blocks.shift();
    let g = this.blocks.filter((v) => L(v) > -70);
    if (g.length) {
      const r = L(g.reduce((x, y) => x + y, 0) / g.length) - 10;
      g = g.filter((v) => L(v) > r);
      this.integrated = L(g.reduce((x, y) => x + y, 0) / g.length);
    }
  }
}

/** Integrated loudness and peak of interleaved stereo blocks, worked out while a file is being rendered. */
export class LoudMeter {
  private z: number[][] = [];
  private blocks: number[] = [];
  private acc = 0;
  private n = 0;
  peak = 0;
  constructor(
    private rate: number,
    private ch: number,
  ) {
    for (let i = 0; i < ch * 2; i++) this.z.push([0, 0]);
  }
  private coef = () => {
    // Same two filters as Loudness above, in direct form.
    const f = (type: 's' | 'h', f0: number, Q: number, G: number) => {
      const K = Math.tan((Math.PI * f0) / this.rate);
      if (type === 'h') {
        const a0 = 1 + K / Q + K * K;
        return [1, -2, 1, (2 * (K * K - 1)) / a0, (1 - K / Q + K * K) / a0];
      }
      const Vh = Math.pow(10, G / 20),
        Vb = Math.pow(Vh, 0.4996667741545416),
        a0 = 1 + K / Q + K * K;
      return [
        (Vh + (Vb * K) / Q + K * K) / a0,
        (2 * (K * K - Vh)) / a0,
        (Vh - (Vb * K) / Q + K * K) / a0,
        (2 * (K * K - 1)) / a0,
        (1 - K / Q + K * K) / a0,
      ];
    };
    return [f('s', 1681.974450955533, 0.7071752369554196, 3.999843853973347), f('h', 38.13547087602444, 0.5003270373238773, 0)];
  };
  private k: number[][] | null = null;
  add(f: Float32Array) {
    const k = (this.k ??= this.coef()),
      n = f.length / this.ch,
      step = Math.round(this.rate / 10);
    for (let i = 0; i < n; i++) {
      for (let c = 0; c < this.ch; c++) {
        let v = f[i * this.ch + c];
        const a = Math.abs(v);
        if (a > this.peak) this.peak = a;
        for (let s = 0; s < 2; s++) {
          const z = this.z[c * 2 + s],
            q = k[s],
            o = q[0] * v + z[0];
          z[0] = q[1] * v - q[3] * o + z[1];
          z[1] = q[2] * v - q[4] * o;
          v = o;
        }
        this.acc += v * v;
      }
      if (++this.n === step) {
        this.blocks.push(this.acc / step);
        this.acc = this.n = 0;
      }
    }
  }
  get lufs() {
    const L = (v: number) => -0.691 + 10 * Math.log10(Math.max(1e-12, v)),
      w: number[] = [];
    for (let i = 3; i < this.blocks.length; i++) w.push((this.blocks[i] + this.blocks[i - 1] + this.blocks[i - 2] + this.blocks[i - 3]) / 4);
    let g = w.filter((v) => L(v) > -70);
    if (!g.length) return -70;
    const r = L(g.reduce((a, b) => a + b, 0) / g.length) - 10;
    g = g.filter((v) => L(v) > r);
    return L(g.reduce((a, b) => a + b, 0) / g.length);
  }
}

/** Live playback of a project: schedules ahead, loops, and keeps track of the position. */
export class Player {
  ctx = new AudioContext({ latencyHint: 'interactive', sampleRate: RATE });
  bus = this.ctx.createGain();
  out = this.ctx.createGain();
  master: Chain;
  meter = this.ctx.createAnalyser();
  loud: Loudness;
  nodes = new Map<string, TrackNode>();
  playing = false;
  mode: OutMode = 'stereo';
  click = false;
  private voices = new Set<Voice>();
  private segs: { p: number; c: number; e: number }[] = [];
  private hz = 0;
  private zero = 0;
  private at = 0;
  private timer = 0;
  private gen = 0;
  private fresh = true;
  private busy = false;
  private still = 0;
  onEnd: (() => void) | null = null;
  constructor(
    public doc: () => SoundDoc,
    private load: (c: Clip) => Promise<Source>,
  ) {
    this.master = new Chain(this.ctx, []);
    this.bus.connect(this.master.in);
    this.master.out.connect(this.out);
    this.out.connect(this.meter);
    this.out.connect(this.ctx.destination);
    this.meter.fftSize = 2048;
    this.loud = new Loudness(this.ctx, this.out);
  }
  node(t: Track) {
    let n = this.nodes.get(t.id);
    if (!n) {
      n = new TrackNode(this.ctx, t, this.bus, this.mode === 'binaural' ? 'binaural' : 'stereo');
      this.nodes.set(t.id, n);
      n.update(t, audible(this.doc(), t));
    }
    return n;
  }
  /** Call after any change to volumes, effects or positions. */
  sync() {
    const d = this.doc();
    for (const [id, n] of this.nodes) {
      const t = d.tracks.find((x) => x.id === id);
      if (!t) {
        n.dispose();
        this.nodes.delete(id);
      } else n.update(t, audible(d, t));
    }
    d.tracks.forEach((t) => this.node(t));
    this.master.set(d.fx);
    this.out.gain.setTargetAtTime(db(d.vol), this.ctx.currentTime, 0.02);
  }
  setMode(m: OutMode) {
    this.mode = m;
    const p = this.playing,
      t = this.time;
    this.pause();
    this.nodes.forEach((n) => n.dispose());
    this.nodes.clear();
    this.sync();
    this.still = t;
    if (p) void this.play(t);
  }
  get time() {
    if (!this.playing) return this.still;
    const now = this.ctx.currentTime - (this.ctx.outputLatency || 0);
    let s = this.segs[0];
    for (const q of this.segs) if (q.c <= now) s = q;
    return s ? Math.min(s.e, Math.max(s.p, s.p + now - s.c)) : this.still;
  }
  async play(from: number) {
    this.pause();
    await this.ctx.resume();
    const g = ++this.gen,
      d = this.doc();
    this.sync();
    await Promise.all(
      d.tracks.flatMap((t) =>
        t.clips
          .filter((k) => k.ref && k.t < from + 2 && k.t + k.dur > from)
          .map((k) =>
            this.load(k)
              .then((s) => s.range(k.off + Math.max(0, from - k.t) * k.rate, k.off + (from + 2 - k.t) * k.rate))
              .catch(() => {}),
          ),
      ),
    );
    if (g !== this.gen) return;
    this.playing = true;
    this.fresh = true;
    this.zero = this.hz = from;
    this.at = this.ctx.currentTime + 0.08;
    this.segs = [{ p: from, c: this.at, e: Infinity }];
    d.tracks.forEach((t) => this.node(t).automate(t.auto, from, this.at));
    this.pump(g);
    this.timer = window.setInterval(() => this.pump(g), 90);
  }
  private async pump(g: number) {
    if (this.busy || g !== this.gen) return;
    this.busy = true;
    try {
      while (g === this.gen && this.at + this.hz - this.zero < this.ctx.currentTime + 1.6) {
        const d = this.doc(),
          L = d.loopOn && d.loop && d.loop[1] - d.loop[0] > 0.05 ? d.loop : null,
          a = this.hz;
        let b = a + 0.4;
        if (L && a < L[1]) b = Math.min(b, L[1]);
        await schedule(
          this.ctx,
          d,
          (t) => this.node(t).in,
          a,
          b,
          this.zero,
          this.at,
          () => g === this.gen,
          this.voices,
          this.fresh,
          this.load,
        );
        this.fresh = false;
        if (g !== this.gen) return;
        if (this.click) this.clicks(d, a, b);
        this.hz = b;
        if (L && b >= L[1] - 1e-6) {
          const c = this.at + b - this.zero;
          this.segs[this.segs.length - 1].e = b;
          this.segs.push({ p: L[0], c, e: Infinity });
          if (this.segs.length > 8) this.segs.shift();
          this.zero = this.hz = L[0];
          this.at = c;
          this.fresh = true;
          d.tracks.forEach((t) => t.auto.length && this.node(t).auto.gain.setValueAtTime(db(autoAt(t.auto, L[0])), c));
        }
      }
    } finally {
      this.busy = false;
    }
    if (this.voices.size > 4000) this.voices.clear();
    const d = this.doc();
    if (this.onEnd && !d.loopOn && this.time > docLength(d) + 0.6) this.onEnd();
  }
  private clicks(d: SoundDoc, a: number, b: number) {
    const q = 60 / d.bpm;
    for (let i = Math.ceil(a / q - 1e-6); i * q < b; i++) this.tick(this.at + i * q - this.zero, i % d.beats === 0);
  }
  tick(at: number, strong: boolean) {
    const o = this.ctx.createOscillator(),
      g = env(this.ctx, at, 0.001, strong ? 0.35 : 0.2, 0.04);
    o.frequency.value = strong ? 1600 : 1050;
    o.connect(g);
    g.connect(this.ctx.destination);
    o.start(at);
    o.stop(at + 0.06);
  }
  pause() {
    this.still = this.time;
    this.playing = false;
    this.gen++;
    clearInterval(this.timer);
    this.voices.forEach((v) => v.stop(0));
    this.voices.clear();
    this.nodes.forEach((n) => n.automate([], 0, 0));
  }
  seek(t: number) {
    if (this.playing) void this.play(t);
    else this.still = t;
  }
  /** Plays one note right away, for keyboards and pads. */
  async hit(t: Track, p: number, v = 0.85, d = 0.35) {
    await this.ctx.resume();
    return playNote(this.ctx, this.node(t).in, t.inst, p, v, this.ctx.currentTime, d);
  }
  level() {
    const b = new Float32Array(this.meter.fftSize);
    this.meter.getFloatTimeDomainData(b);
    let m = 0;
    for (const v of b) m = Math.max(m, Math.abs(v));
    return m;
  }
  dispose() {
    this.pause();
    void this.ctx.close();
  }
}

/** Records a microphone or line input as raw samples, straight to disk on a computer. */
export class Recorder {
  level = 0;
  peaks: number[] = [];
  seconds = 0;
  private chunks: Float32Array[] = [];
  private enc: import('./platform').Encoder | null = null;
  private node: AudioWorkletNode | null = null;
  private src: MediaStreamAudioSourceNode | null = null;
  stream: MediaStream | null = null;
  ch = 1;
  private path = '';
  private q = Promise.resolve() as Promise<unknown>;
  private on = false;
  private lo = 0;
  private hi = 0;
  private k = 0;
  mon: GainNode | null = null;
  constructor(private ctx: AudioContext) {}
  async open(deviceId = '', raw = true, stream?: MediaStream) {
    this.close();
    this.stream =
      stream ??
      (await navigator.mediaDevices.getUserMedia({
        audio: {
          ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
          echoCancellation: !raw,
          noiseSuppression: !raw,
          autoGainControl: !raw,
          channelCount: { ideal: 2 },
        },
      }));
    await this.ctx.resume();
    const code =
        "registerProcessor('pp-rec',class extends AudioWorkletProcessor{process(i){const a=i[0];if(a.length)this.port.postMessage(a.map(c=>c.slice()));return true}})",
      u = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
    try {
      await this.ctx.audioWorklet.addModule(u);
    } catch (e) {
      if (!/registered/.test(String(e))) throw e;
    } finally {
      URL.revokeObjectURL(u);
    }
    this.src = this.ctx.createMediaStreamSource(this.stream);
    this.ch = Math.min(2, this.stream.getAudioTracks()[0].getSettings().channelCount ?? 1);
    this.node = new AudioWorkletNode(this.ctx, 'pp-rec', {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      channelCount: this.ch,
      channelCountMode: 'explicit',
    });
    this.mon = this.ctx.createGain();
    this.mon.gain.value = 0;
    this.src.connect(this.node);
    this.src.connect(this.mon);
    this.mon.connect(this.ctx.destination);
    this.node.connect(this.ctx.destination);
    this.node.port.onmessage = (e) => this.take(e.data);
  }
  private batch: Float32Array[] = [];
  private bn = 0;
  private take(a: Float32Array[]) {
    let m = 0;
    const n = a[0].length;
    for (let i = 0; i < n; i++) {
      const v = a[0][i];
      if (Math.abs(v) > m) m = Math.abs(v);
      if (this.on) {
        if (v < this.lo) this.lo = v;
        if (v > this.hi) this.hi = v;
        if (++this.k >= this.ctx.sampleRate / 200) {
          this.peaks.push(Math.round(this.lo * 127), Math.round(this.hi * 127));
          this.lo = this.hi = this.k = 0;
        }
      }
    }
    this.level = Math.max(m, this.level * 0.92);
    if (!this.on) return;
    const f = new Float32Array(n * this.ch);
    for (let c = 0; c < this.ch; c++) {
      const d = a[c] ?? a[0];
      for (let i = 0; i < n; i++) f[i * this.ch + c] = d[i];
    }
    this.seconds += n / this.ctx.sampleRate;
    this.batch.push(f);
    this.bn += f.length;
    if (this.bn > 24000) this.flush();
  }
  private flush() {
    if (!this.bn) return;
    const o = new Float32Array(this.bn);
    let p = 0;
    for (const b of this.batch) {
      o.set(b, p);
      p += b.length;
    }
    this.batch = [];
    this.bn = 0;
    if (this.enc) {
      const e = this.enc;
      this.q = this.q.then(() => e.write(o.buffer));
      this.q.catch(() => {});
    } else this.chunks.push(o);
  }
  async start(name: string) {
    this.peaks = [];
    this.seconds = 0;
    this.chunks = [];
    this.q = Promise.resolve();
    if (desktop) {
      const { Encoder, keepPath } = await import('./platform');
      this.path = await keepPath('music', name + '.wav');
      this.enc = await Encoder.start([
        '-f',
        'f32le',
        '-ar',
        String(this.ctx.sampleRate),
        '-ac',
        String(this.ch),
        '-i',
        'pipe:0',
        '-c:a',
        'pcm_f32le',
        '-rf64',
        'auto',
        'out:' + this.path,
      ]);
    }
    this.on = true;
  }
  async stop(name: string): Promise<FileRef> {
    this.on = false;
    this.flush();
    const { refFromBlob, refFromPath } = await import('./platform');
    if (this.enc) {
      const e = this.enc;
      this.enc = null;
      await this.q;
      await e.end();
      return refFromPath(this.path);
    }
    const n = this.chunks.reduce((a, b) => a + b.length, 0) / this.ch,
      ch = [...Array(this.ch)].map(() => new Float32Array(n));
    let p = 0;
    for (const f of this.chunks) for (let i = 0; i < f.length; i += this.ch, p++) for (let c = 0; c < this.ch; c++) ch[c][p] = f[i + c];
    this.chunks = [];
    return refFromBlob(wavBlob(ch, this.ctx.sampleRate), name + '.wav');
  }
  get active() {
    return this.on;
  }
  close() {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.src?.disconnect();
    this.node?.disconnect();
    this.mon?.disconnect();
    this.stream = this.src = this.node = null;
    this.level = 0;
  }
}
