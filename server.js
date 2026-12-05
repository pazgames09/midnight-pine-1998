'use strict';

const http = require('http');
const fs = require('fs');
const expedition=require('./expedition');
const { needsBootstrap, verifySchema } = require('./db/startup');
const { prepareGame, serveGame, publishRoom } = require('./transport');
const path = require('path');
const crypto = require('crypto');
const { promisify } = require('util');
const { WebSocketServer, WebSocket } = require('ws');

const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';
const MAX_PLAYERS_PER_ROOM = Math.trunc(Math.max(2,Math.min(64,Number(process.env.MAX_ROOM_PLAYERS)||16)));
const MAX_CONNECTIONS = 512;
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
  if (!needsBootstrap()) {
    await verifySchema(pool, process.env.EXPEDITION_ENABLED === '1');
    console.log('Road League: esquema PostgreSQL verificado em modo somente leitura.');
    return;
  }
  await pool.query(`CREATE TABLE IF NOT EXISTS mp98_accounts (
    account_key text PRIMARY KEY, username text NOT NULL, salt text NOT NULL, hash text NOT NULL,
    meters bigint NOT NULL DEFAULT 0 CHECK(meters>=0), wallet numeric(14,2) NOT NULL DEFAULT 65 CHECK(wallet>=0),
    session_hash text UNIQUE, session_expires bigint NOT NULL DEFAULT 0,
    session_seq bigint NOT NULL DEFAULT 0, session_meters bigint NOT NULL DEFAULT 0,
    session_created bigint NOT NULL DEFAULT 0, session_last bigint NOT NULL DEFAULT 0
  )`);
  await pool.query('CREATE INDEX IF NOT EXISTS mp98_rank_idx ON mp98_accounts (meters DESC, account_key ASC)');
  await pool.query("ALTER TABLE mp98_accounts ADD COLUMN IF NOT EXISTS is_admin boolean NOT NULL DEFAULT false, ADD COLUMN IF NOT EXISTS banned boolean NOT NULL DEFAULT false, ADD COLUMN IF NOT EXISTS chat_muted_until bigint NOT NULL DEFAULT 0");
  await pool.query("ALTER TABLE mp98_accounts ADD COLUMN IF NOT EXISTS owned_cars text[] NOT NULL DEFAULT ARRAY[]::text[]");
  await pool.query(`CREATE TABLE IF NOT EXISTS mp98_admin_audit (id bigserial PRIMARY KEY, at timestamptz NOT NULL DEFAULT now(), actor text NOT NULL, action text NOT NULL, target text, detail jsonb NOT NULL DEFAULT '{}'::jsonb)`);
  // Explicit one-time provisioning: never promote an existing ordinary account by name.
  // Owner-authorized recovery via private Render environment. Never expose this as an HTTP endpoint.
  const recovery=process.env.ADMIN_RECOVERY_PASSWORD;
  if(recovery){
    if(recovery.length<16||recovery.length>128){
      console.warn('ADM: ADMIN_RECOVERY_PASSWORD deve ter 16–128 caracteres. Recuperacao ignorada.');
    }else{
      const c=await pool.connect();
      let committed=false;
      try{
        await c.query('BEGIN');
        // Serialize provisioning across overlapping deploys.
        await c.query('SELECT pg_advisory_xact_lock(98001301)');
        const existing=(await c.query("SELECT salt,hash,is_admin,banned FROM mp98_accounts WHERE account_key='adm' FOR UPDATE")).rows[0];
        let unchanged=false;
        if(existing?.is_admin&&!existing.banned){
          const derived=await scrypt(recovery,existing.salt,64), expected=Buffer.from(existing.hash,'hex');
          unchanged=expected.length===derived.length&&crypto.timingSafeEqual(derived,expected);
        }
        if(!unchanged){
          const salt=crypto.randomBytes(16).toString('hex');
          const hash=(await scrypt(recovery,salt,64)).toString('hex');
          await c.query(`INSERT INTO mp98_accounts(account_key,username,salt,hash,is_admin)
            VALUES('adm','ADM',$1,$2,true)
            ON CONFLICT(account_key) DO UPDATE SET salt=EXCLUDED.salt,hash=EXCLUDED.hash,
            is_admin=true,banned=false,session_hash=NULL,session_expires=0,session_seq=0,
            session_meters=0,session_created=0,session_last=0`,[salt,hash]);
          await c.query("INSERT INTO mp98_admin_audit(actor,action,target,detail) VALUES('render-owner','admin_recovery','adm',$1::jsonb)",[JSON.stringify({existing:!!existing})]);
        }
        await c.query('COMMIT');committed=true;
        console.log('ADM: recuperacao administrativa concluida. Remova ADMIN_RECOVERY_PASSWORD do ambiente.');
      }finally{
        let broken=false;
        if(!committed){try{await c.query('ROLLBACK');}catch(_){broken=true;}}
        c.release(broken);
      }
    }
  }
  const secret=process.env.ADMIN_PASSWORD;
  if(secret&&!recovery){
    if(secret.length<16||secret.length>128) console.warn('ADM: use ADMIN_PASSWORD com 16–128 caracteres.');
    else {
      const salt=crypto.randomBytes(16).toString('hex'), hash=(await scrypt(secret,salt,64)).toString('hex');
      const result=await pool.query("INSERT INTO mp98_accounts(account_key,username,salt,hash,is_admin) VALUES('adm','ADM',$1,$2,true) ON CONFLICT(account_key) DO NOTHING RETURNING account_key",[salt,hash]);
      const existing=(await pool.query("SELECT is_admin FROM mp98_accounts WHERE account_key='adm'")).rows[0];
      if(!existing?.is_admin) console.warn('ADM: nome ja ocupado por conta comum. Nenhuma permissao concedida.');
      else console.log(result.rowCount?'ADM: conta administrativa criada. Remova ADMIN_PASSWORD do ambiente.':'ADM: conta administrativa existente preservada.');
    }
  }
  console.log('Road League: PostgreSQL conectado e tabela pronta.');
}
const GARAGE_PRICES=Object.freeze({teslaRoadster:12000,mclarenP1:8500,nissanR34:4500});
const GARAGE_IDS=['teslaRoadster','mclarenP1','nissanR34'];
function allowedCar(c,raw){const n=Math.round(finiteNumber(raw,0,0,9));return n<5||n>=8||c.ownedCars?.includes(GARAGE_IDS[n-5])?n:0;}
function accountView(a){const meters=Number(a.meters);return {username:a.username,meters,wallet:Number(a.wallet),wins:Math.floor(meters/100000),admin:a.is_admin===true,ownedCars:Array.isArray(a.owned_cars)?a.owned_cars:[]};}
function json(res,status,data){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(data));}
function readBody(req){return new Promise((resolve,reject)=>{let total=0,chunks=[];req.on('data',c=>{total+=c.length;if(total>4096){chunks=[];return;}chunks.push(c);});req.on('end',()=>{if(total>4096)return reject(new Error('Solicitação muito grande.'));try{const v=JSON.parse(Buffer.concat(chunks).toString());if(!v||typeof v!=='object'||Array.isArray(v))throw Error();resolve(v);}catch(_){reject(new Error('Dados inválidos.'));}});req.on('error',reject);});}
function sessionHash(req){const t=(req.headers.cookie||'').match(/(?:^|;\s*)mp98_session=([a-f0-9]{64})(?:;|$)/)?.[1];return t?tokenHash(t):null;}
function secureCookie(req){return req.socket.encrypted||process.env.RENDER==='true'||String(req.headers['x-forwarded-proto']).split(',')[0].trim()==='https';}
function cookie(req,res,t,maxAge){res.setHeader('Set-Cookie',`mp98_session=${t}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secureCookie(req)?'; Secure':''}`);}
async function rotateSession(req,res,key,oldHash=null){
  const t=crypto.randomBytes(32).toString('hex'), now=Date.now();
  const result=await pool.query(`UPDATE mp98_accounts SET session_hash=$1,session_expires=$2,session_seq=0,session_meters=0,session_created=$3,session_last=$3 WHERE account_key=$4 AND NOT banned AND ($5::text IS NULL OR (session_hash=$5 AND session_expires>$3)) RETURNING username,meters,wallet,is_admin,owned_cars`,[tokenHash(t),now+SESSION_MS,now,key,oldHash]);
  if(result.rowCount){disconnectAccount(key);cookie(req,res,t,SESSION_MS/1000);}
  return result.rows[0]||null;
}
function allowedAttempt(req){const ip=req.socket.remoteAddress+'|'+String(req.headers['x-forwarded-for']||'').split(',').pop().trim();const now=Date.now();let a=attempts.get(ip);if(!a||now-a.start>60000){a={start:now,count:0};attempts.set(ip,a);}return ++a.count<=8;}
const cleanup=setInterval(()=>{const now=Date.now();for(const [k,a] of attempts)if(now-a.start>60000)attempts.delete(k);},60000);cleanup.unref();
const expeditionEnabled=process.env.EXPEDITION_ENABLED==='1';
async function expeditionRoute(req,res,session){
  if(!expeditionEnabled)return json(res,200,{enabled:false});
  if(!session)return json(res,401,{error:'Entre com sua conta para acessar a expedição.'});
  const row=(await pool.query('SELECT account_key FROM mp98_accounts WHERE session_hash=$1 AND session_expires>$2 AND NOT banned',
    [session,Date.now()])).rows[0];
  if(!row)return json(res,401,{error:'Sessão indisponível.'});
  const key=row.account_key;
  if(req.method==='GET')return json(res,200,{enabled:true,...await expedition.overview(pool,key)});
  let body;try{body=await readBody(req);}catch(e){return json(res,400,{error:e.message});}
  if(!body||typeof body!=='object')return json(res,400,{error:'Solicitação inválida.'});
  if(body.action==='buy'){
    const result=await expedition.purchase(pool,key,body.item);
    return json(res,result.error?409:200,{enabled:true,...result});
  }
  const client=liveClients().find(c=>c.accountKey===key&&c.authHash===session);
  if(!client)return json(res,409,{error:'Conecte sua conta a uma sala do servidor oficial.'});
  if(client.claiming)return json(res,429,{error:'Aguarde a confirmação anterior.'});
  const award=expedition.merit(client,body);
  if(!award)return json(res,409,{error:'Percorra pelo menos 55 m na sala e aproxime-se do destino, ou conclua o comboio.'});
  client.claiming=true;
  try{
    const granted=await expedition.claimAward(pool,key,award);
    if(granted&&body.kind==='discovery')client.travelMeters=0;
    return json(res,200,{enabled:true,awarded:granted?award.credits:0,...await expedition.overview(pool,key)});
  }finally{client.claiming=false;}
}

