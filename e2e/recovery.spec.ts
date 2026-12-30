import { test, expect } from '@playwright/test';
import type { Page, Route } from '@playwright/test';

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

const recoveryScreen = (page: Page) => page.locator('.vex-recovery');

test('a blocked app file shows the recovery screen, and Reload opens the app', async ({ page }) => {
  let blocked = true;
  await page.route('**/src/main.tsx*', (route) => (blocked ? route.abort() : route.continue()));

  await page.goto('/');
  const recovery = recoveryScreen(page);
  await expect(recovery).toBeVisible();
  await expect(recovery.getByRole('heading', { name: 'VEX Lab could not load' })).toBeVisible();
  await expect(recovery).toContainText('Your work is saved in this browser.');
  await expect(recovery).toContainText('Press Reload to try again.');
  await expect(page.getByRole('navigation', { name: 'Views' })).toHaveCount(0);
  const reload = recovery.getByRole('button', { name: 'Reload' });
  await expect(reload).toBeVisible();
  await expect(reload).toBeFocused();

  // Unblock the app file and press Reload. The app starts and the screen goes away.
  blocked = false;
  await reload.click();
  await expect(page.getByRole('navigation', { name: 'Views' })).toBeVisible();
  await expect(recovery).toHaveCount(0);
  await closeGuide(page);
});

test('a failed 3D view file shows the recovery screen, and work comes back after Reload', async ({ page }) => {
  await openApp(page);
  const nameInput = page.getByLabel('Robot name');
  await nameInput.fill('Saved Bot');
  await nameInput.blur();
  await expect(page.locator('.topbar .saved')).toHaveText(/^Saved /);

  // Make the 3D view file fail, like an old tab after a new version is deployed.
  let blocked = true;
  await page.route('**/src/components/Scene3D.tsx*', (route) => (blocked ? route.abort() : route.continue()));
  await page.getByRole('group', { name: 'Builder view' }).getByRole('button', { name: '3D' }).click();

  const recovery = recoveryScreen(page);
  await expect(recovery).toBeVisible();
  await expect(recovery).toContainText('Your work is saved in this browser.');
  const reload = recovery.getByRole('button', { name: 'Reload' });
  await expect(reload).toBeVisible();

  // Reload loads the app again and the robot is still there.
  blocked = false;
  await reload.click();
  await expect(page.getByRole('navigation', { name: 'Views' })).toBeVisible();
  await expect(page.getByLabel('Robot name')).toHaveValue('Saved Bot');
  await expect(recovery).toHaveCount(0);
  await closeGuide(page);
  await expect(page.locator('.placed-art')).toHaveCount(0);
});

test('the recovery screen shows when the app file never finishes loading', async ({ page }) => {
  await page.clock.install();
  let stuck: Route | null = null;
  await page.route('**/src/main.tsx*', (route) => {
    stuck = route;
  });

  await page.goto('/', { waitUntil: 'commit' });
  await expect
    .poll(() => page.evaluate(() => typeof (window as unknown as { __vexlabLoadGuard?: unknown }).__vexlabLoadGuard))
    .toBe('object');

  const recovery = recoveryScreen(page);
  await expect(recovery).toBeHidden();
  await page.clock.fastForward(16_000);
  await expect(recovery).toBeVisible();
  await expect(recovery).toContainText('Your work is saved in this browser.');
  await expect(recovery.getByRole('button', { name: 'Reload' })).toBeVisible();

  await (stuck as Route | null)?.abort().catch(() => {});
});
