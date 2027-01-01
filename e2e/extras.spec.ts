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
    page.getByRole('button', { name: 'Save all robots to a file' }).click(),
  ]);
  await expect(page.locator('.toast')).toContainText('Saved all robots to a file (1 robot and 1 restore point).');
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
    .locator('input[type="file"][aria-label="Choose a file with robots to add"]')
    .setInputFiles({ name: download.suggestedFilename(), mimeType: 'application/json', buffer: Buffer.from(text, 'utf8') });
  await expect(page.locator('.toast')).toContainText('Added 1 robot from the file.');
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

test('My robots says where work is saved and shows when the last backup file was saved', async ({ page, context }) => {
  await openApp(page);
  await openView(page, 'My robots');

  const note = page.locator('.robots-save-note');
  await expect(note).toBeVisible();
  await expect(note.getByRole('heading', { name: 'Where is my work saved?' })).toBeVisible();
  await expect(note).toContainText('Your work is saved in this browser on this device.');
  await expect(note).toContainText('If you sign in to Sync, your robots also save to your account.');
  await expect(note).toContainText('A backup file is your own copy that you can keep.');
  const status = note.locator('.robots-backup-status');
  await expect(status).toHaveText('Last backup file saved on this device: Not yet');

  // The backup buttons use plain words.
  const saveButton = page.getByRole('button', { name: 'Save all robots to a file' });
  await expect(saveButton).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add robots from a file' })).toBeVisible();

  // A second tab is read-only, and it sees the new backup time without a reload.
  const second = await context.newPage();
  await second.goto('/#view=robots');
  await closeGuide(second);
  const secondNote = second.locator('.robots-save-note');
  await expect(secondNote).toContainText('This tab is read-only.');
  await expect(secondNote.locator('.robots-backup-status')).toContainText('Not yet');

  // Saving a backup file shows the time at once in both tabs, and the time stays after a reload.
  const [download] = await Promise.all([page.waitForEvent('download'), saveButton.click()]);
  expect(download.suggestedFilename()).toMatch(/^vexlab-backup-\d{4}-\d{2}-\d{2}\.json$/);
  await expect(status).toContainText('Last backup file saved on this device:');
  await expect(status).not.toContainText('Not yet');
  await expect(status).toContainText(/\d{1,2}:\d{2}/);
  await expect(secondNote.locator('.robots-backup-status')).toContainText('Last backup file saved on this device:');
  await expect(secondNote.locator('.robots-backup-status')).not.toContainText('Not yet');
  await second.close();

  await page.reload();
  await closeGuide(page);
  await openView(page, 'My robots');
  await expect(page.locator('.robots-backup-status')).toContainText('Last backup file saved on this device:');
  await expect(page.locator('.robots-backup-status')).not.toContainText('Not yet');
});

test('My robots warns when browser storage is full instead of saying work is saved', async ({ page }) => {
  // Make browser storage reject robot and chat saves, like a full or blocked store.
  await page.addInitScript(() => {
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === 'vexlab.v1' || key === 'vexlab.chats.v1') throw new DOMException('QuotaExceededError');
      return setItem.call(this, key, value);
    };
  });
  await openApp(page);
  await openView(page, 'My robots');
  const note = page.locator('.robots-save-note');
  await expect(note).toHaveClass(/saving-off/);
  await expect(note).toContainText('Browser storage is full or blocked, so changes here do not save.');
  await expect(note).toContainText('Use Save all robots to a file to keep a copy of your work.');
  await expect(note).not.toContainText('Your work is saved in this browser');
  await expect(note.locator('.robots-backup-status')).toHaveText('Last backup file saved on this device: Not yet');
  await expect(page.locator('.topbar .saved')).toContainText('Not saved');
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

