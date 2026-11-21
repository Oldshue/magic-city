// test/simulation.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { createCity, advance, currentPeriod, clockText, setBeat } from '../simulation.mjs';

test('advance is deterministic and advances clock', () => {
  const a = createCity(), b = createCity();
  advance(a, 10); advance(b, 10);
  assert.equal(a.minute, b.minute);
  assert.equal(a.elapsed, 10);
  assert.equal(currentPeriod(a), currentPeriod(b));
  assert.match(clockText(a), /^\d{1,2}:\d{2} (AM|PM)$/);
});

test('positions finite and within bounds', () => {
  const c = createCity();
  advance(c, 60);
  for (const actor of c.actors) {
    assert.ok(Number.isFinite(actor.x) && Number.isFinite(actor.z) && Number.isFinite(actor.yaw));
    assert.ok(actor.x >= -6.5 && actor.x <= 6.5);
    assert.ok(actor.z >= -36 && actor.z <= 36);
  }
});

test('beat sets visible actor and expires', () => {
  const c = createCity();
  const beat = setBeat(c, 'walk', 'hello');
  const actor = c.actors.find(a => a.name === beat.actorName);
  assert.ok(actor);
  assert.equal(actor.pose, 'walk');
  assert.equal(actor.beatOverride.mode, 'walk');
  advance(c, 26);
  assert.equal(c.beat, null);
  assert.equal(actor.beatOverride, null);
  assert.notEqual(actor.pose, 'sweep');
});

test('invalid beat activity rejected', () => {
  const c = createCity();
  assert.throws(() => setBeat(c, 'fly', 'x'), /Unknown beat activity/);
  assert.throws(() => setBeat(c, 'walk', '  '), /non-empty/);
});
