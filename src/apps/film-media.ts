import { loadSource, renderDoc } from '../core/audio';
import { renderRef } from '../core/export-image';
import type { VideoPreset } from '../core/formats';
import { mediaInfo } from '../core/media';
import { desktop, Encoder, ffmpeg, ffmpegBytes, FileRef, saveAs, uid, urlOf } from '../core/platform';
import { kv } from '../core/kv';
import { fitsNv12, FromNv12, hasCard, Nv12, tick } from './film-yuv';
import { Compositor, FClip, FilmDoc, liveAt, Pic, soundOf, srcTime, valueAt } from './film-render';

const HDR = 'zscale=t=linear:npl=120,format=gbrpf32le,zscale=p=bt709,tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv,format=yuv420p';
/** Pictures for the preview: one video element per clip in view, still pictures, and light copies of heavy formats. */
export class Media {
  private els = new Map<string, { v: HTMLVideoElement; used: number; ref: string }>();
  private stills = new Map<string, Promise<OffscreenCanvas>>();
  private ready = new Map<string, OffscreenCanvas>();
  private proxies = new Map<string, { path: string | null; p: number }>();
  private strips = new Map<string, HTMLImageElement | 'busy' | 'none'>();
  n = 0;
  constructor(
    private redraw: () => void,
    private status: (busy: number) => void,
  ) {}
  still(r: FileRef): Promise<OffscreenCanvas> {
    let p = this.stills.get(r.id);
    if (!p) {
      p = renderRef(r, 3840);
      p.then(
        (c) => {
          this.ready.set(r.id, c);
          this.redraw();
        },
        () => {},
      );
      this.stills.set(r.id, p);
    }
    return p;
  }
  forget(r: FileRef) {
    this.stills.delete(r.id);
    this.ready.delete(r.id);
  }
  /** Address the preview plays from: the file itself, or its light copy. */
  private url(r: FileRef): string | null {
    const q = this.proxies.get(r.id);
    if (!q) {
      void this.prepare(r);
      return null;
    }
    return q.path === '' ? urlOf(r) : q.path ? urlOf({ ...r, path: q.path }) : null;
  }
  proxyState(r: FileRef) {
    return this.proxies.get(r.id);
  }
  async prepare(r: FileRef) {
    if (this.proxies.has(r.id)) return;
    const st: { path: string | null; p: number } = { path: null, p: 0 };
    this.proxies.set(r.id, st);
    const count = () => this.status([...this.proxies.values()].filter((x) => x.path === null && x.p >= 0).length);
    try {
      const i = await mediaInfo(r);
      if (!desktop || !r.path || (i.way === 'native' && !i.hdr && i.width <= 3840)) {
        st.path = '';
        count();
        this.redraw();
        return;
      }
      count();
      const key = `proxy:${r.path}|${r.mtime}`,
        old = await kv.get<string>(key);
      if (old && (await desktop.call('exists', old).catch(() => false))) {
        st.path = old;
        count();
        this.redraw();
        return;
      }
      const out: string = await desktop.call('temp', 'edit.mp4');
      await ffmpeg(
        [
          '-i',
          'in:' + r.path,
          '-map',
          '0:v:0',
          '-vf',
          `${i.hdr ? HDR + ',' : ''}scale=-2:min(1080\\,ih):flags=bilinear,format=yuv420p`,
          '-c:v',
          'libx264',
          '-preset',
          'ultrafast',
          '-crf',
          '20',
          '-g',
          '12',
          '-an',
          'out:' + out,
        ],
        (s) => {
          st.p = s / (i.duration || 1);
          this.redraw();
        },
      );
      st.path = out;
      void kv.set(key, out).catch(() => {}); // Only saves time on the next start
    } catch (e) {
      console.warn(e);
      st.path = '';
    }
    count();
    this.redraw();
  }
  strip(r: FileRef, dur: number): HTMLImageElement | null {
    const s = this.strips.get(r.id);
    if (s) return s instanceof HTMLImageElement ? s : null;
    if (!desktop || !r.path) {
      this.strips.set(r.id, 'none');
      return null;
    }
    this.strips.set(r.id, 'busy');
    const n = Math.max(1, Math.min(48, Math.ceil(dur / 1)));
    const run = (fast: boolean) =>
      ffmpegBytes([
        ...(fast ? ['-skip_frame', 'nokey'] : []),
        '-i',
        'in:' + r.path,
        '-an',
        '-vf',
        `fps=${n}/${Math.max(0.2, dur)}:round=up,scale=112:63:force_original_aspect_ratio=increase,crop=112:63,tile=${n}x1`,
        '-frames:v',
        '1',
        '-c:v',
        'mjpeg',
        '-q:v',
        '5',
        '-f',
        'image2pipe',
      ]);
    run(dur > 60)
      .then((b) => (b.byteLength ? b : run(false)))
      .then((b) => {
        const i = new Image();
        i.onload = () => {
          this.strips.set(r.id, i);
          this.redraw();
        };
        i.src = URL.createObjectURL(new Blob([b], { type: 'image/jpeg' }));
      })
      .catch(() => this.strips.set(r.id, 'none'));
    return null;
  }
  private el(c: FClip): HTMLVideoElement | null {
    const u = this.url(c.ref!);
    if (!u) return null;
    let e = this.els.get(c.id);
    if (!e || e.ref !== u) {
      e?.v.removeAttribute('src');
      const v = document.createElement('video');
      v.muted = true;
      v.crossOrigin = 'anonymous';
      v.preload = 'auto';
      v.playsInline = true;
      v.src = u;
      v.addEventListener('seeked', this.redraw);
      v.addEventListener('loadeddata', this.redraw);
      e = { v, used: 0, ref: u };
      this.els.set(c.id, e);
    }
    e.used = ++this.n;
    if (this.els.size > 10) {
      const o = [...this.els].sort((a, b) => a[1].used - b[1].used)[0];
      o[1].v.removeAttribute('src');
      o[1].v.load();
      this.els.delete(o[0]);
    }
    return e.v;
  }
  /** Current picture of a clip. Also keeps the clip's video in step with the playhead. */
  get(c: FClip, t: number, playing: boolean): Pic | null {
    if (c.media === 'image') {
      const s = this.ready.get(c.ref!.id);
      if (!s) {
        void this.still(c.ref!);
        return null;
      }
      return { src: s, w: s.width, h: s.height, id: c.id };
    }
    const v = this.el(c);
    if (!v) return null;
    const want = Math.max(0, Math.min((c.len ?? 1e9) - 0.03, srcTime(c, t)));
    if (playing) {
      const off = v.currentTime - want;
      const r = Math.max(0.0625, Math.min(16, c.rate));
      if (v.paused && !v.ended) {
        v.currentTime = want + 0.03;
        void v.play().catch(() => {});
      }
      if (Math.abs(off) > 0.25 && !v.seeking) v.currentTime = want + 0.06;
      v.playbackRate = Math.max(0.0625, Math.min(16, Math.abs(off) > 0.03 && Math.abs(off) <= 0.25 ? r * (1 - off * 0.8) : r));
    } else {
      if (!v.paused) v.pause();
      if (Math.abs(v.currentTime - want) > 0.004 && !v.seeking) v.currentTime = want + 0.0005;
    }
    return v.readyState >= 2 && v.videoWidth ? { src: v, w: v.videoWidth, h: v.videoHeight, video: true, id: c.id } : null;
  }
  /** Gets the next clips ready, so cuts play without a gap. */
  ahead(d: FilmDoc, t: number, playing: boolean) {
    const live = new Set(liveAt(d, t).flatMap((l) => [l.c.id, l.from?.id]));
    for (const [id, e] of this.els) if (!live.has(id) && !e.v.paused) e.v.pause();
    if (playing)
      for (const tr of d.tracks)
        if (tr.kind === 'video' && !tr.hide)
          for (const c of tr.clips)
            if (c.kind === 'media' && !live.has(c.id) && c.t > t && c.t < t + 2) {
              if (c.media === 'image') void this.still(c.ref!);
              else {
                const v = this.el(c);
                if (v && v.readyState >= 1 && Math.abs(v.currentTime - c.off) > 0.01 && !v.seeking) v.currentTime = c.off;
              }
            }
  }
  pause() {
    this.els.forEach((e) => e.v.pause());
  }
  destroy() {
    this.els.forEach((e) => {
      e.v.removeAttribute('src');
      e.v.load();
    });
    this.els.clear();
  }
}

