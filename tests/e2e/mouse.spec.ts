import { centre, deck, expect, start, test, until } from './app';

test('the first page shows a record that turns by itself', async ({ app }) => {
  await expect(app.getByRole('heading', { name: 'Handcut' })).toBeVisible();
  const turns = () => app.evaluate(() => (window.handcut as unknown as { idleTurns: number }).idleTurns);
  const before = await turns();
  await expect.poll(turns).toBeGreaterThan(before + 0.2);
  const colours = await app.evaluate(() => {
    const canvas = document.querySelector('canvas') as HTMLCanvasElement;
    const c = Object.assign(document.createElement('canvas'), { width: 64, height: 64 }).getContext('2d');
    return new Promise<number>((done) =>
      requestAnimationFrame(() => {
        c?.drawImage(canvas, 0, 0, 64, 64);
        done(new Set(c?.getImageData(0, 0, 64, 64).data).size);
      }),
    );
  });
  expect(colours).toBeGreaterThan(30);
});

test('the mouse holds the record, turns it and lets it go', async ({ app }) => {
  await start(app);
  const { x, y, outer } = await centre(app);
  const at = (degrees: number) =>
    [
      x + Math.cos((degrees * Math.PI) / 180) * outer * 0.7,
      y + Math.sin((degrees * Math.PI) / 180) * outer * 0.7,
    ] as const;

  await app.mouse.move(...at(-60));
  await app.mouse.down();
  await until(app, (d) => Math.abs(d.rate) < 0.02);
  const before = (await deck(app)).pos;
  for (let d = -60; d <= 30; d += 5) await app.mouse.move(...at(d));
  await until(app, (d) => Math.abs(d.rate) < 0.02 && Math.abs(d.pos - before - 0.45) < 0.012); // a quarter of 1.8 s
  for (let d = 30; d >= -60; d -= 5) await app.mouse.move(...at(d));
  await until(app, (d) => Math.abs(d.rate) < 0.02 && Math.abs(d.pos - before) < 0.012);
  await app.mouse.up();
  await until(app, (d) => d.rate > 0.98);
});

test('the keys cut, nudge, stop the motor and change the sound without moving the needle', async ({ app }) => {
  await start(app);
  await app.keyboard.down('Space');
  await until(app, (d) => d.gate === 0);
  await app.keyboard.up('Space');
  await until(app, (d) => d.gate === 1);

  await app.keyboard.down('ArrowLeft');
  await until(app, (d) => d.rate < -1);
  await app.keyboard.up('ArrowLeft');
  await until(app, (d) => d.rate > 0.98);

  await app.keyboard.press('m');
  await until(app, (d) => Math.abs(d.rate) < 0.01);
  const { pos } = await deck(app);
  await app.keyboard.press('1');
  await expect(app.getByRole('button', { name: 'Aah' })).toHaveAttribute('aria-pressed', 'true');
  expect((await deck(app)).pos).toBeCloseTo(pos, 2);
  await app.keyboard.press('m');
  await until(app, (d) => d.rate > 0.98);

  await expect(app.getByRole('button', { name: 'Beat' })).toHaveAttribute('aria-pressed', 'true');
  await app.keyboard.press('b');
  await expect(app.getByRole('button', { name: 'Beat' })).toHaveAttribute('aria-pressed', 'false');
});

test('the lesson moves on when the player does what it says', async ({ app }) => {
  await app.getByRole('button', { name: 'Use the mouse' }).click();
  const step = app.locator('#coach li[aria-current]');
  await expect(step).toContainText('Press on the record');
  const { x, y, outer } = await centre(app);
  await until(app, (d) => d.rate > 0.98);
  await app.mouse.move(x + outer * 0.7, y);
  await app.mouse.down();
  await expect(step).toContainText('Push it back and forth');
  for (let i = 0; i < 8; i++) {
    const way = i % 2 ? 1 : -1;
    for (let j = 1; j <= 8; j++) {
      const a = way * (0.35 - j * 0.0875);
      await app.mouse.move(x + Math.cos(a) * outer * 0.7, y + Math.sin(a) * outer * 0.7);
      await app.waitForTimeout(12);
    }
  }
  await expect(step).toContainText('space bar');
  for (let i = 0; i < 2; i++) await app.keyboard.press('Space', { delay: 120 });
  await expect(app.locator('#coach')).toBeHidden();
});

/** One second of a falling tone as a WAV file. */
function tone(seconds = 4) {
  const rate = 8000;
  const data = Buffer.alloc(44 + seconds * rate * 2);
  data.write('RIFF', 0);
  data.writeUInt32LE(36 + seconds * rate * 2, 4);
  data.write('WAVEfmt ', 8);
  for (const [value, at, size] of [
    [16, 16, 4],
    [1, 20, 2],
    [1, 22, 2],
    [rate, 24, 4],
    [rate * 2, 28, 4],
    [2, 32, 2],
    [16, 34, 2],
  ])
    data.writeUIntLE(value, at, size);
  data.write('data', 36);
  data.writeUInt32LE(seconds * rate * 2, 40);
  for (let i = 0; i < seconds * rate; i++) data.writeInt16LE(Math.sin(i * 0.3 * (1 - i / 1e5)) * 12000, 44 + i * 2);
  return data;
}

