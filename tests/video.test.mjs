import { openApp, DESK, SAMPLES, shot, wait, check, finish } from './harness.mjs';
import { execFileSync } from 'node:child_process';
import ffprobe from 'ffprobe-static';
import path from 'node:path';
const S = (n) => SAMPLES + '/' + n;
const { app, page, errors, data } = await openApp('video-viewer', [S('clip_b.mp4')], { displays: DESK });
const probe = (f) => JSON.parse(execFileSync(ffprobe.path, ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', f]));
const step = async (n, f) => {
  try {
    await f();
  } catch (e) {
    check(n, false, String(e).slice(0, 400));
  }
};
await page.evaluate(() => {
  const r = document.querySelector('.app-video-viewer');
  window.A = r.inst;
  window.D = r.deck;
});
await wait(1200);
await app.evaluate(({ dialog }, d) => {
  dialog.showSaveDialog = async (...a) => {
    const o = a[a.length - 1];
    return { canceled: false, filePath: d + '/' + o.defaultPath.split(/[\\/]/).pop() };
  };
}, data);
await step('subtitles', async () => {
  await page.evaluate(async (p) => {
    A.open([await propixel.refFromPath(p)]);
    D.pause();
    D.seek(1.5);
  }, S('subs.srt'));
  await wait(900);
  check('subtitles show at the right time', await page.getByText('Hello there').isVisible());
  await page.evaluate(() => D.seek(3));
  await wait(700);
  check('and change with the video', await page.getByText('Second line').isVisible());
  await shot(page, 'vs1');
});
await step('equaliser', async () => {
  await page.evaluate(() => {
    A.commands()
      .find((c) => c.id === 'eq')
      .run();
    D.play?.();
  });
  await wait(700);
  await shot(page, 'vs2');
  const s = page.locator('.sl .sl-num').first();
  await s.fill('6');
  await s.press('Enter');
  check('equaliser opens and takes a value', /6/.test(await s.inputValue()));
});
await step('cut', async () => {
  await page.evaluate(async () => {
    D.pause();
    D.seek(2);
    await new Promise((r) => setTimeout(r, 500));
    A.commands()
      .find((c) => c.id === 'ab')
      .run();
    D.seek(4);
    await new Promise((r) => setTimeout(r, 500));
    A.commands()
      .find((c) => c.id === 'ab')
      .run();
    D.pause();
    A.commands()
      .find((c) => c.id === 'conv')
      .run();
  });
  await wait(500);
  await shot(page, 'vs3');
  await page.getByText('H.264 small').click();
  await page.getByText(/^Saved clip_b clip/).waitFor({ timeout: 25000 });
  const p = probe(path.join(data, 'clip_b clip.mp4'));
  check('a marked part is saved', Math.abs(p.format.duration - 2) < 0.15, p.format.duration);
});
await step('frame', async () => {
  await page.evaluate(() =>
    A.commands()
      .find((c) => c.id === 'snap')
      .run(),
  );
  await page.getByText(/\.png\. It is also on the Shelf/).waitFor({ timeout: 6000 });
  check('a frame is saved as a picture', true);
});
// The Shelf is shared by every window
await step('shelf', async () => {
  const w2 = app.waitForEvent('window');
  await page
    .evaluate(() =>
      window.desktop
        .call('launch-layout', {
          raw: JSON.stringify({
            id: 'x',
            name: 'x',
            screens: [
              { display: 1, split: 'one', apps: ['video-viewer'] },
              { display: 2, split: 'one', apps: ['image-viewer'] },
            ],
          }),
          screens: [
            { display: 1, apps: ['video-viewer'] },
            { display: 2, apps: ['image-viewer'] },
          ],
        })
        .catch(() => {}),
    )
    .catch(() => {});
  await w2;
  await wait(3000);
  const ws = app.windows();
  const a = ws.find((w) => /display=1/.test(w.url())),
    b = ws.find((w) => /display=2/.test(w.url()));
  await a.keyboard.press('Control+b');
  await b.keyboard.press('Control+b');
  await wait(600);
  const n = await Promise.all([a, b].map((w) => w.locator('.shelf-grid > *').count()));
  check('both windows show the same Shelf', n[0] >= 2 && n[0] === n[1], JSON.stringify(n));
  await shot(b, 'shelf');
  await a.evaluate(async (p) => {
    await window.desktop.call('open-in-app', 'image-viewer', [p]);
  }, S('coffee.png'));
  await wait(1500);
  check('a file sent to an app opens on its monitor', (await b.title()).includes('coffee'), await b.title());
});
await app.close();
finish(errors);
