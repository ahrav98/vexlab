import test from 'node:test';
import assert from 'node:assert/strict';
import { APP_VIEWS, hashForView, isShareHash, viewFromHash, viewUrlFor } from '../src/viewUrl.ts';

test('viewFromHash reads known views and falls back to Builder', () => {
  assert.equal(viewFromHash(''), 'builder');
  assert.equal(viewFromHash('#'), 'builder');
  assert.equal(viewFromHash('#view=plan'), 'plan');
  assert.equal(viewFromHash('view=robots'), 'robots');
  assert.equal(viewFromHash('#view=programs'), 'programs');
  assert.equal(viewFromHash('#view=ai&extra=1'), 'ai');
  assert.equal(viewFromHash('#view=unknown'), 'builder');
  assert.equal(viewFromHash('#view='), 'builder');
  assert.equal(viewFromHash('#share=abcdef'), 'builder');
  assert.equal(viewFromHash('#foo=bar'), 'builder');
  for (const view of APP_VIEWS) {
    assert.equal(viewFromHash(hashForView(view)), view, `round-trip ${view}`);
  }
});

test('hashForView keeps Builder clean and adds a view hash for other views', () => {
  assert.equal(hashForView('builder'), '');
  assert.equal(hashForView('plan'), '#view=plan');
  assert.equal(hashForView('photo'), '#view=photo');
  assert.equal(hashForView('design'), '#view=design');
  assert.equal(hashForView('ai'), '#view=ai');
  assert.equal(hashForView('programs'), '#view=programs');
  assert.equal(hashForView('robots'), '#view=robots');
});

test('viewUrlFor keeps the path and query, replaces a view hash, and leaves share links alone', () => {
  assert.equal(viewUrlFor('plan', 'https://vexlab.test/app/?x=1#view=ai'), 'https://vexlab.test/app/?x=1#view=plan');
  assert.equal(viewUrlFor('plan', 'https://vexlab.test/'), 'https://vexlab.test/#view=plan');
  assert.equal(viewUrlFor('builder', 'https://vexlab.test/app/?x=1#view=plan'), 'https://vexlab.test/app/?x=1');
  assert.equal(viewUrlFor('builder', 'https://vexlab.test/'), 'https://vexlab.test/');
  assert.equal(
    viewUrlFor('builder', 'https://vexlab.test/#share=abc123'),
    'https://vexlab.test/#share=abc123',
    'a share link keeps its hash so the share handler can open it',
  );
  assert.equal(viewUrlFor('plan', 'https://vexlab.test/#share=abc123'), 'https://vexlab.test/#share=abc123');
});

test('isShareHash finds only share links', () => {
  assert.equal(isShareHash('#share=abc'), true);
  assert.equal(isShareHash('share=abc'), true);
  assert.equal(isShareHash('#view=plan'), false);
  assert.equal(isShareHash(''), false);
  assert.equal(isShareHash('#share'), false);
});