async function leagueRoute(req,res,route){
  try{
    const sh=sessionHash(req);
    if(req.method==='GET'&&route==='me'){
      const r=sh?await pool.query('SELECT account_key FROM mp98_accounts WHERE session_hash=$1 AND session_expires>$2 AND NOT banned',[sh,Date.now()]):null;
      const a=r?.rows[0]?await rotateSession(req,res,r.rows[0].account_key,sh):null;
      return json(res,200,{account:a?accountView(a):null});
    }
    if(req.method==='GET'&&route==='ranking'){
      const r=await pool.query('SELECT username,meters FROM mp98_accounts WHERE NOT is_admin AND NOT banned ORDER BY meters DESC, account_key ASC LIMIT 50');
      const me=sh?await pool.query(`SELECT 1+(SELECT count(*) FROM mp98_accounts b WHERE NOT b.is_admin AND NOT b.banned AND b.meters>a.meters) + (SELECT count(*) FROM mp98_accounts b WHERE NOT b.is_admin AND NOT b.banned AND b.meters=a.meters AND b.account_key<a.account_key) AS position FROM mp98_accounts a WHERE a.session_hash=$1 AND a.session_expires>$2 AND NOT a.is_admin AND NOT a.banned`,[sh,Date.now()]):null;
      return json(res,200,{position:me?.rows[0]?Number(me.rows[0].position):null,players:r.rows.map((a,i)=>({position:i+1,username:a.username,meters:Number(a.meters),wins:Math.floor(Number(a.meters)/100000)}))});
    }
    if(req.method==='GET'&&route==='expedition')return await expeditionRoute(req,res,sh);
    if(req.method==='GET'&&route==='live')return await liveRead(req,res,sh);
    if(req.method==='GET'&&route==='admin')return await adminRead(req,res,sh);
    if(req.method!=='POST')return json(res,405,{error:'Método não permitido.'});
    if(req.headers['sec-fetch-site']==='cross-site'||!String(req.headers['content-type']||'').startsWith('application/json'))return json(res,403,{error:'Solicitação não permitida.'});
    if(req.headers.origin){try{if(new URL(req.headers.origin).host!==req.headers.host)return json(res,403,{error:'Origem não permitida.'});}catch(_){return json(res,403,{error:'Origem inválida.'});}}
    if(route==='expedition')return await expeditionRoute(req,res,sh);
    if(route==='live')return await liveWrite(req,res,sh);
    if(route==='admin')return await adminWrite(req,res,sh);
    if(route==='login'||route==='register'){
      if(!allowedAttempt(req))return json(res,429,{error:'Muitas tentativas. Tente novamente em um minuto.'});
      let b;try{b=await readBody(req);}catch(e){return json(res,400,{error:e.message});}
      const username=typeof b.username==='string'?b.username.trim():'';const password=b.password;
      if(!/^[A-Za-z0-9_]{3,20}$/.test(username)||typeof password!=='string'||password.length<8||password.length>128)return json(res,400,{error:'Use apelido de 3–20 letras, números ou _ e senha de 8–128 caracteres.'});
      const key=username.toLowerCase();
      if(route==='register'){
        if(key==='adm')return json(res,403,{error:'Nome reservado ao desenvolvedor.'});
        const salt=crypto.randomBytes(16).toString('hex'), hash=(await scrypt(password,salt,64)).toString('hex');
        const r=await pool.query('INSERT INTO mp98_accounts(account_key,username,salt,hash) VALUES($1,$2,$3,$4) ON CONFLICT(account_key) DO NOTHING RETURNING account_key',[key,username,salt,hash]);
        if(!r.rowCount)return json(res,409,{error:'Este apelido já está em uso.'});
      }else{
        const a=(await pool.query('SELECT salt,hash,banned FROM mp98_accounts WHERE account_key=$1',[key])).rows[0];
        const derived=await scrypt(password,a?a.salt:dummySalt,64), expected=a?Buffer.from(a.hash,'hex'):dummyHash;
        if(!crypto.timingSafeEqual(derived,expected)||!a)return json(res,401,{error:'Apelido ou senha incorretos.'});
        if(a.banned)return json(res,403,{error:'Conta suspensa.'});
      }
      const a=await rotateSession(req,res,key);if(!a)return json(res,403,{error:'Conta indisponível.'});return json(res,200,{account:accountView(a)});
    }
    if(route==='logout'){
      if(sh){const result=await pool.query('UPDATE mp98_accounts SET session_hash=NULL,session_expires=0 WHERE session_hash=$1 RETURNING account_key',[sh]);for(const a of result.rows)disconnectAccount(a.account_key);}
      cookie(req,res,'',0);return json(res,200,{ok:true});
    }
    if(route==='garage-buy'){
      if(!sh)return json(res,401,{error:'Entre na sua conta.'});
      let b;try{b=await readBody(req);}catch(e){return json(res,400,{error:e.message});}
      const car=b.car;if(typeof car!=='string'||!Object.hasOwn(GARAGE_PRICES,car))return json(res,400,{error:'Veículo inválido.'});
      const c=await pool.connect();let committed=false;
      try{
        await c.query('BEGIN');
        const a=(await c.query('SELECT * FROM mp98_accounts WHERE session_hash=$1 AND session_expires>$2 AND NOT banned FOR UPDATE',[sh,Date.now()])).rows[0];
        if(!a)return json(res,401,{error:'Sessão expirada.'});
        let result=a;
        if(!a.owned_cars.includes(car)){
          if(Number(a.session_seq)>0)return json(res,409,{error:'Reabra o jogo para comprar antes de iniciar uma partida.'});
          if(Number(a.wallet)<GARAGE_PRICES[car])return json(res,409,{error:'Saldo virtual insuficiente.'});
          result=(await c.query('UPDATE mp98_accounts SET wallet=wallet-$1,owned_cars=array_append(owned_cars,$2) WHERE account_key=$3 RETURNING *',[GARAGE_PRICES[car],car,a.account_key])).rows[0];
        }
        await c.query('COMMIT');committed=true;
        for(const room of rooms.values())for(const client of room.values())if(client.accountKey===a.account_key)client.ownedCars=result.owned_cars;
        return json(res,200,{account:accountView(result)});
      }finally{let broken=false;if(!committed){try{await c.query('ROLLBACK');}catch(_){broken=true;}}c.release(broken);}
    }
    if(route==='save'){
      if(!sh)return json(res,401,{error:'Sessão expirada. Entre novamente na conta.'});
      let b;try{b=await readBody(req);}catch(e){return json(res,400,{error:e.message});}
      if(!Number.isSafeInteger(b.seq)||b.seq<1||!Number.isSafeInteger(b.meters)||b.meters<0||!Number.isFinite(b.wallet)||b.wallet<0||b.wallet>1e9)return json(res,400,{error:'Progresso inválido.'});
      const c=await pool.connect();let committed=false;
      try{
        await c.query('BEGIN');
        const a=(await c.query('SELECT * FROM mp98_accounts WHERE session_hash=$1 AND session_expires>$2 AND NOT banned FOR UPDATE',[sh,Date.now()])).rows[0];
        if(!a)return json(res,401,{error:'Sessão expirada. Entre novamente na conta.'});
        if(b.seq<=Number(a.session_seq)){await c.query('COMMIT');committed=true;return json(res,200,{account:accountView(a)});}
        const now=Date.now(), delta=b.meters-Number(a.session_meters);
        if(delta<0||b.meters>Math.max(0,(now-Number(a.session_created))/1000)*130+100||delta>Math.max(0,(now-Number(a.session_last))/1000)*130+100)return json(res,409,{error:'Distância incompatível com o tempo da sessão.'});
        // Client-side game economy is not authoritative; this bounds distance, not all possible cheating.
        const updated=(await c.query(`UPDATE mp98_accounts SET meters=meters+$1,wallet=$2,session_seq=$3,session_meters=$4,session_last=$5,session_expires=$6 WHERE account_key=$7 RETURNING username,meters,wallet,is_admin,owned_cars`,[delta,Math.round(b.wallet*100)/100,b.seq,b.meters,now,now+SESSION_MS,a.account_key])).rows[0];
        await c.query('COMMIT');committed=true;return json(res,200,{account:accountView(updated)});
      }finally{let broken=false;if(!committed){try{await c.query('ROLLBACK');}catch(_){broken=true;}}c.release(broken);}
    }
    return json(res,404,{error:'Rota não encontrada.'});
  }catch(e){console.error('League API: falha de operação.',e.code||'');if(!res.headersSent)json(res,503,{error:'Banco de dados indisponível. Tente novamente; o progresso já salvo está preservado.'});else res.end();}
}


