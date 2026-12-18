'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const THREE = require('three');
const { streetLighting } = require('../infinite');

function setup() {
  const lamps = [48, 0, 24, 72].map(distance => ({
    group: { position: { z: 0 - distance } },
    streetlight: { visible: true, userData: { bulbWorldX: distance % 48 ? 4.6 : -4.6 } }
  }));
  const bulb = new THREE.MeshBasicMaterial({ color: 0xffe082 });
  const halo = new THREE.MeshBasicMaterial({ opacity: .35, transparent: true });
  const pool = new THREE.MeshBasicMaterial({ transparent: true });
  const lights = [new THREE.PointLight(), new THREE.PointLight()];
  const update = streetLighting(THREE, [...lamps, { streetlight: null }], lights, bulb, halo, pool);
  return { lamps, bulb, halo, pool, lights, update };
}

test('bulbs, halos, road glow and local lights fade together at dawn and dusk', () => {
  const { update, bulb, halo, pool, lights } = setup();
  update(0, 0, 0);
  const night = lights[0].intensity;
  assert.ok(night > 2);
  assert.equal(bulb.color.getHex(), 0xffe082);
  for (const [hour, level] of [[6,1], [6.5,.5], [7,0], [12,0], [17,0], [17.5,.5], [18,1], [24,1], [36,0]]) {
    update(hour * 3600, 0, 0);
    assert.equal(halo.opacity, .35 * level);
    assert.equal(pool.opacity, level);
    assert.equal(lights[0].intensity, night * level);
    assert.equal(halo.visible, level > 0);
    assert.equal(pool.visible, level > 0);
    assert.ok(lights.every(light => light.visible === (level > 0)));
    assert.equal(bulb.visible, true);
    assert.equal(bulb.color.getHex() === 0xffe082, level === 1);
  }
});

test('night lighting follows the nearest visible poles across recycling and clock jumps', () => {
  const { update, lamps, lights } = setup();
  const positions = () => lights.filter(l => l.visible).map(l => l.position.toArray());
  update(0, 22, 0);
  assert.deepEqual(positions(), [[4.6, 5.75, -24], [-4.6, 5.75, 0]]);
  update(12 * 3600, 22, 0);
  assert.deepEqual(positions(), []);
  lamps[1].group.position.z = -96;
  lamps[3].streetlight.visible = false;
  update(21 * 3600, 75, 0);
  assert.deepEqual(positions(), [[-4.6, 5.75, -96], [-4.6, 5.75, -48]]);
  for (const lamp of lamps) lamp.streetlight.visible = false;
  update(21 * 3600, 75, 0);
  assert.deepEqual(positions(), []);
  assert.ok(lights.every(light => light.intensity === 0));
});

test('the same pole keeps its flicker phase when it swaps light slots', () => {
  const { update, lights } = setup();
  update(0, 11, 3);
  const intensity = lights[1].intensity;
  assert.equal(lights[1].position.z, -24);
  update(0, 13, 3);
  assert.equal(lights[0].position.z, -24);
  assert.equal(lights[0].intensity, intensity);
});
