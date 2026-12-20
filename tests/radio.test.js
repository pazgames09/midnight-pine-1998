'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const rules = require('../awakening-core');

test('98 MHz follows the five mission files without awarding progress or spoiling their text', () => {
  const stats = rules.fresh();
  const clues = new Set();
  for (let index = 0; index < 5; index++) {
    const site = rules.sector(index);
    const before = JSON.stringify(stats);
    const signal = rules.nextSignal(new Set(stats.docs));
    assert.equal(JSON.stringify(stats), before);
    assert.equal(signal.signalId, site.id);
    assert.equal(signal.name, site.type);
    assert.equal(signal.x, site.x + 2);
    assert.equal(signal.z, site.z);
    assert.ok(signal.clue && !signal.clue.includes(site.doc));
    clues.add(signal.clue);
    stats.docs.push(site.id);
  }
  assert.equal(clues.size, 5);
  assert.equal(rules.nextSignal(new Set(stats.docs)), null);
  assert.equal(stats.xp, 0);
  assert.deepEqual(stats.missions, []);
});

test('out-of-order saves skip recovered files, not later sites with the same name', () => {
  const save = rules.normalize({ docs: ['sector-2', 'sector-0', 'sector-6'], ending: 'signal' });
  const docs = new Set(save.docs);
  assert.equal(rules.nextSignal(docs).name, 'Hospital Santa Bruma');
  docs.add('sector-1');
  assert.equal(rules.nextSignal(docs).name, 'Lago da Vigília');
  assert.equal(rules.nextSignal(new Set()).name, 'Abrigo 07');
});

test('radio guidance leads to the turnoff and then the exact investigation marker on foot', () => {
  const signal = rules.nextSignal(new Set());
  assert.match(rules.signalHint(signal, { x: 0, z: 0 }, false), /140 m.*norte/);
  assert.match(rules.signalHint(signal, { x: 0, z: -165 }, false), /25 m.*sul/);
  assert.match(rules.signalHint(signal, { x: 0, z: -140 }, false), /Estacione/);
  assert.match(rules.signalHint(signal, { x: 0, z: -140 }, true), /22 m.*oeste/);
  assert.match(rules.signalHint(signal, { x: -18, z: -140 }, true), /4 m/);
  assert.match(rules.signalHint(signal, { x: -19, z: -140 }, true), /Investigar/);
  assert.match(rules.signalHint(signal, { x: -27, z: -140 }, true), /leste/);
});