// Administrative actions use a database-backed permission, never the display name.
async function adminRead(req,res,sh){
  const admin=sh&&(await pool.query('SELECT account_key FROM mp98_accounts WHERE session_hash=$1 AND session_expires>$2 AND is_admin AND NOT banned',[sh,Date.now()])).rows[0];
  if(!admin)return json(res,403,{error:'Acesso exclusivo do desenvolvedor.'});
  const q=new URL(req.url,'http://localhost').searchParams.get('q')||'';
  const offset=Math.min(1000000,Math.max(0,Number.parseInt(new URL(req.url,'http://localhost').searchParams.get('offset')||'0',10)||0));
  const [counts,players,audit]=await Promise.all([
    pool.query('SELECT count(*) AS total,count(*) FILTER (WHERE banned) AS banned FROM mp98_accounts WHERE NOT is_admin'),
    pool.query('SELECT username,meters,wallet,banned FROM mp98_accounts WHERE NOT is_admin AND position(lower($1) in account_key)>0 ORDER BY meters DESC,account_key LIMIT 50 OFFSET $2',[q.slice(0,20),offset]),
    pool.query('SELECT at,action,target,detail FROM mp98_admin_audit ORDER BY id DESC LIMIT 20')]);
  return json(res,200,{total:Number(counts.rows[0].total),banned:Number(counts.rows[0].banned),online:[...rooms.values()].reduce((n,r)=>n+r.size,0),rooms:rooms.size,players:players.rows.map(a=>({...accountView(a),banned:a.banned})),audit:audit.rows});
}
function disconnectAccount(key){for(const room of rooms.values())for(const client of room.values())if(client.accountKey===key)client.ws.close(4003,'Sessão encerrada pela administração');}
async function adminWrite(req,res,sh){
  if(!sh)return json(res,403,{error:'Acesso exclusivo do desenvolvedor.'});
  let b;try{b=await readBody(req);}catch(e){return json(res,400,{error:e.message});}
  const action=b.action, key=typeof b.username==='string'?b.username.toLowerCase().trim():'';
  if(!['wallet','wins','km','ban','unban','kick','announce'].includes(action))return json(res,400,{error:'Ação inválida.'});
  if(action!=='announce'&&!/^[a-z0-9_]{3,20}$/.test(key))return json(res,400,{error:'Selecione um piloto.'});
  if(action==='wallet'&&(!Number.isFinite(b.value)||b.value<0||b.value>1e9))return json(res,400,{error:'Saldo inválido.'});
  if(action==='wins'&&(!Number.isSafeInteger(b.value)||b.value<0||b.value>100000))return json(res,400,{error:'Wins inválidas.'});
  if(action==='km'&&(!Number.isFinite(b.value)||b.value<0||b.value>10000000))return json(res,400,{error:'Quilometragem inválida.'});
   const announcement=typeof b.message==='string'?b.message.trim():'';
  if(action==='announce'&&(!announcement||announcement.length>180))return json(res,400,{error:'Mensagem de 1–180 caracteres.'});
  const c=await pool.connect();let committed=false;
  try{
    await c.query('BEGIN');
    const admin=(await c.query('SELECT account_key FROM mp98_accounts WHERE session_hash=$1 AND session_expires>$2 AND is_admin AND NOT banned FOR UPDATE',[sh,Date.now()])).rows[0];
    if(!admin)return json(res,403,{error:'Acesso exclusivo do desenvolvedor.'});
    let detail={};
    if(action==='announce')detail={message:announcement};
    else{
      const a=(await c.query('SELECT * FROM mp98_accounts WHERE account_key=$1 AND NOT is_admin FOR UPDATE',[key])).rows[0];
      if(!a)return json(res,404,{error:'Piloto não encontrado ou protegido.'});
      if(action==='wallet'){detail={before:Number(a.wallet),after:b.value};await c.query('UPDATE mp98_accounts SET wallet=$1 WHERE account_key=$2',[Math.round(b.value*100)/100,key]);}
      if(action==='wins'){const meters=b.value*100000+Number(a.meters)%100000;detail={before:Number(a.meters),after:meters};await c.query('UPDATE mp98_accounts SET meters=$1 WHERE account_key=$2',[meters,key]);}
      if(action==='km'){const meters=Math.round(b.value*1000);detail={before:Number(a.meters),after:meters};await c.query('UPDATE mp98_accounts SET meters=$1 WHERE account_key=$2',[meters,key]);}
       if(action==='ban'||action==='unban'){detail={before:a.banned,after:action==='ban'};await c.query('UPDATE mp98_accounts SET banned=$1 WHERE account_key=$2',[action==='ban',key]);}
      if(action!=='unban')await c.query('UPDATE mp98_accounts SET session_hash=NULL,session_expires=0 WHERE account_key=$1',[key]);
    }
    await c.query('INSERT INTO mp98_admin_audit(actor,action,target,detail) VALUES($1,$2,$3,$4::jsonb)',[admin.account_key,action,action==='announce'?null:key,JSON.stringify(detail)]);
    await c.query('COMMIT');committed=true;
    if(action==='announce'){for(const roomName of rooms.keys())broadcast(roomName,{type:'announcement',message:announcement});}
    else if(action!=='unban')disconnectAccount(key);
    return json(res,200,{ok:true});
  }finally{let broken=false;if(!committed){try{await c.query('ROLLBACK');}catch(_){broken=true;}}c.release(broken);}
}


