'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { promisify } = require('util');
const { WebSocketServer, WebSocket } = require('ws');

const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';
const MAX_PLAYERS_PER_ROOM = 16;
const MAX_ROOM_LENGTH = 12;
const MAX_NICK_LENGTH = 14;
const GAME_FILE = path.join(__dirname, 'Midnight_Pine_1998_Plataformas_PC_Android.html');


// ROAD LEAGUE — PostgreSQL is the only source of truth. No ephemeral file fallback.
const { Pool } = require('pg');
const rawDb = process.env.DATABASE_URL;
if (!rawDb) throw new Error('DATABASE_URL ausente no Render.');
let dbUrl;
try {
  dbUrl = new URL(rawDb);
  if (!['postgresql:', 'postgres:'].includes(dbUrl.protocol) || !dbUrl.hostname || !dbUrl.password) throw Error();
  // Explicit certificate verification, with channel binding enabled in the driver.
  for (const p of ['sslmode','sslcert','sslkey','sslrootcert','channel_binding','ssl','uselibpqcompat']) dbUrl.searchParams.delete(p);
} catch (_) { throw new Error('DATABASE_URL inválida. Copie a URL completa do Neon.'); }
const pool = new Pool({connectionString:dbUrl.toString(),ssl:{rejectUnauthorized:true},enableChannelBinding:true,max:5,connectionTimeoutMillis:15000,idleTimeoutMillis:10000});
pool.on('error', e=>console.error('PostgreSQL: conexão interrompida.', e.code||''));
const SESSION_MS=7*24*60*60*1000;
const attempts=new Map();
const scrypt=promisify(crypto.scrypt);
const dummySalt=crypto.randomBytes(16).toString('hex'), dummyHash=crypto.randomBytes(64);
const tokenHash=t=>crypto.createHash('sha256').update(t).digest('hex');
async function initDB(){
  await pool.query(`CREATE TABLE IF NOT EXISTS mp98_accounts (
    account_key text PRIMARY KEY, username text NOT NULL, salt text NOT NULL, hash text NOT NULL,
    meters bigint NOT NULL DEFAULT 0 CHECK(meters>=0), wallet numeric(14,2) NOT NULL DEFAULT 65 CHECK(wallet>=0),
    session_hash text UNIQUE, session_expires bigint NOT NULL DEFAULT 0,
    session_seq bigint NOT NULL DEFAULT 0, session_meters bigint NOT NULL DEFAULT 0,
    session_created bigint NOT NULL DEFAULT 0, session_last bigint NOT NULL DEFAULT 0
  )`);
  await pool.query('CREATE INDEX IF NOT EXISTS mp98_rank_idx ON mp98_accounts (meters DESC, account_key ASC)');
  console.log('Road League: PostgreSQL conectado e tabela pronta.');
}
function accountView(a){const meters=Number(a.meters);return {username:a.username,meters,wallet:Number(a.wallet),wins:Math.floor(meters/100000)};}
function json(res,status,data){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(data));}
function readBody(req){return new Promise((resolve,reject)=>{let total=0,chunks=[];req.on('data',c=>{total+=c.length;if(total>4096){chunks=[];return;}chunks.push(c);});req.on('end',()=>{if(total>4096)return reject(new Error('Solicitação muito grande.'));try{const v=JSON.parse(Buffer.concat(chunks).toString());if(!v||typeof v!=='object'||Array.isArray(v))throw Error();resolve(v);}catch(_){reject(new Error('Dados inválidos.'));}});req.on('error',reject);});}
function sessionHash(req){const t=(req.headers.cookie||'').match(/(?:^|;\s*)mp98_session=([a-f0-9]{64})(?:;|$)/)?.[1];return t?tokenHash(t):null;}
function secureCookie(req){return req.socket.encrypted||process.env.RENDER==='true'||String(req.headers['x-forwarded-proto']).split(',')[0].trim()==='https';}
function cookie(req,res,t,maxAge){res.setHeader('Set-Cookie',`mp98_session=${t}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secureCookie(req)?'; Secure':''}`);}
async function rotateSession(req,res,key,oldHash=null){
  const t=crypto.randomBytes(32).toString('hex'), now=Date.now();
  const result=await pool.query(`UPDATE mp98_accounts SET session_hash=$1,session_expires=$2,session_seq=0,session_meters=0,session_created=$3,session_last=$3 WHERE account_key=$4 AND ($5::text IS NULL OR (session_hash=$5 AND session_expires>$3)) RETURNING username,meters,wallet`,[tokenHash(t),now+SESSION_MS,now,key,oldHash]);
  if(result.rowCount)cookie(req,res,t,SESSION_MS/1000);
  return result.rows[0]||null;
}
function allowedAttempt(req){const ip=req.socket.remoteAddress+'|'+String(req.headers['x-forwarded-for']||'').split(',').pop().trim();const now=Date.now();let a=attempts.get(ip);if(!a||now-a.start>60000){a={start:now,count:0};attempts.set(ip,a);}return ++a.count<=8;}
const cleanup=setInterval(()=>{const now=Date.now();for(const [k,a] of attempts)if(now-a.start>60000)attempts.delete(k);},60000);cleanup.unref();
async function leagueRoute(req,res,route){
  try{
    const sh=sessionHash(req);
    if(req.method==='GET'&&route==='me'){
      const r=sh?await pool.query('SELECT account_key FROM mp98_accounts WHERE session_hash=$1 AND session_expires>$2',[sh,Date.now()]):null;
      const a=r?.rows[0]?await rotateSession(req,res,r.rows[0].account_key,sh):null;
      return json(res,200,{account:a?accountView(a):null});
    }
    if(req.method==='GET'&&route==='ranking'){
      const r=await pool.query('SELECT username,meters FROM mp98_accounts ORDER BY meters DESC, account_key ASC LIMIT 50');
      const me=sh?await pool.query(`SELECT 1+(SELECT count(*) FROM mp98_accounts b WHERE b.meters>a.meters OR (b.meters=a.meters AND b.account_key<a.account_key)) AS position FROM mp98_accounts a WHERE a.session_hash=$1 AND a.session_expires>$2`,[sh,Date.now()]):null;
      return json(res,200,{position:me?.rows[0]?Number(me.rows[0].position):null,players:r.rows.map((a,i)=>({position:i+1,username:a.username,meters:Number(a.meters),wins:Math.floor(Number(a.meters)/100000)}))});
    }
    if(req.method!=='POST')return json(res,405,{error:'Método não permitido.'});
    if(req.headers['sec-fetch-site']==='cross-site'||!String(req.headers['content-type']||'').startsWith('application/json'))return json(res,403,{error:'Solicitação não permitida.'});
    if(req.headers.origin){try{if(new URL(req.headers.origin).host!==req.headers.host)return json(res,403,{error:'Origem não permitida.'});}catch(_){return json(res,403,{error:'Origem inválida.'});}}
    if(route==='login'||route==='register'){
      if(!allowedAttempt(req))return json(res,429,{error:'Muitas tentativas. Tente novamente em um minuto.'});
      let b;try{b=await readBody(req);}catch(e){return json(res,400,{error:e.message});}
      const username=typeof b.username==='string'?b.username.trim():'';const password=b.password;
      if(!/^[A-Za-z0-9_]{3,20}$/.test(username)||typeof password!=='string'||password.length<8||password.length>128)return json(res,400,{error:'Use apelido de 3–20 letras, números ou _ e senha de 8–128 caracteres.'});
      const key=username.toLowerCase();
      if(route==='register'){
        const salt=crypto.randomBytes(16).toString('hex'), hash=(await scrypt(password,salt,64)).toString('hex');
        const r=await pool.query('INSERT INTO mp98_accounts(account_key,username,salt,hash) VALUES($1,$2,$3,$4) ON CONFLICT(account_key) DO NOTHING RETURNING account_key',[key,username,salt,hash]);
        if(!r.rowCount)return json(res,409,{error:'Este apelido já está em uso.'});
      }else{
        const a=(await pool.query('SELECT salt,hash FROM mp98_accounts WHERE account_key=$1',[key])).rows[0];
        const derived=await scrypt(password,a?a.salt:dummySalt,64), expected=a?Buffer.from(a.hash,'hex'):dummyHash;
        if(!crypto.timingSafeEqual(derived,expected)||!a)return json(res,401,{error:'Apelido ou senha incorretos.'});
      }
      const a=await rotateSession(req,res,key);return json(res,200,{account:accountView(a)});
    }
    if(route==='logout'){
      if(sh)await pool.query('UPDATE mp98_accounts SET session_hash=NULL,session_expires=0 WHERE session_hash=$1',[sh]);
      cookie(req,res,'',0);return json(res,200,{ok:true});
    }
    if(route==='save'){
      if(!sh)return json(res,401,{error:'Sessão expirada. Entre novamente na conta.'});
      let b;try{b=await readBody(req);}catch(e){return json(res,400,{error:e.message});}
      if(!Number.isSafeInteger(b.seq)||b.seq<1||!Number.isSafeInteger(b.meters)||b.meters<0||!Number.isFinite(b.wallet)||b.wallet<0||b.wallet>1e9)return json(res,400,{error:'Progresso inválido.'});
      const c=await pool.connect();let committed=false;
      try{
        await c.query('BEGIN');
        const a=(await c.query('SELECT * FROM mp98_accounts WHERE session_hash=$1 AND session_expires>$2 FOR UPDATE',[sh,Date.now()])).rows[0];
        if(!a)return json(res,401,{error:'Sessão expirada. Entre novamente na conta.'});
        if(b.seq<=Number(a.session_seq)){await c.query('COMMIT');committed=true;return json(res,200,{account:accountView(a)});}
        const now=Date.now(), delta=b.meters-Number(a.session_meters);
        if(delta<0||b.meters>Math.max(0,(now-Number(a.session_created))/1000)*130+100||delta>Math.max(0,(now-Number(a.session_last))/1000)*130+100)return json(res,409,{error:'Distância incompatível com o tempo da sessão.'});
        // Client-side game economy is not authoritative; this bounds distance, not all possible cheating.
        const updated=(await c.query(`UPDATE mp98_accounts SET meters=meters+$1,wallet=$2,session_seq=$3,session_meters=$4,session_last=$5,session_expires=$6 WHERE account_key=$7 RETURNING username,meters,wallet`,[delta,Math.round(b.wallet*100)/100,b.seq,b.meters,now,now+SESSION_MS,a.account_key])).rows[0];
        await c.query('COMMIT');committed=true;return json(res,200,{account:accountView(updated)});
      }finally{let broken=false;if(!committed){try{await c.query('ROLLBACK');}catch(_){broken=true;}}c.release(broken);}
    }
    return json(res,404,{error:'Rota não encontrada.'});
  }catch(e){console.error('League API: falha de operação.',e.code||'');if(!res.headersSent)json(res,503,{error:'Banco de dados indisponível. Tente novamente; o progresso já salvo está preservado.'});else res.end();}
}

