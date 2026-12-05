'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const { PGlite } = require('@electric-sql/pglite');
const THREE = require('three');
const world = require('../infinite');
const expedition = require('../expedition');
const { launchServer, privacyScenario } = require('./load.cjs');
const { resolve } = require('node:path');

test('regions are stable and streaming reuses only five chunks across a long journey', () => {
  assert.deepEqual(world.region(27), world.region(27));
  assert.equal(new Set(Array.from({length:16},(_,i)=>world.region(i).kind)).size,16);
  const plane = new THREE.PlaneGeometry(1,1);
  const scene = new THREE.Scene();
  const stream = world.streaming(THREE,scene,{wind(){},plane,water:new THREE.MeshBasicMaterial()});
  const advance = index => { for(let i=0;i<6;i++)stream.update(0,-index*world.REGION_LENGTH); };
  advance(0);
  const groups = new Set(scene.children[0].children);
  for(let i=-5;i<40;i++){
    advance(i);
    assert.equal(stream.count(),5);
    assert.ok(scene.children[0].children.every(group=>groups.has(group)));
  }
  advance(0);
  const site=world.region(0);
  assert.ok(stream.collision(site.x,site.z+4.5,1));
  assert.ok(!stream.collision(site.x,site.z+11.5,1));
  assert.ok(stream.roadAt(site.x/2,site.z));
});

test('camera avoids a wall and supports close, far, cabin, hood and photo views', () => {
  const camera = new THREE.PerspectiveCamera(70,16/9,.08,220);
  const state = { started:true, onFoot:true, playerPos:{x:0,z:0}, walkYaw:0,
    carX:0,distanceZ:0,carYaw:0,flightHeight:0 };
  const rig = world.cameraRig(THREE,camera,new THREE.Scene(),state,(_x,z)=>z>2);
  assert.equal(rig.active(.016,1),camera);
  assert.equal(rig.cycle(),'Terceira pessoa');
  assert.ok(rig.active(.016,1).position.z<=2);
  assert.equal(rig.cycle(),'Terceira pessoa distante');
  rig.jump();rig.update(.05);assert.ok(rig.height()>0);
  state.onFoot=false;rig.update(.016);assert.equal(rig.height(),0);
  assert.equal(rig.mode(),'cabin');
  rig.cycle();assert.equal(rig.mode(),'hood');
  assert.ok(rig.active(.016,1).position.z<0);
  rig.setPhoto(true);assert.equal(rig.photo(),true);
});

test('ledger grants fixed awards once and charges virtual credits transactionally', async () => {
  const db = new PGlite();
  try {
    await db.exec('CREATE TABLE mp98_accounts(account_key text PRIMARY KEY,banned boolean NOT NULL DEFAULT false);');
    await db.exec(readFileSync(resolve(__dirname,'../db/expedition.sql'),'utf8'));
    await db.query('INSERT INTO mp98_accounts(account_key) VALUES($1)', ['driver']);
    const site=world.region(0);
    const client={travelMeters:67,lastMotionAccepted:true,state:{x:site.x,z:site.z,playing:true,lastUpdate:Date.now()}};
    const award=expedition.merit(client,{kind:'discovery',index:0,credits:5000});
    assert.deepEqual(award,{key:'discovery:0',credits:35});
    assert.equal(expedition.merit({...client,lastMotionAccepted:false},{kind:'discovery',index:0}),null);
    assert.equal(await expedition.claimAward(db,'driver',award),true);
    assert.equal(await expedition.claimAward(db,'driver',award),false);
    const pool={connect:async()=>({query:db.query.bind(db),release(){}})};
    assert.match((await expedition.purchase(pool,'driver','pine')).error,/insuficientes/);
    await expedition.claimAward(db,'driver',{key:'convoy:first',credits:65});
    assert.equal((await expedition.purchase(pool,'driver','pine')).balance,10);
    assert.equal((await expedition.purchase(pool,'driver','pine')).balance,10);
    assert.deepEqual((await expedition.overview(db,'driver')).owned,['pine']);
  } finally { await db.close(); }
});

test('real local WebSockets enforce private rooms and build compatible spatial snapshots', async () => {
  await launchServer(resolve(__dirname,'../server.js'),16,privacyScenario);
});

test('telemetry measures rendered cadence and discards background gaps', () => {
  const sample = world.telemetry(4);
  for (const [time,draw] of [[1,2],[21,3],[41,5],[61,4],[81,2]]) sample.push(time,draw);
  assert.deepEqual(sample.summary(), {fps:50,frame95:20,draw95:5});
  sample.push(500,9);
  assert.equal(sample.summary(),null);
});
