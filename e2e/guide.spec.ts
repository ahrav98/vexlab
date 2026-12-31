import { test, expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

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

function openView(page: Page, name: string) {
  return page.getByRole('navigation', { name: 'Views' }).getByRole('link', { name });
}

async function openGuide(page: Page) {
  await page.locator('.topbar').getByRole('button', { name: 'Guide' }).click();
  const guide = page.locator('.guide-panel');
  await expect(guide).toBeVisible();
  return guide;
}

function missionButton(guide: Locator, name: string) {
  return guide.getByRole('group', { name: 'Guided missions' }).getByRole('button', { name, exact: true });
}

test('the guide lists all seven missions and the Path planner mission saves a route, its code, and a dry run', async ({
  page,
}) => {
  await openApp(page);

  // A template gives a ready V5 drive robot: Brain, motors with ports and roles, and wheels.
  await openView(page, 'My robots').click();
  await page.getByRole('button', { name: 'Use template' }).first().click();
  await expect(page.getByLabel('Robot name')).toHaveValue('V5 test drive');

  const guide = await openGuide(page);
  const missions = guide.getByRole('group', { name: 'Guided missions' });
  await expect(missions.getByRole('button')).toHaveCount(7);
  await expect(missions).toContainText('Distance stop');
  await expect(missions).toContainText('Path planner');
  await expect(missions).toContainText('Fix a program');

  await missionButton(guide, 'Path planner').click();
  await expect(guide.locator('.guide-progress-text')).toHaveText('2 of 5 steps done');
  await expect(guide.getByRole('heading', { name: 'Step 3 of 5' })).toBeVisible();

  // Step 3 opens the Path planner; adding a waypoint and saving the route finishes it.
  await guide.getByRole('button', { name: 'Open Path planner' }).click();
  await expect(page).toHaveURL(/#view=plan$/);
  await expect(guide).toHaveCount(0);
  await page.getByRole('button', { name: '+ Add waypoint' }).click();
  await expect(page.locator('.planner-route-panel .planner-panel-head p')).toContainText('2 waypoints');
  await page.getByRole('button', { name: 'Save route' }).click();
  await expect(page.locator('.toast')).toContainText('Saved route');
  await page.getByRole('button', { name: 'Save code to Programs' }).click();
  await expect(page.locator('.toast')).toContainText('Saved to Programs');

  // Back in Builder the guide opens again at the last step: route and code are done.
  await openView(page, 'Builder').click();
  await expect(guide).toBeVisible();
  await expect(guide.locator('.guide-progress-text')).toHaveText('4 of 5 steps done');
  await expect(guide.getByRole('heading', { name: 'Step 5 of 5' })).toBeVisible();

  // A dry run route from Path planner finishes the mission.
  await guide.getByRole('button', { name: 'Open Path planner' }).click();
  await expect(page).toHaveURL(/#view=plan$/);
  await page.getByRole('button', { name: 'Dry run route' }).click();
  await expect(page.locator('.dryrun-bar')).toBeVisible();
  await openView(page, 'Builder').click();
  await expect(guide).toBeVisible();
  await expect(guide.locator('.guide-complete')).toContainText('Mission complete! You drew a route');
});

test('the Distance stop mission adds a Distance Sensor, checks a distance program, and dry runs it', async ({ page }) => {
  await openApp(page);
  const guide = await openGuide(page);
  await missionButton(guide, 'Distance stop').click();
  await expect(guide.getByRole('heading', { name: 'Step 1 of 5' })).toBeVisible();

  // Add the Distance Sensor first. The next free Brain port is Port 1.
  await guide.getByRole('button', { name: 'Add V5 Distance Sensor' }).click();
  await expect(guide.locator('.guide-progress-text')).toHaveText('1 of 5 steps done');
  await guide.getByRole('button', { name: 'Next' }).click();
  await expect(guide.getByRole('heading', { name: 'Step 2 of 5' })).toBeVisible();

  // Build the drive base.
  await guide.getByRole('button', { name: 'Add V5 Brain' }).click();
  await guide.getByRole('button', { name: 'Add V5 motor' }).click();
  await guide.getByRole('button', { name: 'Add V5 motor' }).click();
  await guide.getByRole('button', { name: 'Add wheel' }).click();
  await guide.getByRole('button', { name: 'Add wheel' }).click();
  await expect(guide.locator('.guide-progress-text')).toHaveText('2 of 5 steps done');
  await guide.getByRole('button', { name: 'Next' }).click();
  await expect(guide.getByRole('heading', { name: 'Step 3 of 5' })).toBeVisible();

  // Auto setup gives the motors Ports 2 and 3 and keeps the sensor on Port 1.
  await guide.getByRole('button', { name: 'Set drive ports and Left/Right roles' }).click();
  await expect(guide.locator('.guide-progress-text')).toHaveText('3 of 5 steps done');

  // Save a matching distance stop program in Programs.
  await guide.getByRole('button', { name: 'Close guide' }).click();
  await openView(page, 'Programs').click();
  await page.getByRole('button', { name: 'Import or paste code' }).first().click();
  const panel = page.locator('[aria-label="Import or paste code"]');
  await expect(panel).toBeVisible();
  await panel.getByPlaceholder('Imported program').fill('Distance stop');
  await panel.locator('textarea').fill(
    [
      'from vex import *',
      '',
      'brain = Brain()',
      'left_motor = Motor(Ports.PORT2)',
      'right_motor = Motor(Ports.PORT3)',
      'distance_sensor = Distance(Ports.PORT1)',
      'drivetrain = DriveTrain(left_motor, right_motor)',
      'drivetrain.drive(FORWARD)',
      'while distance_sensor.object_distance(MM) > 100:',
      '    wait(20, MSEC)',
      'drivetrain.stop()',
    ].join('\n'),
  );
  await panel.getByRole('button', { name: 'Save to Programs' }).click();
  await expect(page.locator('.toast')).toContainText('Saved to Programs as');

  // The guide sees the saved distance program and starts a dry run from the guide.
  const reopened = await openGuide(page);
  await expect(reopened.locator('.guide-progress-text')).toHaveText('4 of 5 steps done');
  await expect(reopened.getByRole('heading', { name: 'Step 5 of 5' })).toBeVisible();
  await reopened.getByRole('button', { name: 'Dry run a saved program' }).click();
  await expect(page.locator('.dryrun-bar')).toBeVisible();
  await expect(reopened).toHaveCount(0);

  const finished = await openGuide(page);
  await expect(finished.locator('.guide-complete')).toContainText(
    'Mission complete! Your robot drives until the Distance Sensor sees an object.',
  );
});

test('the Fix a program mission adds a broken example, fixes it with Quick fix, and dry runs it', async ({ page }) => {
  await openApp(page);

  // Save an unrelated clean program first, so Programs already has a program when the example is added.
  await openView(page, 'Programs').click();
  await page.getByRole('button', { name: 'Import or paste code' }).first().click();
  const importPanel = page.locator('[aria-label="Import or paste code"]');
  await expect(importPanel).toBeVisible();
  await importPanel.getByPlaceholder('Imported program').fill('UNRELATED');
  await importPanel.locator('textarea').fill(
    [
      'from vex import *',
      'brain = Brain()',
      'motor = Motor(Ports.PORT1)',
      'motor.spin_for(FORWARD, 360, DEGREES, 50, PERCENT)',
    ].join('\n'),
  );
  await importPanel.getByRole('button', { name: 'Save to Programs' }).click();
  await expect(page.locator('.toast')).toContainText('Saved to Programs as');
  await expect(page.locator('.program-row.active')).toContainText('UNRELATED');

  const guide = await openGuide(page);
  await missionButton(guide, 'Fix a program').click();
  await expect(guide.getByRole('heading', { name: 'Step 1 of 4' })).toBeVisible();

  // Add a Brain and two motors, then set their ports and roles.
  await guide.getByRole('button', { name: 'Add V5 Brain' }).click();
  await guide.getByRole('button', { name: 'Add V5 motor' }).click();
  await guide.getByRole('button', { name: 'Add V5 motor' }).click();
  await expect(guide.locator('.guide-progress-text')).toHaveText('1 of 4 steps done');
  await guide.getByRole('button', { name: 'Next' }).click();
  await guide.getByRole('button', { name: 'Set drive ports and Left/Right roles' }).click();
  await expect(guide.locator('.guide-progress-text')).toHaveText('2 of 4 steps done');
  await guide.getByRole('button', { name: 'Close guide' }).click();

  // Dry running the unrelated program does not finish the dry-run step of this mission.
  await openView(page, 'Programs').click();
  await expect(page.locator('.program-row.active')).toContainText('UNRELATED');
  await page.getByRole('button', { name: 'Dry run on grid' }).click();
  await expect(page.locator('.dryrun-bar')).toBeVisible();
  const early = await openGuide(page);
  await expect(early.locator('.guide-progress-text')).toHaveText('2 of 4 steps done');
  await expect(early.getByRole('heading', { name: 'Step 3 of 4' })).toBeVisible();

  // The example opens selected in Programs, with code check problems, and closes the guide.
  await early.getByRole('button', { name: 'Add broken example' }).click();
  await expect(page).toHaveURL(/#view=programs$/);
  await expect(guide).toHaveCount(0);
  await expect(page.locator('.program-row.active')).toContainText('Program 1');
  const check = page.locator('.code-check');
  await expect(check).toContainText('before you save or download');
  await expect(page.locator('.code-warnings')).toContainText('from vex import *');

  // Quick fix repairs every problem without AI.
  await page.getByRole('button', { name: 'Quick fix' }).click();
  const diff = page.getByRole('region', { name: 'Proposed code fix' });
  await expect(diff).toBeVisible();
  await diff.getByRole('button', { name: 'Use this fix' }).click();
  await expect(check).toContainText('No problems found');
  await expect(page.locator('.code-undo-btn')).toBeVisible();

  // The guide now counts the fix as done and dry runs the fixed program, not the unrelated first program.
  const reopened = await openGuide(page);
  await expect(reopened.locator('.guide-progress-text')).toHaveText('3 of 4 steps done');
  await expect(reopened.getByRole('heading', { name: 'Step 4 of 4' })).toBeVisible();
  await reopened.getByRole('button', { name: 'Dry run a saved program' }).click();
  await expect(page.locator('.dryrun-bar')).toBeVisible();
  await expect(reopened).toHaveCount(0);

  const finished = await openGuide(page);
  await expect(finished.locator('.guide-complete')).toContainText(
    'Mission complete! You found code problems, fixed them, and dry ran the fixed program.',
  );
});

test('the Fix a program mission counts a broken program fixed by hand in Programs', async ({ page }) => {
  await openApp(page);
  const guide = await openGuide(page);
  await missionButton(guide, 'Fix a program').click();
  await guide.getByRole('button', { name: 'Add V5 Brain' }).click();
  await guide.getByRole('button', { name: 'Add V5 motor' }).click();
  await guide.getByRole('button', { name: 'Add V5 motor' }).click();
  await guide.getByRole('button', { name: 'Next' }).click();
  await guide.getByRole('button', { name: 'Set drive ports and Left/Right roles' }).click();
  await guide.getByRole('button', { name: 'Next' }).click();
  await guide.getByRole('button', { name: 'Add broken example' }).click();
  await expect(page).toHaveURL(/#view=programs$/);
  await expect(page.locator('.code-check')).toContainText('before you save or download');

  // Fix the code by hand and save it. Manual edits keep no undo record, so the guide tracks this fix.
  await page.getByRole('button', { name: 'Edit code' }).click();
  const editor = page.locator('.program-editor-textarea');
  await expect(editor).toBeVisible();
  await editor.fill(
    [
      'from vex import *',
      '',
      'brain = Brain()',
      'left_motor = Motor(Ports.PORT1)',
      'right_motor = Motor(Ports.PORT2)',
      'left_motor.spin_for(FORWARD, 360, DEGREES, 50, PERCENT)',
      'right_motor.spin_for(FORWARD, 360, DEGREES, 50, PERCENT)',
    ].join('\n'),
  );
  await expect(page.locator('.program-edit-check')).toContainText('Code check: no problems found.');
  await page.getByRole('button', { name: 'Save code' }).click();
  await expect(page.locator('.code-check')).toContainText('No problems found');
  await expect(page.locator('.code-undo-btn')).toHaveCount(0);

  // A later clean edit must keep the fix counted for this session.
  await page.getByRole('button', { name: 'Edit code' }).click();
  await editor.fill(
    [
      'from vex import *',
      '',
      'brain = Brain()',
      'left_motor = Motor(Ports.PORT1)',
      'right_motor = Motor(Ports.PORT2)',
      'left_motor.spin_for(FORWARD, 360, DEGREES, 50, PERCENT)',
      'right_motor.spin_for(FORWARD, 360, DEGREES, 50, PERCENT)',
      '# Drive forward one turn',
    ].join('\n'),
  );
  await expect(page.locator('.program-edit-check')).toContainText('Code check: no problems found.');
  await page.getByRole('button', { name: 'Save code' }).click();
  await expect(page.locator('.code-check')).toContainText('No problems found');
  await expect(page.locator('.code-undo-btn')).toHaveCount(0);

  const reopened = await openGuide(page);
  await expect(reopened.locator('.guide-progress-text')).toHaveText('3 of 4 steps done');
  await expect(reopened.getByRole('heading', { name: 'Step 4 of 4' })).toBeVisible();
});