test('keyboard part moves wait while a dialog is open', async ({ page }) => {
  await openApp(page);
  await addFirstLibraryPart(page, 'motor');
  const placed = page.locator('.placed').first();
  const before = await placed.getAttribute('aria-label');
  expect(before).toContain('column 1, row 1');
  await placed.focus();
  await page.keyboard.press('Enter');

  // Open the Sync window and press keys with focus inside the dialog. The part must stay put.
  await page.locator('button.sync-btn').click();
  const dialog = page.getByRole('dialog', { name: 'Sync your phone and computer' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Sign in', exact: true }).first().click();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Delete');
  await expect(page.locator('.placed')).toHaveCount(1);
  await expect(placed).toHaveAttribute('aria-label', before as string);
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(dialog).toHaveCount(0);

  // After the dialog closes, the arrow key moves the selected part again.
  await page.keyboard.press('ArrowRight');
  await expect(placed).toHaveAttribute('aria-label', /column 2, row 1/);
});

test('a dry run started from the guide takes the arrow keys, not the selected part', async ({ page }) => {
  await openApp(page);
  await addFirstLibraryPart(page, 'motor');

  // Save a driver-control program so the guide can start a Builder dry run.
  await openView(page, 'Programs');
  await page.getByRole('button', { name: 'Import or paste code' }).first().click();
  const panel = page.locator('[aria-label="Import or paste code"]');
  await expect(panel).toBeVisible();
  await panel.getByPlaceholder('Imported program').fill('Dry run demo');
  await panel.locator('textarea').fill(
    [
      'from vex import *',
      '',
      'brain = Brain()',
      'left_motor = Motor(Ports.PORT1)',
      'right_motor = Motor(Ports.PORT2)',
      'controller = Controller()',
      '',
      'def driver_control():',
      '    while True:',
      '        left_motor.set_velocity(controller.axis3.position(), PERCENT)',
      '        right_motor.set_velocity(controller.axis2.position(), PERCENT)',
      '        left_motor.spin(FORWARD)',
      '        right_motor.spin(FORWARD)',
      '        wait(20, MSEC)',
      '',
      'def autonomous():',
      '    pass',
      '',
      'competition = Competition(driver_control, autonomous)',
    ].join('\n'),
  );
  await panel.getByRole('button', { name: 'Save to Programs' }).click();
  await expect(page.locator('.toast')).toContainText('Saved to Programs as');

  // Back in Builder, select the placed motor, then start the dry run from the guide.
  await openView(page, 'Builder');
  const placed = page.locator('.placed').first();
  const before = await placed.getAttribute('aria-label');
  await placed.focus();
  await page.keyboard.press('Enter');
  await page.locator('.topbar').getByRole('button', { name: 'Guide' }).click();
  const guide = page.locator('.guide-panel');
  await expect(guide).toBeVisible();
  await guide.getByRole('button', { name: /Dry run the code/ }).click();
  await guide.getByRole('button', { name: 'Dry run a saved program' }).click();
  await expect(page.locator('.dryrun-bar')).toBeVisible();
  await expect(guide).toHaveCount(0);

  // The arrow keys and Delete must not move or remove the selected part during the dry run.
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Delete');
  await expect(page.locator('.placed')).toHaveCount(1);
  await expect(placed).toHaveAttribute('aria-label', before as string);
});

test('Programs downloads a ready VEXcode project file for VEXcode V5 and VEXcode IQ', async ({ page }) => {
  await openApp(page);

  // Start from the V5 test drive template and save a program that fits it.
  await openView(page, 'My robots');
  await page.getByRole('button', { name: 'Use template' }).first().click();
  await expect(page.getByLabel('Robot name')).toHaveValue('V5 test drive');
  await openView(page, 'Programs');
  await page.getByRole('button', { name: 'Import or paste code' }).first().click();
  const panel = page.locator('[aria-label="Import or paste code"]');
  await expect(panel).toBeVisible();
  await panel.getByPlaceholder('Imported program').fill('Square Drive');
  await panel.locator('textarea').fill(
    [
      'from vex import *',
      '',
      'brain = Brain()',
      'left_drive = Motor(Ports.PORT1, GearSetting.RATIO_18_1, True)',
      'right_drive = Motor(Ports.PORT2, GearSetting.RATIO_18_1, False)',
      'gyro = Inertial(Ports.PORT3)',
      'drivetrain = SmartDrive(left_drive, right_drive, gyro, 319.19, 295, 40, MM, 1)',
      'drivetrain.drive_for(FORWARD, 100, MM, 50, PERCENT)',
    ].join('\n'),
  );
  await panel.getByRole('button', { name: 'Save to Programs' }).click();
  await expect(page.locator('.toast')).toContainText('Saved to Programs as');

  // The hint says which file VEXcode V5 opens.
  const hint = page.locator('.program-vexcode-hint');
  await expect(hint).toContainText('Download VEXcode project saves a .v5python file.');
  await expect(hint).toContainText('In VEXcode V5, select File > Open and pick the file.');

  // Download VEXcode project makes a .v5python file with the code inside.
  const [v5Download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download VEXcode project' }).click(),
  ]);
  expect(v5Download.suggestedFilename()).toBe('Square-Drive.v5python');
  const v5Path = await v5Download.path();
  expect(v5Path).toBeTruthy();
  const v5 = JSON.parse(await readFile(v5Path as string, 'utf8')) as Record<string, unknown>;
  expect(v5.mode).toBe('Text');
  expect(v5.platform).toBe('V5');
  expect(v5.targetBrainGen).toBe('First');
  expect(v5.textLanguage).toBe('python');
  expect(v5.textContent).toContain('drivetrain.drive_for(FORWARD, 100, MM, 50, PERCENT)');

  // Download .py still gives the plain code file.
  const [pyDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download .py', exact: true }).click(),
  ]);
  expect(pyDownload.suggestedFilename()).toBe('Square-Drive.py');
  const pyPath = await pyDownload.path();
  expect(await readFile(pyPath as string, 'utf8')).toContain('brain = Brain()');

  // The IQ test drive template gives an IQ project file with the IQ 2nd gen fields.
  await openView(page, 'My robots');
  await page.getByRole('button', { name: 'Use template' }).nth(2).click();
  await expect(page.getByLabel('Robot name')).toHaveValue('IQ test drive');
  await openView(page, 'Programs');
  await page.getByRole('button', { name: 'Import or paste code' }).first().click();
  await panel.getByPlaceholder('Imported program').fill('IQ Square Drive');
  await panel.locator('textarea').fill(
    [
      'from vex import *',
      '',
      'brain = Brain()',
      'left_drive = Motor(Ports.PORT1, 1.0, True)',
      'right_drive = Motor(Ports.PORT2, 1.0, False)',
      'gyro = Gyro(Ports.PORT3)',
      'drivetrain = SmartDrive(left_drive, right_drive, gyro, 200, 173, 76, MM, 1)',
      'drivetrain.drive_for(FORWARD, 100, MM, 50, PERCENT)',
    ].join('\n'),
  );
  await panel.getByRole('button', { name: 'Save to Programs' }).click();
  await expect(page.locator('.toast')).toContainText('Saved to Programs as');
  await expect(hint).toContainText('Download VEXcode project saves a .iqpython file.');
  await expect(hint).toContainText('In VEXcode IQ, select File > Open and pick the file.');

  const [iqDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download VEXcode project' }).click(),
  ]);
  expect(iqDownload.suggestedFilename()).toBe('IQ-Square-Drive.iqpython');
  const iqPath = await iqDownload.path();
  expect(iqPath).toBeTruthy();
  const iq = JSON.parse(await readFile(iqPath as string, 'utf8')) as Record<string, unknown>;
  expect(iq.mode).toBe('Text');
  expect(iq.platform).toBe('IQ');
  expect(iq.targetBrainGen).toBe('Second');
  expect(iq.textContent).toContain('drivetrain.drive_for(FORWARD, 100, MM, 50, PERCENT)');
});

