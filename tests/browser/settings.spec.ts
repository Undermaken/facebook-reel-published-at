import { readFile } from 'node:fs/promises';
import { read, utils } from 'xlsx';
import { chromium, expect, test, type BrowserContext, type Page } from '@playwright/test';
import { resolve } from 'node:path';
import { pageHtml, viewer } from '../fixtures/viewer';
import { story } from '../fixtures/stories';

let context: BrowserContext;
let page: Page;
let origin: string;

async function openExtension(
  locale = 'it-IT',
  timezoneId = 'Europe/Rome',
  publication = story(),
) {
  const extension = resolve('dist');
  context = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    headless: true,
    locale,
    timezoneId,
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
  });
  await context.route('https://**/*', (route) => {
    if (
      route.request().isNavigationRequest() &&
      new URL(route.request().url()).origin === 'https://www.facebook.com'
    )
      return route.fulfill({
        contentType: 'text/html',
        body: pageHtml(true, viewer(), publication),
      });
    return route.abort();
  });
  page = await context.newPage();
  const session = await context.newCDPSession(page);
  const extensionOrigin = new Promise<string>((resolve) => {
    session.on('Runtime.executionContextCreated', (event) => {
      if (event.context.origin.startsWith('chrome-extension://'))
        resolve(event.context.origin);
    });
  });
  await session.send('Runtime.enable');
  await page.goto('https://www.facebook.com/reel/5532624203628819/');
  origin = await extensionOrigin;
  await session.detach();
}

async function openPopup() {
  const popup = await context.newPage();
  await popup.setViewportSize({ width: 510, height: 600 });
  await popup.goto(`${origin}/popup.html`);
  return popup;
}

test.afterEach(async () => {
  await context?.close();
});

