import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { resolve } from 'node:path';

const PHOTO_FILE = resolve(process.cwd(), 'public/icons/icon-192.png');

/** The first-visit guide opens by itself and can cover the page. Close it before a test acts. */
async function closeGuide(page: Page): Promise<void> {
  const close = page.getByRole('button', { name: 'Close guide' });
  await close.waitFor({ state: 'visible', timeout: 1500 }).catch(() => {});
  if (await close.isVisible().catch(() => false)) await close.click();
  await expect(page.locator('.guide-panel')).toHaveCount(0);
}

async function openApp(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.getByRole('navigation', { name: 'Views' })).toBeVisible();
  await closeGuide(page);
}

function viewLink(page: Page, name: string) {
  return page.getByRole('navigation', { name: 'Views' }).getByRole('link', { name, exact: true });
}

/** The My robots link shows a count after its label, for example "My robots 1". */
function robotsLink(page: Page) {
  return page.getByRole('navigation', { name: 'Views' }).getByRole('link', { name: /^My robots/ });
}

const READY_STATUS = {
  providers: { gemini: true, groq: false, openrouter: false, exa: false },
  modes: { code: true, vex: true, blend: true, search: false, scan: true, design: false },
  searchWith: null,
};

type MockAnswer =
  | Record<string, unknown>
  | ((call: number) => Record<string, unknown> | Promise<Record<string, unknown>>);

/** Pretend the AI server is ready for photo scans and answer scans from the given queue. */
async function mockScan(page: Page, answers: MockAnswer[]): Promise<{ calls: () => number }> {
  let calls = 0;
  await page.route('**/api/ai/status', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(READY_STATUS) }),
  );
  await page.route('**/api/ai/scan', async (route) => {
    calls += 1;
    const answer = answers[Math.min(calls, answers.length) - 1];
    const body = typeof answer === 'function' ? await answer(calls) : answer;
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  });
  return { calls: () => calls };
}

async function uploadPhoto(page: Page): Promise<void> {
  await viewLink(page, 'Photo scan').click();
  await expect(page.locator('.photo-view')).toBeVisible();
  await page.getByLabel('Upload a photo').setInputFiles(PHOTO_FILE);
  await expect(page.locator('img.photo-preview')).toBeVisible();
}

