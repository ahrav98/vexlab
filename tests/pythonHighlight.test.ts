import test from 'node:test';
import assert from 'node:assert/strict';
import { tokenizePythonLine } from '../src/pythonHighlight.ts';

function kinds(line: string) {
  return tokenizePythonLine(line)
    .filter((t) => t.kind !== 'plain')
    .map((t) => [t.kind, t.text]);
}

test('tokenizer marks keywords and function calls in a definition line', () => {
  assert.deepEqual(kinds('def main():'), [
    ['keyword', 'def'],
    ['call', 'main'],
  ]);
  assert.equal(tokenizePythonLine('def main():').map((t) => t.text).join(''), 'def main():');
});

test('tokenizer marks imports and booleans as keywords', () => {
  assert.deepEqual(kinds('from vex import *'), [
    ['keyword', 'from'],
    ['keyword', 'import'],
  ]);
  assert.deepEqual(kinds('if ready is True:'), [
    ['keyword', 'if'],
    ['keyword', 'is'],
    ['keyword', 'True'],
  ]);
});

test('tokenizer keeps a hash and escaped quotes inside a string', () => {
  const line = 'msg = "hi # not comment \\"ok\\""';
  const tokens = tokenizePythonLine(line);
  assert.deepEqual(
    tokens.filter((t) => t.kind !== 'plain').map((t) => [t.kind, t.text]),
    [['string', '"hi # not comment \\"ok\\""']],
  );
  assert.equal(tokens.map((t) => t.text).join(''), line);
});

test('tokenizer marks numbers, calls, and trailing comments', () => {
  assert.deepEqual(kinds('    wait(1.5, SECONDS)'), [
    ['call', 'wait'],
    ['number', '1.5'],
  ]);
  assert.deepEqual(kinds('answer = 42  # the answer'), [
    ['number', '42'],
    ['comment', '# the answer'],
  ]);
  assert.equal(kinds('x = 10').join('|'), 'number,10');
});

test('tokenizer ignores keywords inside names and leaves plain text plain', () => {
  assert.deepEqual(kinds('formatter = 3'), [['number', '3']]);
  assert.deepEqual(kinds('left_motor.spin(FORWARD, 50, PERCENT)'), [
    ['call', 'spin'],
    ['number', '50'],
  ]);
});
