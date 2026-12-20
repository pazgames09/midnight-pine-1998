/* MP98 Awakening: pure simulation rules, shared by browser and Node tests. */
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.MP98Rules=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){
'use strict';
const clamp=(n,a=0,b=100)=>Math.max(a,Math.min(b,n));
const items={water:'Água',food:'Alimento',cloth:'Tecido',scrap:'Sucata',kit:'Kit de primeiros socorros',filter:'Filtro',battery:'Pilha',bag:'Mochila reforçada'};
const recipes={kit:{cloth:2,scrap:1},filter:{cloth:1,scrap:2},bag:{cloth:3,scrap:3}};
const fresh=()=>({health:100,hunger:100,thirst:100,energy:100,temp:36.6,items:{water:2,food:2,cloth:1,scrap:1,kit:1,filter:0,battery:2,bag:0},docs:[],visited:[],collected:[],xp:0,ending:'',rescues:0,missions:[]});
function normalize(raw){const s=fresh();if(!raw||typeof raw!=='object')return s;for(const k of ['health','hunger','thirst','energy'])if(typeof raw[k]==='number'&&Number.isFinite(raw[k]))s[k]=clamp(raw[k]);if(Number.isFinite(raw.temp))s.temp=clamp(raw.temp,34,39);for(const k in items)if(Number.isFinite(raw.items?.[k]))s.items[k]=Math.floor(clamp(raw.items[k],0,k==='bag'?1:30));for(const k of ['docs','visited','collected','missions'])if(Array.isArray(raw[k]))s[k]=[...new Set(raw[k].filter(x=>typeof x==='string'&&x.length<=64))].slice(-500);s.xp=Math.floor(clamp(Number.isFinite(raw.xp)?raw.xp:0,0,100000));s.rescues=Math.floor(clamp(Number.isFinite(raw.rescues)?raw.rescues:0,0,10000));s.ending=['signal','silence'].includes(raw.ending)?raw.ending:'';return s;}
const size=s=>Object.entries(s.items).reduce((n,[k,v])=>n+(k==='bag'?0:v),0);const capacity=s=>s.items.bag?32:16;
function add(s,k,n=1){if(!Object.hasOwn(items,k)||k==='bag'||!Number.isInteger(n)||n<1||size(s)+n>capacity(s))return false;s.items[k]+=n;return true;}
function craft(s,k){const r=recipes[k];if(!r||!Object.hasOwn(recipes,k)||(k==='bag'&&s.items.bag)||Object.entries(r).some(([i,n])=>s.items[i]<n))return false;for(const [i,n] of Object.entries(r))s.items[i]-=n;s.items[k]++;s.xp+=15;return true;}
function use(s,k){if(!['water','food','kit','filter','battery'].includes(k)||!s.items[k])return false;if(k==='water')s.thirst=clamp(s.thirst+38);if(k==='food')s.hunger=clamp(s.hunger+36);if(k==='kit')s.health=clamp(s.health+40);if(k==='filter')s.thirst=clamp(s.thirst+20);if(k==='battery')s.energy=clamp(s.energy+28);s.items[k]--;return true;}
function tick(s,dt,env){dt=clamp(dt,0,1);s.hunger=clamp(s.hunger-dt*(env.moving?.045:.021));s.thirst=clamp(s.thirst-dt*(env.moving?.075:.035));s.energy=clamp(s.energy+dt*(env.safe?.8:env.moving?-.08:-.018));const target=env.safe?36.6:env.wet?35.6:36.4;s.temp+=(target-s.temp)*Math.min(1,dt*.025);if(!s.hunger||!s.thirst)s.health=clamp(s.health-dt*.4);else if(env.safe&&s.energy>30)s.health=clamp(s.health+dt*.13);return s;}
const missions=[
  {id:'relay',title:'Mapeie o sinal',description:'Recupere os arquivos do Abrigo 07, do Hospital e do Laboratório.',docs:['sector-0','sector-1','sector-2'],reward:120},
  {id:'echo',title:'Do outro lado do eco',description:'Recupere os arquivos do Lago da Vigília e da Gruta do Eco.',docs:['sector-3','sector-4'],reward:90}
];
function completeMissions(stats){
  const completed=[];
  for(const mission of missions){
    if(stats.missions.includes(mission.id)||!mission.docs.every(id=>stats.docs.includes(id)))continue;
    stats.missions.push(mission.id);stats.xp+=mission.reward;completed.push(mission);
  }
  return completed;
}
function sector(i){const j=((i%5)+5)%5;return {id:'sector-'+i,type:['Abrigo 07','Hospital Santa Bruma','Laboratório N-98','Lago da Vigília','Gruta do Eco'][j],kind:j,x:-24,z:-(140+i*480),item:['food','kit','scrap','water','cloth'][j],doc:['07 / O rádio não desliga sozinho.','12 / Os relógios pararam às 02:47.','19 / A frequência N-98 altera a percepção.','23 / A água reflete um céu que não existe.','31 / O eco responde antes da voz.'][j]};}
// These transmissions reference the mission IDs, not the repeating site names.
const clues = {
  'sector-0': 'Quem está ouvindo? Deixei a fita no Abrigo 07. Siga a passarela até a luz verde.',
  'sector-1': 'O último plantão de Santa Bruma acabou às 02h47. A chamada da enfermaria continua tocando.',
  'sector-2': 'Aqui é a técnica do N-98. A gravação de amanhã já chegou. Procure o arquivo na entrada do laboratório.',
  'sector-3': 'O farol refletiu no Lago da Vigília. Não havia carro na margem. Deixei o registro no píer.',
  'sector-4': 'Na Gruta do Eco, contei três passos depois que parei. A última fita ficou na boca da gruta.'
};
const markerOffset = 2, investigationRadius = 3.4;
const signals = missions.flatMap(mission => mission.docs.map(id => {
  const site = sector(Number(id.slice(7)));
  return Object.freeze({signalId:id, name:site.type, x:site.x + markerOffset, z:site.z, clue:clues[id]});
}));
function nextSignal(docs) {
  return signals.find(signal => !docs.has(signal.signalId)) || null;
}
function signalHint(signal, position, onFoot) {
  const dx = signal.x - position.x, dz = signal.z - position.z;
  if (!onFoot) {
    if (Math.abs(dz) <= 10) return 'Estacione e siga a pé';
    return Math.round(Math.abs(dz)) + ' m para ' + (dz < 0 ? 'norte' : 'sul');
  }
  const distance = Math.hypot(dx, dz);
  if (distance <= investigationRadius) return 'Investigar [J]';
  const direction = Math.abs(dz) > Math.abs(dx) ? (dz < 0 ? 'norte' : 'sul') : (dx < 0 ? 'oeste' : 'leste');
  return Math.round(distance) + ' m · ' + direction;
}
return {nextSignal,signalHint,markerOffset,investigationRadius,clamp,items,recipes,fresh,normalize,size,capacity,add,craft,use,tick,sector,missions,completeMissions};});