test('the interactive popup saves appearance and relative age across openings', async () => {
  await openExtension();
  let popup = await openPopup();
  await expect(popup.locator('h1')).toHaveText('Date dei Reel');
  await popup.locator('#text-color').fill('#ffcc00');
  await popup.locator('#background-color').fill('#123456');
  await popup.locator('#border-color').fill('#e57936');
  await popup.locator('#font-size').fill('18');
  await popup.locator('#show-relative').check();
  const label = page.locator('[data-fb-reel-date] .label');
  await expect(label).toHaveCSS('color', 'rgb(255, 204, 0)');
  await expect(label).toHaveCSS('background-color', 'rgb(18, 52, 86)');
  await expect(label).toHaveCSS('border-color', 'rgb(229, 121, 54)');
  await expect(label).toHaveCSS('font-size', '18px');
  await expect(page.locator('[data-fb-reel-date] [data-relative]')).toBeVisible();
  await popup.screenshot({ path: test.info().outputPath('settings-it.png') });
  await popup.locator('[data-position="top"]').click();
  await expect
    .poll(() => popup.evaluate(() => chrome.storage.local.get('appearance')))
    .toEqual({
      appearance: {
        position: 'top',
        showSaveButton: true,
        savePosition: 'top',
        textColor: '#ffcc00',
        fontSize: 18,
        backgroundColor: '#123456',
        borderColor: '#e57936',
        showRelative: true,
        showAiBadge: false,
        showDate: true,
      },
    });
  await popup.close();
  popup = await openPopup();
  await expect(popup.locator('#text-color')).toHaveValue('#ffcc00');
  await expect(popup.locator('#font-size')).toHaveValue('18');
  await expect(popup.locator('#background-color')).toHaveValue('#123456');
  await expect(popup.locator('#border-color')).toHaveValue('#e57936');
  await expect(popup.locator('[data-position="top"]')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(popup.locator('#show-relative')).toBeChecked();
});

test('explains how to open a Reel when settings are opened elsewhere', async () => {
  await openExtension();
  const popup = await openPopup();
  await expect(popup.locator('#page-warning')).toBeVisible();
  await expect(popup.locator('#page-warning')).toContainText('facebook.com/reel/');
  await expect(popup.locator('#status')).toBeInViewport({ ratio: 1 });
  await expect(popup.locator('.support')).toBeInViewport({ ratio: 1 });
  await expect(popup.locator('#show-date')).toBeEnabled();
});

test('places the date at the top or outside the bottom and restores the player', async () => {
  await openExtension();
  const popup = await openPopup();
  const video = page.locator('.player video');
  const before = (await video.boundingBox())!;
  await popup.locator('[data-position="top"]').click();
  const badge = page.locator('[data-fb-reel-date]');
  await expect(badge).toHaveAttribute('data-position', 'top');
  let rect = (await badge.boundingBox())!;
  expect(Math.abs(rect.x + rect.width / 2 - before.x - before.width / 2)).toBeLessThan(2);
  expect(rect.y).toBeGreaterThanOrEqual(before.y);
  expect(rect.y).toBeLessThan(before.y + 25);
  await page.screenshot({ path: test.info().outputPath('position-top.png') });
  await popup.locator('#font-size').fill('24');
  await popup.locator('#show-relative').check();
  await popup.locator('[data-position="bottom"]').click();
  await expect(badge).toHaveAttribute('data-position', 'bottom');
  await expect
    .poll(async () => {
      const frame = (await video.boundingBox())!;
      const label = (await badge.boundingBox())!;
      return label.y >= frame.y + frame.height + 6 && label.y + label.height <= 714;
    })
    .toBe(true);
  rect = (await video.boundingBox())!;
  expect(rect.height).toBeLessThan(before.height);
  await page.screenshot({ path: test.info().outputPath('position-bottom.png') });
  await popup.locator('[data-position="author"]').click();
  await expect(badge).toHaveAttribute('data-position', 'author');
  expect(await badge.evaluate((node) => node.previousElementSibling?.tagName)).toBe('H2');
  expect((await video.boundingBox())!.height).toBeCloseTo(before.height, 0);
  await popup.locator('[data-position="bottom"]').click();
  await expect(badge).toHaveAttribute('data-position', 'bottom');
  await page.evaluate(() => history.pushState({}, '', '/watch/'));
  await expect(badge).toHaveCount(0);
  expect((await video.boundingBox())!.height).toBeCloseTo(before.height, 0);
});

test('upgrades a responsive date-only tab when the popup opens without reloading Facebook', async () => {
  await openExtension();
  const setup = await openPopup();
  await setup.locator('[data-position="bottom"]').click();
  const badge = page.locator('[data-fb-reel-date]');
  const save = page.locator('[data-fb-reel-save]');
  await expect(badge).toHaveAttribute('data-position', 'bottom');
  await setup.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ url: 'https://www.facebook.com/reel/*' });
    await chrome.scripting.executeScript({
      target: { tabId: tab!.id! },
      world: 'ISOLATED',
      func: () => {
        // Simulate the old controller that can draw a date and still answers pings.
        const takeover = 'facebook-reel-date/controller-start';
        const date = document.querySelector('[data-fb-reel-date]')!;
        document.dispatchEvent(new CustomEvent(takeover, { detail: 'legacy' }));
        document.body.append(date);
        const legacy = (
          message: unknown,
          _: chrome.runtime.MessageSender,
          reply: (value: string) => void,
        ) => {
          if (message === 'facebook-reel-date/ping') reply('ready');
        };
        chrome.runtime.onMessage.addListener(legacy);
        document.addEventListener(
          takeover,
          () => {
            chrome.runtime.onMessage.removeListener(legacy);
            date.remove();
          },
          { once: true },
        );
      },
    });
  });
  await setup.close();
  await expect(badge).toBeVisible();
  await expect(save).toHaveCount(0);
  const popup = await openPopup();
  const button = save.getByRole('button', { name: 'Salva Reel' });
  await expect(button).toBeVisible();
  await popup.locator('#save-control').click();
  for (const position of ['author', 'bottom', 'top']) {
    await popup.locator(`[data-position="${position}"]`).click();
    await expect(save).toHaveAttribute('data-position', position);
    await expect(badge).toHaveAttribute('data-position', 'bottom');
    await button.click({ trial: true });
  }
  await button.click();
  await expect(save.getByRole('button')).toHaveText('Salvato');
});

test('moves the label in a tab that stayed open while the extension restarted', async () => {
  await openExtension();
  const badge = page.locator('[data-fb-reel-date]');
  await expect(badge).toHaveAttribute('data-position', 'author');
  const extensionsPage = await context.newPage();
  await extensionsPage.goto('chrome://extensions/');
  const item = extensionsPage.locator('extensions-item');
  const toggle = item.locator('#enableToggle');
  await toggle.click();
  await expect(item.locator('#card')).toHaveClass('disabled');
  await toggle.click();
  await expect(item.locator('#card')).toHaveClass('enabled');
  const popup = await openPopup();
  await popup.locator('[data-position="top"]').click();
  await expect
    .poll(() => popup.evaluate(() => chrome.storage.local.get('appearance')))
    .toMatchObject({ appearance: { position: 'top' } });
  await expect(badge).toHaveAttribute('data-position', 'top');
  await page.waitForTimeout(650);
  await expect(badge).toHaveCount(1);
  await expect(badge).toHaveAttribute('data-position', 'top');
  await popup.locator('[data-position="bottom"]').click();
  await expect(badge).toHaveAttribute('data-position', 'bottom');
  await page.route('https://www.facebook.com/api/graphql/', (route) =>
    route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({ data: story('123456') }),
    }),
  );
  await page.evaluate(
    (body) => {
      history.pushState({}, '', '/reel/123456/');
      document.body.innerHTML = body;
    },
    viewer('Next author', 'next'),
  );
  await page.evaluate(async () => {
    await (await fetch('/api/graphql/')).text();
  });
  await expect(badge).toContainText('15 ottobre 2026');
  await expect(badge).toHaveAttribute('data-position', 'bottom');
  await expect(badge).toHaveCount(1);
});

