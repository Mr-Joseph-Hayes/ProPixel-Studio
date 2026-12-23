import type LibRawT from 'libraw-wasm';
import { ext, NATIVE_IMAGE } from './formats';
import { bytesOf, desktop, FileRef, ffmpegBytes, isPhone, urlOf } from './platform';
import type { FloatImage, Source } from './engine';

export interface Picture {
  source: Source;
  width: number;
  height: number;
  linear: boolean;
  animated?: boolean;
  note?: string;
  meta?: Meta;
}
export interface Meta {
  camera?: string;
  lens?: string;
  iso?: number;
  shutter?: string;
  aperture?: string;
  focal?: string;
  date?: Date;
  gps?: [number, number];
  size?: string;
  extra?: [string, string][];
}

const decoder = async (b: BlobPart, type = '') =>
  createImageBitmap(new Blob([b], { type }), { imageOrientation: 'from-image', premultiplyAlpha: 'none', colorSpaceConversion: 'default' });
/**
 * One RAW decoder. It holds one file at a time, so jobs take turns, newest first:
 * when someone flips through a folder, the photo on screen matters more than the ones already passed.
 */
class RawLane {
  private raw: LibRawT | null = null;
  private jobs: (() => Promise<void>)[] = [];
  private busy = false;
  run<T>(f: (raw: LibRawT) => Promise<T>): Promise<T> {
    return new Promise<T>((res, rej) => {
      this.jobs.push(async () => {
        try {
          this.raw ??= new (await import('libraw-wasm')).default();
          res(await f(this.raw));
        } catch (e) {
          rej(e);
        }
      });
      void this.next();
    });
  }
  private async next() {
    if (this.busy) return;
    this.busy = true;
    for (let j; (j = this.jobs.pop());) await j();
    this.busy = false;
  }
}
// Previews, fast half-size pictures and full pictures each have their own, so a slow one never holds up a quick one.
const lanes = { thumb: new RawLane(), quick: new RawLane(), full: new RawLane() };

/** Decodes any supported picture. `quick` favours speed: RAW files are read at half size. */
export async function loadPicture(r: FileRef, quick = false): Promise<Picture> {
  const e = ext(r.name);
  if (r.kind === 'raw') return loadRaw(r, quick);
  if (e === 'svg') return loadSvg(r);
  const buf = await bytesOf(r);
  if (NATIVE_IMAGE.has(e)) {
    try {
      const b = await decoder(buf);
      return {
        source: b,
        width: b.width,
        height: b.height,
        linear: false,
        animated: e === 'gif' || (e === 'webp' && isAnimatedWebp(buf)) || e === 'apng',
      };
    } catch (x) {
      const k = sniff(buf);
      if (k === 'heic') return heic(buf);
      if (!desktop) throw new Error('This picture is damaged or uses an unsupported format.');
      void x;
    }
  }
  if (e === 'heic' || e === 'heif' || e === 'hif') return heic(buf);
  if (e === 'tif' || e === 'tiff') return tiff(buf, r);
  if (e === 'psd' || e === 'psb') {
    const { readPsd } = await import('ag-psd');
    const p = readPsd(buf, { skipLayerImageData: true, skipThumbnail: true, logMissingFeatures: false });
    if (!p.canvas) throw new Error('This Photoshop file has no combined picture saved in it.');
    return { source: p.canvas, width: p.width, height: p.height, linear: false };
  }
  return viaFfmpeg(r);
}
const sniff = (b: ArrayBuffer) => {
  const s = new TextDecoder('latin1').decode(b.slice(4, 12));
  return /ftyp(heic|heix|mif1|msf1|hevc)/.test(s) ? 'heic' : '';
};
const isAnimatedWebp = (b: ArrayBuffer) => new TextDecoder('latin1').decode(b.slice(0, 64)).includes('ANIM');
async function heic(buf: ArrayBuffer): Promise<Picture> {
  const { heicTo } = await import('heic-to/csp');
  const b = (await heicTo({ blob: new Blob([buf]), type: 'bitmap' } as never)) as unknown as ImageBitmap;
  return { source: b, width: b.width, height: b.height, linear: false };
}
async function loadSvg(r: FileRef): Promise<Picture> {
  const i = new Image();
  i.src = urlOf(r);
  await i.decode();
  let w = i.naturalWidth || 1024,
    h = i.naturalHeight || 1024;
  const s = Math.max(1, Math.min(8, 2048 / Math.max(w, h)));
  w = Math.round(w * s);
  h = Math.round(h * s);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  c.getContext('2d')!.drawImage(i, 0, 0, w, h);
  return { source: c, width: w, height: h, linear: false };
}
async function tiff(buf: ArrayBuffer, r: FileRef): Promise<Picture> {
  try {
    const U = (await import('utif2')).default as any;
    const ifds = U.decode(buf);
    const p = ifds.reduce((a: any, b: any) => ((b.t256?.[0] ?? 0) * (b.t257?.[0] ?? 0) > (a.t256?.[0] ?? 0) * (a.t257?.[0] ?? 0) ? b : a));
    U.decodeImage(buf, p);
    const px = U.toRGBA8(p);
    if (!p.width || px.length !== p.width * p.height * 4) throw new Error('unsupported');
    return {
      source: new ImageData(new Uint8ClampedArray(px.buffer, px.byteOffset, px.length), p.width, p.height),
      width: p.width,
      height: p.height,
      linear: false,
    };
  } catch (e) {
    if (desktop && r.path) return viaFfmpeg(r);
    throw new Error('This TIFF uses a layout that ProPixel cannot read yet.');
    void e;
  }
}
async function viaFfmpeg(r: FileRef): Promise<Picture> {
  if (!desktop || !r.path) throw new Error(`${ext(r.name).toUpperCase()} pictures open in the desktop version of ProPixel.`);
  const b = await decoder(await ffmpegBytes(['-i', 'in:' + r.path, '-frames:v', '1', '-c:v', 'png', '-f', 'image2pipe']), 'image/png');
  return { source: b, width: b.width, height: b.height, linear: false };
}