// GHOST PROTOCOL — all administrative controls target only virtual game state.
const roomWorld = new Map();
const recentChat = new Map();
const chatThrottle = new Map();
const liveThrottle = new Map();
function liveClients(){return [...rooms.values()].flatMap(r=>[...r.values()]).filter(c=>c.ws.readyState===WebSocket.OPEN&&c.state);}
async function getAdmin(sh){return sh&&(await pool.query('SELECT account_key FROM mp98_accounts WHERE session_hash=$1 AND session_expires>$2 AND is_admin AND NOT banned',[sh,Date.now()])).rows[0];}
function liveView(c){const p=c.state;return {id:c.id,nick:p.nick,room:c.room,admin:p.admin,registered:!!c.accountKey,x:p.x,z:p.z,yaw:p.yaw,speed:p.speed,kmh:p.kmh,fuel:p.fuel,carIndex:p.carIndex,onFoot:p.onFoot,playing:p.playing,paused:p.paused,frozen:Date.now()<(c.frozenUntil||0),muted:Date.now()<(c.mutedUntil||0),lastUpdate:p.lastUpdate||0};}
async function liveRead(req,res,sh){if(!await getAdmin(sh))return json(res,403,{error:'Acesso exclusivo do desenvolvedor.'});return json(res,200,{players:liveClients().map(liveView),rooms:[...rooms].map(([name,r])=>({name,count:r.size,limit:MAX_PLAYERS_PER_ROOM,...(roomWorld.get(name)||{})}))});}
function moveClient(c,roomName){if(c.room===roomName)return true;const room=rooms.get(roomName);if(!room||room.size>=MAX_PLAYERS_PER_ROOM)return false;leaveRoom(c);c.room=roomName;c.lastRoomFrame=null;getRoom(roomName).set(c.id,c);send(c.ws,{type:'joined',room:roomName,players:room.size,limit:MAX_PLAYERS_PER_ROOM,moved:true});send(c.ws,{type:'world',...(roomWorld.get(roomName)||{weather:'rain',hour:null})});broadcast(roomName,{type:'player_joined',player:c.state},c.id);return true;}
function command(c,action,payload={}){send(c.ws,{type:'dev_control',action,...payload});}
async function liveWrite(req,res,sh){
 const admin=await getAdmin(sh);if(!admin)return json(res,403,{error:'Acesso exclusivo do desenvolvedor.'});
 const now=Date.now();if(now-(liveThrottle.get(admin.account_key)||0)<450)return json(res,429,{error:'Aguarde um instante.'});liveThrottle.set(admin.account_key,now);
 let b;try{b=await readBody(req);}catch(e){return json(res,400,{error:e.message});}
 const action=b.action, cs=liveClients(), me=cs.find(c=>c.accountKey===admin.account_key&&c.authHash===sh&&c.state.admin), target=cs.find(c=>c.id===b.id), roomName=typeof b.room==='string'?b.room:'';
 const valid=['tp','bring','freeze','unfreeze','refuel','kick_live','mute','unmute','jump','spectate','weather','time','infinite_fuel'];
 if(!valid.includes(action))return json(res,400,{error:'Comando inválido.'});
 const self=['tp','bring','jump','spectate','infinite_fuel'].includes(action), roomCmd=['weather','time','jump'].includes(action);
 if(self&&(!me||!me.state.playing))return json(res,409,{error:'Entre no jogo e conecte sua conta ADM ao multiplayer primeiro.'});
 if(roomCmd&&!rooms.has(roomName))return json(res,404,{error:'Sala não está ativa.'});
 if(!roomCmd&&action!=='infinite_fuel'&&(!target||target===me||target.state.admin))return json(res,404,{error:'Selecione um piloto online (não ADM).'});
 if(['tp','spectate','bring','freeze','refuel'].includes(action)&&!target.state.playing)return json(res,409,{error:'O piloto ainda não iniciou o jogo.'});
 if(['tp','spectate','jump'].includes(action)){const dest=action==='jump'?roomName:target.room;if(me.room!==dest&&rooms.get(dest)?.size>=MAX_PLAYERS_PER_ROOM)return json(res,409,{error:'Sala lotada.'});}
 if(action==='bring'&&target.room!==me.room)return json(res,409,{error:'Entre na mesma sala antes de trazer o piloto.'});
 if(action==='weather'&&!['rain','clear','fog'].includes(b.value))return json(res,400,{error:'Clima inválido.'});
 if(action==='infinite_fuel'&&typeof b.value!=='boolean')return json(res,400,{error:'Valor inválido.'});
 if(action==='time'&&(!Number.isInteger(b.value)||b.value<0||b.value>23))return json(res,400,{error:'Hora inválida.'});
 if(['mute','unmute'].includes(action)&&!target.accountKey)return json(res,400,{error:'Chat disponível apenas para contas cadastradas.'});
 // Audit before dispatch. No passwords, IP addresses or unrelated device data.
 await pool.query('INSERT INTO mp98_admin_audit(actor,action,target,detail) VALUES($1,$2,$3,$4::jsonb)',[admin.account_key,action,target?.state.nick||roomName||null,JSON.stringify({room:target?.room||roomName||null,value:['weather','time','infinite_fuel'].includes(action)?b.value??null:null})]);
 if(action==='jump'||action==='tp'||action==='spectate'){
   const dest=action==='jump'?roomName:target.room;if(!moveClient(me,dest))return json(res,409,{error:'Sala indisponível ou lotada.'});
   if(action==='jump'){command(me,'stop_spectate');}
   else {const p=target.state;command(me,'teleport',{x:p.x,z:p.z+6,yaw:p.yaw});if(action==='spectate')command(me,'spectate',{id:target.id});}
 }else if(action==='bring'){command(target,'teleport',{x:me.state.x,z:me.state.z+6,yaw:me.state.yaw});}
 else if(action==='freeze'){target.frozenUntil=now+30000;target.state.speed=0;target.state.kmh=0;command(target,'freeze',{seconds:30});}
 else if(action==='unfreeze'){target.frozenUntil=0;command(target,'unfreeze');}
 else if(action==='refuel'){command(target,'refuel');}
 else if(action==='kick_live'){target.ws.close(4004,'Removido da sala pela moderação');}
 else if(action==='mute'||action==='unmute'){const until=action==='mute'?now+600000:0;await pool.query('UPDATE mp98_accounts SET chat_muted_until=$1 WHERE account_key=$2 AND NOT is_admin',[until,target.accountKey]);target.mutedUntil=until;send(target.ws,{type:'chat_notice',message:until?'Chat silenciado por 10 minutos pela moderação.':'Chat liberado pela moderação.'});}
 else if(action==='weather'||action==='time'){const w=roomWorld.get(roomName)||{weather:'rain',hour:null};if(action==='weather')w.weather=b.value;else w.hour=b.value;roomWorld.set(roomName,w);broadcast(roomName,{type:'world',weather:w.weather,hour:action==='time'?w.hour:null});}
 else if(action==='infinite_fuel'){command(me,'infinite_fuel',{enabled:b.value===true});}
 return json(res,200,{ok:true});
}
function chatNotice(c,message){send(c.ws,{type:'chat_notice',message});}
async function chatMessage(c,msg){
 if(!c.accountKey||!c.authHash||!c.room)return chatNotice(c,'Entre com uma conta para conversar.');
 const text=typeof msg.message==='string'?msg.message.trim().replace(/[\u0000-\u001f\u007f]/g,' '):'';
 if(!text||text.length>180)return chatNotice(c,'Use de 1 a 180 caracteres.');
 // Only public in-game conversation; discourage external contact and personal data.
 if(/https?:\/\/|www\.|wa\.me|discord\.gg|\b\S+@\S+\.\S+\b|(?:\d[\s().+-]*){8,}/i.test(text))return chatNotice(c,'Não compartilhe links, contatos ou dados pessoais no chat.');
 const now=Date.now(), k=c.accountKey, old=chatThrottle.get(k)||{last:0,start:now,count:0};if(now-old.start>30000){old.start=now;old.count=0;}if(now-old.last<1500||old.count>=8)return chatNotice(c,'Envie mensagens mais devagar.');old.last=now;old.count++;chatThrottle.set(k,old);
 const a=(await pool.query('SELECT username,is_admin,chat_muted_until FROM mp98_accounts WHERE account_key=$1 AND session_hash=$2 AND session_expires>$3 AND NOT banned',[k,c.authHash,now])).rows[0];
 if(!a||!c.room||c.ws.readyState!==WebSocket.OPEN)return chatNotice(c,'Sessão indisponível. Entre novamente.');
 c.mutedUntil=Number(a.chat_muted_until);if(c.mutedUntil>now)return chatNotice(c,'Chat temporariamente silenciado.');
 const scope=['room','near'].includes(msg.scope)?msg.scope:'global', entry={type:'chat',id:crypto.randomUUID(),nick:a.username,admin:a.is_admin===true,message:text,scope,room:scope==='global'?null:c.room,at:now};
 const recipients=new Set();for(const p of liveClients())if(p.accountKey&&(scope==='global'||(p.room===c.room&&(scope!=='near'||p===c||(p.state.playing&&c.state.playing&&Math.hypot(p.state.x-c.state.x,p.state.z-c.state.z)<=60))))){recipients.add(p.accountKey);send(p.ws,entry);}
 recentChat.set(entry.id,{entry,account:k,reporters:new Set(),recipients});while(recentChat.size>100)recentChat.delete(recentChat.keys().next().value);
}
async function reportChat(c,msg){
 if(!c.accountKey||!c.authHash||!c.room)return;
 const r=recentChat.get(msg.id);if(!r||Date.now()-r.entry.at>600000||r.account===c.accountKey||(!r.recipients.has(c.accountKey))||r.reporters.has(c.accountKey))return chatNotice(c,'Mensagem indisponível para denúncia.');
 const now=Date.now();if(now-(c.lastReport||0)<10000)return chatNotice(c,'Aguarde antes de enviar outra denúncia.');c.lastReport=now;
 const a=(await pool.query('SELECT account_key FROM mp98_accounts WHERE account_key=$1 AND session_hash=$2 AND session_expires>$3 AND NOT banned',[c.accountKey,c.authHash,now])).rows[0];if(!a)return;
 r.reporters.add(c.accountKey);
 await pool.query('INSERT INTO mp98_admin_audit(actor,action,target,detail) VALUES($1,$2,$3,$4::jsonb)',[c.accountKey,'chat_report',r.entry.nick,JSON.stringify({message:r.entry.message,room:r.entry.room,scope:r.entry.scope})]);chatNotice(c,'Denúncia registrada para a moderação.');
}
setInterval(()=>{const now=Date.now();for(const [k,v] of chatThrottle)if(now-v.start>60000)chatThrottle.delete(k);for(const [k,v] of recentChat)if(now-v.entry.at>600000)recentChat.delete(k);},60000).unref();