test('keeps bottom placement stable beside a smaller visible Reel', async () => {
  await openExtension('fr-FR');
  await page.evaluate(() => {
    const neighbor = document.createElement('section');
    neighbor.style.cssText = 'position:fixed;left:0;top:12px;width:300px;height:400px;';
    neighbor.innerHTML =
      '<video></video><h2><a href="/profile.php?id=10002">Second author</a></h2>';
    document.querySelector('[role="main"]')!.append(neighbor);
  });
  const popup = await openPopup();
  await popup.locator('#font-size').fill('24');
  await popup.locator('#show-relative').check();
  await popup.locator('[data-position="bottom"]').click();
  await expect(page.locator('[data-fb-reel-date]')).toHaveAttribute(
    'data-position',
    'bottom',
  );
  const samples = await page.evaluate(async () => {
    const results: { badges: number; height: number }[] = [];
    for (let index = 0; index < 10; index++) {
      window.dispatchEvent(new Event('resize'));
      await new Promise((resolve) => setTimeout(resolve, 120));
      results.push({
        badges: document.querySelectorAll('[data-fb-reel-date]').length,
        height: document.querySelector('video')!.getBoundingClientRect().height,
      });
    }
    return results;
  });
  for (const sample of samples) {
    expect(sample.badges).toBe(1);
    expect(sample.height).toBeCloseTo(samples[0]!.height, 1);
    expect(sample.height).toBeLessThan(680);
  }
});

for (const [locale, title, prefix, aiLabel, missingLabel] of [
  ['it-IT', 'Date dei Reel', 'Pubblicato il', 'AI · Facebook', 'Data creazione assente'],
  ['en-GB', 'Reel dates', 'Published on', 'AI · Facebook', 'Creation date unavailable'],
  [
    'es-ES',
    'Fechas de Reels',
    'Publicado el',
    'IA · Facebook',
    'Fecha de creación no disponible',
  ],
  [
    'de-DE',
    'Reel-Datum',
    'Veröffentlicht am',
    'KI · Facebook',
    'Erstellungsdatum nicht verfügbar',
  ],
  [
    'fr-FR',
    'Dates des Reels',
    'Publié le',
    'IA · Facebook',
    'Date de création indisponible',
  ],
  ['pt-BR', 'Reel dates', 'Published on', 'AI · Facebook', 'Creation date unavailable'],
]) {
  test(`localizes the popup and Reel for ${locale}`, async () => {
    await openExtension(
      locale,
      'Europe/Rome',
      story('5532624203628819', 1792070163, true),
    );
    const popup = await openPopup();
    await expect(popup.locator('h1')).toHaveText(title!);
    await expect(page.locator('[data-fb-reel-date]')).toContainText(prefix!);
    await expect(page.locator('[data-fb-reel-date]')).not.toContainText('GMT');
    await expect(popup.locator('[data-i18n="relative"]')).not.toBeEmpty();
    await expect(popup.locator('#show-date')).toBeChecked();
    await expect(popup.locator('#show-ai-badge')).not.toBeChecked();
    await expect(page.locator('[data-ai]')).toHaveCount(0);
    await popup.locator('#show-ai-badge').check();
    await expect(page.locator('[data-ai]')).toHaveText(aiLabel!);
    await expect(popup.locator('[data-ai]')).toHaveText(aiLabel!);
    await popup.screenshot({ path: test.info().outputPath(`ai-settings-${locale}.png`) });
    const missing = story('123456', 1792070163, false);
    missing.tracking = JSON.stringify({
      page_insights: { '10001': { post_context: { publish_time: null } } },
    });
    await page.evaluate(
      ({ body, data }) => {
        history.pushState({}, '', '/reel/123456/');
        document.body.innerHTML = body;
        const script = document.createElement('script');
        script.type = 'application/json';
        script.textContent = JSON.stringify({ data });
        document.body.append(script);
      },
      { body: viewer('Second author', 'second'), data: missing },
    );
    await expect(page.locator('[data-missing-date]')).toHaveText(missingLabel!);
    await expect(page.locator('[data-ai]')).toHaveCount(0);
  });
}