export async function loadRaw(r: FileRef, quick: boolean): Promise<Picture> {
  const small = quick || isPhone;
  try {
    const [m, im]: any[] = await lanes[small ? 'quick' : 'full'].run(async (raw) => {
      await raw.open(new Uint8Array(await bytesOf(r)), {
        useCameraWb: true,
        useCameraMatrix: 1,
        outputColor: 1,
        outputBps: 16,
        noAutoBright: true,
        gamm: [1, 1],
        highlight: 2,
        halfSize: small,
        userQual: 3,
      } as never);
      return [await raw.metadata(true), await raw.imageData()];
    });
    if (!im?.data?.length) throw new Error('empty');
    const d: Uint16Array = im.data instanceof Uint16Array ? im.data : new Uint16Array(im.data.buffer, im.data.byteOffset, im.data.byteLength >> 1);
    const ch = (im.colors ?? Math.round(d.length / (im.width * im.height))) as 3 | 4;
    if (ch < 3) throw new Error('monochrome sensor');
    // Cameras record a darker picture than people expect; most RAW developers lift the base by about this much.
    baseline(d);
    return {
      source: { data: d, width: im.width, height: im.height, channels: ch } as FloatImage,
      width: im.width,
      height: im.height,
      linear: true,
      meta: rawMeta(m),
    };
  } catch (e) {
    const b = await rawPreview(r).catch(() => null);
    if (b) {
      return {
        source: b,
        width: b.width,
        height: b.height,
        linear: false,
        note: 'Showing the preview stored in this RAW file. Its compression is not supported yet, so there is less room to adjust it.',
      };
    }
    throw new Error('This RAW file could not be read. ' + ((e as Error)?.message ?? ''));
  }
}
let lift: Uint16Array | null = null;
function baseline(d: Uint16Array) {
  if (!lift) {
    const k = 1.55;
    lift = new Uint16Array(65536);
    for (let i = 0; i < 65536; i++) {
      const x = (i / 65535) * k;
      lift[i] = (x < 0.7 ? x : 0.7 + (0.3 * (1 - Math.exp(-(x - 0.7) / 0.3))) / (1 - Math.exp(-(k - 0.7) / 0.3))) * 65535;
    }
  }
  const t = lift;
  for (let i = 0; i < d.length; i++) d[i] = t[d[i]];
}
function rawMeta(m: any): Meta {
  const t = m?.shutter ?? 0;
  return {
    camera: [m?.camera_make, m?.camera_model].filter(Boolean).join(' '),
    iso: m?.iso_speed ? Math.round(m.iso_speed) : undefined,
    shutter: t ? (t < 0.5 ? '1/' + Math.round(1 / t) : t.toFixed(1)) + ' s' : undefined,
    aperture: m?.aperture ? 'f/' + Number(m.aperture).toFixed(1) : undefined,
    focal: m?.focal_len ? Math.round(m.focal_len) + ' mm' : undefined,
    date: m?.timestamp && +m.timestamp ? new Date(m.timestamp) : undefined,
    lens: m?.lens?.Lens || m?.lens?.lens || undefined,
  };
}