test('a slow first try shows progress, retries by itself, and then shows the parts', async ({ page }) => {
  const api = await mockScan(page, [
    async () => {
      // Hold the first answer past the 4 second progress step so the text change is easy to see.
      await new Promise((done) => setTimeout(done, 5500));
      return { ok: false, code: 'provider_error', error: 'Google Gemini returned an error (503). Busy.' };
    },
    {
      ok: true,
      parts: [{ partId: 'v5-motor', count: 2, confidence: 'high', region: [100, 100, 300, 300] }],
      provider: 'gemini (test model)',
    },
  ]);
  await openApp(page);
  await uploadPhoto(page);

  await page.getByRole('button', { name: 'Scan with AI' }).click();
  const busy = page.locator('.photo-busy');
  await expect(busy).toContainText('Sending the photo to the AI…');
  await expect(busy).toContainText('Looking for VEX parts…', { timeout: 8000 });
  await expect(busy).toContainText('The AI did not answer. Trying again…', { timeout: 8000 });
  await expect(busy).toHaveCount(0, { timeout: 8000 });

  await expect(page.locator('.scan-row')).toContainText('V5 Smart Motor');
  await expect(page.locator('.scan-row .stepper span')).toHaveText('2');
  await expect(page.locator('.scan-provider')).toContainText('Scanned by: gemini (test model)');
  await expect(page.locator('img.photo-preview')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Scan with AI' })).toBeEnabled();
  expect(api.calls()).toBe(2);
});

test('a failed scan keeps the photo and Try again scans again without an upload', async ({ page }) => {
  const api = await mockScan(page, [
    { ok: false, code: 'provider_error', error: 'Google Gemini returned an error (503). Busy.' },
    { ok: false, code: 'provider_error', error: 'Google Gemini gave an empty answer (STOP).' },
    { ok: true, parts: [{ partId: 'gear', count: 1, confidence: 'medium' }], provider: 'gemini (test model)' },
  ]);
  await openApp(page);
  await uploadPhoto(page);
  const photoSrc = await page.locator('img.photo-preview').getAttribute('src');

  await page.getByRole('button', { name: 'Scan with AI' }).click();
  const alert = page.locator('.photo-left .notice.error');
  await expect(alert).toContainText('Google Gemini gave an empty answer (STOP).', { timeout: 10_000 });
  await expect(alert).toContainText('Your photo is still here. Press Try again to scan it again.');
  expect(api.calls()).toBe(2); // one automatic retry, then stop
  await expect(page.locator('img.photo-preview')).toHaveAttribute('src', photoSrc!);
  await expect(page.locator('.scan-row')).toHaveCount(0);

  const tryAgain = page.getByRole('button', { name: 'Try again' });
  await expect(tryAgain).toBeEnabled();
  await tryAgain.click();
  await expect(page.locator('.scan-row')).toContainText('Gear', { timeout: 10_000 });
  await expect(page.locator('img.photo-preview')).toHaveAttribute('src', photoSrc!);
  await expect(page.locator('.photo-left .notice.error')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Scan with AI' })).toBeVisible();
  expect(api.calls()).toBe(3);
});

test('a missing vision key fails once and keeps the photo', async ({ page }) => {
  const api = await mockScan(page, [
    {
      ok: false,
      code: 'no_provider',
      error: 'Photo scan needs a vision AI key. Add GEMINI_API_KEY (free tier) or GROQ_API_KEY on the server.',
    },
  ]);
  await openApp(page);
  await uploadPhoto(page);
  await page.getByRole('button', { name: 'Scan with AI' }).click();
  const alert = page.locator('.photo-left .notice.error');
  await expect(alert).toContainText('Photo scan needs a vision AI key.');
  await expect(alert).toContainText('Your photo is still here. Press Try again to scan it again.');
  expect(api.calls()).toBe(1);
  await expect(page.locator('img.photo-preview')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Try again' })).toBeEnabled();
});

test('the photo stays after a view change and a reload until the user removes it', async ({ page }) => {
  await mockScan(page, [{ ok: true, parts: [], provider: 'gemini (test model)' }]);
  await openApp(page);
  await uploadPhoto(page);
  const photoSrc = await page.locator('img.photo-preview').getAttribute('src');
  expect(photoSrc).toMatch(/^data:image\/jpeg/);

  // Leave for the Builder and come back: the photo is still in the scanner.
  await viewLink(page, 'Builder').click();
  await viewLink(page, 'Photo scan').click();
  await expect(page.locator('img.photo-preview')).toHaveAttribute('src', photoSrc!);
  await expect(page.locator('.photo-right .panel-head p')).toContainText('Your photo is still here.');
  await expect(page.locator('.photo-tips')).toHaveCount(0);

  // Reload the Photo scan link: the tab kept the photo.
  await page.reload();
  await closeGuide(page);
  await expect(page.locator('img.photo-preview')).toHaveAttribute('src', photoSrc!);
  const stored = await page.evaluate(
    () => JSON.parse(sessionStorage.getItem('vexlab.scanPhoto.v1') || 'null') as { robotId?: string; image?: string } | null,
  );
  expect(stored?.image).toBe(photoSrc);
  expect(stored?.robotId).toBeTruthy();

  // Remove photo clears the screen and the tab copy.
  await page.getByRole('button', { name: 'Remove photo' }).click();
  await expect(page.locator('img.photo-preview')).toHaveCount(0);
  await expect(page.locator('.photo-empty')).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.getItem('vexlab.scanPhoto.v1'))).toBeNull();

  // The removed photo does not come back after a reload.
  await page.reload();
  await closeGuide(page);
  await expect(page.locator('img.photo-preview')).toHaveCount(0);
});

test('the kept photo stays with its robot and does not show on a new robot', async ({ page }) => {
  await mockScan(page, [{ ok: true, parts: [], provider: 'gemini (test model)' }]);
  await openApp(page);
  await uploadPhoto(page);
  const photoSrc = await page.locator('img.photo-preview').getAttribute('src');

  // Make a new robot and open Photo scan: the first robot's photo must not follow.
  await robotsLink(page).click();
  await page.locator('.robots-head-actions').getByRole('button', { name: '+ New robot' }).click();
  await viewLink(page, 'Photo scan').click();
  await expect(page.locator('.photo-view')).toBeVisible();
  await expect(page.locator('img.photo-preview')).toHaveCount(0);
  await expect(page.locator('.photo-empty')).toBeVisible();

  // Open the first robot again: its photo is still there.
  await robotsLink(page).click();
  const firstRobot = page.locator('.robot-card').filter({ has: page.getByRole('heading', { name: 'My First Robot' }) });
  await firstRobot.getByRole('button', { name: 'Open', exact: true }).click();
  await viewLink(page, 'Photo scan').click();
  await expect(page.locator('img.photo-preview')).toHaveAttribute('src', photoSrc!);
});
