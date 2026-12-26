import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';

/** The first-visit guide opens by itself and can cover the page. Close it before a test acts. */
async function closeGuide(page: Page): Promise<void> {
  const close = page.getByRole('button', { name: 'Close guide' });
  // The guide opens by itself after the first render for a fresh robot. Give it a moment to show.
  await close.waitFor({ state: 'visible', timeout: 1500 }).catch(() => {});
  if (await close.isVisible().catch(() => false)) await close.click();
  await expect(page.locator('.guide-panel')).toHaveCount(0);
}

async function openApp(page: Page, path = '/'): Promise<void> {
  await page.goto(path);
  await expect(page.getByRole('navigation', { name: 'Views' })).toBeVisible();
  await closeGuide(page);
}

test('loads, searches the part library, adds a part, and keeps it after reload', async ({ page }) => {
  await openApp(page);
  await expect(page.locator('.panel.library')).toBeVisible();

  // No match shows a clear empty state with a way out.
  const search = page.getByRole('searchbox', { name: 'Search parts' });
  await search.fill('zzzz-no-such-part');
  await expect(page.getByText('No parts match “zzzz-no-such-part”.')).toBeVisible();
  await page.getByRole('button', { name: 'Clear search' }).click();
  await expect(search).toHaveValue('');

  const placed = page.locator('.placed-art');
  const before = await placed.count();
  await search.fill('motor');
  const first = page.locator('.lib-item').first();
  await expect(first).toBeVisible();
  // A keyboard click places the part on the grid.
  await first.focus();
  await page.keyboard.press('Enter');
  await expect(placed).toHaveCount(before + 1);

  // The part is saved in this browser and comes back after a reload.
  await expect(page.locator('.topbar .saved')).toHaveText(/^Saved /);
  await page.reload();
  await closeGuide(page);
  await expect(page.locator('.placed-art')).toHaveCount(before + 1);
});

