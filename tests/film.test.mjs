import { openApp, DESK, SAMPLES, shot, wait, check, finish } from './harness.mjs';
import { execFileSync } from 'node:child_process';
import ffprobe from 'ffprobe-static';
import ffmpeg from 'ffmpeg-static';
const { app, page, errors } = await openApp('film', [], { displays: DESK });
await page.evaluate(() => {
  window.A = document.querySelector('.app-film').inst;
});
const S = (n) => SAMPLES + '/' + n;
const probe = (f) => JSON.parse(execFileSync(ffprobe.path, ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', f]));
const step = async (name, f) => {
  try {
    await f();
  } catch (e) {
    check(name, false, String(e).slice(0, 400));
  }
};
await shot(page, 'fm0');

await step('clips on the timeline', async () => {
  await page.evaluate(
    async (l) => {
      const r = await Promise.all(l.map((p) => propixel.refFromPath(p)));
      await A.addFiles(r);
      await A.append(r);
    },
    [S('clip_a.mp4'), S('clip_b.mp4'), S('coffee.png')],
  );
  const d = await page.evaluate(() => ({ w: A.doc.w, h: A.doc.h, fps: A.doc.fps, c: A.doc.tracks[0].clips.map((c) => [c.t, c.dur]) }));
  check(
    'clips on the timeline, film takes the size of the first',
    d.w === 1280 && d.h === 720 && d.fps === 30 && JSON.stringify(d.c) === '[[0,12],[12,8],[20,5]]',
    JSON.stringify(d),
  );
});
await step('preview size', async () => {
  const r = await page.evaluate(async () => {
    const w = A.doc.w,
      h = A.doc.h,
      o = [];
    for (const [a, b] of [
      [1920, 1080],
      [3840, 2160],
      [w, h],
    ]) {
      A.doc.w = a;
      A.doc.h = b;
      A.draw();
      await new Promise((r) => setTimeout(r, 300));
      o.push(A.screen.width === A.work.width && A.screen.height === A.work.height && A.screen.width >= 640);
    }
    return o;
  });
  check('preview shows the whole frame at every film size', r.every(Boolean), JSON.stringify(r));
});
await step('cut', async () => {
  await page.evaluate(() => {
    A.sel.clear();
    A.seek(3);
    A.split();
    A.seek(5);
    A.sel.clear();
    A.split();
    const t = A.doc.tracks[0];
    A.sel = new Set([t.clips[1].id]);
    A.del();
  });
  const c = await page.evaluate(() => A.doc.tracks[0].clips.map((q) => [q.t, q.dur, q.off]));
  check(
    'cut twice, delete the middle, and the gap closes',
    JSON.stringify(c.slice(0, 2)) === '[[0,3,0],[3,7,5]]' && c[2][0] === 10,
    JSON.stringify(c),
  );
});
await step('titles and transitions', async () => {
  await page.evaluate(() => {
    const t = A.doc.tracks[0];
    A.addTrans('dissolve', t.clips[2]);
    A.addMade('title', 0, 1);
  });
  await wait(300);
  check(
    'a transition and a title are in place',
    await page.evaluate(() => !!A.doc.tracks[0].clips[2].tin && A.doc.tracks.some((t) => t.clips.some((c) => c.kind === 'title'))),
  );
  await page.evaluate(() => A.seek(2));
  await wait(900);
  await shot(page, 'fm1');
});
await step('playback', async () => {
  await page.evaluate(() => {
    A.seek(0);
    A.toggle();
  });
  // Compared with the clock in the page, because a busy machine makes any fixed wait unreliable.
  const now = () => page.evaluate(() => [A.time, performance.now() / 1000]);
  await page.waitForFunction(() => A.time > 0.3, null, { timeout: 15000 });
  const a = await now();
  await wait(1800);
  const b = await now(),
    t = (b[0] - a[0]) / (b[1] - a[1]);
  await shot(page, 'fm2');
  await page.evaluate(() => A.toggle());
  check('plays in real time', t > 0.85 && t < 1.15, t);
});
await step('colour', async () => {
  await page.evaluate(() => {
    A.seek(4);
    A.sel = new Set([A.doc.tracks[0].clips[1].id]);
    A.setPage('colour');
  });
  await page.locator('.propick').getByText('Pro', { exact: true }).click();
  await wait(1200);
  await shot(page, 'fm3');
  await page.evaluate(() => A.setPage('edit'));
  await wait(400);
  await shot(page, 'fm4');
});
const kept = (n) => page.evaluate((n) => window.desktop.call('keep', 'videos', n), n);
const exp = async (id, n, a, b) => {
  const f = await kept(n);
  await page.evaluate(([id, a, b, f]) => A.export(id, 0.5, 30, a, b, f), [id, a, b, f]);
  return f;
};
const grey = (f, t) =>
  execFileSync(ffmpeg, [
    '-v',
    'error',
    '-ss',
    String(t),
    '-i',
    f,
    '-frames:v',
    '1',
    '-vf',
    'scale=160:90',
    '-f',
    'rawvideo',
    '-pix_fmt',
    'gray',
    '-',
  ]);
const diff = (a, b) => a.reduce((s, v, i) => s + Math.abs(v - b[i]), 0) / a.length;
await step('H.264 export', async () => {
  const t0 = Date.now(),
    f = await exp('share', 'film.mp4', 3, 7);
  const p = probe(f),
    v = p.streams.find((s) => s.codec_type === 'video'),
    a = p.streams.find((s) => s.codec_type === 'audio');
  check(
    'exports H.264 with sound at the chosen size',
    v?.codec_name === 'h264' && v.width === 640 && !!a && Math.abs(p.format.duration - 4) < 0.1,
    `${v?.codec_name} ${v?.width} ${p.format.duration} ${a?.codec_name}`,
  );
  // Film time 3 s to 7 s is second 5 to 9 of clip_a, so frames must match the source to the frame.
  const d = [0.5, 1.5, 3.2].map((t) => {
    const e = grey(f, t);
    return { own: diff(e, grey(S('clip_a.mp4'), 5 + t)), off: diff(e, grey(S('clip_a.mp4'), 5 + t + 0.2)) };
  });
  check(
    'exported frames are the right ones',
    d.every((x) => x.own < 6 && x.own < x.off),
    JSON.stringify(d),
  );
  console.log('       4 s of film took', ((Date.now() - t0) / 1000).toFixed(1), 's');
});
await step('undo', async () => {
  const n = await page.evaluate(() => {
    const b = JSON.stringify(A.doc.tracks);
    A.sel = new Set([A.doc.tracks[0].clips[0].id]);
    A.del();
    const c = JSON.stringify(A.doc.tracks);
    return [b, c];
  });
  await page
    .locator('.fm-stage, .app-film')
    .first()
    .click({ position: { x: 5, y: 5 } })
    .catch(() => {});
  await page.keyboard.press('Control+z');
  check(
    'undo brings a deleted clip back',
    n[0] !== n[1] && (await page.evaluate(() => A.doc.tracks[0].clips.length)) === JSON.parse(n[0])[0].clips.length,
  );
});
await app.close();
finish(errors);
