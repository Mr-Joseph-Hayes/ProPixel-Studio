// Puts the right ffmpeg and ffprobe for a target system into vendor/<system>-<arch>/, ready for packaging.
// Usage: node scripts/tools.mjs win32 x64
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';

const [platform = process.platform, arch = process.arch] = process.argv.slice(2);
const root = path.resolve(import.meta.dirname, '..');
const dir = path.join(root, 'vendor', `${platform}-${arch}`);
const exe = platform === 'win32' ? '.exe' : '';
const base = 'https://github.com/eugeneware/ffmpeg-static/releases/download/b6.1.1/';
const sums = JSON.parse(fs.readFileSync(path.join(root, 'scripts/tools.json'), 'utf8'));
fs.mkdirSync(dir, { recursive: true });

async function get(name) {
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(base + name);
      if (!r.ok) throw new Error(`${r.status} for ${name}`);
      return Buffer.from(await r.arrayBuffer());
    } catch (e) {
      if (i === 3) throw e;
      await new Promise((r) => setTimeout(r, 2000 * (i + 1)));
    }
  }
}
const out = path.join(dir, 'ffmpeg' + exe);
if (!fs.existsSync(out)) {
  const key = `${platform}-${arch}`,
    gz = await get(`ffmpeg-${key}.gz`),
    sum = crypto.createHash('sha256').update(gz).digest('hex');
  if (sums[key] !== sum) {
    console.error(`Checksum for ${key} is ${sum}, expected ${sums[key]}`);
    process.exit(1);
  }
  fs.writeFileSync(out, zlib.gunzipSync(gz), { mode: 0o755 });
  fs.writeFileSync(path.join(dir, 'ffmpeg-licence.txt'), await get(`${key}.LICENSE`));
}
const probe = path.join(root, 'node_modules/ffprobe-static/bin', platform, arch, 'ffprobe' + exe);
fs.copyFileSync(probe, path.join(dir, 'ffprobe' + exe));
fs.chmodSync(path.join(dir, 'ffprobe' + exe), 0o755);
console.log('Ready:', dir);
