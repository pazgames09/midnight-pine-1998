'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { gunzipSync } = require('node:zlib');

const rules = require('../awakening-core');
const { prepareGame, serveGame, publishRoom } = require('../transport');

test('loads legacy saves and credits each recovered-document mission once', () => {
  const legacy = { docs: ['sector-0', 'sector-1', 'sector-2', 'sector-2'], xp: 70 };
  const stats = rules.normalize(legacy);
  assert.deepEqual(rules.completeMissions(stats).map(mission => mission.id), ['relay']);
  assert.equal(stats.xp, 190);
  assert.deepEqual(rules.completeMissions(rules.normalize(JSON.parse(JSON.stringify(stats)))), []);
  assert.equal(rules.capacity(stats), 16);
});

test('serves the cached game with compression and conditional revalidation', () => {
  const html = Buffer.from('<title>Reborn 3.0</title>');
  const page = prepareGame(html);
  function request(headers, method = 'GET') {
    const result = {};
    serveGame({ method, headers }, {
      writeHead(status, responseHeaders) { Object.assign(result, { status, responseHeaders }); },
      end(body) { result.body = body; }
    }, page);
    return result;
  }
  assert.deepEqual(gunzipSync(request({ 'accept-encoding': 'br, gzip;q=0.8' }).body), html);
  assert.deepEqual(request({ 'accept-encoding': 'gzip;q=0' }).body, html);
  assert.equal(request({ 'if-none-match': page.etag }).status, 304);
  assert.equal(request({}, 'HEAD').body, undefined);
});

test('stationary clients do not re-send room snapshots and slow clients recover', () => {
  function client(id, bufferedAmount = 0) {
    const frames = [];
    return {
      frames, state: { id, x: 0, lastUpdate: 0 },
      ws: { readyState: 1, bufferedAmount, send: raw => frames.push(JSON.parse(raw)) }
    };
  }
  const fast = client('1');
  const slow = client('2', 20000);
  const room = new Map([['1', fast], ['2', slow]]);
  publishRoom(room, 1);
  fast.state.lastUpdate++;
  publishRoom(room, 1);
  assert.equal(fast.frames.length, 1);
  assert.equal(slow.frames.length, 0);
  fast.state.x = 4;
  slow.ws.bufferedAmount = 0;
  publishRoom(room, 1);
  assert.equal(fast.frames.length, 2);
  assert.deepEqual(slow.frames[0], fast.frames[1]);
  assert.equal(slow.frames[0].players[0].x, 4);
  room.delete('2');
  publishRoom(room, 1);
  assert.deepEqual(fast.frames.at(-1).players.map(player => player.id), ['1']);
});

test('the packaged HTML parses and uses the current embedded Awakening sources', () => {
  const html = fs.readFileSync('Midnight_Pine_1998_Plataformas_PC_Android.html', 'utf8');
  for (const script of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)) {
    if (script[1].trim()) new vm.Script(script[1]);
  }
  for (const file of ['awakening-core.js', 'awakening-runtime.js']) {
    assert.ok(html.includes(fs.readFileSync(file, 'utf8').trim()), file);
  }
  assert.ok(html.includes('src="./three.min.js"'));
});
