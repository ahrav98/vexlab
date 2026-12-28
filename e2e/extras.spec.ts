import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';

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

/** Open a view from the top bar by its link text. */
async function openView(page: Page, name: string): Promise<void> {
  await page.getByRole('navigation', { name: 'Views' }).getByRole('link', { name }).click();
}

/** Add the first part that matches a library search. Returns the new placed part count. */
async function addFirstLibraryPart(page: Page, searchText: string): Promise<void> {
  const before = await page.locator('.placed-art').count();
  const search = page.getByRole('searchbox', { name: 'Search parts' });
  await search.fill(searchText);
  const first = page.locator('.lib-item').first();
  await expect(first).toBeVisible();
  await first.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.placed-art')).toHaveCount(before + 1);
}

test('restore points: save, restore, and delete a named point', async ({ page }) => {
  await openApp(page);
  await expect(page.locator('.placed-art')).toHaveCount(0);
  await addFirstLibraryPart(page, 'motor');

  // Save a named restore point of the robot with one part.
  await page.getByRole('button', { name: 'Restore points' }).click();
  const dialog = page.getByRole('dialog', { name: 'Restore points' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText('No restore points yet')).toBeVisible();
  await dialog.getByLabel('Name this restore point').fill('One motor');
  await dialog.getByRole('button', { name: 'Save restore point' }).click();
  await expect(page.locator('.toast')).toContainText('Saved restore point "One motor".');
  const list = dialog.getByRole('list', { name: 'Saved restore points' });
  await expect(list).toContainText('One motor');
  await expect(list).toContainText('1 part');
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(dialog).toHaveCount(0);

  // Add a second part, then restore the point that has one part.
  await addFirstLibraryPart(page, 'motor');
  await page.getByRole('button', { name: 'Restore points' }).click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Restore One motor' }).click();
  await expect(page.locator('.toast')).toContainText('Restored "One motor".');
  await expect(page.locator('.placed-art')).toHaveCount(1);
  // The app kept the robot as it was before the restore as an automatic point.
  await expect(list).toContainText('Before restore');
  await expect(list).toContainText('2 parts');

  // Delete the named point and keep the automatic one.
  await dialog.getByRole('button', { name: 'Delete One motor' }).click();
  await dialog.getByRole('button', { name: 'Yes, delete' }).click();
  await expect(page.locator('.toast')).toContainText('Restore point deleted.');
  await expect(list).not.toContainText('One motor');
  await expect(list).toContainText('Before restore');
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(dialog).toHaveCount(0);
});

test('backup saves restore points and loads added robots back with them', async ({ page }) => {
  await openApp(page);

  // Make a robot with a part and one named restore point.
  const nameInput = page.getByLabel('Robot name');
  await nameInput.fill('Backup Bot');
  await nameInput.blur();
  await addFirstLibraryPart(page, 'motor');

  await page.getByRole('button', { name: 'Restore points' }).click();
  const dialog = page.getByRole('dialog', { name: 'Restore points' });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('Name this restore point').fill('Backup point');
  await dialog.getByRole('button', { name: 'Save restore point' }).click();
  await expect(page.locator('.toast')).toContainText('Saved restore point "Backup point".');
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(dialog).toHaveCount(0);

  // Save the backup file from My robots.
  await openView(page, 'My robots');
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Save backup' }).click(),
  ]);
  await expect(page.locator('.toast')).toContainText('Backup saved with 1 robot and 1 restore point.');
  expect(download.suggestedFilename()).toMatch(/^vexlab-backup-\d{4}-\d{2}-\d{2}\.json$/);
  const filePath = await download.path();
  expect(filePath).toBeTruthy();
  const text = await readFile(filePath as string, 'utf8');

  const backup = JSON.parse(text) as {
    app: string;
    version: number;
    exportedAt: string;
    robots: { id: string; name: string; parts: unknown[] }[];
    chats: Record<string, unknown>;
    paths: Record<string, unknown>;
    versions: Record<string, { name: string; parts?: unknown; robot: { parts: unknown[] } }[]>;
  };
  expect(backup.app).toBe('VEX Lab');
  expect(backup.version).toBe(2);
  expect(typeof backup.exportedAt).toBe('string');
  expect(Object.keys(backup).sort()).toEqual(['app', 'chats', 'exportedAt', 'paths', 'robots', 'version', 'versions']);
  expect(backup.robots).toHaveLength(1);
  const savedRobot = backup.robots[0];
  expect(savedRobot.name).toBe('Backup Bot');
  expect(savedRobot.parts).toHaveLength(1);
  const points = backup.versions[savedRobot.id];
  expect(Array.isArray(points)).toBe(true);
  expect(points.some((point) => point.name === 'Backup point')).toBe(true);
  const point = points.find((item) => item.name === 'Backup point');
  expect(point?.robot.parts).toHaveLength(1);

  // Load the same file back. It adds a copy with a new id and keeps its restore points.
  await page
    .locator('input[type="file"][aria-label="Load backup file"]')
    .setInputFiles({ name: download.suggestedFilename(), mimeType: 'application/json', buffer: Buffer.from(text, 'utf8') });
  await expect(page.locator('.toast')).toContainText('Added 1 robot from the backup.');
  // The loaded copy opens in the Builder with its one part.
  await expect(nameInput).toHaveValue('Backup Bot (2)');
  await expect(page.locator('.placed-art')).toHaveCount(1);

  // The new robot kept the restore point from the backup file.
  await page.getByRole('button', { name: 'Restore points' }).click();
  await expect(dialog).toBeVisible();
  const loadedList = dialog.getByRole('list', { name: 'Saved restore points' });
  await expect(loadedList).toContainText('Backup point');
  await expect(loadedList).toContainText('1 part');
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(dialog).toHaveCount(0);

  // My robots now holds the original robot and the loaded copy.
  await openView(page, 'My robots');
  await expect(page.locator('.robot-card')).toHaveCount(2);
  await expect(page.locator('.robot-card').filter({ hasText: 'Backup Bot (2)' })).toHaveCount(1);
});

