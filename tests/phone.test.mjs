// The phone build in a phone-size browser with touch, without the desktop parts.
import { chromium, webkit } from 'playwright';
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ffprobe from 'ffprobe-static';
import { ROOT, SAMPLES, shot, wait, check, finish } from './harness.mjs';
const srv = spawn(process.execPath, [path.join(ROOT, 'node_modules/vite/bin/vite.js'), 'preview', '--port', '5207', '--strictPort'], {
  cwd: ROOT,
  stdio: 'ignore',
});
process.on('exit', () => srv.kill());
for (let i = 0; i < 60 && !(await fetch('http://localhost:5207/').catch(() => null)); i++) await wait(200);
const safari = process.env.PP_ENGINE === 'webkit'; // The engine iPhones use
const b = safari
  ? await webkit.launch()
  : await chromium.launch({
      executablePath: process.env.PP_CHROMIUM || undefined,
      args: [
        '--use-gl=angle',
        '--use-angle=swiftshader',
        '--enable-unsafe-swiftshader',
        '--use-fake-device-for-media-stream',
        '--use-fake-ui-for-media-stream',
        '--autoplay-policy=no-user-gesture-required',
      ],
    });
const errors = [];
const step = async (n, f) => {
  try {
    await f();
  } catch (e) {
    check(n, false, String(e).slice(0, 400));
  }
};
const files = {
  'image-viewer': 'chelsea.png',
  photo: 'coffee.png',
  'video-viewer': 'clip_b.mp4',
  film: 'clip_b.mp4',
  sound: 'tone.wav',
  illustrator: null,
  webcam: null,
};
const only = process.argv[2]?.split(',') ?? Object.keys(files);
async function phone(o = {}) {
  const c = await b.newContext({
    viewport: { width: 412, height: 915 },
    deviceScaleFactor: 2,
    hasTouch: true,
    isMobile: true,
    acceptDownloads: true,
    ...(safari ? {} : { permissions: ['camera', 'microphone'] }),
    ...o,
  });
  const p = await c.newPage();
  p.setDefaultTimeout(6000);
  if (safari) p.on('console', (m) => m.type() === 'error' && console.log('       console:', m.text().slice(0, 300)));
  // Safari can report a rejected promise with no text at all, so say what it was.
  await p.addInitScript(() =>
    addEventListener('unhandledrejection', (e) => console.error('rejected:', String(e.reason), e.reason?.name, e.reason?.message, e.reason?.stack)),
  );
  p.on('pageerror', (e) => errors.push(`${p.url().split('=').pop()}: ${e.name} ${e.message} ${e.stack}`.slice(0, 600)));
  return p;
}
const p = await phone();
await p.goto('http://localhost:5207/');
await wait(1500);
await shot(p, 'ph-home');
check('home shows every tool', (await p.locator('.phone').count()) === 1);
await Promise.all(
  only.map((id) =>
    step(id, async () => {
      const p = await phone();
      await p.goto(`http://localhost:5207/?role=workspace&apps=${id}`);
      await p.waitForFunction((i) => document.querySelector('.app-' + i)?.inst, id, { timeout: 15000 });
      const n = files[id];
      if (n && fs.existsSync(SAMPLES + '/' + n)) {
        const buf = fs.readFileSync(SAMPLES + '/' + n).toString('base64');
        await p.evaluate(
          async ([i, n, d]) => {
            const f = new File([Uint8Array.from(atob(d), (c) => c.charCodeAt(0))], n, {
              type: n.endsWith('mp4') ? 'video/mp4' : n.endsWith('wav') ? 'audio/wav' : 'image/png',
            });
            document.querySelector('.app-' + i).inst.open([propixel.refFromBlob(f, n)]);
          },
          [id, n, buf],
        );
      }
      await wait(3500);
      await shot(p, 'ph-' + id);
      const r = await p.evaluate(() => ({
        over: document.documentElement.scrollWidth - innerWidth,
        small: [...document.querySelectorAll('button,select,input')]
          .filter((e) => {
            const q = e.getBoundingClientRect();
            return (
              q.width &&
              q.height &&
              q.right > innerWidth + 2 &&
              !e.closest('[class*=scroll],.appbar,.tools,.sheet') &&
              getComputedStyle(e).visibility !== 'hidden'
            );
          })
          .slice(0, 6)
          .map((e) => (e.getAttribute('aria-label') || e.textContent || e.className).slice(0, 30)),
      }));
      check(`${id} fits a phone`, r.over <= 0, JSON.stringify(r));
      if (r.small.length) console.log('       past the edge:', id, r.small.join(' | '));
      if (id === 'film' || id === 'sound') {
        await p.reload();
        await p.getByText('Open it', { exact: true }).click({ timeout: 15000 });
        await wait(1500);
        const back = await p.evaluate((i) => {
          const d = document.querySelector('.app-' + i).inst.doc;
          return d.tracks.flatMap((t) => t.clips ?? []).length;
        }, id);
        check(`${id} comes back after a restart`, back > 0, back);
        await shot(p, 'ph-back-' + id);
      }
      if (id === 'film') {
        await p.locator('.fm').evaluate(() =>
          document
            .querySelector('.app-film')
            .inst.commands()
            .find((c) => /^Export/.test(c.label))
            .run(),
        );
        await wait(600);
        await shot(p, 'ph-film-export');
        const dl = p.waitForEvent('download', { timeout: 75000 });
        dl.catch(() => {});
        const sel = p.locator('dialog[open] select');
        await sel.nth(0).selectOption({ index: 1 });
        await sel.nth(1).selectOption('24');
        await p.locator('dialog[open] .btn.solid').last().click();
        const d = await dl,
          out = os.tmpdir() + '/phone-export.' + d.suggestedFilename().split('.').pop();
        await d.saveAs(out);
        const i = JSON.parse(execFileSync(ffprobe.path, ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', out]));
        check(
          'a film exports on a phone',
          i.streams.some((x) => x.codec_type === 'video') && i.streams.some((x) => x.codec_type === 'audio') && Math.abs(i.format.duration - 8) < 0.3,
          JSON.stringify(i.streams.map((x) => [x.codec_name, x.duration])),
        );
      }
    }),
  ),
);
await b.close();
srv.kill();
finish(errors);
