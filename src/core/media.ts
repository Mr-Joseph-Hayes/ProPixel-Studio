import { desktop, FileRef, ffmpeg, Probe, probe, streamUrl, urlOf } from './platform';
import { once } from './images';
export interface AudioTrack {
  index: number;
  label: string;
  codec: string;
  channels: number;
}
export interface SubTrack {
  index: number;
  label: string;
  codec: string;
  text: boolean;
}
export interface MediaInfo {
  duration: number;
  width: number;
  height: number;
  fps: number;
  vcodec: string;
  acodec: string;
  audio: AudioTrack[];
  subs: SubTrack[];
  chapters: { t: number; title: string }[];
  hasVideo: boolean;
  hasAudio: boolean;
  bitrate: number;
  container: string;
  hdr: boolean;
  way: 'native' | 'remux' | 'convert';
  rotation: number;
  raw?: Probe;
}
const LANG = typeof Intl.DisplayNames === 'function' ? new Intl.DisplayNames(undefined, { type: 'language' }) : null;
const lang = (c?: string) => {
  if (!c || c === 'und') return '';
  try {
    return LANG?.of(c) ?? c;
  } catch {
    return c;
  }
};
const OK_A = new Set(['aac', 'mp3', 'opus', 'vorbis', 'flac', 'pcm_s16le', 'pcm_s24le', 'pcm_f32le', 'pcm_u8', 'alac']);
const probeEl = document.createElement('video');
const can = (t: string) => probeEl.canPlayType(t) !== '';
const cache = new Map<string, Promise<MediaInfo>>();
export function mediaInfo(r: FileRef): Promise<MediaInfo> {
  const k = r.id + r.mtime;
  let p = cache.get(k);
  if (!p) {
    p = read(r);
    p.catch(() => cache.delete(k));
    cache.set(k, p);
  }
  return p;
}
async function read(r: FileRef): Promise<MediaInfo> {
  if (!desktop || !r.path) {
    const v = document.createElement(r.kind === 'audio' ? 'audio' : 'video') as HTMLVideoElement;
    v.preload = 'metadata';
    v.src = urlOf(r);
    await once(v, 'loadedmetadata', 15000);
    if (v.duration === Infinity) {
      v.currentTime = 1e9;
      await once(v, 'timeupdate', 5000).catch(() => {});
    }
    const has = !!v.videoWidth;
    return {
      duration: isFinite(v.duration) ? v.duration : 0,
      width: v.videoWidth || 0,
      height: v.videoHeight || 0,
      fps: 30,
      vcodec: '',
      acodec: '',
      audio: [{ index: 0, label: 'Sound', codec: '', channels: 2 }],
      subs: [],
      chapters: [],
      hasVideo: has,
      hasAudio: true,
      bitrate: 0,
      container: '',
      hdr: false,
      way: 'native',
      rotation: 0,
    };
  }
  const p = await probe(r),
    v = p.streams.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic),
    as = p.streams.filter((s) => s.codec_type === 'audio'),
    ss = p.streams.filter((s) => s.codec_type === 'subtitle');
  if (!v && !as.length) throw new Error('This file has no video or sound in it.');
  const fr = (s?: string) => {
    const [a, b] = (s ?? '0/1').split('/').map(Number);
    return b ? a / b : 0;
  };
  const rot = Math.abs(Number(v?.side_data_list?.find((d: any) => d.rotation !== undefined)?.rotation ?? v?.tags?.rotate ?? 0)) % 180;
  const w = v?.width ?? 0,
    h = v?.height ?? 0;
  let fps = fr(v?.avg_frame_rate) || fr(v?.r_frame_rate);
  if (fps > 1000) fps = 30;
  const c = p.format.format_long_name ?? '',
    okBox = /mp4|quicktime|matroska|webm|wav|mp3|flac|ogg|aac/i.test(c),
    vc = v?.codec_name ?? '',
    px = v?.pix_fmt ?? '',
    ac = as[0]?.codec_name ?? '';
  const okV =
    !v ||
    (vc === 'h264' && /^yuvj?420p$/.test(px)) ||
    vc === 'vp8' ||
    vc === 'vp9' ||
    (vc === 'av1' && can('video/mp4; codecs="av01.0.08M.08"')) ||
    (vc === 'hevc' && can('video/mp4; codecs="hvc1.1.6.L120.B0"'));
  const okA = !as.length || OK_A.has(ac) || ((ac === 'ac3' || ac === 'eac3') && can(`audio/mp4; codecs="${ac === 'ac3' ? 'ac-3' : 'ec-3'}"`));
  return {
    duration: Number(p.format.duration) || Number(v?.duration) || 0,
    width: rot ? h : w,
    height: rot ? w : h,
    fps: fps || 30,
    vcodec: vc,
    acodec: ac,
    audio: as.map((s, i) => ({
      index: i,
      codec: s.codec_name,
      channels: s.channels,
      label: [
        s.tags?.title || lang(s.tags?.language) || `Track ${i + 1}`,
        s.channels === 1 ? 'mono' : s.channels === 2 ? 'stereo' : s.channels === 6 ? '5.1' : s.channels === 8 ? '7.1' : s.channels + ' channels',
        String(s.codec_name).toUpperCase(),
      ].join(', '),
    })),
    subs: ss.map((s, i) => ({
      index: i,
      codec: s.codec_name,
      text: !/pgs|dvd|dvb|xsub/.test(s.codec_name),
      label: [lang(s.tags?.language), s.tags?.title].filter(Boolean).join(', ') || `Subtitles ${i + 1}`,
    })),
    chapters: (p.chapters ?? []).map((x, i) => ({ t: Number(x.start_time), title: x.tags?.title ?? `Chapter ${i + 1}` })),
    hasVideo: !!v,
    hasAudio: !!as.length,
    bitrate: Number(p.format.bit_rate) || 0,
    container: c,
    hdr: /smpte2084|arib-std-b67/.test(v?.color_transfer ?? ''),
    rotation: rot,
    way: okBox && okV && okA ? 'native' : vc === 'h264' && okV && v ? 'remux' : 'convert',
    raw: p,
  };
}