test('the printable design sheet opens in a new tab with parts and ports', async ({ page, context }) => {
  await openApp(page);

  // Start from the V5 test drive template: Brain, Battery, two drive motors, wheels, and a gyro.
  await openView(page, 'My robots');
  await page.getByRole('button', { name: 'Use template' }).first().click();
  await expect(page.locator('.toast')).toContainText('Started "V5 test drive" from a template.');
  await expect(page.getByLabel('Robot name')).toHaveValue('V5 test drive');

  // The compact Design sheet button in the top bar opens a print-ready tab.
  // (The Inspector in the Builder also has a full-width "Print design sheet" button.)
  const designSheetButton = page.locator('.topbar button.wiring-sheet-compact');
  await expect(designSheetButton).toBeVisible();
  const [sheet] = await Promise.all([
    context.waitForEvent('page'),
    designSheetButton.click(),
  ]);
  await sheet.waitForLoadState('domcontentloaded');
  await expect(sheet).toHaveTitle('Design sheet and build list - V5 test drive');

  await expect(sheet.getByRole('heading', { level: 1, name: 'V5 test drive' })).toBeVisible();
  for (const heading of ['Robot layout', 'Build list', 'Brain port map', 'Parts and ports', 'Robot check', 'First test steps']) {
    await expect(sheet.getByRole('heading', { name: heading, exact: true })).toBeVisible();
  }
  await expect(sheet.getByRole('button', { name: 'Print or save as PDF' })).toBeVisible();

  // The robot picture has one box for each of the seven template parts.
  await expect(sheet.locator('svg.layout-svg g.layout-part')).toHaveCount(7);

  // The build list groups the parts with counts.
  const buildTable = sheet.locator('table.build-table');
  await expect(buildTable.locator('tbody tr').filter({ hasText: 'V5 Smart Motor' })).toContainText('Left drive, Right drive');
  await expect(buildTable.locator('tbody tr').filter({ hasText: 'V5 Smart Motor' }).locator('td.qty')).toHaveText('2');
  await expect(buildTable).toContainText('V5 Robot Brain');
  await expect(buildTable).toContainText('V5 Robot Battery');
  await expect(buildTable.locator('tbody tr').filter({ hasText: 'V5 Inertial Sensor' })).toContainText('Gyro');

  // The Brain port map marks the three used ports and names the parts on them.
  const portGrid = sheet.locator('.port-grid.ports-v5');
  await expect(portGrid.locator('.port')).toHaveCount(21);
  await expect(portGrid.locator('.port.used')).toHaveCount(3);
  await expect(portGrid.locator('.port.used').filter({ hasText: 'Left drive' })).toHaveCount(1);
  await expect(portGrid.locator('.port.used').filter({ hasText: 'Right drive' })).toHaveCount(1);
  await expect(portGrid.locator('.port.used').filter({ hasText: 'Gyro' })).toHaveCount(1);

  // The parts and ports table lists each motor and sensor with its port.
  const portRows = sheet.locator('section.section').filter({ hasText: 'Parts and ports' });
  await expect(portRows).toContainText('Port 1');
  await expect(portRows).toContainText('Port 2');
  await expect(portRows).toContainText('Port 3');

  await sheet.close();
  await expect(designSheetButton).toBeVisible();
});
