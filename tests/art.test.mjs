import { openApp, DESK, SAMPLES, SHOTS, shot, wait, check, finish } from './harness.mjs';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
const { app, page, errors } = await openApp('illustrator', [], { displays: DESK });
await page.evaluate(() => {
  window.A = document.querySelector('.app-illustrator').inst;
});
const step = async (n, f) => {
  try {
    await f();
  } catch (e) {
    check(n, false, String(e).slice(0, 400));
  }
};
const at = async (x, y) =>
  page.evaluate(
    ([x, y]) => {
      const r = document.querySelector('.il-stage').getBoundingClientRect(),
        p = A.scope.view.projectToView(new A.scope.Point(x, y));
      return [p.x + r.x, p.y + r.y];
    },
    [x, y],
  );
const drag = async (a, b, mid) => {
  await page.mouse.move(...(await at(...a)));
  await page.mouse.down();
  if (mid) for (const m of mid) await page.mouse.move(...(await at(...m)), { steps: 3 });
  await page.mouse.move(...(await at(...b)), { steps: 6 });
  await page.mouse.up();
};
const key = (k) => page.keyboard.press(k),
  sel = (f) => page.evaluate(f);
await shot(page, 'il0');
await step('shapes', async () => {
  await key('r');
  await drag([100, 100], [400, 300]);
  const b = await sel(() => {
    const q = A.sel[0].bounds;
    return [q.x, q.y, q.width, q.height].map(Math.round);
  });
  check('rectangle where it was drawn', JSON.stringify(b) === '[100,100,300,200]', JSON.stringify(b));
  await key('o');
  await drag([300, 200], [500, 400]);
  await key('v');
  await sel(() => A.select(A.all()));
  await sel(() => A.bool('unite'));
  const a = await sel(() => [A.sel.length, Math.round(A.sel[0].area), A.all().length]);
  check('two shapes joined into one', a[0] === 1 && a[2] === 1 && a[1] > 80000 && a[1] < 60000 + 31416, JSON.stringify(a));
  await key('Control+z');
  check('undo brings both back', (await sel(() => A.all().length)) === 2);
  await sel(() => {
    A.select(A.all());
    A.bool('subtract');
  });
  check('cutting out leaves less', (await sel(() => A.sel[0].area)) < 60000);
});
await step('pen', async () => {
  await key('p');
  await page.mouse.click(...(await at(600, 600)));
  await drag([800, 500], [860, 560]);
  await page.mouse.click(...(await at(900, 800)));
  await page.mouse.click(...(await at(600, 600)));
  const s = await sel(() => [A.sel[0].segments.length, A.sel[0].closed, A.sel[0].segments[1].handleOut.length > 20]);
  check('pen makes a closed curve', JSON.stringify(s) === '[3,true,true]', JSON.stringify(s));
});
await step('nodes', async () => {
  await key('a');
  const b = await sel(() => A.sel[0].segments[0].point.x);
  await drag([600, 600], [560, 640]);
  const c = await sel(() => A.sel[0].segments[0].point.x);
  check('a point can be dragged', Math.abs(c - 560) < 3, `${b} ${c}`);
  await shot(page, 'il1');
});
await step('brush', async () => {
  await key('b');
  await drag(
    [100, 850],
    [500, 850],
    [
      [180, 760],
      [300, 900],
      [400, 780],
    ],
  );
  check('brush makes a filled stroke', await sel(() => A.sel[0].closed && !!A.sel[0].fillColor && Math.abs(A.sel[0].area) > 200));
});
await step('text', async () => {
  await key('t');
  await page.mouse.click(...(await at(520, 200)));
  await wait(100);
  await page.keyboard.type('ProPixel');
  await key('Escape');
  await wait(200);
  check('text is typed', (await sel(() => A.sel[0].content)) === 'ProPixel');
  const w = await sel(() => A.sel[0].bounds.width);
  await sel(() => A.outlineText());
  await wait(200);
  const o = await sel(() => [A.sel[0].className, A.sel[0].bounds.width]);
  check('text turns into shapes of the same size', o[0] === 'CompoundPath' && Math.abs(o[1] - w) / w < 0.08, `${w} ${o}`);
});
await step('gradient', async () => {
  await sel(() => {
    A.select([A.all()[0]]);
  });
  await page.getByRole('radio', { name: 'Gradient' }).first().click();
  check('gradient fill', (await sel(() => A.sel[0].fillColor.type)) === 'gradient');
  await page.locator('.propick').getByText('Pro', { exact: true }).click();
  await wait(200);
  await shot(page, 'il2');
});
const kept = (n) => sel((n) => window.desktop.call('keep', 'pictures', n)).catch(() => null);
const out = async (t, k) => {
  const f = await page.evaluate((n) => window.desktop.call('keep', 'pictures', n), 'art.' + t);
  await page.evaluate(
    async ([t, k, f]) => {
      const x = await A.exportAs(t, k);
      await window.desktop.call('write', f, typeof x.data === 'string' ? x.data : await x.data.arrayBuffer());
    },
    [t, k, f],
  );
  return f;
};
void kept;
await step('export', async () => {
  const s = await out('svg', 1),
    t = fs.readFileSync(s, 'utf8');
  check('SVG has shapes and a gradient', /<path/.test(t) && /linearGradient/.test(t) && /viewBox="0 0 1000 1000"/.test(t));
  const p = await out('png', 2);
  const d = fs.readFileSync(p);
  check('PNG at double size', d.readUInt32BE(16) === 2000 && d.readUInt32BE(20) === 2000);
  fs.copyFileSync(p, SHOTS + '/il-out.png');
  const q = await out('pdf', 1);
  try {
    execFileSync('pdfinfo', ['-v'], { stdio: 'ignore' });
  } catch {
    check('PDF is written', fs.readFileSync(q).subarray(0, 5).toString() === '%PDF-');
    return;
  } // The detailed check needs poppler
  const i = execFileSync('pdfinfo', [q]).toString(),
    im = execFileSync('pdfimages', ['-list', q]).toString().trim().split('\n').length - 2;
  check(
    'PDF is one page of the right size, with vectors',
    /Pages:\s+1\b/.test(i) && /Page size:\s+750 x 750/.test(i) && im === 0,
    i.match(/Page.*/g)?.join() + im,
  );
  execFileSync('pdftoppm', ['-r', '96', '-png', '-singlefile', q, SHOTS + '/il-pdf']);
});
await step('save and open', async () => {
  const n = await sel(() => A.all().length);
  const s = await sel(() => A.serialize());
  await page.evaluate((s) => A.restore(s), s);
  check('a saved drawing opens the same', (await sel(() => A.all().length)) === n);
});
await step('trace', async () => {
  await page.evaluate(async (p) => {
    await A.place([await propixel.refFromPath(p)]);
  }, SAMPLES + '/coffee.png');
  await wait(300);
  const f = page.locator('.sl', { hasText: /^Temp/ }).first().locator('input');
  const src = await sel(() => A.sel[0].source);
  await f.fill('50');
  await f.press('Enter');
  await page.waitForFunction((s) => A.sel[0].source !== s, src).catch(() => {});
  check('white balance on a placed picture', (await sel(() => A.sel[0].source)) !== src);
  await sel(() => A.traceNow(A.sel[0], 10, 60));
  const c = await sel(() => [A.sel[0].children.length, A.sel[0].bounds.width]);
  check('picture traced into colour shapes', c[0] >= 8 && c[1] > 560, JSON.stringify(c));
  await wait(500);
  await shot(page, 'il3');
});
await step('svg in', async () => {
  const f = SAMPLES + '/logo.svg';
  const n = await sel(() => A.all().length);
  await page.evaluate(async (p) => {
    await A.place([await propixel.refFromPath(p)]);
  }, f);
  await wait(300);
  check(
    'SVG opens as shapes',
    (await sel(() => A.all().length)) === n + 1 && (await sel(() => A.sel[0].getItems({ class: A.scope.PathItem }).length)) > 5,
  );
  await shot(page, 'il4');
});
await app.close();
finish(errors);
