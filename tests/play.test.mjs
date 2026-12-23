import fs from 'node:fs';
import { launch, DESK, SAMPLES, shot, wait, check, finish } from './harness.mjs';
const all = [];
await Promise.all(
  ['clip_a.mp4', 'clip_prores.mov', 'clip_ac3.mkv', 'clip_mpeg2.mpg']
    .filter((f) => fs.existsSync(SAMPLES + '/' + f))
    .map(async (f) => {
      const { app, page, errors } = await launch([SAMPLES + '/' + f], { displays: DESK });
      await page
        .waitForFunction(
          () => {
            const d = document.querySelector('.app-video-viewer')?.deck;
            return d && d.time > 0.3 && d.v.videoWidth > 0;
          },
          null,
          { timeout: 40000 },
        )
        .catch(() => {});
      const s = await page.evaluate(() => {
        const d = document.querySelector('.app-video-viewer').deck;
        return { t: d.time, way: d.way, w: d.v.videoWidth, dur: d.duration, err: d.v.error?.message };
      });
      check(f + ' plays', s.t > 0.3 && s.w > 0, JSON.stringify(s));
      await page.evaluate(() => {
        const d = document.querySelector('.app-video-viewer').deck;
        d.pause();
        d.seek(3);
      });
      await page
        .waitForFunction(
          () =>
            Math.abs(document.querySelector('.app-video-viewer').deck.time - 3) < 0.15 && !document.querySelector('.app-video-viewer').deck.v.seeking,
          null,
          { timeout: 15000 },
        )
        .catch(() => {});
      await wait(600);
      const t = await page.evaluate(() => document.querySelector('.app-video-viewer').deck.time);
      check(f + ' seeks', Math.abs(t - 3) < 0.15, t);
      if (f === 'clip_a.mp4') {
        await page.keyboard.press('e');
        await wait(400);
        await page.getByText('Cinema', { exact: true }).click();
        await wait(800);
        await shot(page, 'vv');
      }
      if (f === 'clip_ac3.mkv') {
        await page.keyboard.press('p');
        await wait(500);
        await shot(page, 'vv2');
      }
      all.push(...errors);
      await app.close();
    }),
);
finish(all);
