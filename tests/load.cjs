'use strict';

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { createServer } = require('node:net');
const { once } = require('node:events');
const { resolve } = require('node:path');
const { performance } = require('node:perf_hooks');
const { setTimeout: delay } = require('node:timers/promises');
const { WebSocket } = require('ws');

async function waitUntil(predicate) {
  const deadline = Date.now() + 7000;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await delay(20);
  }
  throw Error('Timed out waiting for the local fixture');
}

async function launchServer(entry, capacity, callback) {
  const reservation = createServer().listen(0, '127.0.0.1');
  await once(reservation, 'listening');
  const port = reservation.address().port;
  await new Promise(done => reservation.close(done));
  const env = { PATH: process.env.PATH, PORT: String(port), MAX_ROOM_PLAYERS: String(capacity),
    DATABASE_URL: 'postgresql://placeholder:test@127.0.0.1/fixture' };
  const child = spawn(process.execPath, [resolve(__dirname,'server-fixture.cjs'),entry], {
    env, stdio: ['ignore','ignore','inherit']
  });
  const exited = once(child, 'exit');
  const base = 'http://127.0.0.1:' + port;
  try {
    await waitUntil(async () => { try { return (await fetch(base + '/healthz')).ok; } catch { return false; } });
    return await callback(base);
  } finally {
    child.kill('SIGTERM');
    await exited;
  }
}

async function join(base, room, number, protocol, pass='') {
  const ws = new WebSocket(base.replace(/^http/,'ws'));
  const client = { ws, id: '', position: 0, messages: 0, bytes: 0, measuring: false,
    ping: [], frames: [], received: new Set() };
  ws.on('message', raw => {
    const msg = JSON.parse(raw);
    if (msg.type === 'welcome') client.id=msg.id;
    if (msg.type === 'state') {
      client.received=new Set(msg.players.map(player=>player.id));
      if(client.measuring){client.messages++;client.bytes+=raw.length;}
    }
    if (msg.type === 'pong' && client.measuring) client.ping.push(performance.now()-msg.stamp);
    if (['joined','room_denied','room_full','convoy'].includes(msg.type)) client.frames.push(msg);
  });
  await once(ws,'open');
  ws.send(JSON.stringify({type:'join',room,nick:'Piloto'+number,protocol,pass}));
  await waitUntil(()=>client.frames.length>0&&client.id);
  return client;
}

function sendState(client, x, z) {
  client.ws.send(JSON.stringify({type:'update',x,z,playing:true,speed:15,fuel:50,
    gait:.5,carIndex:0,onFoot:false}));
}

async function privacyScenario(base) {
  const owner = await join(base,'PRIVATE',0,4,'fixture-room-code');
  const outsider = await join(base,'PRIVATE',1,4);
  const friend = await join(base,'PRIVATE',2,4,'fixture-room-code');
  const publicPlayer=await join(base,'PUBLIC',3,4);
  try {
    assert.equal(outsider.frames[0].type,'room_denied');
    assert.equal(friend.frames[0].type,'joined');
    const listing=await (await fetch(base+'/api/rooms')).json();
    assert.deepEqual(listing.rooms.map(room=>room.name),['PUBLIC']);
    sendState(owner,2,0);
    sendState(friend,2,-950);
    await waitUntil(()=>owner.received.size===1&&friend.received.size===1);
    assert.ok(!owner.received.has(friend.id));
    await delay(40);
    sendState(friend,2,-53);
    await waitUntil(()=>owner.received.has(friend.id));
    for(const client of [owner,friend])client.ws.send(JSON.stringify({type:'convoy',code:'PINE'}));
    await waitUntil(()=>owner.frames.some(frame=>frame.type==='convoy'&&frame.count===2));
  } finally { for(const client of [owner,outsider,friend,publicPlayer])client.ws.close(); }
}

async function measure(base, size, protocol, baseline=false) {
  const clients = await Promise.all(Array.from({length:size},(_,i)=>join(base,'LOAD'+size,i,protocol)));
  try {
    clients.forEach((client,i)=>{
      assert.equal(client.frames[0].type,'joined');
      client.position = -1600*(i%4)-30;
      sendState(client, 1, client.position);
    });
    const expected = protocol===4 ? size/4 : size;
    await waitUntil(()=>clients.every(client=>client.received.size===expected));
    clients.forEach(client=>{client.measuring=true;});
    const start=performance.now();
    let tick=0;
    const timer=setInterval(()=>{
      tick++;
      for(const [i,client] of clients.entries()){
        sendState(client,(i%5)*.3,client.position-tick*1.5);
        if(tick%5===0&&!baseline)client.ws.send(JSON.stringify({type:'ping',stamp:performance.now()}));
      }
    },100);
    await delay(3200);
    clearInterval(timer);
    const seconds=(performance.now()-start)/1000;
    const bytes=clients.reduce((sum,c)=>sum+c.bytes,0);
    const frames=clients.reduce((sum,c)=>sum+c.messages,0);
    const latencies=clients.flatMap(c=>c.ping).sort((a,b)=>a-b);
    return { players:size, mode:baseline?'reborn':protocol===4?'spatial':'legacy-v4',
      seconds:Number(seconds.toFixed(2)), bytesPerSecond:Math.round(bytes/seconds),
      snapshotsPerSecond:Math.round(frames/seconds), receivedPerClient:expected,
      echoP95ms:latencies.length ? Number(latencies[Math.ceil(latencies.length*.95)-1].toFixed(2)) : null };
  } finally {
    for(const client of clients) client.ws.close();
    await delay(110);
  }
}

async function main() {
  const server=resolve(__dirname,'../server.js');
  await launchServer(server,64,async base=>{
    await privacyScenario(base);
    console.log('Salas públicas e privadas, fronteira espacial e comboio verificados.');
    for(const size of [8,16,32,64])for(const protocol of [3,4])console.log(JSON.stringify(await measure(base,size,protocol)));
  });
  if(process.env.REBORN_BASELINE)await launchServer(resolve(process.env.REBORN_BASELINE,'server.js'),16,async base=>{
    for(const size of [8,16])console.log(JSON.stringify(await measure(base,size,3,true)));
  });
}
if(require.main===module)main().catch(error=>{console.error(error);process.exitCode=1;});
module.exports={launchServer,privacyScenario};