test('plays a song of your own, and explains a file it cannot read', async ({ app }) => {
  await start(app);
  const input = app.locator('#song-file');
  await input.setInputFiles({ name: 'notes.mp3', mimeType: 'audio/mpeg', buffer: Buffer.from('not music at all') });
  await expect(app.locator('#status')).toContainText('could not be read as music');
  await input.setInputFiles({ name: 'my_own_song.wav', mimeType: 'audio/wav', buffer: tone() });
  await expect(app.locator('#status')).toContainText('my own song');
  await until(app, (d) => d.rate > 0.98 && d.pos > 0.2 && d.pos < 4);
  await expect(app.locator('#song')).toHaveClass(/on/);
  await until(app, (d) => d.pos >= 3.99 && d.rate === 0); // the needle stops at the end of the side
  await app.getByRole('button', { name: 'Drums' }).click();
  await until(app, (d) => d.rate > 0.98);
});

test('records a clip with picture and sound', async ({ app }) => {
  await start(app);
  const button = app.locator('#clip');
  await button.click();
  await expect(button).toHaveAttribute('aria-pressed', 'true');
  await app.waitForTimeout(2500);
  await button.click();
  await expect(app.getByRole('heading', { name: 'Your clip' })).toBeVisible();
  const clip = await app.evaluate(async () => {
    const link = document.querySelector<HTMLAnchorElement>('#clip-save') as HTMLAnchorElement;
    const data = await (await fetch(link.href)).blob();
    const video = document.createElement('video');
    video.src = link.href;
    await new Promise((done) => video.addEventListener('loadeddata', done, { once: true }));
    const sound = await new OfflineAudioContext(1, 1, 48000).decodeAudioData(await data.arrayBuffer());
    const loudest = sound.getChannelData(0).reduce((a, b) => Math.max(a, Math.abs(b)), 0);
    return { name: link.download, width: video.videoWidth, loudest, seconds: sound.duration };
  });
  expect(clip.name).toMatch(/^handcut\.(mp4|webm)$/);
  expect(clip.width).toBeGreaterThan(300);
  expect(clip.seconds).toBeGreaterThan(1.5);
  expect(clip.loudest).toBeGreaterThan(0.05);
  await app.getByRole('button', { name: 'Throw away' }).click();
  await expect(app.locator('#clip-panel')).toBeHidden();
});

test('works without a connection after the first visit', async ({ app, context }) => {
  await app.evaluate(() => navigator.serviceWorker.ready);
  await expect.poll(() => app.evaluate(async () => (await caches.keys()).length)).toBeGreaterThan(0);
  await context.setOffline(true);
  await app.reload();
  await expect(app.locator('html')).toHaveAttribute('data-ready', '');
  await start(app);
  await app.keyboard.press('3');
  await expect(app.getByRole('button', { name: 'Fresh' })).toHaveAttribute('aria-pressed', 'true');
});

test('keeps still on the first page for people who asked for less motion', async ({ browser }) => {
  const page = await browser.newPage({ reducedMotion: 'reduce' });
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-ready', '');
  await page.waitForTimeout(600);
  expect(await page.evaluate(() => (window.handcut as unknown as { idleTurns: number }).idleTurns)).toBe(0);
  await page.close();
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 375, height: 667 }, hasTouch: true, isMobile: true });

  test('everything fits, and a thumb can hit it', async ({ app }) => {
    const wide = () => app.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    expect(await wide()).toBeLessThanOrEqual(0);
    await start(app);
    expect(await wide()).toBeLessThanOrEqual(0);
    for (const button of await app.locator('#cuts button, .tools > *').all()) {
      const box = await button.boundingBox();
      expect(box?.height).toBeGreaterThanOrEqual(44);
      expect(box && box.x >= 0 && box.x + box.width <= 375).toBe(true);
    }
  });

  test('one finger holds the record and a second one cuts the sound', async ({ app }) => {
    await start(app);
    const { x, y } = await centre(app);
    const touch = (type: string, id: number, dx: number) =>
      app.locator('#record').dispatchEvent(type, {
        pointerId: id,
        pointerType: 'touch',
        button: 0,
        clientX: x + dx,
        clientY: y,
        bubbles: true,
      });
    await app.evaluate(() => {
      HTMLElement.prototype.setPointerCapture = () => undefined; // these fingers are made up
    });
    await touch('pointerdown', 11, 100);
    await until(app, (d) => Math.abs(d.rate) < 0.02);
    await touch('pointerdown', 12, -100);
    await until(app, (d) => d.gate === 0);
    await touch('pointerup', 12, -100);
    await until(app, (d) => d.gate === 1);
    await touch('pointerup', 11, 100);
    await until(app, (d) => d.rate > 0.98);
  });
});

test('says so when there is no camera, and the mouse still works', async ({ app }) => {
  await app.evaluate(() => {
    navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('no', 'NotAllowedError'));
  });
  await app.getByRole('button', { name: 'Use my hands' }).click();
  await expect(app.locator('#obi-note')).toContainText('camera is blocked');
  await start(app);
});
