import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  RECOVERY_HEADING,
  RECOVERY_HINT,
  RECOVERY_MESSAGE,
  RECOVERY_RELOAD_LABEL,
  reloadPage,
} from '../src/recovery.ts';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

test('index.html holds a hidden recovery screen with the plain words and a Reload button', () => {
  const at = html.indexOf('id="vex-recovery"');
  assert.ok(at > 0, 'the static recovery screen needs an id');
  const openTag = html.slice(html.lastIndexOf('<', at), html.indexOf('>', at) + 1);
  assert.match(openTag, /\bhidden\b/, 'the recovery screen stays hidden until a failure');
  assert.ok(html.includes(`<h1>${RECOVERY_HEADING}</h1>`));
  assert.ok(html.includes(`>${RECOVERY_MESSAGE}</p>`));
  assert.ok(html.includes(`>${RECOVERY_HINT}</p>`));
  assert.match(html, /<button[^>]*id="vex-recovery-reload"[^>]*>Reload<\/button>/);
  assert.equal(RECOVERY_RELOAD_LABEL, 'Reload');

  // The screen must look right even when the app CSS file does not load.
  assert.ok(html.includes('.vex-recovery {'));
  assert.ok(html.includes('.vex-recovery[hidden]'));
  assert.ok(html.includes('display: none !important;'));

  // It sits in #root so it is visible before the app mounts.
  const rootAt = html.indexOf('<div id="root">');
  const moduleAt = html.indexOf('type="module"');
  assert.ok(rootAt > 0 && at > rootAt && at < moduleAt);
});

test('the load guard runs before the app module and handles errors, stalls, and the Reload button', () => {
  const guardAt = html.indexOf('window.__vexlabLoadGuard');
  const moduleAt = html.indexOf('type="module"');
  assert.ok(guardAt > 0 && moduleAt > 0 && guardAt < moduleAt);

  const scriptStart = html.lastIndexOf('<script>', guardAt);
  const scriptEnd = html.indexOf('</script>', guardAt);
  const script = html.slice(scriptStart, scriptEnd);
  assert.match(script, /addEventListener\(\s*'error',\s*function \(event\) \{/);
  assert.match(script, /\},\s*true,?\s*\);/);
  assert.ok(script.includes("addEventListener('unhandledrejection'"));
  assert.ok(script.includes('window.setTimeout(show, 15000)'));
  assert.ok(script.includes("button.addEventListener('click'"));
  assert.ok(script.includes('window.location.reload()'));
  assert.ok(script.includes('window.location.href = window.location.href'));
});

test('reloadPage reloads the page and falls back to the same link when reload is blocked', () => {
  let reloads = 0;
  reloadPage({
    reload: () => {
      reloads += 1;
    },
  });
  assert.equal(reloads, 1);

  let opened = '';
  reloadPage({
    reload: () => {
      throw new Error('blocked');
    },
    get href() {
      return 'https://vex-lab.onrender.com/';
    },
    set href(value: string) {
      opened = value;
    },
  });
  assert.equal(opened, 'https://vex-lab.onrender.com/');

  // It never throws when reload and the link both fail, or when there is no window.
  assert.doesNotThrow(() =>
    reloadPage({
      reload: () => {
        throw new Error('blocked');
      },
      get href(): string {
        throw new Error('blocked');
      },
      set href(_value: string) {
        throw new Error('blocked');
      },
    }),
  );
  assert.doesNotThrow(() => reloadPage());
});
