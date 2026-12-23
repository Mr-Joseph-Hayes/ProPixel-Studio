// Starts the one-file Windows version the way a person does: node tests/portable.mjs path/to/Portable.exe
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { SAMPLES, check, finish, wait } from './harness.mjs';
const exe = path.resolve(process.argv[2]),
  home = path.join(process.env.LOCALAPPDATA, 'ProPixel Studio Portable'),
  port = 9377;
const pages = () =>
  fetch(`http://127.0.0.1:${port}/json`)
    .then((r) => r.json())
    .then((l) => l.filter((p) => p.type === 'page'))
    .catch(() => []);
const open = (...a) => spawn(exe, [`--remote-debugging-port=${port}`, ...a], { detached: true, stdio: 'ignore' }).unref();
const until = async (f, ms) => {
  const t = Date.now();
  while (Date.now() - t < ms) {
    if (await f()) return Date.now() - t;
    await wait(100);
  }
  return Infinity;
};
const quit = async () => {
  try {
    execFileSync('taskkill', ['/f', '/t', '/im', 'ProPixel Studio.exe'], { stdio: 'ignore' });
  } catch {
    /* already closed */
  }
  await until(async () => !(await pages()).length, 10000);
  await wait(1000);
};
const up = async () => (await pages()).length > 0;
fs.mkdirSync(path.join(home, '0.9.0'), { recursive: true });
open();
const first = await until(up, 180000);
check('the first start works', first < 180000, first);
await quit();
open(path.join(SAMPLES, 'coffee.png'));
const second = await until(up, 60000);
check('the next start does not unpack again', second < Math.min(15000, first), `${first} ${second}`);
const n = (await pages()).length;
open(path.join(SAMPLES, 'chelsea.png'));
await wait(6000);
const now = await pages();
check(
  'opening another file while it runs leaves the running copy whole',
  now.length >= n && now.some((p) => /chelsea/.test(p.title)),
  now.map((p) => p.title).join('|'),
);
const v = fs.readdirSync(home);
check('only this version is kept', v.length === 1 && fs.existsSync(path.join(home, v[0], 'resources/bin/ffmpeg.exe')), v.join());
console.log(`first start ${first} ms, next start ${second} ms`);
await quit();
finish();