test('disabling dates suspends the display and network observation until re-enabled', async () => {
  await openExtension(
    'it-IT',
    'Europe/Rome',
    story('5532624203628819', 1792070163, true),
  );
  let popup = await openPopup();
  await popup.locator('#show-ai-badge').check();
  await popup.locator('[data-position="bottom"]').click();
  await expect(page.locator('[data-ai]')).toBeVisible();
  await popup.locator('#show-date').uncheck();
  await expect(page.locator('[data-fb-reel-date]')).toHaveCount(0);
  await expect(popup.locator('time')).toHaveCount(0);
  await expect
    .poll(() =>
      page.evaluate(() =>
        [
          window.fetch,
          XMLHttpRequest.prototype.open,
          XMLHttpRequest.prototype.send,
        ].every((fn) => Function.prototype.toString.call(fn).includes('[native code]')),
      ),
    )
    .toBe(true);
  expect((await page.locator('video').first().boundingBox())!.height).toBeCloseTo(680, 0);
  await popup.close();
  popup = await openPopup();
  await expect(popup.locator('#show-date')).not.toBeChecked();
  await expect(popup.locator('#show-ai-badge')).toBeChecked();
  await page.reload();
  await page.waitForTimeout(600);
  await expect(page.locator('[data-fb-reel-date]')).toHaveCount(0);
  expect(
    await page.evaluate(() =>
      Function.prototype.toString.call(window.fetch).includes('[native code]'),
    ),
  ).toBe(true);
  await popup.locator('#show-date').check();
  await expect(page.locator('[data-ai]')).toBeVisible();
  await expect(page.locator('[data-fb-reel-date]')).toContainText('15 ottobre 2026');
});

test('waits for a complete response before confirming absence, then replaces it with a late date', async () => {
  await openExtension();
  const popup = await openPopup();
  await popup.locator('#show-ai-badge').check();
  await popup.locator('#show-relative').check();
  await popup.locator('#show-date').uncheck();
  await expect
    .poll(() =>
      page.evaluate(() =>
        Function.prototype.toString.call(window.fetch).includes('[native code]'),
      ),
    )
    .toBe(true);
  await page.evaluate(
    (body) => {
      history.pushState({}, '', '/reel/123456/');
      document.body.innerHTML = body;
      window.fetch = async () =>
        new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              (
                window as unknown as {
                  testStream: ReadableStreamDefaultController<Uint8Array>;
                }
              ).testStream = controller;
            },
          }),
        );
    },
    viewer('Undated author', 'undated'),
  );
  await popup.locator('#show-date').check();
  await expect
    .poll(() =>
      page.evaluate(() =>
        Function.prototype.toString.call(window.fetch).includes('Reflect.apply'),
      ),
    )
    .toBe(true);
  await page.evaluate(() => {
    void fetch('/api/graphql/').then((response) => response.text());
  });
  const missing = story('123456', 1792070163, true);
  missing.tracking = JSON.stringify({
    page_insights: { '10001': { post_context: { publish_time: null } } },
  });
  await page.evaluate((data) => {
    (
      window as unknown as { testStream: ReadableStreamDefaultController<Uint8Array> }
    ).testStream.enqueue(
      new TextEncoder().encode(
        JSON.stringify({ data, extensions: { is_final: false } }) + '\n',
      ),
    );
  }, missing);
  await page.waitForTimeout(650);
  await expect(page.locator('[data-fb-reel-date]')).toHaveCount(0);
  await page.evaluate(() => {
    const controller = (
      window as unknown as { testStream: ReadableStreamDefaultController<Uint8Array> }
    ).testStream;
    controller.enqueue(new TextEncoder().encode('{"extensions":{"is_final":true}}\n'));
    controller.close();
  });
  await expect(page.locator('[data-missing-date]')).toHaveText('Data creazione assente');
  await expect(page.locator('[data-ai]')).toBeVisible();
  await expect(page.locator('[data-relative]')).toHaveCount(0);
  await page.evaluate((data) => {
    const script = document.createElement('script');
    script.type = 'application/json';
    script.textContent = JSON.stringify({ data });
    document.body.append(script);
  }, story('123456'));
  await expect(page.locator('[data-fb-reel-date]')).toContainText('15 ottobre 2026');
  await expect(page.locator('[data-missing-date]')).toHaveCount(0);
  await expect(page.locator('[data-relative]')).toBeVisible();
});

for (const failure of [
  'unfinished stream',
  'array-wrapped stream',
  'truncated frame',
  'GraphQL errors',
  'HTTP failure',
]) {
  test(`never infers an absent date from ${failure}`, async () => {
    await openExtension();
    const popup = await openPopup();
    await page.route('https://www.facebook.com/api/graphql/', (route) => {
      const envelope = {
        data: {
          ...story('123456'),
          tracking: JSON.stringify({
            page_insights: { '10001': { post_context: { publish_time: null } } },
          }),
        },
        extensions: { is_final: !failure.includes('stream') },
        ...(failure === 'GraphQL errors'
          ? { errors: [{ message: 'Partial response' }] }
          : {}),
      };
      return route.fulfill({
        status: failure === 'HTTP failure' ? 500 : 200,
        contentType: 'application/json',
        body:
          JSON.stringify(failure === 'array-wrapped stream' ? [envelope] : envelope) +
          (failure === 'truncated frame' ? '\n{"data":' : ''),
      });
    });
    await page.evaluate(
      (body) => {
        history.pushState({}, '', '/reel/123456/');
        document.body.innerHTML = body;
      },
      viewer('Loading author', 'loading'),
    );
    await page.evaluate(async () => {
      await (await fetch('/api/graphql/')).text();
    });
    await page.waitForTimeout(650);
    await expect(page.locator('[data-fb-reel-date]')).toHaveCount(0);
    await expect(popup.locator('#show-date')).toBeChecked();
  });
}