test('Programs loads a VEXcode V5 project file, rebuilds the robot, and explains a Blocks file', async ({ page }) => {
  await openApp(page);

  // Use the V5 test drive template, then open the import panel.
  await openView(page, 'My robots');
  await page.getByRole('button', { name: 'Use template' }).first().click();
  await expect(page.getByLabel('Robot name')).toHaveValue('V5 test drive');
  await openView(page, 'Programs');
  await page.getByRole('button', { name: 'Import or paste code' }).first().click();
  const panel = page.locator('[aria-label="Import or paste code"]');
  const fileInput = panel.locator('input[type="file"]');

  // A Blocks file gets a clear note instead of being saved as code.
  await fileInput.setInputFiles({
    name: 'Drive.v5blocks',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ mode: 'Blocks', cpp: 'int main(){}' })),
  });
  await expect(panel.locator('.program-import-error')).toContainText('Blocks project');
  await expect(panel.locator('textarea')).toHaveValue('');

  // An IQ project on a V5 robot gets a clear refusal and does not fill the code box.
  await fileInput.setInputFiles({
    name: 'IQ-Drive.iqpython',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({ mode: 'Text', textContent: 'from vex import *\n', textLanguage: 'python', platform: 'IQ' }),
    ),
  });
  await expect(panel.locator('.program-import-error')).toContainText('VEXcode IQ project');
  await expect(panel.locator('textarea')).toHaveValue('');

  // A VEXcode V5 Python project fills the code box and the name box.
  const projectCode = [
    'from vex import *',
    '',
    'brain = Brain()',
    'left_motor = Motor(Ports.PORT1, GearSetting.RATIO_18_1, True)',
    'right_motor = Motor(Ports.PORT2, GearSetting.RATIO_18_1, False)',
    'gyro = Inertial(Ports.PORT3)',
    'bumper = Bumper(brain.three_wire_port.b)',
    'drivetrain = SmartDrive(left_motor, right_motor, gyro, 319.19, 295, 40, MM, 1)',
    'print("from VEXcode")',
  ].join('\n');
  const project = JSON.stringify({
    mode: 'Text',
    hardwareTarget: 'brain',
    textContent: `${projectCode}\n`,
    textLanguage: 'python',
    robotConfig: [],
    slot: 0,
    platform: 'V5',
    sdkVersion: '20240802.15.00.00',
    appVersion: '4.64.0',
    fileFormat: '2.0.0',
    targetBrainGen: 'First',
    v5SoundsEnabled: false,
  });
  await fileInput.setInputFiles({
    name: 'Square-Drive.v5python',
    mimeType: 'application/json',
    buffer: Buffer.from(project),
  });
  await expect(panel.locator('textarea')).toHaveValue(/from VEXcode/);
  await expect(panel.getByPlaceholder('Imported program')).toHaveValue('Square-Drive');
  await expect(panel.locator('.program-import-notice')).toContainText('Loaded "Square-Drive.v5python"');
  await expect(panel.locator('.program-import-error')).toHaveCount(0);

  // The preview says what saving will do to the Builder robot.
  const robotPreview = panel.locator('.program-import-robot');
  await expect(robotPreview).toContainText(
    'Save to rebuild the Builder robot: 2 motors, 2 sensors, and a SmartDrive drivetrain.',
  );
  await expect(robotPreview).toContainText('Parts use Ports 1, 2, 3 and 3-wire port B.');

  await panel.getByRole('button', { name: 'Save to Programs' }).click();
  await expect(page.locator('.toast')).toContainText(
    'Saved to Programs as "Square-Drive" and rebuilt the robot: 2 motors, 2 sensors, and a SmartDrive drivetrain.',
  );
  await expect(page.locator('.program-detail')).toContainText('from VEXcode');

  // The Builder robot now has the Brain, Battery, two wheels, two motors, gyro, and bumper.
  await openView(page, 'Builder');
  await expect(page.locator('.placed')).toHaveCount(8);
  await expect(page.locator('.placed-port')).toHaveText(['P1', 'P2', 'P3']);
  await expect
    .poll(async () =>
      page.evaluate(() => {
        const state = JSON.parse(localStorage.getItem('vexlab.v1') || 'null') as {
          robots?: { id: string; parts?: { partId: string; port: string; role?: string; threeWirePort?: string }[] }[];
          currentId?: string;
        } | null;
        const robot = state?.robots?.find((r) => r.id === state.currentId);
        const motors = (robot?.parts ?? [])
          .filter((p) => p.partId === 'v5-motor')
          .map((p) => `${p.port}:${p.role ?? ''}`)
          .join(',');
        const bumper = (robot?.parts ?? []).find((p) => p.partId === 'bumper')?.threeWirePort ?? '';
        return `${motors}|${bumper}`;
      }),
    )
    .toBe('1:left,2:right|b');
  const hardware = await page.evaluate(() => {
    const state = JSON.parse(localStorage.getItem('vexlab.v1') || 'null') as {
      robots?: { id: string; hardware?: Record<string, unknown> }[];
      currentId?: string;
    } | null;
    return state?.robots?.find((r) => r.id === state.currentId)?.hardware;
  });
  expect(hardware).toMatchObject({
    wheelSize: 319.19,
    trackWidth: 295,
    gearRatio: 1,
    cartridge: 'green',
    reverseLeft: true,
    reverseRight: false,
  });
});