test('saves a Path planner route, keeps it in the URL view, and restores it after reload', async ({ page }) => {
  await openApp(page);
  await page.getByRole('navigation', { name: 'Views' }).getByRole('link', { name: 'Path planner' }).click();
  await expect(page).toHaveURL(/#view=plan$/);

  const nameInput = page.getByPlaceholder('Route name');
  await expect(nameInput).toBeVisible();
  await nameInput.fill('Smoke route');
  await page.getByRole('button', { name: 'Save route' }).click();
  await expect(page.locator('.toast')).toContainText('Saved route “Smoke route”.');
  await expect(page.getByRole('button', { name: 'Saved' })).toBeVisible();

  await page.reload();
  await closeGuide(page);
  await expect(page).toHaveURL(/#view=plan$/);
  await expect(page.getByPlaceholder('Route name')).toHaveValue('Smoke route');

  // Undo returns to Builder and clears the view hash.
  await page.getByRole('navigation', { name: 'Views' }).getByRole('link', { name: 'Builder' }).click();
  await expect(page).toHaveURL(/\/$/);
});

test('Path planner undo and redo work, and an open dialog blocks the route shortcuts', async ({ page }) => {
  await openApp(page);
  await page.getByRole('navigation', { name: 'Views' }).getByRole('link', { name: 'Path planner' }).click();
  const summary = page.locator('.planner-route-panel .planner-panel-head p');
  const undo = page.getByRole('button', { name: 'Undo last route edit' });
  const redo = page.getByRole('button', { name: 'Redo route edit' });
  await expect(summary).toContainText('1 waypoint');
  await expect(undo).toBeDisabled();

  await page.getByRole('button', { name: '+ Add waypoint' }).click();
  await expect(summary).toContainText('2 waypoints');
  await expect(undo).toBeEnabled();
  await page.keyboard.press('Control+z');
  await expect(summary).toContainText('1 waypoint');
  await expect(redo).toBeEnabled();
  await page.keyboard.press('Control+Shift+z');
  await expect(summary).toContainText('2 waypoints');

  // A dialog on top, such as Trash, keeps the shortcuts from changing the route behind it.
  await page.getByRole('button', { name: 'Trash', exact: true }).click();
  const trash = page.getByRole('dialog', { name: 'Trash' });
  await expect(trash).toBeVisible();
  await page.keyboard.press('Control+z');
  await trash.getByRole('button', { name: 'Close' }).click();
  await expect(trash).toHaveCount(0);
  await expect(summary).toContainText('2 waypoints');
  await expect(undo).toBeEnabled();
});

test('makes a share link in Builder', async ({ page }) => {
  await openApp(page);
  await page.getByRole('button', { name: 'Share', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Share this robot' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel('Share link')).toHaveValue(/#share=/);
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(dialog).toHaveCount(0);
});

interface ServerSyncState {
  revision: number;
  state: { robots?: unknown[]; chats?: Record<string, unknown>; versions?: Record<string, unknown> } | null;
}

async function serverState(page: Page): Promise<ServerSyncState> {
  return page.evaluate(async () => {
    const res = await fetch('/api/sync/state');
    return (await res.json()) as ServerSyncState;
  });
}

async function registerAccount(page: Page): Promise<string> {
  await page.locator('button[aria-label^="Sync settings"]').click();
  const dialog = page.getByRole('dialog', { name: 'Sync your phone and computer' });
  await expect(dialog).toBeVisible();
  const name = `e2e${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
  await dialog.getByRole('button', { name: 'Create account', exact: true }).first().click();
  await dialog.locator('input[name="username"]').fill(name);
  await dialog.locator('input[name="password"]').fill('smokepass12345');
  await dialog.locator('button[type="submit"]').click();
  await expect(page.locator('button[aria-label^="Sync settings"]')).toHaveAttribute(
    'aria-label',
    `Sync settings. Signed in as ${name}.`,
  );
  return name;
}

test('a second tab is read-only until Use this tab is pressed', async ({ page, context }) => {
  await openApp(page);
  await expect(page.locator('.topbar .saved')).toHaveText(/^Saved /);

  const second = await context.newPage();
  await openApp(second);
  const banner = second.locator('.tab-guard-banner');
  await expect(banner).toBeVisible();
  await expect(banner).toContainText('open in another tab');
  await expect(second.locator('.topbar .saved')).toHaveText('Read-only');

  await banner.getByRole('button', { name: 'Use this tab' }).click();
  await expect(second.locator('.tab-guard-banner')).toHaveCount(0);
  await expect(second.locator('.topbar .saved')).toHaveText(/^Saved /);
  await second.close();
});

test('sync leaves chats off the account until this device turns the option on', async ({ page }) => {
  await openApp(page);
  await expect(page.locator('.topbar .saved')).toHaveText(/^Saved /);
  const robotId = await page.evaluate(() => {
    const state = JSON.parse(localStorage.getItem('vexlab.v1') || 'null') as { robots: { id: string }[] };
    const id = state.robots[0].id;
    const chats = { [id]: [{ id: 'e2e-chat-1', role: 'user', mode: 'vex', content: 'hello sync', ts: 1700000000000 }] };
    localStorage.setItem('vexlab.chats.v1', JSON.stringify(chats));
    return id;
  });
  await page.reload();
  await expect(page.getByRole('navigation', { name: 'Views' })).toBeVisible();
  await closeGuide(page);

  const name = await registerAccount(page);
  await expect.poll(async () => (await serverState(page)).state?.robots?.length ?? 0, { timeout: 15_000 }).toBeGreaterThan(0);
  const before = await serverState(page);
  expect(before.state?.chats).toBeUndefined();
  expect(before.state?.versions).toBeUndefined();

  // The option is off by default. Turn it on in the Sync window.
  const checkbox = page.getByRole('checkbox', { name: 'Sync AI chats and restore points' });
  if (!(await checkbox.isVisible().catch(() => false))) {
    await page.locator('button[aria-label^="Sync settings"]').click();
  }
  await expect(checkbox).toBeVisible();
  await expect(checkbox).not.toBeChecked();
  await checkbox.check();
  await expect(checkbox).toBeChecked();

  await expect
    .poll(
      async () => {
        const state = (await serverState(page)).state;
        const list = state?.chats?.[robotId];
        return Array.isArray(list) ? list.length : 0;
      },
      { timeout: 15_000 },
    )
    .toBe(1);
  const after = await serverState(page);
  expect(JSON.stringify(after.state?.chats)).toContain('hello sync');
  expect(after.state?.versions).toEqual({});

  // The setting stays on for this device after a reload.
  await page.reload();
  await expect(page.getByRole('navigation', { name: 'Views' })).toBeVisible();
  await closeGuide(page);
  await expect(page.locator('button[aria-label^="Sync settings"]')).toHaveAttribute(
    'aria-label',
    new RegExp(`Signed in as ${name}\\.`),
  );
  await page.locator('button[aria-label^="Sync settings"]').click();
  await expect(checkbox).toBeChecked();
});

test('too-large chats and restore points do not stop robot sync', async ({ page }) => {
  await openApp(page);
  await expect(page.locator('.topbar .saved')).toHaveText(/^Saved /);
  const bytes = await page.evaluate(() => {
    const state = JSON.parse(localStorage.getItem('vexlab.v1') || 'null') as { robots: { id: string }[] };
    const chats: Record<string, unknown[]> = {};
    for (const robot of state.robots) {
      chats[robot.id] = Array.from({ length: 80 }, (_, i) => ({
        id: `big-${i}`,
        role: 'user',
        mode: 'vex',
        content: 'x'.repeat(19_900),
        ts: 1000 + i,
      }));
    }
    const raw = JSON.stringify(chats);
    localStorage.setItem('vexlab.chats.v1', raw);
    localStorage.setItem('vexlab.sync.extras.v1', '1');
    return raw.length;
  });
  expect(bytes).toBeGreaterThan(1_500_000);
  await page.reload();
  await expect(page.getByRole('navigation', { name: 'Views' })).toBeVisible();
  await closeGuide(page);

  await registerAccount(page);
  await expect(page.locator('.toast')).toContainText(
    'Chats and restore points are too large to sync. Robots and routes will still sync.',
    { timeout: 15_000 },
  );
  await expect.poll(async () => (await serverState(page)).state?.robots?.length ?? 0, { timeout: 20_000 }).toBeGreaterThan(0);
  const saved = await serverState(page);
  expect(saved.state?.chats).toBeUndefined();
  expect(saved.state?.versions).toBeUndefined();

  // The Sync window says that chats and restore points are not syncing on this device.
  await page.locator('button[aria-label^="Sync settings"]').click();
  await expect(page.locator('.sync-modal .sync-error')).toContainText(
    'Chats and restore points are too large to sync, so this device syncs robots and routes only.',
  );
});

test('after a too-large block, a remote update does not erase local unsynced chats', async ({ page, browser }) => {
  // Toast notes can appear during a reload and vanish before the next check. Record every note the page shows.
  await page.addInitScript(() => {
    const seen: string[] = [];
    (window as unknown as { __toasts?: string[] }).__toasts = seen;
    const check = () => {
      const text = document.querySelector('.toast')?.textContent || '';
      if (text && !seen.includes(text)) seen.push(text);
    };
    check();
    new MutationObserver(check).observe(document.documentElement || document, {
      childList: true,
      subtree: true,
      characterData: true,
    });
  });
  await openApp(page);
  await expect(page.locator('.topbar .saved')).toHaveText(/^Saved /);
  const robotId = await page.evaluate(() => {
    const state = JSON.parse(localStorage.getItem('vexlab.v1') || 'null') as { robots: { id: string }[] };
    const id = state.robots[0].id;
    const chats = { [id]: [{ id: 'small-1', role: 'user', mode: 'vex', content: 'small chat', ts: 1700000000000 }] };
    localStorage.setItem('vexlab.chats.v1', JSON.stringify(chats));
    localStorage.setItem('vexlab.sync.extras.v1', '1');
    return id;
  });
  await page.reload();
  await expect(page.getByRole('navigation', { name: 'Views' })).toBeVisible();
  await closeGuide(page);
  const name = await registerAccount(page);
  // Small extras upload fine, so the account now holds this small chat copy.
  await expect
    .poll(
      async () => {
        const list = (await serverState(page)).state?.chats?.[robotId];
        return Array.isArray(list) ? list.length : 0;
      },
      { timeout: 15_000 },
    )
    .toBe(1);

  // Make the local chats too large. The next push hits the size limit and falls back to robots and routes only.
  const bigBytes = await page.evaluate((id) => {
    const chats = {
      [id]: Array.from({ length: 80 }, (_, i) => ({
        id: `big-${i}`,
        role: 'user',
        mode: 'vex',
        content: 'x'.repeat(19_900),
        ts: 2000 + i,
      })),
    };
    const raw = JSON.stringify(chats);
    localStorage.setItem('vexlab.chats.v1', raw);
    return raw.length;
  }, robotId);
  expect(bigBytes).toBeGreaterThan(1_500_000);
  await page.reload();
  await expect(page.getByRole('navigation', { name: 'Views' })).toBeVisible();
  await closeGuide(page);
  await expect
    .poll(
      async () =>
        page.evaluate(() =>
          ((window as unknown as { __toasts?: string[] }).__toasts ?? []).some((text) =>
            text.includes('Chats and restore points are too large to sync.'),
          ),
        ),
      { timeout: 15_000 },
    )
    .toBe(true);
  await expect.poll(async () => (await serverState(page)).revision, { timeout: 15_000 }).toBeGreaterThanOrEqual(2);

  // A second device loads the account and renames the robot. Its upload carries no extras.
  const origin = new URL(page.url()).origin;
  const contextB = await browser.newContext();
  const pageB = await contextB.newPage();
  await pageB.goto(`${origin}/`, { waitUntil: 'domcontentloaded' });
  await expect(pageB.getByRole('navigation', { name: 'Views' })).toBeVisible();
  await closeGuide(pageB);
  await pageB.locator('button[aria-label^="Sync settings"]').click();
  const dialogB = pageB.getByRole('dialog', { name: 'Sync your phone and computer' });
  await expect(dialogB).toBeVisible();
  await dialogB.locator('input[name="username"]').fill(name);
  await dialogB.locator('input[name="password"]').fill('smokepass12345');
  await dialogB.locator('button[type="submit"]').click();
  await expect(pageB.locator('button[aria-label^="Sync settings"]')).toHaveAttribute(
    'aria-label',
    `Sync settings. Signed in as ${name}.`,
  );
  const nameB = pageB.getByLabel('Robot name');
  await nameB.fill('Remote Rename Bot');
  await nameB.blur();

  // Device A takes the renamed robot, but keeps its own large chats that could not upload.
  await expect(page.getByLabel('Robot name')).toHaveValue('Remote Rename Bot', { timeout: 15_000 });
  const localChats = await page.evaluate(() => {
    const raw = localStorage.getItem('vexlab.chats.v1') || '';
    const parsed = JSON.parse(raw) as Record<string, unknown[]>;
    return { bytes: raw.length, counts: Object.values(parsed).map((list) => (Array.isArray(list) ? list.length : 0)) };
  });
  expect(localChats.bytes).toBeGreaterThan(1_500_000);
  expect(localChats.counts).toContain(80);
  await contextB.close();
});
