'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { parkedCarGuide } = require('../infinite');

function guide(dx, dz, walkYaw = 0) {
  return parkedCarGuide({
    carX: 4, distanceZ: 12000, walkYaw,
    playerPos: { x: 4 - dx, z: -12000 - dz }
  });
}

test('walking guide uses all eight directions relative to the player', () => {
  const offsets = [[0,-8],[8,-8],[8,0],[8,8],[0,8],[-8,8],[-8,0],[-8,-8]];
  const arrows = ['↑','↗','→','↘','↓','↙','←','↖'];
  for (let i = 0; i < offsets.length; i++) {
    const [dx, dz] = offsets[i];
    assert.equal(guide(dx, dz).direction[0], arrows[i]);
    assert.equal(guide(dx, dz, Math.PI / 2).direction[0], arrows[(i+2)%8]);
    assert.equal(guide(dx, dz, -8.5 * Math.PI).direction[0], arrows[(i+6)%8]);
  }
});

test('guidance tracks distance to the car even outside the streamed regions', () => {
  assert.equal(guide(3, -4).meters, 5);
  assert.equal(guide(0, 2000).meters, 2000);
  assert.equal(guide(0, 2000).direction, '↓ Atrás');
  assert.equal(guide(0, -2000).direction, '↑ Frente');
});

test('entry uses the actual distance, not the rounded HUD number', () => {
  assert.equal(guide(0, 0).canEnter, true);
  assert.equal(guide(3.6, 0).canEnter, true);
  assert.equal(guide(3.61, 0).canEnter, false);
  assert.equal(guide(3.6, 0).meters, guide(3.61, 0).meters);
});
