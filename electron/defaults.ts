// Registers ProPixel Studio as a program that can open pictures, video and sound.
// The person still picks it in their system settings. Nothing outside their own account is changed.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { AUDIO, IMAGE, PROJECT, RAW, VECTOR, VIDEO } from '../src/core/formats';

const run = promisify(execFile);
const NAME = 'ProPixel Studio';
const TYPES: [string, string, Set<string>][] = [
  ['Image', 'Picture', new Set([...IMAGE, ...VECTOR])],
  ['Raw', 'RAW photo', RAW],
  ['Video', 'Video', VIDEO],
  ['Sound', 'Sound', AUDIO],
  ['Project', 'ProPixel project', PROJECT],
];
const ROOT_KEY = 'HKEY_CURRENT_USER\\Software';

/** The text of a .reg file. A leading minus on a key removes it. */
export function registryFile(exe: string, remove = false): string {
  const q = (s: string) => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  const lines = ['Windows Registry Editor Version 5.00', ''];
  const key = (k: string, values: Record<string, string> = {}) => {
    lines.push(`[${ROOT_KEY}\\${k}]`);
    for (const [n, v] of Object.entries(values)) lines.push(`${n ? q(n) : '@'}=${q(v)}`);
    lines.push('');
  };
  const drop = (k: string) => lines.push(`[-${ROOT_KEY}\\${k}]`, '');
  if (remove) {
    for (const [id] of TYPES) drop(`Classes\\ProPixelStudio.${id}`);
    for (const [id, , set] of TYPES)
      for (const e of set) lines.push(`[${ROOT_KEY}\\Classes\\.${e}\\OpenWithProgids]`, `"ProPixelStudio.${id}"=-`, '');
    drop('ProPixelStudio');
    lines.push(`[${ROOT_KEY}\\RegisteredApplications]`, `${q(NAME)}=-`, '');
    return lines.join('\r\n');
  }
  for (const [id, label] of TYPES) {
    key(`Classes\\ProPixelStudio.${id}`, { '': label, FriendlyTypeName: label });
    key(`Classes\\ProPixelStudio.${id}\\DefaultIcon`, { '': `${exe},0` });
    key(`Classes\\ProPixelStudio.${id}\\shell\\open`, { FriendlyAppName: NAME });
    key(`Classes\\ProPixelStudio.${id}\\shell\\open\\command`, { '': `"${exe}" "%1"` });
  }
  key('ProPixelStudio\\Capabilities', {
    ApplicationName: NAME,
    ApplicationDescription: 'Pictures, video, sound and illustration in one studio.',
    ApplicationIcon: `${exe},0`,
  });
  const assoc: Record<string, string> = {};
  for (const [id, , set] of TYPES)
    for (const e of set) {
      assoc['.' + e] = `ProPixelStudio.${id}`;
      key(`Classes\\.${e}\\OpenWithProgids`, { [`ProPixelStudio.${id}`]: '' });
    }
  key('ProPixelStudio\\Capabilities\\FileAssociations', assoc);
  key('RegisteredApplications', { [NAME]: 'Software\\ProPixelStudio\\Capabilities' });
  return lines.join('\r\n');
}

const MIME =
  'image/jpeg image/png image/gif image/webp image/bmp image/tiff image/avif image/heic image/heif image/svg+xml image/vnd.adobe.photoshop image/x-exr image/x-adobe-dng image/x-canon-cr2 image/x-canon-cr3 image/x-nikon-nef image/x-sony-arw image/x-fuji-raf image/x-olympus-orf image/x-panasonic-rw2 video/mp4 video/quicktime video/x-matroska video/webm video/x-msvideo video/mpeg video/mp2t video/x-ms-wmv audio/mpeg audio/flac audio/x-wav audio/mp4 audio/ogg audio/aac'.split(
    ' ',
  );

/** Returns what the person has to do next: pick it in the system settings, or nothing. */
export async function register(exe: string, icon: string): Promise<'settings' | 'done' | 'manual'> {
  if (process.platform === 'win32') {
    await importReg(registryFile(exe));
    return 'settings';
  }
  if (process.platform === 'linux') {
    const dir = path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local/share'), 'applications');
    await fsp.mkdir(dir, { recursive: true });
    await fsp.writeFile(
      path.join(dir, 'propixel-studio.desktop'),
      [
        '[Desktop Entry]',
        'Type=Application',
        `Name=${NAME}`,
        `Exec="${exe}" %F`,
        `Icon=${icon}`,
        'Categories=Graphics;AudioVideo;',
        `MimeType=${MIME.join(';')};`,
        '',
      ].join('\n'),
    );
    await run('xdg-mime', ['default', 'propixel-studio.desktop', ...MIME]);
    return 'done';
  }
  return 'manual';
}

export async function unregister(): Promise<void> {
  if (process.platform === 'win32') await importReg(registryFile('', true));
  if (process.platform === 'linux')
    await fsp.rm(path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local/share'), 'applications/propixel-studio.desktop'), {
      force: true,
    });
}

async function importReg(text: string) {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'propixel-'));
  const f = path.join(dir, 'types.reg');
  try {
    await fsp.writeFile(f, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]));
    await run('reg', ['import', f], { windowsHide: true });
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
}