test('Programs asks before it downloads a VEXcode project with code check problems', async ({ page }) => {
  await openApp(page);
  await openView(page, 'Programs');
  await page.getByRole('button', { name: 'Import or paste code' }).first().click();
  const panel = page.locator('[aria-label="Import or paste code"]');
  await panel.getByPlaceholder('Imported program').fill('Broken Drive');
  await panel.locator('textarea').fill('from vex import *\n\nbrain = Brain()\nghost.spin(FORWARD)\n');
  await panel.getByRole('button', { name: 'Save to Programs' }).click();
  await expect(page.locator('.toast')).toContainText('Saved to Programs as');

  // The first press warns about the code check problems and asks for a second press.
  await page.getByRole('button', { name: 'Download VEXcode project' }).click();
  const confirm = page.locator('.program-confirm');
  await expect(confirm).toContainText('Code check found 1 problem.');
  await expect(confirm).toContainText('download the VEXcode project as it is');
  const anyway = page.getByRole('button', { name: 'Download anyway' });
  await expect(anyway).toBeVisible();

  // The second press downloads the project file, then the button gets its normal label back.
  const [download] = await Promise.all([page.waitForEvent('download'), anyway.click()]);
  expect(download.suggestedFilename()).toBe('Broken-Drive.v5python');
  const filePath = await download.path();
  expect(filePath).toBeTruthy();
  const project = JSON.parse(await readFile(filePath as string, 'utf8')) as Record<string, unknown>;
  expect(project.platform).toBe('V5');
  expect(project.textContent).toContain('ghost.spin(FORWARD)');
  await expect(page.getByRole('button', { name: 'Download VEXcode project' })).toBeVisible();
  await expect(page.locator('.program-confirm')).toHaveCount(0);

  // The .py button uses the same warning, then downloads the plain code file.
  await page.getByRole('button', { name: 'Download .py', exact: true }).click();
  await expect(confirm).toContainText('download the .py file as it is');
  const [pyDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download anyway' }).click(),
  ]);
  expect(pyDownload.suggestedFilename()).toBe('Broken-Drive.py');
  await expect(page.getByRole('button', { name: 'Download .py', exact: true })).toBeVisible();
  await expect(page.locator('.program-confirm')).toHaveCount(0);
});