test('retains network-only metadata when the display is paused and resumed', async () => {
  await openExtension();
  const popup = await openPopup();
  let requests = 0;
  await page.route('https://www.facebook.com/api/graphql/', (route) => {
    requests++;
    return route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({ data: story('123456') }),
    });
  });
  await page.evaluate(
    (body) => {
      history.pushState({}, '', '/reel/123456/');
      document.body.innerHTML = body;
    },
    viewer('Network author', 'network'),
  );
  await page.evaluate(async () => {
    await (await fetch('/api/graphql/')).text();
  });
  await expect(page.locator('[data-fb-reel-date]')).toContainText('15 ottobre 2026');
  await popup.locator('#show-date').uncheck();
  await expect(page.locator('[data-fb-reel-date]')).toHaveCount(0);
  await popup.locator('#show-date').check();
  await expect(page.locator('[data-fb-reel-date]')).toContainText('15 ottobre 2026');
  expect(requests).toBe(1);
});

test('uses the browser timezone rather than forcing Italian time', async () => {
  await openExtension('en-US', 'America/New_York');
  await expect(page.locator('[data-fb-reel-date]')).toContainText('9:16:03 AM');
  await expect(page.locator('[data-fb-reel-date]')).not.toContainText('15:16:03');
  await expect(page.locator('[data-fb-reel-date] time')).not.toHaveAttribute(
    'title',
    /GMT|UTC/,
  );
});

test('saves a local frame and metadata, opens a new tab and confirms removal', async () => {
  const publication = story();
  Object.assign(publication.attachments[0]!.media, {
    playable_duration_in_ms: 17589,
    video_view_count: 427,
    feedback: {
      likers: { count: 0 },
      unified_reactors: { count: 20 },
      total_comment_count: 155,
    },
  });
  await openExtension('it-IT', 'Europe/Rome', publication);
  let popup = await openPopup();
  await expect(popup.locator('#saved-tab')).toHaveText('Reel salvati (0)');
  await popup.locator('#saved-tab').click();
  await expect(popup.locator('#empty')).toBeVisible();
  const button = page.locator('[data-fb-reel-save] button');
  await expect(button).toHaveText('Salva Reel');
  await page.evaluate(async () => {
    const video = document.querySelector('video')!;
    const canvas = document.createElement('canvas');
    canvas.width = 180;
    canvas.height = 320;
    const ctx = canvas.getContext('2d')!;
    const gradient = ctx.createLinearGradient(0, 0, 180, 320);
    gradient.addColorStop(0, '#1c9da7');
    gradient.addColorStop(1, '#153569');
    video.muted = true;
    video.srcObject = canvas.captureStream(10);
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 180, 320);
    ctx.fillStyle = '#ffcb73';
    ctx.beginPath();
    ctx.arc(90, 136, 39, 0, 2 * Math.PI);
    ctx.fill();
    await video.play();
  });
  await button.click();
  await expect(page.getByRole('status')).toHaveText('Reel salvato su questo dispositivo');
  await expect(button).toBeDisabled();
  await expect(button).toHaveText('Salvato');
  await expect(popup.locator('#saved-list li')).toHaveCount(1);
  await expect(popup.locator('#saved-tab')).toHaveText('Reel salvati (1)');
  await popup.close();
  await page.reload();
  await expect(button).toBeDisabled();
  popup = await openPopup();
  await expect(popup.locator('#saved-tab')).toHaveText('Reel salvati (1)');
  await popup.locator('#saved-tab').click();
  const item = popup.locator('#saved-list li');
  await expect(item.locator('img')).toHaveAttribute('src', /^data:image\/webp;base64,/);
  await expect(item.locator('time')).toContainText('Salvato il');
  await expect(item).toContainText('0:18');
  await expect(item).toContainText('Mi piace 0');
  await expect(item).toContainText('Commenti 155');
  await expect(item).toContainText('Visualizzazioni 427');
  await expect(item.locator('.author-name')).toHaveAttribute(
    'href',
    'https://www.facebook.com/profile.php?id=10001',
  );
  await popup.screenshot({ path: test.info().outputPath('saved-it.png') });
  const newPage = context.waitForEvent('page');
  await item.locator('.actions a').click();
  const opened = await newPage;
  await expect(opened).toHaveURL(page.url());
  await expect(opened.locator('[data-fb-reel-save] button')).toBeDisabled();
  await item.getByRole('button').click();
  await expect(popup.getByRole('dialog')).toBeVisible();
  await popup.getByRole('button', { name: 'Annulla' }).click();
  await expect(item).toHaveCount(1);
  await expect(popup.locator('#saved-tab')).toHaveText('Reel salvati (1)');
  await item.getByRole('button').click();
  await popup.getByRole('dialog').getByRole('button', { name: 'Rimuovi' }).click();
  await expect(popup.locator('#empty')).toBeVisible();
  await expect(popup.locator('#saved-tab')).toHaveText('Reel salvati (0)');
  await expect(button).toBeEnabled();
  await expect(opened.locator('[data-fb-reel-save] button')).toBeEnabled();
});

