import { openApp, DESK, SAMPLES, shot, wait, check, finish } from './harness.mjs';
import { execFileSync } from 'node:child_process';
import ffprobe from 'ffprobe-static';
import fs from 'node:fs';
import path from 'node:path';
const { app, page, errors, data } = await openApp('webcam', [], { displays: DESK });
await page.evaluate(() => {
  window.A = document.querySelector('.app-webcam').inst;
});
const step = async (n, f) => {
  try {
    await f();
  } catch (e) {
    check(n, false, String(e).slice(0, 400));
  }
};
const probe = (f) => JSON.parse(execFileSync(ffprobe.path, ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', f]));
const mean = () =>
  page.evaluate(() => {
    A.paint();
    const c = new OffscreenCanvas(32, 18),
      g = c.getContext('2d');
    g.drawImage(A.canvas, 0, 0, 32, 18);
    const d = g.getImageData(0, 0, 32, 18).data;
    let r = 0,
      b = 0,
      v = 0;
    for (let i = 0; i < d.length; i += 4) {
      r += d[i];
      v += d[i + 1];
      b += d[i + 2];
    }
    return [r, v, b].map((q) => Math.round(q / 576));
  });
await shot(page, 'wc0');
check('camera is off until asked for', await page.evaluate(() => !A.cam.stream && !document.querySelector('.wc-hello').hidden));
await page.evaluate(() => {
  A.o.size = '1280x720';
  A.o.count = 0;
});
await step('camera', async () => {
  await page.getByRole('button', { name: 'Turn on camera' }).click();
  await page.waitForFunction(() => A.cam.on);
  await wait(700);
  check('camera and microphone start', await page.evaluate(() => A.cam.on && !!A.mic));
});
await page.locator('.propick').getByText('Pro', { exact: true }).click();
await wait(300);
await shot(page, 'wc1');
await step('record', async () => {
  await page.evaluate(() => {
    A.o.title = 'Alex Morgan';
    A.o.sub = 'Photographer';
    A.o.showTitle = true;
  });
  await page.locator('.wc-rec').click();
  await wait(2200);
  await page.evaluate(() => A.pause());
  await wait(700);
  await page.evaluate(() => A.pause());
  await wait(1300);
  await shot(page, 'wc2');
  const f = await page.evaluate(async () => (await A.stopRec())?.path);
  const p = probe(f),
    v = p.streams.find((s) => s.codec_type === 'video'),
    a = p.streams.find((s) => s.codec_type === 'audio');
  check(
    'recording is an MP4 with picture and sound',
    v.codec_name === 'h264' && v.width === 1280 && a?.codec_name === 'aac' && p.format.duration > 2.5 && p.format.duration < 5,
    `${v.codec_name} ${v.width} ${a?.codec_name} ${p.format.duration}`,
  );
  check('only the finished file is left', fs.readdirSync(path.dirname(f)).filter((n) => n.endsWith('.mkv')).length === 0);
});
await step('photo', async () => {
  const f = await page.evaluate(async () => (await A.photo())?.path);
  check('photo is saved', fs.statSync(f).size > 5000 && f.endsWith('.png'));
});
await step('screen', async () => {
  const n = await page.evaluate(() => window.desktop.call('screens').then((l) => l.length));
  await page.getByRole('radio', { name: 'Screen and camera' }).click();
  await page
    .locator('.wc-screens .choice')
    .first()
    .click({ timeout: 25000 })
    .catch(async (e) => {
      await shot(page, 'wc3');
      throw new Error(`${n} screens, page says: ${await page.evaluate(() => document.querySelector('.toasts, .toast')?.textContent)} ${e}`);
    });
  await page.waitForFunction(() => A.screen.on, null, { timeout: 8000 });
  await wait(600);
  await shot(page, 'wc3');
  const r = await page.evaluate(() => [A.o.scene, A.screen.w, A.screen.on]);
  check('screen with the camera in the corner', n > 0 && r[0] === 'pip' && r[1] > 0, JSON.stringify([n, r]));
});
await step('two', async () => {
  await page.getByRole('radio', { name: 'Side by side' }).click();
  await wait(400);
  await page.evaluate(async (p) => {
    A.open([await propixel.refFromPath(p)]);
  }, SAMPLES + '/coffee.png');
  await wait(900);
  await page.getByRole('radio', { name: 'Camera', exact: true }).click();
  await page.evaluate(() => {
    A.o.key = { on: true, color: '#00ff00', tol: 40, soft: 20, spill: 70 };
  });
  await wait(500);
  await shot(page, 'wc4');
  const keyed = await page
    .waitForFunction(
      () => {
        A.paint();
        const d = A.canvas.getContext('2d').getImageData(40, 650, 1, 1).data;
        return d[0] > d[1];
      },
      null,
      { timeout: 15000 },
    )
    .catch(() => null);
  check(
    'green screen puts a picture behind',
    !!keyed,
    await page.evaluate(() => JSON.stringify([...A.canvas.getContext('2d').getImageData(40, 650, 1, 1).data, A.cam.on, A.o.scene])),
  );
});
await step('white balance', async () => {
  // A plain grey picture stands in for the camera, so the colour can be measured.
  await page.evaluate(async () => {
    const c = document.createElement('canvas');
    c.width = 640;
    c.height = 360;
    const g = c.getContext('2d');
    window.G = setInterval(() => {
      g.fillStyle = '#808080';
      g.fillRect(0, 0, 640, 360);
    }, 50);
    A.o.key.on = false;
    A.o.showTitle = false;
    await A.cam.use(c.captureStream(30), () => {});
  });
  await wait(600);
  const a = await mean();
  await page.evaluate(() => {
    A.dev = { ...A.dev, temp: 70 };
  });
  await wait(500);
  const b = await mean();
  await page.evaluate(() => {
    A.dev = { ...A.dev, temp: 0 };
    clearInterval(G);
  });
  check('white balance warms the live picture', Math.abs(a[0] - a[2]) < 4 && b[0] - b[2] > 15, JSON.stringify([a, b]));
});
await step('off', async () => {
  await page.getByRole('button', { name: 'Turn everything off' }).click();
  check('everything turns off', await page.evaluate(() => !A.cam.stream && !A.mic && !A.screen.stream));
});
void data;
await app.close();
finish(errors);
