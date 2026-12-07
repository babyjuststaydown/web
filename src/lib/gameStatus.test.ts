import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatGameStatusText,
  GAME_STATUS_META,
  GAME_STATUS_ORDER,
  validateGameInput,
} from './gameStatus';

test('GAME_STATUS_META matches exact fixed labels and emojis', () => {
  assert.deepEqual(GAME_STATUS_ORDER, ['purple', 'green', 'yellow', 'red']);
  assert.equal(
    formatGameStatusText('purple'),
    '🟣 Working flawlessly + Every feature works in this game.'
  );
  assert.equal(formatGameStatusText('green'), '🟢 Working flawlessly');
  assert.equal(formatGameStatusText('yellow'), '🟡 Works but some features being worked on');
  assert.equal(formatGameStatusText('red'), '🔴 Un-supported');
  assert.equal(Object.keys(GAME_STATUS_META).length, 4);
});

test('validateGameInput validates name, status, and optional note', () => {
  const ok = validateGameInput({ name: '  Da Hood  ', status: 'purple', note: '  All modules live  ' });
  assert.equal(ok.valid, true);
  if (ok.valid) {
    assert.deepEqual(ok.value, { name: 'Da Hood', status: 'purple', note: 'All modules live' });
  }

  assert.equal(validateGameInput({ name: '', status: 'green' }).valid, false);
  assert.equal(validateGameInput({ name: 'Test', status: 'blue' }).valid, false);
  assert.equal(
    validateGameInput({ name: 'Test', status: 'red', note: 'x'.repeat(161) }).valid,
    false
  );
});