test('moves the save button independently and saves undated Reels in reverse order', async () => {
  await openExtension();
  const popup = await openPopup();
  const host = page.locator('[data-fb-reel-save]');
  const button = host.locator('button');
  await popup.locator('#save-control').click();
  await popup.locator('[data-position=author]').click();
  await expect(host).toHaveAttribute('data-position', 'author');
  await expect(
    page.locator('[data-fb-reel-date] + [data-fb-reel-save-slot]'),
  ).toHaveCount(1);
  const date = (await page.locator('[data-fb-reel-date]').boundingBox())!;
  expect((await button.boundingBox())!.y).toBeGreaterThan(date.y + date.height);
  await popup.locator('[data-position=bottom]').click();
  await expect(host).toHaveAttribute('data-position', 'bottom');
  await expect(page.locator('[data-fb-reel-date]')).toHaveAttribute(
    'data-position',
    'author',
  );
  await popup.locator('#date-control').click();
  await popup.locator('[data-position=bottom]').click();
  await expect(page.locator('[data-fb-reel-date]')).toHaveAttribute(
    'data-position',
    'bottom',
  );
  const label = (await page.locator('[data-fb-reel-date]').boundingBox())!;
  const save = (await button.boundingBox())!;
  expect(save.y).toBeGreaterThan(label.y + label.height);
  expect(save.y + save.height).toBeLessThan(720);
  await popup.locator('#show-date').uncheck();
  await expect(page.locator('[data-fb-reel-date]')).toHaveCount(0);
  await button.click();
  await expect(button).toBeDisabled();
  await page.evaluate(
    (body) => {
      history.pushState({}, '', '/reel/999/?ref=test');
      document.body.innerHTML = body;
    },
    viewer('Secondo autore', 'second'),
  );
  await expect(button).toBeEnabled();
  await button.click();
  await expect(button).toBeDisabled();
  await popup.locator('#show-save').uncheck();
  await expect(host).toHaveCount(0);
  await expect(popup.locator('#saved-tab')).toHaveText('Reel salvati (2)');
  await popup.locator('#saved-tab').click();
  const rows = popup.locator('#saved-list li');
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText('Secondo autore');
  await expect(rows.first().locator('p')).toHaveCount(0);
  await expect(rows.first()).not.toContainText('—');
  await expect(rows.first().locator('.actions a')).toHaveAttribute(
    'href',
    'https://www.facebook.com/reel/999/',
  );
  await popup.locator('#settings-tab').click();
  await popup.locator('#show-save').check();
  await expect(button).toBeDisabled();
});

test('uses explicit player counts and keeps total reactions separate from likes', async () => {
  await openExtension();
  const popup = await openPopup();
  await page.evaluate(() => {
    document
      .querySelector('.player')!
      .insertAdjacentHTML(
        'beforeend',
        '<span aria-label="4.971 commenti">4.971</span><span hidden aria-label="921 likes">921</span><span aria-label="1.2K likes">1.2K</span><span aria-label="5.002 visualizzazioni">5.002</span>',
      );
  });
  await page.route('https://www.facebook.com/api/graphql/', (route) =>
    route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({
        data: {
          video_id: '5532624203628819',
          fb_reel_react_button: {
            story: { feedback: { unified_reactors: { count: 345 } } },
          },
          length_in_second: 67,
        },
      }),
    }),
  );
  await expect(page.locator('[data-fb-reel-save] button')).toBeVisible();
  await page.evaluate(async () => {
    const delivered = new Promise<void>((resolve) => {
      function onRecords({ data }: MessageEvent) {
        if (data?.channel !== 'facebook-reel-date/v1' || data.type !== 'records') return;
        if (
          !data.records.some((record: { reactions?: number }) => record.reactions === 345)
        )
          return;
        window.removeEventListener('message', onRecords);
        resolve();
      }
      window.addEventListener('message', onRecords);
    });
    await (await fetch('/api/graphql/')).text();
    await delivered;
  });
  await page.locator('[data-fb-reel-save] button').click();
  await popup.locator('#saved-tab').click();
  const row = popup.locator('#saved-list li');
  await expect(row).toContainText('Reazioni 345');
  await expect(row).not.toContainText('Mi piace');
  await expect(row).toContainText(
    'Commenti ' + new Intl.NumberFormat('it-IT').format(4971),
  );
  await expect(row).toContainText(
    'Visualizzazioni ' + new Intl.NumberFormat('it-IT').format(5002),
  );
  await expect(row).toContainText('1:07');
});