const orientation = async (b: ArrayBuffer | Blob): Promise<number> => {
  try {
    return (await (await import('exifr')).default.orientation(b)) ?? 0;
  } catch {
    return 0;
  }
};
/** The picture that cameras store inside RAW files, the right way up. It appears long before the RAW itself is ready. */
export async function rawPreview(r: FileRef): Promise<ImageBitmap | null> {
  const buf = await bytesOf(r),
    turn = await orientation(buf.slice(0)),
    t = await rawThumb(buf);
  if (!t) return null;
  const b = await decoder(t);
  // Many cameras save the preview lying on its side and note the turn only in the RAW file.
  const q = { 3: 180, 6: 90, 8: 270 }[turn] ?? 0;
  if (!q || (await orientation(t)) > 1 || (q !== 180 && b.height > b.width)) return b;
  const side = q !== 180,
    c = new OffscreenCanvas(side ? b.height : b.width, side ? b.width : b.height),
    x = c.getContext('2d')!;
  x.translate(c.width / 2, c.height / 2);
  x.rotate((q * Math.PI) / 180);
  x.drawImage(b, -b.width / 2, -b.height / 2);
  b.close();
  return c.transferToImageBitmap();
}
async function rawThumb(buf: ArrayBuffer): Promise<Blob | null> {
  const t: any = await lanes.thumb.run(async (raw) => {
    await raw.open(new Uint8Array(buf), {} as never);
    return raw.thumbnailData();
  });
  if (!t?.data?.length) return null;
  if (t.format === 'jpeg' || (t.data[0] === 0xff && t.data[1] === 0xd8)) return new Blob([t.data], { type: 'image/jpeg' });
  if (t.width && t.height && t.data.length >= t.width * t.height * 3) {
    const c = new OffscreenCanvas(t.width, t.height),
      x = c.getContext('2d')!,
      d = x.createImageData(t.width, t.height);
    for (let i = 0, j = 0; j < d.data.length; i += 3, j += 4) {
      d.data[j] = t.data[i];
      d.data[j + 1] = t.data[i + 1];
      d.data[j + 2] = t.data[i + 2];
      d.data[j + 3] = 255;
    }
    x.putImageData(d, 0, 0);
    return c.convertToBlob({ type: 'image/jpeg', quality: 0.9 });
  }
  return null;
}

export async function readMeta(r: FileRef): Promise<Meta> {
  try {
    const ex = (await import('exifr')).default;
    const m: any = await ex.parse(await bytesOf(r), { tiff: true, exif: true, gps: true, xmp: false, icc: false, iptc: true, jfif: false });
    if (!m) return {};
    const t = m.ExposureTime;
    return {
      camera: [m.Make, m.Model]
        .filter(Boolean)
        .join(' ')
        .replace(/^(\S+) \1/i, '$1'),
      lens: m.LensModel,
      iso: m.ISO,
      shutter: t ? (t < 0.5 ? '1/' + Math.round(1 / t) : t) + ' s' : undefined,
      aperture: m.FNumber ? 'f/' + Math.round(m.FNumber * 10) / 10 : undefined,
      focal: m.FocalLength
        ? Math.round(m.FocalLength) + ' mm' + (m.FocalLengthIn35mmFormat ? ` (${m.FocalLengthIn35mmFormat} mm equiv.)` : '')
        : undefined,
      date: m.DateTimeOriginal ?? m.CreateDate,
      gps: m.latitude !== undefined ? [m.latitude, m.longitude] : undefined,
      extra: (
        [
          ['Software', m.Software],
          ['Artist', m.Artist],
          ['Copyright', m.Copyright],
          ['Title', m.ObjectName],
          ['Caption', m.Caption ?? m.ImageDescription],
        ] as [string, any][]
      )
        .filter((x) => x[1])
        .map((x) => [x[0], String(x[1])]),
    };
  } catch {
    return {};
  }
}

// ---------- Thumbnails ----------
let db: Promise<IDBDatabase | null> | null = null;
const open = () =>
  (db ??= new Promise((res) => {
    const q = indexedDB.open('propixel-thumbs', 1);
    q.onupgradeneeded = () => q.result.createObjectStore('t');
    q.onsuccess = () => res(q.result);
    q.onerror = () => res(null);
  }));
