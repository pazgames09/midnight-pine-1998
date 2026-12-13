'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const THREE = require('three');
const { ambientTraffic } = require('../infinite');

function setup() {
  const scene = new THREE.Scene();
  const traffic = ambientTraffic(THREE, scene);
  const root = scene.getObjectByName('traffic');
  return { traffic, root, mesh: name => root.getObjectByName(name) };
}

function matrix(mesh, index) {
  const result = new THREE.Matrix4();
  mesh.getMatrixAt(index, result);
  return result;
}

function position(mesh, index) {
  return new THREE.Vector3().setFromMatrixPosition(matrix(mesh, index));
}

test('cars keep right, with pale headlights leading and red lamps trailing', () => {
  const { traffic, mesh } = setup();
  traffic.update(0, 0, true);
  const lamps = mesh('lamps');
  const glass = mesh('glass');
  const wheels = mesh('wheels');
  assert.equal(glass.count, 2);
  const start = [position(glass, 0), position(glass, 1)];
  const wheel = matrix(wheels, 0);
  traffic.update(0, 1, true);
  assert.notDeepEqual(matrix(wheels, 0).elements, wheel.elements);
  for (let i = 0; i < 2; i++) {
    const now = position(glass, i);
    const dz = now.z - start[i].z;
    assert.ok(Math.abs(dz - (i ? 14 : -19)) < .001);
    assert.ok(now.x * dz < 0);
    for (let j = 0; j < 4; j++) {
      const index = i * 4 + j;
      const color = new THREE.Color();
      lamps.getColorAt(index, color);
      const ahead = (position(lamps, index).z - now.z) * dz > 0;
      assert.equal(color.getHex(), ahead ? 0xffefc4 : 0xff3221);
      assert.ok(Math.abs(position(wheels, index).y - .31) < .001);
    }
  }
});

test('crossing the old segment boundary does not move traffic at a fixed time', () => {
  const { traffic, mesh } = setup();
  const snapshot = z => {
    traffic.update(z, 5, true);
    const glass = mesh('glass');
    return Array.from({length: glass.count}, (_, i) => position(glass, i));
  };
  const before = snapshot(-97.99);
  assert.ok(before.length >= 2);
  assert.deepEqual(snapshot(-98.01), before);
});

test('traffic recycles its four batches on long trips and is hidden in the menu', () => {
  const { traffic, root, mesh } = setup();
  const original = root.children.slice();
  assert.equal(original.length, 4);
  for (let i = 0; i < 600; i++) {
    const z = -i * 41;
    traffic.update(z, i * .63, true);
    assert.ok(root.visible);
    const count = mesh('glass').count;
    assert.ok(count >= 2 && count <= 4);
    assert.equal(mesh('wheels').count, 4 * count);
    assert.equal(mesh('lamps').count, 4 * count);
    for (let j = 0; j < count; j++) {
      const relative = position(mesh('glass'), j).z - z;
      assert.ok(relative >= -226 && relative <= 22);
    }
    assert.equal(root.children.length, original.length);
    original.forEach((batch, idx) => assert.equal(batch, root.children[idx]));
  }
  traffic.update(0, 0, false);
  assert.equal(root.visible, false);
});
