import { launch, DESK, check, finish, shot, wait } from './harness.mjs';
const { app, page, errors } = await launch([], { displays: DESK });
const resize = (w, h) =>
  app.evaluate(
    ({ BrowserWindow }, [a, b]) => {
      const x = BrowserWindow.getAllWindows()[0];
      x.setMinimumSize(200, 200);
      x.setBounds({ x: 0, y: 0, width: a, height: b });
    },
    [w, h],
  );
await resize(1920, 1080);
await wait(900);
const box = async (s, i = 0) => {
  const b = await page.locator(s).nth(i).boundingBox();
  return Object.values(b).map((v) => Math.round(v));
};
const names = await page.locator('.tool-label').allTextContents();
check(
  'eight tools in the order of the brief',
  names.join() === 'Image Viewer,Video Viewer,Image Editor,Video Editor,Illustrator,Sound Studio,Webcam Studio,Studio Settings',
  names.join(),
);
const vw = await page.evaluate(() => [innerWidth, innerHeight]);
const k = Math.min(vw[0] / 1920, vw[1] / 1080);
const cell = await box('.tool'),
  logo = await box('.ln-logo');
check('cells are 448 x 334 at full HD', Math.abs(cell[2] - 448 * k) < 2 && Math.abs(cell[3] - 334 * k) < 2, JSON.stringify([vw, cell]));
check('logo is 850 wide and centred', Math.abs(logo[2] - 850 * k) < 2 && Math.abs(logo[0] + logo[2] / 2 - vw[0] / 2) < 2, JSON.stringify(logo));
check('artwork loads', await page.evaluate(() => [...document.images].every((i) => i.complete && i.naturalWidth > 0)));
await shot(page, 'launcher');
const px = () =>
  page
    .locator('.tool-label')
    .first()
    .evaluate((e) => parseFloat(getComputedStyle(e).fontSize));
const small = await px();
await page.keyboard.press('l');
const big = await px();
check('L switches 44 to 56 px labels', Math.abs(small - 44 * k) < 1 && Math.abs(big - 56 * k) < 1, `${small} ${big}`);
await page.keyboard.press('m');
check('M switches to the double P', (await page.locator('.ln-logo').getAttribute('src')).includes('double-p'));
await wait(300);
await page.keyboard.press('ArrowRight');
await page.keyboard.press('ArrowRight');
await page.keyboard.press('ArrowDown');
check(
  'arrow keys move through the grid',
  (await page.evaluate(() => document.activeElement.textContent)) === 'Sound Studio',
  await page.evaluate(() => document.activeElement.textContent),
);
await wait(300);
await shot(page, 'launcher-large');
check(
  'no label is cut off',
  await page.evaluate(() => [...document.querySelectorAll('.tool')].every((t) => t.querySelector('.tool-label').scrollWidth <= t.clientWidth)),
);
await page.reload();
await wait(700);
check(
  'logo and label size are remembered',
  Math.abs((await px()) - 56 * k) < 1 && (await page.locator('.ln-logo').getAttribute('src')).includes('double-p'),
);
await page.keyboard.press('l');
await page.keyboard.press('m');
await page.keyboard.press('8');
await wait(300);
check('8 opens Studio Settings', await page.locator('dialog[open]').isVisible());
await shot(page, 'settings-look');
await page.keyboard.press('Escape');
await wait(200);
await resize(620, 1000);
await wait(500);
check(
  'two columns on a narrow window',
  (await page.evaluate(() => getComputedStyle(document.querySelector('.ln-grid')).gridTemplateColumns.split(' ').length)) === 2,
);
await shot(page, 'launcher-narrow');
await resize(1600, 900);
await wait(400);
await page.getByRole('button', { name: 'Arrange monitors' }).click();
await wait(500);
check('monitor map shows three monitors', (await page.locator('.mon').count()) === 3);
await shot(page, 'arrange');
await page.getByRole('button', { name: 'All tools' }).click();
await wait(200);
check('back to the launcher', (await page.locator('.tool').count()) === 8);
// One tool
const next = app.waitForEvent('window');
await page.locator('.tool').nth(2).click();
const ws = await next;
await ws.waitForSelector('.app-photo', { timeout: 15000 });
await wait(800);
check('a tool opens in its own window', (await ws.title()).includes('Image Editor'), await ws.title());
await shot(ws, 'ws-photo');
// Whole layout over three monitors, started from the workspace
const boot = app.waitForEvent('window');
await ws.evaluate(() => window.desktop.call('boot'));
const b2 = await boot;
await b2.waitForSelector('.ln-foot .solid');
await b2.getByRole('button', { name: 'Start layout' }).click();
await wait(3500);
const wins = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => w.getTitle()));
check(
  'a layout fills three monitors',
  wins.length === 3 && ['Image Viewer', 'Image Editor', 'Illustrator'].every((n) => wins.some((t) => t.includes(n))),
  JSON.stringify(wins),
);
await app.close();
finish(errors);