const gamePage = prepareGame(fs.readFileSync(GAME_FILE));
const infiniteScript = prepareGame(fs.readFileSync(path.join(__dirname, 'infinite.js')));
const vendorFile = require.resolve('three/build/three.min.js');
const vendorLicense = fs.readFileSync(require.resolve('three/LICENSE'), 'utf8');
const vendor = prepareGame(Buffer.concat([Buffer.from('/*\n' + vendorLicense + '\n*/\n'), fs.readFileSync(vendorFile)]));
const server = http.createServer((req, res) => {
  const pathname = new URL(req.url, `http://${req.headers.host || 'localhost'}`).pathname;
  if (pathname.startsWith('/api/league/')) { void leagueRoute(req,res,pathname.slice('/api/league/'.length)); return; }
  if (pathname === '/api/rooms' && req.method==='GET') {
    const publicRooms=[...rooms].filter(([name])=>!privateRooms.has(name)).slice(0,80)
      .map(([name,room])=>({name,count:room.size,limit:MAX_PLAYERS_PER_ROOM}));
    return json(res, 200, { rooms:publicRooms });
  }
  if (pathname === '/healthz') {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
    return res.end('ok');
  }
  if (pathname === '/infinite.js') return serveGame(req, res, infiniteScript, 'application/javascript; charset=utf-8');
  if (pathname === '/three.min.js') return serveGame(req, res, vendor, 'application/javascript; charset=utf-8');
  if (pathname === '/' || pathname === '/index.html') {
    return serveGame(req, res, gamePage);
  }
  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Não encontrado');
});