const server = http.createServer((req, res) => {
  const pathname = new URL(req.url, `http://${req.headers.host || 'localhost'}`).pathname;
  if (pathname.startsWith('/api/league/')) { void leagueRoute(req,res,pathname.slice('/api/league/'.length)); return; }
  if (pathname === '/healthz') {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
    return res.end('ok');
  }
  if (pathname === '/' || pathname === '/index.html') {
    fs.readFile(GAME_FILE, (err, html) => {
      if (err) {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end('Não foi possível carregar o arquivo do jogo.');
      }
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-cache',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'strict-origin-when-cross-origin'
      });
      res.end(html);
    });
    return;
  }
  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Não encontrado');
});

const wss = new WebSocketServer({ server, maxPayload: 8 * 1024, perMessageDeflate: false });
const rooms = new Map();
let nextPlayerId = 1;

function cleanText(value, fallback, maxLength) {
  return String(value ?? fallback).replace(/[<>\u0000-\u001f]/g, '').trim().slice(0, maxLength) || fallback;
}
function finiteNumber(value, fallback = 0, min = -1000000, max = 1000000) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
}
function getRoom(name) {
  if (!rooms.has(name)) rooms.set(name, new Map());
  return rooms.get(name);
}
function send(ws, data) {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(data));
}
function broadcast(roomName, data, exceptId = null) {
  const room = rooms.get(roomName);
  if (!room) return;
  const raw = JSON.stringify(data);
  for (const [id, client] of room) {
    if (id !== exceptId && client.ws.readyState === WebSocket.OPEN) client.ws.send(raw);
  }
}
function leaveRoom(client) {
  if (!client.room) return;
  const name = client.room;
  const room = rooms.get(name);
  if (room) {
    room.delete(client.id);
    broadcast(name, { type: 'leave', id: client.id });
    if (room.size === 0) rooms.delete(name);
  }
  client.room = null;
}

