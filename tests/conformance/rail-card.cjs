// Run against the built site with Playwright available to Node.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');

async function checkStationIndicator(page, url, id, station, recording) {
  await page.goto(new URL('/apps/' + id + '/', url).href);
  const settings = page.getByRole('button', { name: 'Settings', exact: true });
  const selected = page.getByRole('combobox', { name: 'Watch station' });
  await settings.click();
  await page.getByRole('button', { name: recording, exact: true }).click();
  await selected.selectOption({ label: station });
  await page.getByRole('button', { name: 'Done', exact: true }).click();

  const card = page.locator('.transport-watch-card');
  const action = card.getByRole('button', { name: 'Unwatch ' + station, exact: true });
  await action.waitFor();
  assert(await card.getByText('Watching ' + station, { exact: true }).isVisible());
  assert((await action.boundingBox()).height >= 44);
  if (id === 'preston-crewe') {
    await page.locator('[data-layer=trains] .berth.head').first().click();
    await page.getByRole('button', { name: 'Follow train', exact: true }).tap();
    const stop = card.getByRole('button', { name: 'Stop following', exact: true });
    await stop.waitFor();
    assert(await action.isHidden());
    await stop.tap();
  }
  await action.tap();
  await card.waitFor({ state: 'hidden' });
  await page.reload();
  await settings.click();
  assert.equal(await selected.inputValue(), '');
}

async function check(page, url, id, light) {
  const hemel = id === 'hemel';
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(new URL('/apps/' + id + '/', url).href, { waitUntil: 'domcontentloaded' });
  await page.locator('#open-settings').click();
  if (hemel) {
    await page.locator('#replay').click();
    await page.getByRole('button', { name: 'Pause', exact: true }).click();
  } else {
    await page.getByRole('button', { name: 'Recorded movements', exact: true }).click();
  }
  if (light) {
    await page.getByRole('tab', { name: 'Display' }).click();
    await page.getByRole('button', { name: 'Light', exact: true }).click();
  }
  await page.locator('.settings-done').click();

  const train = hemel ? page.locator('[data-layer=trains] .marker').filter({ hasText: '2N71' }).first()
                      : page.locator('[data-layer=trains] .berth.head').first();
  const card = page.locator(hemel ? '#train-popout' : '#detail');
  const follow = card.getByRole('button', { name: 'Follow train', exact: true });
  const close = card.getByRole('button', { name: /^Close/ });
  await train.click();
  await follow.waitFor();
  const head = await card.locator('.traincode').innerText();
  const [chip, action, dismiss, header, route] = await Promise.all([
    card.locator('.traincode'), follow, close, card.locator('header'), card.locator(hemel ? '#popout-title' : '#detail-route'),
  ].map(el => el.boundingBox()));
  assert.equal(Math.round(action.x - chip.x - chip.width), 8);
  assert.equal(Math.round(header.x + header.width - dismiss.x - dismiss.width), 8);
  assert(dismiss.x >= action.x + action.width + 8);
  assert.equal(action.y, dismiss.y);
  assert(route.y >= action.y + action.height);
  for (const b of [action, dismiss]) assert(b.width >= 48 && b.height >= 48);

  await close.tap();
  assert(await card.isHidden());
  await train.click();
  await follow.tap();
  assert(await card.isHidden());
  const watch = page.locator('.transport-watch-card');
  const stop = watch.getByRole('button', { name: 'Stop following' });
  await stop.waitFor();
  assert((await watch.innerText()).includes(head));
  await stop.tap();
  if (!hemel) {
    await page.locator('.line-board .station[data-station]').first().click();
    assert(await follow.isHidden());
    const stationAction = card.locator('#detail-watch');
    if ((await stationAction.innerText()).startsWith('Unwatch ')) {
      await stationAction.tap();
      await page.locator('.line-board .station[data-station]').first().click();
    }
    await card.getByRole('button', { name: 'Watch', exact: true }).tap();
    await page.locator('.line-board .station[data-station]').first().click();
    await card.getByRole('button', { name: /^Unwatch / }).tap();
    assert(await card.isHidden());
    await page.locator('.line-board [data-signal]').first().press('Enter');
    assert(await card.isVisible());
    assert(await follow.isHidden());
    await page.keyboard.press('Escape');
    assert(await card.isHidden());
  }
  assert.deepEqual(errors, []);
}
(async () => {
  const url = process.argv[2];
  if (!url) throw Error('Pass the URL of the built site');
  const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN });
  try {
    for (const [id, station, recording] of [
      ['lakes', 'Kendal', 'Replay'],
      ['preston-crewe', 'Preston', 'Recorded movements'],
      ['crewe-birmingham', 'Crewe', 'Recorded movements'],
    ]) {
      const page = await browser.newPage({ viewport: { width: 1024, height: 600 }, hasTouch: true, serviceWorkers: 'block' });
      try {
        await checkStationIndicator(page, url, id, station, recording);
        console.log(id, 'Unwatch from train indicator passed');
      } finally { await page.close(); }
    }
    for (const id of ['hemel', 'crewe-birmingham', 'preston-crewe']) {
      for (const viewport of [{ width: 1024, height: 600 }, { width: 320, height: 568 }]) {
        const page = await browser.newPage({ viewport, hasTouch: true, serviceWorkers: 'block' });
        try {
          await check(page, url, id, viewport.width === 320);
          console.log(id, viewport.width, 'Follow train and close passed');
        } finally { await page.close(); }
      }
    }
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