test('the Sync window warns when server storage is temporary and offers a backup', async ({ page }) => {
  // Pretend the server uses a temporary disk, like the Render free plan.
  await page.route('**/api/sync/storage', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, persistent: false }) }),
  );
  await openApp(page);
  await page.locator('button.sync-btn').click();
  const dialog = page.getByRole('dialog', { name: 'Sync your phone and computer' });
  await expect(dialog).toBeVisible();
  const warning = dialog.locator('.sync-warning');
  await expect(warning).toBeVisible();
  await expect(warning).toContainText('Temporary storage: accounts can be erased');
  await expect(warning).toContainText('restart, sleep, or update');
  await expect(warning).toContainText('use Add robots from a file in My robots');
  await expect(warning).toContainText('Site owner: attach a persistent disk');

  // The backup button saves a full backup file and tells the user it is ready.
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    warning.getByRole('button', { name: 'Save all robots to a file' }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^vexlab-backup-\d{4}-\d{2}-\d{2}\.json$/);
  const filePath = await download.path();
  expect(filePath).toBeTruthy();
  const backup = JSON.parse(await readFile(filePath as string, 'utf8')) as { app: string; robots: unknown[] };
  expect(backup.app).toBe('VEX Lab');
  expect(Array.isArray(backup.robots)).toBe(true);
  await expect(warning.locator('.sync-warning-note')).toContainText('File saved to this device');

  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(dialog).toHaveCount(0);

  // A backup saved from the Sync warning also sets the backup time in My robots.
  await openView(page, 'My robots');
  await expect(page.locator('.robots-backup-status')).toContainText('Last backup file saved on this device:');
  await expect(page.locator('.robots-backup-status')).not.toContainText('Not yet');
});

test('the Sync window shows no storage warning when server storage is persistent', async ({ page }) => {
  await page.route('**/api/sync/storage', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, persistent: true }) }),
  );
  await openApp(page);
  const replied = page.waitForResponse((res) => res.url().endsWith('/api/sync/storage'));
  await page.locator('button.sync-btn').click();
  const dialog = page.getByRole('dialog', { name: 'Sync your phone and computer' });
  await expect(dialog).toBeVisible();
  await replied;
  await expect(dialog.locator('input[name="username"]')).toBeVisible();
  await expect(dialog.locator('.sync-warning')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(dialog).toHaveCount(0);
});
