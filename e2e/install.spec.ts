import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';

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

test('the Install button opens the window with short iPhone steps and the offline note', async ({ page }) => {
  await openApp(page);

  const launcher = page.getByRole('button', { name: 'Install app' });
  await launcher.click();
  const dialog = page.getByRole('dialog', { name: 'Install VEX Lab' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('Add VEX Lab to your home screen or desktop.');

  // Keyboard focus starts inside the window and Tab stays inside it.
  const closeButton = dialog.getByRole('button', { name: 'Close', exact: true });
  const topClose = dialog.getByRole('button', { name: 'Close install' });
  await expect(closeButton).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(topClose).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(closeButton).toBeFocused();

  // Short iPhone and iPad steps show on every device, so a teacher can read them to a class.
  await expect(dialog.getByRole('heading', { name: 'On iPhone and iPad' })).toBeVisible();
  await expect(dialog).toContainText('Tap the Share button in Safari');
  await expect(dialog).toContainText('Scroll down and tap Add to Home Screen.');
  await expect(dialog).toContainText('Tap Add.');

  // Offline use: the note says what still works and what needs internet.
  await expect(dialog).toContainText('Offline — AI needs internet');
  await expect(dialog).toContainText('Builder, Path planner, Programs checks, and dry runs work without internet after the first visit.');
  await expect(dialog).toContainText('AI chat, Photo scan, AI design, Sync, and web search need a connection.');

  // Escape closes the window and puts focus back on the Install button.
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(launcher).toBeFocused();

  // The Close button closes it too, and focus goes back to the Install button.
  await launcher.click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(launcher).toBeFocused();
});

test('the Install app button uses the browser install prompt and confirms the install', async ({ page }) => {
  await openApp(page);

  // Pretend the browser offered its install prompt.
  await page.evaluate(() => {
    const win = window as unknown as { __installPrompts?: number };
    win.__installPrompts = 0;
    const event = new Event('beforeinstallprompt') as Event & {
      prompt: () => Promise<void>;
      userChoice: Promise<{ outcome: string }>;
    };
    event.prompt = async () => {
      win.__installPrompts = (win.__installPrompts ?? 0) + 1;
    };
    event.userChoice = Promise.resolve({ outcome: 'accepted' });
    window.dispatchEvent(event);
  });

  const launcher = page.getByRole('button', { name: 'Install app' });
  await launcher.click();
  const dialog = page.getByRole('dialog', { name: 'Install VEX Lab' });
  const installButton = dialog.getByRole('button', { name: 'Install app' });
  await expect(installButton).toBeVisible();
  await expect(installButton).toBeFocused();
  await installButton.click();

  await expect(dialog.getByRole('status')).toContainText('VEX Lab is installed on this device.');
  await expect(dialog.getByRole('status')).toContainText('Open it from your home screen, app list, or Dock.');
  await expect(dialog.getByRole('button', { name: 'Install app' })).toHaveCount(0);
  // Focus stays inside the window after the Install app button goes away.
  const closeButton = dialog.getByRole('button', { name: 'Close', exact: true });
  await expect(closeButton).toBeFocused();
  expect(await page.evaluate(() => (window as unknown as { __installPrompts?: number }).__installPrompts)).toBe(1);

  await closeButton.click();
  await expect(dialog).toHaveCount(0);
  await expect(launcher).toBeFocused();
});

test('on a phone the Install button shares the name row and the Install window fits', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  await openApp(page);

  const launchers = page.getByRole('button', { name: 'Install app' });
  await expect(launchers).toHaveCount(1);
  await expect(launchers).toBeVisible();

  const layout = await page.evaluate(() => {
    const visible = (el: Element) => (el as HTMLElement).offsetParent !== null;
    const buttons = [...document.querySelectorAll('.topbar-actions .btn')].filter(visible);
    const rows = new Set(buttons.map((el) => Math.round(el.getBoundingClientRect().top)));
    const topbar = document.querySelector('.topbar') as HTMLElement;
    const mid = document.querySelector('.topbar-mid') as HTMLElement;
    const install = document.querySelector('.install-btn-mid') as HTMLElement;
    const footWide = document.querySelector('.canvas-foot .foot-wide');
    const footPhone = document.querySelector('.canvas-foot .foot-phone');
    return {
      buttonRows: rows.size,
      topbarHeight: Math.round(topbar.getBoundingClientRect().height),
      installInNameRow: Math.abs(install.getBoundingClientRect().top - mid.getBoundingClientRect().top) < 20,
      overflow: document.documentElement.scrollWidth - window.innerWidth,
      footWideHidden: footWide ? getComputedStyle(footWide).display === 'none' : null,
      footPhoneVisible: footPhone ? getComputedStyle(footPhone).display !== 'none' : false,
    };
  });
  // Top bar buttons sit in one horizontal scrolling row on a phone.
  expect(layout.buttonRows).toBe(1);
  // 44px buttons keep the top bar compact; guard against it growing again.
  expect(layout.topbarHeight).toBeLessThan(270);
  expect(layout.installInNameRow).toBe(true);
  expect(layout.overflow).toBeLessThanOrEqual(0);
  // The phone help line shows alone; the desktop keyboard line stays hidden.
  expect(layout.footWideHidden).toBe(true);
  expect(layout.footPhoneVisible).toBe(true);

  await launchers.click();
  const dialog = page.getByRole('dialog', { name: 'Install VEX Lab' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('On iPhone and iPad');
  await expect(dialog).toContainText('Offline — AI needs internet');
  const box = await dialog.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  expect(box!.y + box!.height).toBeLessThanOrEqual(844);
  await context.close();
});

test('on a phone every top bar tab is at least 44px high and wide and the tabs fit in two rows', async ({ browser }) => {
  // Check an upright phone and a sideways phone.
  const phones = [
    { layout: 'upright', width: 390, height: 844, maxRows: 2 },
    { layout: 'sideways', width: 844, height: 390, maxRows: 1 },
  ];
  for (const phone of phones) {
    const context = await browser.newContext({
      viewport: { width: phone.width, height: phone.height },
      isMobile: true,
      hasTouch: true,
    });
    const page = await context.newPage();
    await openApp(page);

    const layout = await page.evaluate(() => {
      const tabs = [...document.querySelectorAll<HTMLElement>('nav.tabs .tab')];
      const rects = tabs.map((el) => el.getBoundingClientRect());
      return {
        count: tabs.length,
        labels: tabs.map((el) => el.querySelector('.tab-short')?.textContent?.trim() ?? ''),
        minHeight: Math.min(...rects.map((r) => r.height)),
        minWidth: Math.min(...rects.map((r) => r.width)),
        rows: new Set(rects.map((r) => Math.round(r.top))).size,
        longHidden: tabs.every((el) => getComputedStyle(el.querySelector('.tab-long') as HTMLElement).display === 'none'),
        right: Math.max(...rects.map((r) => r.right)),
        width: window.innerWidth,
        overflow: document.documentElement.scrollWidth - window.innerWidth,
      };
    });
    expect(layout.count, phone.layout).toBe(7);
    expect(layout.labels, phone.layout).toEqual(['Builder', 'Planner', 'Photo', 'Design', 'AI', 'Programs', 'Robots']);
    expect(layout.minHeight, phone.layout).toBeGreaterThanOrEqual(44);
    expect(layout.minWidth, phone.layout).toBeGreaterThanOrEqual(44);
    expect(layout.rows, phone.layout).toBeLessThanOrEqual(phone.maxRows);
    expect(layout.longHidden, phone.layout).toBe(true);
    expect(layout.right, phone.layout).toBeLessThanOrEqual(layout.width);
    expect(layout.overflow, phone.layout).toBeLessThanOrEqual(0);

    // A tap on a short label still opens its view.
    const nav = page.getByRole('navigation', { name: 'Views' });
    await nav.getByRole('link', { name: 'Photo', exact: true }).tap();
    await expect(page.locator('.photo-view')).toBeVisible();
    await context.close();
  }
});

test('on a phone every top bar action button is at least 44px high and wide', async ({ browser }) => {
  // Check an upright phone and a sideways phone.
  const phones = [
    { layout: 'upright', width: 390, height: 844 },
    { layout: 'sideways', width: 844, height: 390 },
  ];
  for (const phone of phones) {
    const context = await browser.newContext({
      viewport: { width: phone.width, height: phone.height },
      isMobile: true,
      hasTouch: true,
    });
    const page = await context.newPage();
    await openApp(page);

    // Add a part so the Design sheet button also shows in the top bar.
    const search = page.getByRole('searchbox', { name: 'Search parts' });
    await search.fill('motor');
    const first = page.locator('.lib-item').first();
    await expect(first).toBeVisible();
    await first.focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('.placed-art')).toHaveCount(1);

    const layout = await page.evaluate(() => {
      const visible = (el: HTMLElement) => el.offsetParent !== null && getComputedStyle(el).visibility !== 'hidden';
      const actions = [...document.querySelectorAll<HTMLElement>('.topbar-actions .btn')].filter(visible);
      const install = document.querySelector<HTMLElement>('.install-btn-mid');
      const buttons = [...actions, ...(install && visible(install) ? [install] : [])];
      const rects = buttons.map((el) => el.getBoundingClientRect());
      return {
        labels: buttons.map((el) => (el.textContent ?? '').trim()),
        minHeight: Math.min(...rects.map((r) => r.height)),
        minWidth: Math.min(...rects.map((r) => r.width)),
        overflow: document.documentElement.scrollWidth - window.innerWidth,
      };
    });
    for (const label of ['Sync', 'Share', 'Guide', 'Restore points', 'Trash', '+ New robot', 'Install']) {
      expect(layout.labels, `${phone.layout}: ${label}`).toContain(label);
    }
    // The Design sheet button is hidden on small phones (width 480px or less) and shown on a sideways phone.
    if (phone.layout === 'sideways') expect(layout.labels).toContain('Design sheet');
    expect(layout.minHeight, phone.layout).toBeGreaterThanOrEqual(44);
    expect(layout.minWidth, phone.layout).toBeGreaterThanOrEqual(44);
    expect(layout.overflow, phone.layout).toBeLessThanOrEqual(0);
    await context.close();
  }
});

test('offline mode shows the offline note, keeps Code Mode working, and turns off AI photo scan', async ({ page, context }) => {
  await openApp(page);
  const banner = page.locator('.offline-banner');
  await expect(banner).toHaveCount(0);

  await context.setOffline(true);
  await expect(banner).toBeVisible();
  await expect(banner).toContainText('Offline — AI needs internet.');
  await expect(banner).toContainText('Builder, Path planner, Programs checks, and dry runs still work.');
  await expect(banner).toContainText('Your work saves in this browser.');

  // AI view says AI needs internet, and Code Mode still makes code with the built-in generator.
  await viewLink(page, 'AI').click();
  await expect(page.locator('.ai-subbar .status-pill')).toHaveText('Offline — AI needs internet');
  await expect(page.locator('.ai-side .side-note')).toContainText('You are offline. AI needs internet.');
  await page.getByLabel('Message').fill('Drive forward 2 tiles');
  await page.getByRole('button', { name: 'Generate' }).click();
  const reply = page.locator('.msg.assistant').last();
  await expect(reply).toContainText('Built-in code generator');
  await expect(reply).toContainText('You are offline, so AI needs internet.');
  await expect(reply).toContainText(/drive/i);

  // Photo scan says it needs a connection and cannot start a scan.
  await viewLink(page, 'Photo scan').click();
  const photo = page.locator('.photo-view');
  await expect(photo).toContainText('Offline — AI needs internet.');
  await expect(photo).toContainText('Photo scan needs a connection.');
  await expect(page.getByRole('button', { name: 'Scan with AI' })).toBeDisabled();

  // AI design says AI needs internet, and the built-in design partner still works.
  await viewLink(page, 'AI design').click();
  await expect(page.locator('.design-view .status-pill')).toHaveText('Offline — AI needs internet');
  await page.getByLabel('Describe your robot').fill('A simple V5 robot with two drive motors');
  await page.getByRole('button', { name: 'Design robot' }).click();
  await expect(page.locator('.design-view')).toContainText('You are offline, so AI needs internet.');

  // Back online: the offline note goes away.
  await context.setOffline(false);
  await expect(banner).toHaveCount(0);
});