const idb = async (mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest): Promise<any> => {
  const d = await open();
  if (!d) return undefined;
  return new Promise((res) => {
    const q = f(d.transaction('t', mode).objectStore('t'));
    q.onsuccess = () => res(q.result);
    q.onerror = () => res(undefined);
  });
};
const mem = new Map<string, Promise<string>>();
let running = 0;
const queue: (() => void)[] = [];
const slot = async <T>(f: () => Promise<T>): Promise<T> => {
  if (running >= 4) await new Promise<void>((r) => queue.push(r));
  running++;
  try {
    return await f();
  } finally {
    running--;
    queue.shift()?.();
  }
};
export function thumb(r: FileRef, size = 360): Promise<string> {
  const key = `${r.id}|${r.mtime}|${r.size}|${size}`;
  const hit = mem.get(key);
  if (hit) return hit;
  const p = slot(async () => {
    const c: Blob | undefined = r.path ? await idb('readonly', (s) => s.get(key)) : undefined;
    if (c) return URL.createObjectURL(c);
    const b = await makeThumb(r, size);
    if (r.path) void idb('readwrite', (s) => s.put(b, key));
    return URL.createObjectURL(b);
  });
  p.catch(() => mem.delete(key));
  mem.set(key, p);
  return p;
}
async function makeThumb(r: FileRef, size: number): Promise<Blob> {
  let src: CanvasImageSource, w: number, h: number;
  if (r.kind === 'video') ({ src, w, h } = await videoFrame(r));
  else if (r.kind === 'raw') {
    const b = await rawPreview(r).catch(() => null);
    if (b) {
      src = b;
      w = b.width;
      h = b.height;
    } else {
      const p = await loadRaw(r, true);
      const { Engine, defaults } = await import('./engine');
      const e = new Engine();
      e.setSource(p.source, p.width, p.height, { linear: p.linear });
      src = e.exportCanvas(defaults(), size);
      e.dispose();
      w = (src as OffscreenCanvas).width;
      h = (src as OffscreenCanvas).height;
    }
  } else {
    const p = await loadPicture(r, true);
    w = p.width;
    h = p.height;
    src = p.source instanceof ImageData ? await createImageBitmap(p.source) : (p.source as CanvasImageSource);
  }
  const s = Math.min(1, size / Math.max(w, h)),
    c = new OffscreenCanvas(Math.max(1, Math.round(w * s)), Math.max(1, Math.round(h * s))),
    x = c.getContext('2d')!;
  x.imageSmoothingQuality = 'high';
  x.drawImage(src, 0, 0, c.width, c.height);
  if (src instanceof ImageBitmap) src.close();
  return c.convertToBlob({ type: 'image/webp', quality: 0.82 });
}
async function videoFrame(r: FileRef): Promise<{ src: CanvasImageSource; w: number; h: number }> {
  const viaFfmpeg = async () => {
    const grab = (at: string[]) =>
      ffmpegBytes([...at, '-i', 'in:' + r.path, '-frames:v', '1', '-vf', 'scale=640:-2', '-c:v', 'png', '-f', 'image2pipe']);
    let x = await grab(['-ss', '1']).catch(() => new ArrayBuffer(0));
    if (!x.byteLength) x = await grab([]);
    const b = await decoder(x, 'image/png');
    return { src: b, w: b.width, h: b.height };
  };
  if (desktop && r.path) return viaFfmpeg(); // Reads every codec, and does not wait for a hidden video element.
  const v = document.createElement('video');
  v.muted = true;
  v.preload = 'auto';
  v.src = urlOf(r);
  try {
    await once(v, 'loadeddata', 6000);
    v.currentTime = Math.min(v.duration * 0.1 || 0, 5);
    await once(v, 'seeked', 5000);
    if (!v.videoWidth) throw 0;
    return { src: v, w: v.videoWidth, h: v.videoHeight };
  } catch {
    throw new Error('No preview');
  }
}
export const once = (t: EventTarget, ev: string, ms = 0) =>
  new Promise<void>((res, rej) => {
    const k = ms ? setTimeout(() => rej(new Error('Timed out')), ms) : 0;
    t.addEventListener(
      ev,
      () => {
        clearTimeout(k);
        res();
      },
      { once: true },
    );
    t.addEventListener(
      'error',
      () => {
        clearTimeout(k);
        rej(new Error('Could not play this file'));
      },
      { once: true },
    );
  });

export interface ImageExport {
  type: 'jpeg' | 'png' | 'webp' | 'avif' | 'tiff';
  quality: number;
}
export async function encodeCanvas(c: OffscreenCanvas, o: ImageExport): Promise<Blob> {
  if (o.type === 'tiff') {
    const U = (await import('utif2')).default as any;
    const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height);
    return new Blob([U.encodeImage(d.data, c.width, c.height)], { type: 'image/tiff' });
  }
  let src = c;
  if (o.type === 'jpeg') {
    src = new OffscreenCanvas(c.width, c.height);
    const x = src.getContext('2d')!;
    x.fillStyle = '#fff';
    x.fillRect(0, 0, c.width, c.height);
    x.drawImage(c, 0, 0);
  }
  const b = await src.convertToBlob({ type: 'image/' + o.type, quality: o.quality / 100 });
  if (b.type !== 'image/' + o.type) throw new Error(o.type.toUpperCase() + ' export is not available on this device.');
  return b;
}
export const extFor = (t: ImageExport['type']) => (t === 'jpeg' ? 'jpg' : t === 'tiff' ? 'tif' : t);
