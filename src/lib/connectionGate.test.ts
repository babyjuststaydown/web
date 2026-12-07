import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateConnectionGate, POLL_CONNECTED_WINDOW_MS } from './connectionGate';
import { buildStarterScript, CELINE_LOADER_URL } from './luaSyncSnippets';

test('evaluateConnectionGate handles NO_POLL_YET, CONNECTED, and DROPPED states', () => {
  const now = 1_700_000_000_000;

  const initialNull = evaluateConnectionGate(null, now);
  assert.equal(initialNull.state, 'NO_POLL_YET');
  assert.equal(initialNull.isLocked, true);
  assert.equal(initialNull.tone, 'red');
  assert.equal(initialNull.label, 'NOT CONNECTED — run your loader to start editing');

  const initialZero = evaluateConnectionGate(0, now);
  assert.equal(initialZero.state, 'NO_POLL_YET');
  assert.equal(initialZero.isLocked, true);

  const live = evaluateConnectionGate(now - 3_000, now);
  assert.equal(live.state, 'CONNECTED');
  assert.equal(live.isLocked, false);
  assert.equal(live.tone, 'green');
  assert.equal(live.label, 'CONNECTED');

  const boundaryLive = evaluateConnectionGate(now - (POLL_CONNECTED_WINDOW_MS - 1), now);
  assert.equal(boundaryLive.state, 'CONNECTED');
  assert.equal(boundaryLive.isLocked, false);

  const droppedAtBoundary = evaluateConnectionGate(now - POLL_CONNECTED_WINDOW_MS, now, true);
  assert.equal(droppedAtBoundary.state, 'DROPPED');
  assert.equal(droppedAtBoundary.isLocked, true);
  assert.equal(droppedAtBoundary.tone, 'amber');
  assert.equal(droppedAtBoundary.label, 'DISCONNECTED — game closed?');

  const droppedWithoutHint = evaluateConnectionGate(now - 25_000, now, false);
  assert.equal(droppedWithoutHint.state, 'DROPPED');
  assert.equal(droppedWithoutHint.isLocked, true);
});

test('buildStarterScript auto-fills license key with zero placeholder', () => {
  const key = 'e81b8264-8bf2-4a61-8970-86e1c428e529';
  const script = buildStarterScript(key);
  assert.equal(
    script,
    `SCRIPT_KEY = "${key}"\nloadstring(game:HttpGet("${CELINE_LOADER_URL}"))()`
  );

  assert.equal(buildStarterScript(null), '');
  assert.equal(buildStarterScript('   '), '');
});