test('keeps the entire save button clickable under an author in a clipped footer', async () => {
  await openExtension();
  await page.addStyleTag({
    content:
      '.author-row{max-height:40px;overflow:hidden;align-items:flex-start;transform:translateZ(0)} .footer{bottom:22px} .footer p{display:none}',
  });
  await page.locator('.player').evaluate((node) => {
    node.insertAdjacentHTML('beforeend', '<button aria-label="Commenta">0</button>');
  });
  const popup = await openPopup();
  await popup.locator('[data-position=top]').click();
  await popup.locator('#save-control').click();
  await popup.locator('[data-position=author]').click();
  await expect(popup.locator('.save-sample svg')).toBeVisible();
  const host = page.locator('[data-fb-reel-save]');
  await expect(host).toHaveAttribute('data-position', 'author');
  const button = host.locator('button');
  await expect(button.locator('svg')).toBeVisible();
  const name = (await page.locator('.author h2').boundingBox())!;
  const bounds = (await button.boundingBox())!;
  const row = (await page.locator('.author-row').boundingBox())!;
  expect(bounds.y).toBeGreaterThan(name.y + name.height);
  expect(bounds.y + bounds.height).toBeGreaterThan(row.y + row.height);
  await page.screenshot({ path: test.info().outputPath('author-save.png') });
  await button.click({ position: { x: bounds.width / 2, y: bounds.height - 2 } });
  await expect(button).toHaveText('Salvato');
  // When the progress bar leaves no space below, the button goes above the name.
  await page.addStyleTag({ content: '.footer { bottom: 1px; }' });
  await expect
    .poll(async () => {
      const current = (await button.boundingBox())!;
      const heading = (await page.locator('.author h2').boundingBox())!;
      return current.y + current.height < heading.y;
    })
    .toBe(true);
  await popup.locator('#saved-tab').click();
  await expect(popup.locator('#saved-list li p')).toHaveText('Commenti 0');
  await page.evaluate(() => history.pushState({}, '', '/watch/'));
  await expect(host).toHaveCount(0);
  await expect(page.locator('[data-fb-reel-save-slot]')).toHaveCount(0);
});

test('rotates support prompts every five seconds and keeps external choices behind a dialog', async () => {
  await openExtension();
  const popup = await context.newPage();
  await popup.setViewportSize({ width: 510, height: 600 });
  await popup.clock.install({ time: new Date('2026-01-01T10:00:00Z') });
  await popup.clock.pauseAt(new Date('2026-01-01T10:01:00Z'));
  await popup.goto(`${origin}/popup.html`);
  const bar = popup.locator('.support');
  const prompt = bar.locator('strong:not([aria-hidden])');
  await expect(prompt).not.toBeEmpty();
  await expect(bar).toBeInViewport({ ratio: 1 });
  await expect(bar.locator('.star')).toHaveCSS('animation-name', 'rd-star');
  await expect(bar.locator('.heart')).toHaveCSS('animation-name', 'rd-heart');
  const lines = new Set([await prompt.textContent()]);
  await popup.clock.fastForward(4_999);
  expect(lines.has(await prompt.textContent())).toBe(true);
  await popup.clock.fastForward(1);
  expect(lines.has(await prompt.textContent())).toBe(false);
  lines.add(await prompt.textContent());
  for (let i = 2; i < 10; i++) {
    await popup.clock.fastForward(5_000);
    lines.add(await prompt.textContent());
  }
  expect(lines.size).toBe(10);
  const last = await prompt.textContent();
  await popup.getByRole('button', { name: 'Vota' }).click();
  const modal = popup.getByRole('dialog');
  await expect(modal).toContainText('sempre gratuita e senza pubblicità');
  await expect(modal.getByRole('link')).toHaveAttribute(
    'href',
    `https://chromewebstore.google.com/detail/${new URL(origin).hostname}/reviews`,
  );
  await popup.clock.fastForward(5_000);
  expect(await prompt.textContent()).toBe(last);
  await modal.locator('.switch').click();
  await expect(modal.getByRole('link')).toHaveCount(2);
  await expect(modal.getByText('Buy Me a Coffee')).toHaveAttribute(
    'href',
    'https://www.buymeacoffee.com/BngvwuqA0',
  );
  await expect(modal.getByText('Ko-fi')).toHaveAttribute(
    'href',
    'https://ko-fi.com/I3I710CYT8',
  );
  await popup.screenshot({ path: test.info().outputPath('support.png') });
  await popup.keyboard.press('Escape');
  await expect(popup.locator('#rate')).toBeFocused();
  await popup.emulateMedia({ reducedMotion: 'reduce' });
  await expect(bar.locator('.heart')).toHaveCSS('animation-name', 'none');
  await popup.clock.fastForward(5_000);
  expect(await prompt.textContent()).not.toBe(last);
  await popup.locator('#saved-tab').click();
  await expect(bar).toBeInViewport({ ratio: 1 });
  await popup.locator('#coffee').click();
  await expect(modal.getByRole('link')).toHaveCount(2);
  await modal.getByRole('button', { name: 'Chiudi' }).click();
  await expect(modal).toBeHidden();
});

