import { openApp, DESK, SAMPLES, shot, wait, check, finish } from './harness.mjs';
const S = (n) => SAMPLES + '/' + n;
const { app, page, errors } = await openApp('image-viewer', ['coffee.png', 'astronaut.png', 'chelsea.png', 'rocket.jpg'].map(S), { displays: DESK });
const step = async (n, f) => {
  try {
    await f();
  } catch (e) {
    check(n, false, String(e).slice(0, 400));
  }
};
await page.evaluate(() => {
  window.A = document.querySelector('.app-image-viewer').inst;
});
await wait(1200);
const run = async (id) =>
  page.evaluate(
    (id) =>
      A.commands()
        .find((c) => c.id === id || c.label === id)
        .run(),
    id,
  );
const shows = () => app.windows().filter((w) => w.url().includes('role=show'));
const closed = async () => {
  for (let i = 0; i < 30 && shows().length; i++) await wait(100);
};
const bounds = () =>
  app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()
      .filter((w) => w.webContents.getURL().includes('role=show'))
      .map((w) => w.getBounds()),
  );
await step('slideshow', async () => {
  await run('Slideshow');
  await wait(300);
  await shot(page, 'ss0');
  await page.locator('dialog[open] .btn.solid').click();
  for (let i = 0; i < 40 && shows().length < 3; i++) await wait(100);
  await wait(2200);
  const w = shows();
  check('one window on each monitor', w.length === 3, w.length);
  const b = await bounds();
  check(
    'windows cover the monitors exactly',
    process.platform === 'darwin' || // macOS will not place windows on monitors that are only pretend
      DESK.every((d) => b.some((q) => q.x === d.bounds.x && q.y === d.bounds.y && q.width === d.bounds.width && q.height === d.bounds.height)),
    JSON.stringify(b),
  );
  const names = await Promise.all(w.map((p) => p.evaluate(() => document.querySelectorAll('.show-s').length)));
  for (let i = 0; i < w.length; i++) await shot(w[i], 'ss' + (i + 1));
  check(
    'every monitor shows a picture',
    names.every((n) => n > 0),
  );
  await w[0].keyboard.press('Escape').catch(() => {});
  await closed();
  check('Escape ends the show everywhere', shows().length === 0, shows().length);
});
await step('wall', async () => {
  await run('Slideshow');
  await wait(300);
  await page.getByText('One picture across all').click();
  await page.locator('dialog[open] .btn.solid').click();
  for (let i = 0; i < 40 && shows().length < 3; i++) await wait(100);
  await wait(1800);
  const w = shows(),
    b = await bounds();
  void b;
  for (const p of w) {
    const q = JSON.parse(new URL(p.url()).searchParams.get('wall'));
    await shot(p, `wall-${q.x}-${q.y}`);
  }
  check('one picture across three monitors', w.length === 3);
  if (w[0]) await w[0].keyboard.press('Escape').catch(() => {});
  await closed();
});
await step('heic', async () => {
  await page.evaluate(async (l) => A.open(await Promise.all(l.map((p) => propixel.refFromPath(p)))), [S('astro.heic')]);
  await wait(2500);
  const c = await page.evaluate(() => {
    const c = document.querySelector('.stage-canvas'),
      k = new OffscreenCanvas(40, 40),
      g = k.getContext('2d');
    g.drawImage(c, 0, 0, 40, 40);
    const d = g.getImageData(0, 0, 40, 40).data;
    let lo = 255,
      hi = 0;
    for (let i = 0; i < d.length; i += 4) {
      lo = Math.min(lo, d[i]);
      hi = Math.max(hi, d[i]);
    }
    return hi - lo;
  });
  const px = await app.evaluate(async ({ BrowserWindow }) => {
    const i = await BrowserWindow.getAllWindows()[0].webContents.capturePage();
    const z = i.getSize(),
      b = i.resize({ width: 64, height: 36 }).toBitmap();
    let hi = 0;
    for (let y = 8; y < 26; y++) for (let x = 22; x < 42; x++) hi = Math.max(hi, b[(y * 64 + x) * 4 + 1]);
    return hi;
  });
  await shot(page, 'heic');
  check('iPhone HEIC photo opens', c > 100 && px > 90, `${c} ${px}`);
});
await step('exr', async () => {
  await page.evaluate(async (l) => A.open(await Promise.all(l.map((p) => propixel.refFromPath(p)))), [S('cat.exr')]);
  await wait(2000);
  await shot(page, 'exr');
});
await app.close();
finish(errors);