/** Plays any file through one media element, converting on the fly where the built-in decoder cannot help. */
export class Deck {
  v = document.createElement('video');
  info: MediaInfo | null = null;
  ref: FileRef | null = null;
  offset = 0;
  track = 0;
  way: MediaInfo['way'] = 'native';
  rate = 1;
  onError: (m: string) => void = () => {};
  private want = false;
  private token = 0;
  constructor() {
    this.v.playsInline = true;
    this.v.crossOrigin = 'anonymous';
    this.v.preload = 'auto';
    this.v.addEventListener('error', () => {
      if (!this.ref || !this.v.getAttribute('src')) return;
      if (this.way === 'native' && desktop && this.ref.path) {
        this.way = 'convert';
        this.src(this.time || 0);
      } else this.onError('This file could not be played. It may be damaged or incomplete.');
    });
  }
  async load(r: FileRef, at = 0) {
    const me = ++this.token;
    this.v.pause();
    const i = await mediaInfo(r);
    if (me !== this.token) return i;
    this.ref = r;
    this.info = i;
    this.track = 0;
    this.way = i.way;
    this.src(at);
    return i;
  }
  private src(t: number) {
    const play = this.want;
    if (this.way === 'native') {
      this.offset = 0;
      this.v.src = urlOf(this.ref!);
      if (t) this.v.currentTime = t;
    } else {
      this.offset = t;
      this.v.src = streamUrl(this.ref!, { t, audio: this.track, vcopy: this.way === 'remux', audioOnly: !this.info!.hasVideo, height: 1440 });
    }
    this.v.playbackRate = this.rate;
    if (play) void this.v.play().catch(() => {});
  }
  get time() {
    return this.offset + (this.v.currentTime || 0);
  }
  get duration() {
    return this.info?.duration || (isFinite(this.v.duration) ? this.v.duration : 0);
  }
  get paused() {
    return this.v.paused;
  }
  private seekT = 0;
  seek(t: number) {
    t = Math.max(0, Math.min(this.duration - 0.02 || t, t));
    if (this.way === 'native') {
      this.v.currentTime = t;
      return;
    }
    this.offset = t - (this.v.currentTime || 0);
    clearTimeout(this.seekT);
    this.seekT = window.setTimeout(() => this.src(t), 140);
  }
  play() {
    this.want = true;
    return this.v.play().catch(() => {});
  }
  pause() {
    this.want = false;
    this.v.pause();
  }
  toggle() {
    if (this.v.paused) {
      if (this.v.ended || this.time > this.duration - 0.05) this.seek(0);
      void this.play();
    } else this.pause();
  }
  setRate(r: number) {
    this.rate = r;
    this.v.playbackRate = r;
    this.v.preservesPitch = true;
  }
  setTrack(i: number) {
    if (i === this.track) return;
    const t = this.time;
    this.track = i;
    if (i > 0 && this.way === 'native') this.way = this.info!.vcodec === 'h264' ? 'remux' : 'convert';
    else if (i === 0) this.way = this.info!.way;
    this.src(t);
  }
  destroy() {
    this.token++;
    this.v.pause();
    this.v.removeAttribute('src');
    this.v.load();
  }
}

export interface Cue {
  a: number;
  b: number;
  html: string;
}
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const stamp = (s: string) => {
  const m = /(?:(\d+):)?(\d+):(\d+)[.,](\d+)/.exec(s);
  return m ? Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number((m[4] + '000').slice(0, 3)) / 1000 : 0;
};
export function parseSubs(text: string, name: string): Cue[] {
  text = text.replace(/^\ufeff/, '').replace(/\r/g, '');
  const rich = (s: string) =>
    esc(s)
      .replace(/&lt;(\/?)([ibu])&gt;/gi, '<$1$2>')
      .replace(/&lt;[^&]*&gt;/g, '')
      .replace(/\{[^}]*\}/g, '')
      .replace(/\\N|\n/gi, '<br>');
  if (/\.(ass|ssa)$/i.test(name) || /^\[Script Info\]/m.test(text)) {
    const out: Cue[] = [];
    let f: string[] = [];
    for (const l of text.split('\n')) {
      if (/^Format:/.test(l) && /Text/.test(l))
        f = l
          .slice(7)
          .split(',')
          .map((x) => x.trim());
      if (!/^Dialogue:/.test(l) || !f.length) continue;
      const c = l.slice(9).split(','),
        at = (n: string) => c[f.indexOf(n)]?.trim() ?? '';
      const body = c.slice(f.indexOf('Text')).join(',');
      if (/\\p[1-9]/.test(body)) continue;
      out.push({ a: stamp(at('Start')), b: stamp(at('End')), html: rich(body) });
    }
    return out.sort((x, y) => x.a - y.a);
  }
  return text
    .split(/\n\s*\n/)
    .map((b) => {
      const l = b.trim().split('\n'),
        i = l.findIndex((x) => x.includes('-->'));
      if (i < 0) return null;
      const [a, z] = l[i].split('-->');
      return { a: stamp(a), b: stamp(z), html: rich(l.slice(i + 1).join('\n')) };
    })
    .filter((c): c is Cue => !!c && c.b > c.a)
    .sort((x, y) => x.a - y.a);
}
export { ffmpeg };