wss.on('connection', (ws) => {
  const client = { id: String(nextPlayerId++), ws, room: null, state: null, alive: true };
  send(ws, { type: 'welcome', id: client.id });

  ws.on('pong', () => { client.alive = true; });
  ws.on('message', (buffer) => {
    let msg;
    try { msg = JSON.parse(buffer.toString()); } catch { return; }
    if (!msg || typeof msg !== 'object') return;

    if (msg.type === 'join') {
      const roomName = cleanText(msg.room, 'PINHO1', MAX_ROOM_LENGTH).toUpperCase().replace(/[^A-Z0-9_-]/g, '') || 'PINHO1';
      const existing = rooms.get(roomName);
      if (existing && existing.size >= MAX_PLAYERS_PER_ROOM && !existing.has(client.id)) {
        send(ws, { type: 'room_full', limit: MAX_PLAYERS_PER_ROOM });
        return;
      }
      leaveRoom(client);
      client.room = roomName;
      client.state = {
        id: client.id,
        nick: cleanText(msg.nick, 'PILOTO', MAX_NICK_LENGTH),
        carIndex: Math.round(finiteNumber(msg.carIndex, 0, 0, 100)),
        x: 0, z: 0, yaw: 0, onFoot: false, speed: 0
      };
      getRoom(roomName).set(client.id, client);
      send(ws, { type: 'joined', room: roomName, players: getRoom(roomName).size, limit: MAX_PLAYERS_PER_ROOM });
      broadcast(roomName, { type: 'player_joined', player: client.state }, client.id);
      return;
    }

    if (msg.type === 'update' && client.room && client.state) {
      Object.assign(client.state, {
        x: finiteNumber(msg.x),
        z: finiteNumber(msg.z),
        yaw: finiteNumber(msg.yaw, 0, -1000, 1000),
        carIndex: Math.round(finiteNumber(msg.carIndex, 0, 0, 100)),
        onFoot: Boolean(msg.onFoot),
        speed: finiteNumber(msg.speed, 0, -10000, 10000)
      });
    }
  });

  ws.on('close', () => leaveRoom(client));
  ws.on('error', () => leaveRoom(client));
});

// Keep connections alive; Render may close idle network paths.
const heartbeat = setInterval(() => {
  for (const ws of wss.clients) {
    if (ws.isAlive === false) { ws.terminate(); continue; }
    ws.isAlive = false;
    ws.ping();
  }
}, 30000);
wss.on('connection', ws => { ws.isAlive = true; ws.on('pong', () => { ws.isAlive = true; }); });

// Consolidated room state at 20 updates per second.
const syncTimer = setInterval(() => {
  for (const [roomName, room] of rooms) {
    const players = Array.from(room.values(), client => client.state).filter(Boolean);
    broadcast(roomName, { type: 'state', players });
  }
}, 50);

initDB().then(()=>{ server.listen(PORT, HOST, () => console.log(`Midnight Pine 1998 online em http://${HOST}:${PORT}`)); }).catch(e=>{console.error('Road League: falha na inicialização PostgreSQL.',e.code||'');process.exit(1);});

function shutdown() {
  clearInterval(heartbeat);
  clearInterval(syncTimer);
  for (const ws of wss.clients) ws.close(1001, 'Servidor encerrando');
  server.close(() => { pool.end().then(()=>process.exit(0),()=>process.exit(1)); });
  setTimeout(() => process.exit(1), 5000).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
