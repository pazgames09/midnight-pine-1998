'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const THREE = require('three');
const { region, streaming } = require('../infinite');

function setup() {
  const scene = new THREE.Scene();
  const textures = new Set();
  const doc = {
    createElement(tag) {
      assert.equal(tag, 'canvas');
      const labels = [], arrows = [];
      const ctx = {
        fillText(name) { labels.push(name); },
        scale(x) { arrows.push(x); },
        fillRect() {}, strokeRect() {}, save() {}, restore() {}, translate() {},
        beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, fill() {}
      };
      return { labels, arrows, getContext: () => ctx };
    }
  };
  const stream = streaming(THREE, scene, {
    wind() {}, plane: new THREE.PlaneGeometry(), water: new THREE.MeshBasicMaterial()
  }, doc);
  function visit(index) {
    const site = region(index);
    for (let i = 0; i < 5; i++) stream.update(0, site.z);
    scene.updateMatrixWorld(true);
    const group = scene.children[0].children.find(g => g.position.z === site.z);
    const sign = group.getObjectByName('junction-sign');
    textures.add(sign.material.map);
    return { site, sign };
  }
  return { visit, stream, textures };
}

test('signs match both approaches and reuse five textures without revealing secret routes', () => {
  const { visit, stream, textures } = setup();
  const names = new Set();
  const sides = new Set();
  for (let index = 0; index < 48; index++) {
    const { site, sign } = visit(index);
    assert.equal(sign.visible, site.discoverable);
    if (!site.discoverable) {
      assert.equal(stream.roadAt(0, site.z), null);
      continue;
    }
    names.add(site.name);
    sides.add(site.side);
    const { image, version } = sign.material.map;
    assert.deepEqual(image.labels.slice(-2), [site.name, site.name]);
    assert.deepEqual(image.arrows.slice(-2), [Math.sign(site.x), -Math.sign(site.x)]);
    const pos = sign.getWorldPosition(new THREE.Vector3());
    assert.equal(pos.x, 0);
    assert.equal(pos.z, site.z);
    assert.ok(pos.y - sign.geometry.parameters.height / 2 >= 4.4);
    assert.ok(stream.roadAt(site.x / 2, pos.z));
    assert.equal(stream.collision(0, pos.z, .72), false);
    stream.update(1, site.z + 5);
    assert.equal(sign.material.map.version, version);
  }
  assert.equal(names.size, 15);
  assert.equal(sides.size, 2);
  assert.equal(textures.size, 5);
});

test('both faces read left to right and sample the correct half of the texture', () => {
  const { sign } = setup().visit(0);
  const { position, normal, uv } = sign.geometry.attributes;
  for (const face of [1, -1]) {
    let corners = 0;
    for (let i = 0; i < position.count; i++) {
      if (normal.getZ(i) !== face) continue;
      assert.equal(uv.getX(i), position.getX(i) * face > 0 ? 1 : 0);
      const top = position.getY(i) > 0;
      assert.equal(uv.getY(i), (face === 1 ? .5 : 0) + (top ? .5 : 0));
      corners++;
    }
    assert.equal(corners, 4);
  }
});