/** Reads the frames of one clip in order, at the film's frame rate, from the original file. */
interface Reader {
  frame(n: number): Promise<Pic | null>;
  close(): void;
}
async function openReader(c: FClip, fps: number, W: number, H: number, yuv: FromNv12 | null): Promise<Reader> {
  const i = await mediaInfo(c.ref!),
    z = Math.max(1, ...(c.kf.s ?? []).map((k) => k[1] / 100), valueAt(c, 's', 0) / 100),
    cover = c.fit === 'fill' || c.crop.l + c.crop.r + c.crop.t + c.crop.b > 0 || (!!c.dev?.crop && c.dev.crop.w < 1);
  const k = Math.min(1, (cover ? Math.max : Math.min)(W / i.width, H / i.height) * z * (cover ? 1.2 : 1)),
    w = Math.max(2, Math.round((i.width * k) / 2) * 2),
    h = Math.max(2, Math.round((i.height * k) / 2) * 2);
  const cv = new OffscreenCanvas(w, h),
    x = cv.getContext('2d', { willReadFrequently: false })!;
  let at = -1,
    have = false,
    last: ArrayBuffer | null = null;
  if (desktop && c.ref!.path) {
    const id = uid('f'),
      untagged = !i.raw?.streams.find((s) => s.codec_type === 'video')?.color_space;
    const alpha = /yuva|rgba|bgra|argb|gbrap|ya8/.test(i.raw?.streams.find((s) => s.codec_type === 'video')?.pix_fmt ?? '');
    const nv = !alpha && !!yuv,
      frame = (b: ArrayBuffer) => {
        if (!nv) return x.putImageData(new ImageData(new Uint8ClampedArray(b), w, h), 0, 0);
        x.drawImage(yuv!.show(b, w, h), 0, 0);
      };
    await desktop.call(
      'frames-open',
      id,
      [
        '-ss',
        String(Math.max(0, c.off)),
        '-i',
        'in:' + c.ref!.path,
        '-map',
        '0:v:0',
        '-an',
        '-vf',
        `${i.hdr ? HDR + ',' : ''}setpts=(PTS-STARTPTS)/${c.rate},fps=${fps}:start_time=0,scale=${w}:${h}:flags=bicubic${untagged && i.height >= 720 && !alpha ? ':in_color_matrix=bt709' : ''}${nv ? ':out_color_matrix=bt709:out_range=tv' : ''}`,
        '-pix_fmt',
        nv ? 'nv12' : 'rgba',
        '-f',
        'rawvideo',
      ],
      nv ? w * h * 1.5 : w * h * 4,
    );
    let done = false;
    // Asks for the next frames while this one is being drawn.
    const ahead: Promise<ArrayBuffer | null>[] = [],
      fetch = () => {
        while (ahead.length < 3) {
          const p: Promise<ArrayBuffer | null> = desktop!.call('frames-next', id);
          p.catch(() => {});
          ahead.push(p);
        }
        return ahead.shift()!;
      };
    return {
      async frame(n) {
        while (at < n && !done) {
          const b = await fetch();
          if (!b) {
            done = true;
            break;
          }
          at++;
          if (at === n || at < n) {
            if (at === n) {
              frame(b);
              have = true;
            } else last = b;
          }
        }
        if (done && !have && last) {
          frame(last);
          have = true;
        }
        return have ? { src: cv, w, h, id: c.id, video: !alpha } : null;
      },
      close: () => void desktop!.call('frames-close', id),
    };
  }
  const { ALL_FORMATS, BlobSource, CanvasSink, Input } = await import('mediabunny');
  const inp = new Input({ formats: ALL_FORMATS, source: new BlobSource(c.ref!.file!) }),
    tr = await inp.getPrimaryVideoTrack();
  if (!tr || !(await tr.canDecode())) throw new Error(`${c.name} uses a video format this device cannot read.`);
  const sink = new CanvasSink(tr, { width: w, height: h, fit: 'fill' });
  const count = Math.ceil(c.dur * fps) + 2; // The reader runs ahead, so the list of times has to end
  const it = sink.canvasesAtTimestamps(
    (async function* () {
      for (let n = 0; n < count; n++) yield Math.min(c.off + (n / fps) * c.rate, (c.len ?? 1e9) - 0.02);
    })(),
  );
  return {
    async frame(n) {
      while (at < n) {
        const r = await it.next();
        at++;
        if (r.done) break;
        if (at === n && r.value) {
          x.drawImage(r.value.canvas, 0, 0, w, h);
          have = true;
        }
      }
      return have ? { src: cv, w, h, id: c.id, video: true } : null;
    },
    close: () => void it.return?.(),
  };
}
export interface ExportOpts {
  from: number;
  to: number;
  w: number;
  h: number;
  fps: number;
  preset: VideoPreset | null;
  path?: string;
  sound: boolean;
  on: (p: number, note: string) => void;
  signal: AbortSignal;
  media: Media;
  frame?: (c: OffscreenCanvas) => void;
}
/** Renders every frame from the original files and sends it to the encoder. */
export async function exportFilm(d: FilmDoc, o: ExportOpts): Promise<FileRef | null> {
  const { w: W, h: H, fps } = o,
    N = Math.max(1, Math.round((o.to - o.from) * fps)),
    snd = soundOf(d),
    any = o.sound && snd.tracks.some((t) => t.clips.length),
    comp = new Compositor(),
    cv = new OffscreenCanvas(W, H),
    x = cv.getContext('2d')!,
    readers = new Map<string, Reader>(),
    yuv = desktop && hasCard() ? new FromNv12() : null,
    stop = () => {
      if (o.signal.aborted) throw new DOMException('Stopped', 'AbortError');
    };
  const load = (c: { ref?: FileRef; stream?: number }) => loadSource(c.ref!, c.stream ?? 0);
  let tmp: string | null = null,
    enc: Encoder | null = null;
  const alpha = !!o.preset?.alpha;
  const each = async (sink: (n: number) => Promise<void>) => {
    let t0 = performance.now(),
      breath = t0;
    for (let n = 0; n < N; n++) {
      stop();
      const t = o.from + (n + 0.02) / fps,
        need = new Map<string, FClip>();
      for (const l of liveAt(d, t)) {
        if (l.c.kind === 'media') need.set(l.c.id, l.c);
        if (l.from?.kind === 'media') need.set(l.from.id, l.from);
      }
      for (const [id, r] of readers)
        if (!need.has(id)) {
          r.close();
          readers.delete(id);
        }
      const pics = new Map<string, Pic | null>();
      await Promise.all(
        [...need.values()].map(async (c) => {
          if (c.media === 'image') {
            const s = await o.media.still(c.ref!);
            pics.set(c.id, { src: s, w: s.width, h: s.height, id: c.id });
            return;
          }
          let r = readers.get(c.id);
          if (!r) {
            const skip = Math.max(0, t - c.t),
              late = skip > 0.6 / fps;
            r = await openReader(late ? { ...c, off: c.off + (skip - 0.02 / fps) * c.rate, t: t - 0.02 / fps } : c, fps, W, H, yuv);
            (r as any).t0 = late ? t - 0.02 / fps : c.t;
            readers.set(c.id, r);
          }
          pics.set(c.id, await r.frame(Math.max(0, Math.round((t - 0.02 / fps - (r as any).t0) * fps))));
        }),
      );
      comp.render(d, t, x as OffscreenCanvasRenderingContext2D, W, H, (c) => pics.get(c.id) ?? null, { alpha });
      await sink(n);
      if (performance.now() - breath > 60) {
        await tick();
        breath = performance.now();
      }
      if (n % 6 === 0) {
        const el = (performance.now() - t0) / 1000;
        o.on(0.06 + (n / N) * 0.94, `${Math.round((n + 1) / Math.max(0.1, el))} frames a second`);
      }
    }
    void t0;
  };
  try {
    if (desktop && o.path && o.preset) {
      if (any && !o.preset.audio.includes('-an')) {
        tmp = await desktop.call('temp', 'film.wav');
        const e = await Encoder.start([
          '-f',
          'f32le',
          '-ar',
          '48000',
          '-ch_layout',
          'stereo',
          '-i',
          'pipe:0',
          '-c:a',
          'pcm_f32le',
          '-rf64',
          'auto',
          'out:' + tmp,
        ]);
        try {
          await renderDoc(snd, o.from, o.to, 'stereo', load, (f) => e.write(f.buffer), {
            on: (p) => o.on(p * 0.06, 'Mixing sound'),
            signal: o.signal,
          });
          await e.end();
        } catch (x) {
          void e.cancel();
          throw x;
        }
      }
      const gif = o.preset.id === 'gif',
        // Formats with 8 bits and shared colour lose nothing this way. The finer ones still get every pixel.
        nv = o.preset.video.includes('yuv420p') && fitsNv12(W, H) ? Nv12.make(W, H) : null,
        tag = ['-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv'];
      enc = await Encoder.start([
        '-f',
        'rawvideo',
        '-pix_fmt',
        nv ? 'nv12' : 'rgba',
        ...(nv ? ['-color_range', 'tv', '-colorspace', 'bt709'] : []),
        '-s',
        `${W}x${H}`,
        '-r',
        String(fps),
        '-i',
        'pipe:0',
        ...(tmp ? ['-i', 'in:' + tmp] : []),
        ...(gif ? [] : ['-map', '0:v', ...(tmp ? ['-map', '1:a'] : []), '-vf', 'scale=out_color_matrix=bt709:out_range=tv']),
        ...o.preset.video,
        ...(gif ? [] : tag),
        ...(tmp ? o.preset.audio : ['-an']),
        'out:' + o.path,
      ]);
      const e = enc,
        writes: Promise<unknown>[] = [],
        send = async (b: ArrayBufferLike) => {
          const w = e.write(b);
          w.catch(() => {});
          writes.push(w);
          if (writes.length > 3) await writes.shift();
        };
      try {
        await each(async () => {
          if (!nv) return send(x.getImageData(0, 0, W, H).data.buffer);
          nv.push(cv);
          if (nv.pending > 2) await send(await nv.pull());
        });
        while (nv?.pending) await send(await nv.pull());
        await Promise.all(writes);
      } finally {
        nv?.dispose();
      }
      await e.end();
      enc = null;
      const { refFromPath } = await import('../core/platform');
      return refFromPath(o.path);
    }
    // Phones and browsers encode with the device's own video chip.
    const mb = await import('mediabunny');
    const vc = await mb.getFirstEncodableVideoCodec(['avc', 'hevc', 'vp9', 'av1', 'vp8'], { width: W, height: H });
    if (!vc) throw new Error('This device cannot encode video.');
    const mp4 = vc !== 'vp8' && vc !== 'vp9',
      out = new mb.Output({
        format: mp4 ? new mb.Mp4OutputFormat({ fastStart: 'in-memory' }) : new mb.WebMOutputFormat(),
        target: new mb.BufferTarget(),
      }),
      vs = new mb.CanvasSource(cv, { codec: vc, bitrate: mb.QUALITY_HIGH });
    out.addVideoTrack(vs, { frameRate: fps });
    let as: InstanceType<typeof mb.AudioBufferSource> | null = null;
    if (any) {
      const ac = await mb.getFirstEncodableAudioCodec(mp4 ? ['aac', 'opus'] : ['opus'], { numberOfChannels: 2, sampleRate: 48000 });
      if (ac) {
        as = new mb.AudioBufferSource({ codec: ac, bitrate: 192000 });
        out.addAudioTrack(as);
      }
    }
    await out.start();
    if (as) {
      await renderDoc(
        snd,
        o.from,
        o.to,
        'stereo',
        load,
        async (f) => {
          const b = new AudioBuffer({ length: f.length / 2, numberOfChannels: 2, sampleRate: 48000 });
          for (let c = 0; c < 2; c++) {
            const q = b.getChannelData(c);
            for (let i = 0; i < q.length; i++) q[i] = f[i * 2 + c];
          }
          await as!.add(b);
        },
        { on: (p) => o.on(p * 0.06, 'Mixing sound'), signal: o.signal },
      );
      as.close();
    }
    await each((n) => vs.add(n / fps, 1 / fps));
    await out.finalize();
    const buf = (out.target as InstanceType<typeof mb.BufferTarget>).buffer!;
    return saveAs(`${d.name}.${mp4 ? 'mp4' : 'webm'}`, new Blob([buf], { type: mp4 ? 'video/mp4' : 'video/webm' }));
  } catch (e) {
    void enc?.cancel();
    throw e;
  } finally {
    readers.forEach((r) => r.close());
    comp.dispose();
    yuv?.dispose();
    if (tmp) void desktop!.call('discard', tmp);
  }
}