const wss = new WebSocketServer({ server, maxPayload: 8 * 1024, perMessageDeflate: false });
const rooms = new Map();
const privateRooms = new Map();
const convoyEvents = new Map();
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
    if (room.size === 0) {rooms.delete(name);roomWorld.delete(name);privateRooms.delete(name);}
    client.convoy=null;
  }
  client.room = null;
}

function roomKey(room, pass) { return crypto.createHash('sha256').update(room+'\0'+pass).digest(); }
function convoyNotice(client) {
  const code=client.convoy;
  if(!code)return send(client.ws,{type:'convoy',code:'',count:0});
  const room=rooms.get(client.room);
  const members=[...room.values()].filter(peer=>peer.convoy===code);
  for(const member of members)send(member.ws,{type:'convoy',code,count:members.length});
}
function checkConvoys() {
  const active=new Set();
  for(const [name,room] of rooms) {
    const groups=new Map();
    for(const client of room.values()){
      if(!client.convoy||!client.lastMotionAccepted||Date.now()-client.state.lastUpdate>4500||!client.state.playing||client.state.paused||client.state.onFoot)continue;
      if(!groups.has(client.convoy))groups.set(client.convoy,[]);
      groups.get(client.convoy).push(client);
    }
    for(const [code,team] of groups){
      const key=name+':'+code;
      const span=Math.max(...team.map(c=>c.state.z))-Math.min(...team.map(c=>c.state.z));
      if(team.length<2||span>95)continue;
      const anchor=Math.max(...team.map(c=>c.state.z));
      const members=team.map(c=>c.id).sort().join(',');
      active.add(key);
      const old=convoyEvents.get(key);
      if(!old||old.members!==members||Math.abs(anchor-old.anchor)>155){convoyEvents.set(key,{start:anchor,anchor,members});continue;}
      old.anchor=anchor;
      if(old.start-anchor<450)continue;
      for(const client of team){client.convoyCompleted=true;send(client.ws,{type:'convoy_complete',code,distance:450});}
      convoyEvents.set(key,{start:anchor,anchor,members});
    }
  }
  for(const key of convoyEvents.keys())if(!active.has(key))convoyEvents.delete(key);
}
const convoyTimer=setInterval(checkConvoys,1000);
convoyTimer.unref();

