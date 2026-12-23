// The parts of the phone apps that need the phone itself: saving, sharing, and files opened from other apps.
import { App } from '@capacitor/app';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { type FileRef, refFromBlob } from './platform';
import { ext, kindOf } from './formats';

interface Gallery {
  begin(o: { name: string; mime: string }): Promise<{ id: string; folder: string }>;
  write(o: { id: string; data: string }): Promise<void>;
  end(o: { id: string; keep: boolean }): Promise<void>;
  describe(o: { url: string }): Promise<{ name?: string; mime?: string }>;
}
const gallery = registerPlugin<Gallery>('Gallery');
const android = Capacitor.getPlatform() === 'android';

/** Sends a file across in parts, so a long video never has to fit in memory twice. */
async function* parts(b: Blob) {
  const size = 3 * 512 * 1024; // A multiple of three keeps the base64 parts joinable
  for (let at = 0; at < b.size || at === 0; at += size) {
    const url = await new Promise<string>((ok, no) => {
      const r = new FileReader();
      r.onload = () => ok(r.result as string);
      r.onerror = () => no(r.error);
      r.readAsDataURL(b.slice(at, at + size));
    });
    yield url.slice(url.indexOf(',') + 1);
  }
}

const TYPES: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  avif: 'image/avif',
  tif: 'image/tiff',
  tiff: 'image/tiff',
  svg: 'image/svg+xml',
  psd: 'image/vnd.adobe.photoshop',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  wav: 'audio/x-wav',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  pdf: 'application/pdf',
};

/** Android: straight to the gallery. iPhone: to Files, then the share sheet, which offers Photos. */
export async function saveOnPhone(name: string, data: Blob): Promise<{ where: string }> {
  if (android) {
    const { id, folder } = await gallery.begin({ name, mime: TYPES[ext(name)] ?? (data.type || 'application/octet-stream') });
    try {
      for await (const p of parts(data)) await gallery.write({ id, data: p });
      await gallery.end({ id, keep: true });
    } catch (e) {
      await gallery.end({ id, keep: false }).catch(() => {});
      throw e;
    }
    return { where: folder };
  }
  let first = true;
  for await (const p of parts(data)) {
    if (first) await Filesystem.writeFile({ path: name, data: p, directory: Directory.Documents });
    else await Filesystem.appendFile({ path: name, data: p, directory: Directory.Documents });
    first = false;
  }
  const { uri } = await Filesystem.getUri({ path: name, directory: Directory.Documents });
  await Share.share({ title: name, files: [uri] }).catch(() => {}); // Closing the sheet is fine: the file is already saved
  return { where: 'Files, On My iPhone, ProPixel Studio' };
}

/** Calls back when another app hands over a file, including the one that started ProPixel. */
export async function onOpened(fn: (r: FileRef) => void) {
  const take = async (url: string) => {
    if (!/^(content|file):/.test(url)) return;
    const d = android ? await gallery.describe({ url }).catch(() => ({}) as { name?: string }) : {};
    const name = d.name ?? decodeURIComponent(url.split('/').pop() ?? 'file');
    const b = await (await fetch(Capacitor.convertFileSrc(url))).blob();
    const kind =
      kindOf(name) === 'other' ? '.' + (b.type.split('/')[1] ?? '').replace('jpeg', 'jpg').replace('quicktime', 'mov').replace(/\+.*/, '') : '';
    fn(refFromBlob(b, name + kind));
  };
  await App.addListener('appUrlOpen', (e) => void take(e.url).catch(console.error));
  const start = await App.getLaunchUrl();
  if (start?.url) await take(start.url);
}

/** Android's back button: close what is on top, then go home, then leave. */
export function onBack(fn: () => boolean) {
  void App.addListener('backButton', () => {
    if (!fn()) void App.exitApp();
  });
}
