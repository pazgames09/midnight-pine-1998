'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const THREE = require('three');
const world = require('../infinite');

function setup() {
  const scene = new THREE.Scene();
  const stream = world.streaming(THREE, scene, {
    wind(material) { material.userData.wind = true; },
    plane: new THREE.PlaneGeometry(), water: new THREE.MeshBasicMaterial()
  });
  const root = scene.children[0];
  function travel(index) {
    const site = world.region(index);
    for (let i = 0; i < 5; i++) stream.update(0, site.z);
    scene.updateMatrixWorld(true);
    return root.children.find(group => group.position.z === site.z);
  }
  return { root, stream, travel };
}

test('camera rejects regions behind it and renders them again after turning around', () => {
  const { travel, stream } = setup();
  const village = travel(0);
  const { x, z } = world.region(0);
  stream.update(0, z - 80);
  const camera = new THREE.PerspectiveCamera(65, 16/9, .08, 155);
  camera.position.set(0, 2, z - 80);
  function visible() {
    camera.updateMatrixWorld(true);
    const clip = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    const frustum = new THREE.Frustum().setFromProjectionMatrix(clip);
    return village.children.filter(mesh => mesh.visible && mesh.count > 0 &&
      (!mesh.frustumCulled || frustum.intersectsObject(mesh)));
  }
  assert.equal(visible().length, 0);
  assert.ok(stream.roadAt(x / 2, z));
  assert.ok(stream.collision(x, z + 4.5, 1));
  camera.lookAt(x, 2, z);
  assert.ok(visible().length >= 5);
});

test('recycled batches enclose every vertex, including both extremes of tree sway', () => {
  const { root, travel } = setup();
  const matrix = new THREE.Matrix4(), point = new THREE.Vector3();
  const buffers = new Set(), bounds = new Set();
  for (let index = -2; index < 32; index++) {
    const group = travel(index);
    for (const mesh of group.children) {
      if (!mesh.isInstancedMesh) continue;
      const { position } = mesh.geometry.attributes;
      buffers.add(position);
      const sphere = mesh.geometry.boundingSphere;
      bounds.add(sphere);
      assert.equal(mesh.visible, mesh.count > 0);
      if (!mesh.count) continue;
      assert.ok(sphere && sphere.radius > 0);
      for (let i = 0; i < mesh.count; i++) {
        mesh.getMatrixAt(i, matrix);
        for (let j = 0; j < position.count; j++) {
          const sway = mesh.material.userData.wind ? .16 * Math.max(0, position.getY(j) + .44) : 0;
          for (const dx of [-sway, sway]) {
            point.fromBufferAttribute(position, j);
            point.x += dx;
            point.applyMatrix4(matrix);
            assert.ok(point.distanceTo(sphere.center) <= sphere.radius + 1e-5, 'region ' + index);
          }
        }
      }
    }
  }
  assert.equal(buffers.size, 2);
  assert.equal(bounds.size, root.children.reduce((n, g) => n + g.children.filter(m => m.isInstancedMesh).length, 0));
});

test('new and reused regions apply distance limits on their first frame', () => {
  const { stream, root, travel } = setup();
  const z = world.region(0).z;
  stream.update(0, z);
  stream.update(0, z);
  assert.equal(root.children[1].visible, Math.abs(world.region(1).z - z) < 320);
  assert.equal(root.children[1].children.find(m => m.material.userData.wind).visible, false);
  travel(0);
  const far = world.region(33);
  stream.update(0, far.z);
  const group = root.children.find(g => g.position.z === far.z);
  assert.ok(group.visible && group.children.find(m => m.material.userData.wind).visible);
});