wss.on('connection', (ws, req) => {
  if (wss.clients.size>MAX_CONNECTIONS) {ws.close(1013,'Servidor ocupado');return;}
  const client = { id: String(nextPlayerId++), ws, room: null, state: null, alive: true, accountKey:null, joining:false };
  let sameOrigin=true;
  if(req.headers.origin){try{sameOrigin=new URL(req.headers.origin).host===req.headers.host;}catch(_){sameOrigin=false;}}
  send(ws, { type: 'welcome', id: client.id });

  ws.on('pong', () => { client.alive = true; });
  ws.on('message', async (buffer) => {
    const received=Date.now();
    if(!client.rate||received-client.rate.start>=1000)client.rate={start:received,count:0};
    if(++client.rate.count>80){ws.close(1008,'Limite de mensagens');return;}
    let msg;
    try { msg = JSON.parse(buffer.toString()); } catch { return; }
    if (!msg || typeof msg !== 'object') return;

    if (msg.type === 'join') {
      if(client.joining||received-(client.lastJoin||0)<1000)return;
      client.lastJoin=received;client.joining=true;
      try{
      const sh=sameOrigin?sessionHash(req):null;
      let account=null;
      if(sh){account=(await pool.query('SELECT account_key,username,is_admin,banned,owned_cars FROM mp98_accounts WHERE session_hash=$1 AND session_expires>$2',[sh,Date.now()])).rows[0];if(account?.banned){ws.close(4003,'Conta suspensa');return;}}
      if(ws.readyState!==WebSocket.OPEN)return;
      client.ownedCars=account?.owned_cars||[];client.accountKey=account?.account_key||null;client.authHash=account?sh:null;client.frozenUntil=0;client.mutedUntil=0;
      const nick=account?.is_admin?'[DEV] ADM':account?account.username.slice(0,MAX_NICK_LENGTH):cleanText(msg.nick,'PILOTO',MAX_NICK_LENGTH);
      const safeNick=account?.is_admin?nick:(/adm|developer|\bdev\b/i.test(nick)?'PILOTO':nick);
      const roomName = cleanText(msg.room, 'PINHO1', MAX_ROOM_LENGTH).toUpperCase().replace(/[^A-Z0-9_-]/g, '') || 'PINHO1';
      const existing = rooms.get(roomName);
      const pass=typeof msg.pass==='string'?msg.pass:'';
      if(pass&&(pass.length<8||pass.length>64))return send(ws,{type:'room_denied',message:'Use 8 a 64 caracteres na frase da sala.'});
      const roomSecret=privateRooms.get(roomName);
      if(roomSecret&&!crypto.timingSafeEqual(roomSecret,roomKey(roomName,pass)))return send(ws,{type:'room_denied',message:'Frase da sala incorreta.'});
      if(existing&&!roomSecret&&pass)return send(ws,{type:'room_denied',message:'O código já pertence a uma sala pública.'});
      if(existing&&existing.size>=MAX_PLAYERS_PER_ROOM&&!existing.has(client.id))return send(ws,{type:'room_full',limit:MAX_PLAYERS_PER_ROOM});
      if(client.room!==roomName)leaveRoom(client);
      if(!existing&&pass)privateRooms.set(roomName,roomKey(roomName,pass));
      client.room=roomName;
      client.spatial=msg.protocol===4;
      client.lastRoomFrame=null;
      client.lastUpdateAt=0;client.travelMeters=0;client.convoyCompleted=false;
      client.state = {
        id: client.id,
        nick: safeNick, admin:account?.is_admin===true,
        carIndex: allowedCar(client,msg.carIndex),
        x: 0, y:0, z: 0, yaw: 0, onFoot: false, speed: 0, kmh:0, fuel:0, playing:false, paused:false,lastUpdate:Date.now()
      };
      getRoom(roomName).set(client.id, client);
      send(ws, { type: 'joined', room: roomName, players: getRoom(roomName).size, limit: MAX_PLAYERS_PER_ROOM, protocol:4 });
      broadcast(roomName, { type: 'player_joined', player: client.state }, client.id);
       send(ws,{type:'world',...(roomWorld.get(roomName)||{weather:'rain',hour:null})});
      }catch(e){ws.close(1011,'Falha de autenticação');}finally{client.joining=false;}
      return;
    }

    if(msg.type==='chat'||msg.type==='chat_report'){try{if(msg.type==='chat')await chatMessage(client,msg);else await reportChat(client,msg);}catch(e){chatNotice(client,'Chat indisponível. Tente novamente.');}return;}
    if(msg.type==='ping'){send(ws,{type:'pong',stamp:typeof msg.stamp==='number'?msg.stamp:0});return;}
    if(msg.type==='convoy'&&client.room){
      if(received-(client.lastConvoy||0)<2500)return;
      client.lastConvoy=received;
      client.convoy=typeof msg.code==='string'&&/^[A-Z0-9-]{3,12}$/.test(msg.code)?msg.code:null;
      convoyNotice(client);return;
    }
    if (msg.type === 'update' && client.room && client.state) {
      const now=Date.now();if(now-(client.lastUpdateAt||0)<25)return;client.lastUpdateAt=now;
      if(now<(client.frozenUntil||0)){client.state.speed=0;client.state.kmh=0;client.state.lastUpdate=now;return;}
      const nextX=finiteNumber(msg.x),nextZ=finiteNumber(msg.z), car=allowedCar(client,msg.carIndex);
      const seconds=Math.max(.025,Math.min(2,(now-client.state.lastUpdate)/1000));
      const moved=Math.hypot(nextX-client.state.x,nextZ-client.state.z);
      const normal=client.state.playing&&msg.playing===true&&moved<=9+(msg.onFoot?10:140)*seconds;
      client.travelMeters=normal ? Math.min(1500,(client.travelMeters||0)+moved) : 0;
      client.lastMotionAccepted=normal;
      Object.assign(client.state, {
        x: nextX,
        y: msg.onFoot?finiteNumber(msg.y,0,0,1.5):car===5?finiteNumber(msg.y,0,0,4.5):0,
        gait: msg.onFoot?finiteNumber(msg.gait,0,0,1):0,
        brake: msg.brake===true,
        signal: [-1,1].includes(msg.signal)?msg.signal:0,
        z: nextZ,
        yaw: finiteNumber(msg.yaw, 0, -1000, 1000),
        carIndex: car,
        onFoot: Boolean(msg.onFoot),
        speed: finiteNumber(msg.speed, 0, 0, 145), kmh:finiteNumber(msg.kmh,0,0,500),fuel:finiteNumber(msg.fuel,0,0,100),playing:msg.playing===true,paused:msg.paused===true,lastUpdate:now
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
  for (const room of rooms.values()) {
    publishRoom(room, WebSocket.OPEN);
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
