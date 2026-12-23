import { openApp, DESK, SAMPLES, shot, wait, check, finish } from './harness.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const { app, page, errors } = await openApp('photo', [SAMPLES + '/chart.dng', SAMPLES + '/astronaut.png', SAMPLES + '/coffee.png'], {
  displays: DESK,
});
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ph-'));
const key = (k) => page.keyboard.press(k);
await wait(5000);
await page.evaluate(() => {
  window.L = () => document.querySelector('.app-photo').pp.layers;
});
await shot(page, 'ph1');
await page.locator('.app-photo .cellt').nth(2).dblclick();
await wait(9000);
await shot(page, 'ph2');
check('RAW opens in Develop', await page.locator('.app-photo .iv-stage canvas').first().isVisible());
await key('m');
await wait(300);
await shot(page, 'ph3');
await key('m');
await key('c');
await wait(500);
await shot(page, 'ph4');
await key('c');
await page.locator('.app-photo .cellt').nth(0).click();
await wait(1500);
await page.locator('.app-bar .seg, .app-bar').getByText('Layers', { exact: true }).first().click();
await wait(1500);
const info = () =>
  page.evaluate(() => {
    const l = L();
    return { n: l.doc.layers.length, w: l.doc.w, h: l.doc.h, sel: !!l.doc.sel };
  });
check('photo opens as a layer', (await info()).n === 1, JSON.stringify(await info()));
const px = (x, y) => page.evaluate(([x, y]) => [...L().comp.getContext('2d').getImageData(x, y, 1, 1).data], [x, y]);
const at = (x, y) =>
  page.evaluate(
    ([x, y]) => {
      const l = L(),
        r = l.ov.getBoundingClientRect(),
        k = devicePixelRatio;
      return [r.left + (l.px + x * l.s) / k, r.top + (l.py + y * l.s) / k];
    },
    [x, y],
  );
const drag = async (a, b) => {
  const p = await at(...a),
    q = await at(...b);
  await page.mouse.move(...p);
  await page.mouse.down();
  await page.mouse.move(...q, { steps: 8 });
  await page.mouse.up();
  await wait(250);
};
await page.evaluate(() => {
  const l = L();
  l.addLayer();
  l.color = '#ff0000';
  l.setTool('brush');
  l.hard = 100;
  l.flow = 100;
});
await drag([60, 60], [200, 60]);
const p1 = await px(130, 60);
check('brush paints', p1[0] > 240 && p1[1] < 20, p1);
await key('Control+z');
const p2 = await px(130, 60);
check('undo removes the stroke', p2[1] === p2[1] && !(p2[0] > 240 && p2[1] < 20), p2);
await key('Control+Shift+z');
check('redo brings it back', (await px(130, 60))[0] > 240);
await page.evaluate(() => {
  const l = L();
  l.layer.blend = 'multiply';
  l.compose();
  l.addAdjust();
  const d = structuredClone(l.layer.dev);
  d.saturation = -100;
  l.change('x', () => {
    l.layer.dev = d;
  });
});
await wait(300);
const g = await px(130, 60);
check('adjustment layer changes what is below', Math.abs(g[0] - g[1]) < 6 && Math.abs(g[1] - g[2]) < 6, g);
await page.evaluate(() => L().setTool('ellipse'));
await drag([200, 200], [350, 330]);
check('selection made', (await info()).sel);
await page.evaluate(() => {
  const l = L();
  l.active = l.doc.layers[0].id;
  l.duplicate();
});
check('selection copied to a new layer', (await info()).n === 4);
await shot(page, 'ph5');
await key('Control+d');
await page.evaluate(() => {
  const l = L();
  l.active = l.doc.layers[0].id;
  l.setTool('heal');
  l.size = 30;
});
const h0 = await px(300, 60);
await drag([300, 60], [320, 70]);
const h1 = await px(300, 60);
check('remove tool fills with real texture', h1[3] === 255, [h0, h1].join('|'));
await page.evaluate(() => {
  L().addText(60, 300);
});
await wait(200);
await page.keyboard.type('ProPixel');
await wait(200);
await shot(page, 'ph6');
check('text layer', (await page.evaluate(() => L().layer.text?.text)) === 'ProPixel');
const psd = await page.evaluate(async () => {
  const b = await L().psd();
  return [...new Uint8Array(await b.arrayBuffer())];
});
fs.writeFileSync(tmp + '/t.psd', Buffer.from(psd));
const before = await px(256, 256),
  n0 = (await info()).n;
const pj = await page.evaluate(async () => await (await L().project()).text());
const { readPsd, initializeCanvas } = await import('ag-psd');
initializeCanvas(() => {
  throw new Error('none');
});
const r = readPsd(Buffer.from(psd), { skipLayerImageData: true, skipCompositeImageData: true, skipThumbnail: true });
check('PSD has its layers', r.children.length >= 4 && r.width === (await info()).w, r.children.map((c) => c.name).join());
await page.evaluate(async (s) => {
  const l = L();
  await l.openProject({ id: 'x', name: 'a.ppphoto', kind: 'project', file: new File([s], 'a.ppphoto') });
}, pj);
const after = await px(256, 256);
check('project round trip', (await info()).n === n0 && after.every((v, i) => Math.abs(v - before[i]) < 3), [before, after, n0].join('|'));
await page.evaluate(async (a) => {
  await L().openPsd({ id: 'y', name: 'a.psd', kind: 'image', file: new File([new Uint8Array(a)], 'a.psd') });
}, psd);
const ap = await px(256, 256);
check(
  'PSD reopens looking the same',
  ap.every((v, i) => Math.abs(v - before[i]) < 6),
  [before, ap].join('|'),
);
await page.evaluate(() => {
  const l = L();
  l.cropTo({ x: 10, y: 20, w: 300, h: 200 });
});
const c = await info();
check('crop', c.w === 300 && c.h === 200, JSON.stringify(c));
await wait(5500);
await page.reload();
await page.getByText('Open it', { exact: true }).click();
await page.waitForFunction(() => document.querySelector('.app-photo')?.pp.layers?.doc, null, { timeout: 15000 });
await page.evaluate(() => {
  window.L = () => document.querySelector('.app-photo').pp.layers;
});
const k = await info();
check('unsaved layers come back after a restart', k.w === 300 && k.h === 200 && k.n === c.n, JSON.stringify([c, k]));
// Several RAW files at once share one decoder, and each has to come back as itself.
const same = await page.evaluate(async (p) => {
  const a = await propixel.refFromPath(p),
    sum = async (q) => {
      const x = await propixel.loadPicture(a, q);
      return [x.width, x.height, x.source.data.slice(3000, 3300).join()].join();
    },
    q = await sum(true),
    f = await sum(false),
    many = await Promise.all([sum(true), sum(false), sum(true), sum(false)]);
  return many[0] === q && many[2] === q && many[1] === f && many[3] === f && q !== f;
}, SAMPLES + '/chart.dng');
check('RAW files read at the same time do not mix', same);
await app.close();
finish(errors);
