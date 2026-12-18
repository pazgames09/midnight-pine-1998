'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { rainEffects } = require('../infinite');

test('rain fades out in clear weather and fog without scheduling audio every tick', () => {
  const rain = rainEffects();
  const calls = [];
  const gain = { setTargetAtTime(...args) { calls.push(args); } };
  for (let i = 0; i < 600; i++) rain.updateSound(gain, i / 60, 'rain', false, false);
  rain.updateSound(gain, 10, 'clear', false, false);
  rain.updateSound(gain, 11, 'fog', true, false);
  rain.updateSound(gain, 12, 'storm', true, false);
  rain.updateSound(gain, 13, 'fog', true, false);
  assert.deepEqual(calls, [[.22, 0, .12], [0, 10, .12], [.4, 12, .12], [0, 13, .12]]);
});

test('rain follows the player between the road, shelter and cabin', () => {
  const rain = rainEffects();
  const levels = [];
  const gain = { setTargetAtTime(value) { levels.push(value); } };
  rain.updateSound(gain, 0, 'rain', true, false);
  rain.updateSound(gain, 1, 'rain', true, true);
  rain.updateSound(gain, 2, 'rain', false, false);
  rain.updateSound(gain, 3, 'storm', false, false);
  assert.deepEqual(levels, [.32, .06, .22, .275]);
});

test('re-entering after rain clears redraws the dry windshield exactly once', () => {
  const rain = rainEffects();
  const state = { started: true, onFoot: false, domeLightOn: false };
  const draw = wet => rain.shouldDrawGlass(wet, state);
  assert.equal(draw(true), true);
  assert.equal(draw(true), true);
  state.onFoot = true;
  assert.equal(draw(false), false);
  state.onFoot = false;
  assert.equal(draw(false), true);
  assert.equal(draw(false), false);
  state.domeLightOn = true;
  assert.equal(draw(false), true);
  assert.equal(draw(false), false);
  assert.equal(draw(true), true);
});