test('exports a local XLS with typed identifiers, dates, links and optional metrics', async () => {
  await openExtension();
  const popup = await openPopup();
  await popup.locator('#saved-tab').click();
  await expect(popup.locator('#empty')).toBeVisible();
  const button = popup.getByRole('button', { name: 'Esporta in Excel (.xls)' });
  await expect(button).toBeHidden();
  const id = '1234567890123456789';
  const url = `https://www.facebook.com/reel/${id}/`;
  const authorUrl = 'https://www.facebook.com/creator/';
  const savedAt = Date.UTC(2026, 0, 10, 9, 30);
  await popup.evaluate(
    async ({ id, url, savedAt, authorUrl }) => {
      await chrome.storage.local.set({
        ['savedReel:' + id]: {
          videoId: id,
          author: '=1+2',
          url,
          savedAt,
          authorUrl,
          likes: 0,
          reactions: 4,
          views: 132,
          duration: 12.5,
        },
        'savedReel:12': {
          videoId: '12',
          author: 'Caffè',
          url: 'https://www.facebook.com/reel/12/',
          savedAt: savedAt - 1000,
          comments: 0,
        },
        'savedReel:13': {
          videoId: '13',
          author: 'Invalid',
          url: 'https://example.org/',
          savedAt,
        },
      });
    },
    { id, url, savedAt, authorUrl },
  );
  await expect(popup.locator('#saved-list li')).toHaveCount(2);
  await expect(button).toBeInViewport({ ratio: 1 });
  await popup.screenshot({ path: test.info().outputPath('library-export.png') });
  await context.setOffline(true);
  // Rome has already crossed midnight, even though the UTC date is still March 23.
  await popup.clock.setFixedTime(new Date('2026-03-23T23:30:00Z'));
  const download = popup.waitForEvent('download', { timeout: 5000 });
  await button.click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('reels-24-03-2026.xls');
  const bytes = await readFile(await file.path());
  expect(bytes.subarray(0, 8).toString('hex')).toBe('d0cf11e0a1b11ae1');
  const book = read(bytes);
  const sheet = book.Sheets['Reel salvati']!;
  const rows = utils.sheet_to_json(sheet, { header: 1, defval: null });
  expect(rows).toHaveLength(3);
  expect(rows[1]).toEqual([
    '=1+2',
    url,
    expect.any(Number),
    authorUrl,
    13,
    0,
    4,
    null,
    132,
    id,
  ]);
  expect(rows[2]).toEqual([
    'Caffè',
    'https://www.facebook.com/reel/12/',
    expect.any(Number),
    null,
    null,
    null,
    null,
    0,
    null,
    '12',
  ]);
  expect(sheet['A2'].f).toBeUndefined();
  expect(sheet['B2'].l?.Target).toBe(url);
  expect(sheet['C2'].w).toBe('2026-01-10 10:30:00');
  expect(sheet['D2'].l?.Target).toBe(authorUrl);
});

test('uses the US local export date and rounds durations down below half a second', async () => {
  await openExtension('en-US', 'America/New_York');
  const popup = await openPopup();
  await popup.clock.setFixedTime(new Date('2026-03-23T23:30:00Z'));
  await popup.evaluate(() =>
    chrome.storage.local.set({
      'savedReel:42': {
        videoId: '42',
        author: 'Creator',
        url: 'https://www.facebook.com/reel/42/',
        savedAt: Date.UTC(2026, 0, 10),
        duration: 12.49,
      },
    }),
  );
  await popup.locator('#saved-tab').click();
  const download = popup.waitForEvent('download', { timeout: 5000 });
  await popup.locator('#export-xls').click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('reels-03-23-2026.xls');
  const workbook = read(await readFile(await file.path()));
  expect(workbook.Sheets['Saved Reels']!['E2']).toMatchObject({ t: 'n', v: 12 });
});
