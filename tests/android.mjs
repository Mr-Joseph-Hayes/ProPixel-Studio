// Drives the Android app on a connected phone or emulator: node tests/android.mjs path/to/app-debug.apk
import { _android } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { SAMPLES, SHOTS, check, finish, wait } from './harness.mjs';
const pkg = 'studio.propixel.app',
  errors = [];
const [phone] = await _android.devices();
if (!phone) throw new Error('No phone is connected.');
const sh = async (c) => (await phone.shell(c)).toString().trim();
fs.mkdirSync(SHOTS, { recursive: true });
const snap = async (n) => {
  await phone.screenshot({ path: path.join(SHOTS, `android-${n}.png`) });
};
const step = async (n, f) => {
  try {
    await f();
  } catch (e) {
    check(n, false, String(e).slice(0, 500));
  }
};
console.log(
  phone.model(),
  'Android',
  await sh('getprop ro.build.version.release'),
  (await sh('dumpsys package com.google.android.webview | grep versionName')).split('\n')[0],
);
await sh('settings put global hide_error_dialogs 1'); // The emulator is slow enough for its own home screen to complain
await phone.installApk(process.argv[2]);
for (const p of ['CAMERA', 'RECORD_AUDIO']) await sh(`pm grant ${pkg} android.permission.${p}`);
const app = async () => {
  const v = await phone.webView({ pkg }, { timeout: 60000 });
  const p = await v.page();
  p.setDefaultTimeout(20000);
  p.on('pageerror', (e) => errors.push(String(e.stack ?? e).slice(0, 500)));
  return p;
};
await step('start', async () => {
  await sh(`am start -n ${pkg}/.MainActivity`);
  const p = await app();
  await p.waitForSelector('.tool', { timeout: 60000 });
  await wait(2500);
  check('home shows eight tools', (await p.locator('.tool').count()) === 8);
  await snap('home');
});
await step('every app opens', async () => {
  const p = await app();
  for (const n of ['Image Viewer', 'Video Viewer', 'Image Editor', 'Video Editor', 'Illustrator', 'Sound Studio', 'Webcam Studio']) {
    await p.evaluate((n) => [...document.querySelectorAll('.tool')].find((b) => b.textContent.includes(n)).click(), n);
    await wait(2500);
    await p.waitForFunction(() => document.querySelector('.app:not([hidden])')?.inst, null, { timeout: 30000 }).catch(() => {});
    const ok = await p.evaluate(() => !!document.querySelector('.app:not([hidden])')?.inst);
    check(n + ' opens', ok);
    await snap(n.toLowerCase().replace(' ', '-'));
    await sh('input keyevent KEYCODE_BACK');
    await p.waitForSelector('.tool');
    await wait(500);
  }
  check('back button returns home', (await p.locator('.tool').count()) === 8);
});
await step('open with', async () => {
  await phone.push(fs.readFileSync(path.join(SAMPLES, 'chelsea.png')), '/sdcard/Pictures/chelsea.png');
  await sh('content call --uri content://media --method scan_file --arg /sdcard/Pictures/chelsea.png');
  await wait(1500);
  const id = /_id=(\d+)/.exec(
    await sh(`content query --uri content://media/external/images/media --projection _id --where "_display_name='chelsea.png'"`),
  )?.[1];
  await sh(
    `am start -a android.intent.action.VIEW -t image/png -d content://media/external/images/media/${id} --grant-read-uri-permission -n ${pkg}/.MainActivity`,
  );
  await wait(4000);
  const p = await app();
  const t = await p.title();
  // Looks at the screen itself: the title alone would not show a black picture.
  let seen = 0;
  for (let i = 0; i < 12 && !seen; i++) {
    await wait(2500);
    const png = (await phone.screenshot()).toString('base64');
    seen = await p.evaluate(async (d) => {
      const b = await createImageBitmap(await (await fetch('data:image/png;base64,' + d)).blob()),
        c = new OffscreenCanvas(b.width, b.height).getContext('2d');
      c.drawImage(b, 0, 0);
      const x = c.getImageData(b.width / 2 - 40, b.height * 0.55 - 40, 80, 80).data;
      return x.reduce((a, v, k) => a + (k % 4 < 3 ? v : 0), 0) / 19200 > 25 ? 1 : 0;
    }, png);
  }
  await snap('open-with');
  check('a picture opened from another app shows in Image Viewer', /chelsea/.test(t) && seen > 0, `${id} ${t} ${seen}`);
});
await step('save', async () => {
  const p = await app();
  await p.evaluate(async () => {
    const c = new OffscreenCanvas(1200, 900),
      x = c.getContext('2d');
    x.fillStyle = '#51edf3';
    x.fillRect(0, 0, 1200, 900);
    await propixel.saveAs('Gallery test.png', await c.convertToBlob({ type: 'image/png' }));
  });
  await wait(800);
  const l = await sh('ls -l /sdcard/Pictures/ProPixel');
  check('a saved picture lands in the gallery', /Gallery\\? test\.png/.test(l), l);
});
await phone.close();
finish(errors);
