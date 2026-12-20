/* Runs inside the original game's closure, after original initialization. */
const awakening = (()=>{
  'use strict';
  const R=window.MP98Rules, el=id=>document.getElementById(id), storage='mp98.awakening.v2';
  const read=(key,def)=>{try{return JSON.parse(localStorage.getItem(key))??def;}catch{return def;}};
  const write=(key,value)=>{try{localStorage.setItem(key,JSON.stringify(value));}catch{}};
  let profile='guest', stats=R.normalize(read(storage+'.guest',null)), settings=read(storage+'.settings',{});if(!settings||typeof settings!=='object')settings={};
  const presets={low:{w:426,h:240,far:155,fps:30},medium:{w:640,h:360,far:185,fps:45},high:{w:854,h:480,far:220,fps:60},ultra:{w:1280,h:720,far:260,fps:60}};
  let quality=Object.hasOwn(presets,settings.quality)?settings.quality:'medium', adaptive=settings.adaptive!==false, weather='rain', event='', eventTime=0, weatherTimer=0, eventWait=50, saveTimer=0, uiTimer=0, frameTimer=0, frames=0, fps=0, frameNext=0, tune=98, interference=0, nearby=null, safe=false, index=-1, lastThreat=0, threatType=0, threatCooldown=30, worldTime=0, oldWeather='rain';
  for(const [id,key,min,max,fallback] of [['reborn-opacity','opacity',45,100,78],['reborn-scale','scale',82,115,100]]){
    const input=el(id);
    const apply=value=>{
      input.value=String(R.clamp(Number.isFinite(value)?value:fallback,min,max));
      document.body.style.setProperty('--reborn-touch-'+key,String(Number(input.value)/100));
    };
    apply(settings[key]);
    input.oninput=()=>apply(Number(input.value));
    input.onchange=()=>{settings[key]=Number(input.value);write(storage+'.settings',settings);};
  }
  const root=el('aw-panel'), bar=el('aw-bar'), effect=el('aw-effect'), map=el('aw-map'), ctx=map.getContext('2d');
  const objects=new THREE.Group();scene.add(objects);const sunlight=new THREE.DirectionalLight(0xffe1b3,0);sunlight.position.set(-15,22,-10);scene.add(sunlight,sunlight.target);sunlight.shadow.mapSize.set(1024,1024);Object.assign(sunlight.shadow.camera,{left:-35,right:35,top:35,bottom:-35,near:1,far:100});sunlight.shadow.bias=-.0004;sunlight.shadow.normalBias=.035;sunlight.shadow.camera.updateProjectionMatrix();for(const seg of roadSegments){for(const child of seg.group.children.slice(0,2))child.receiveShadow=true;}
  const dusk=new THREE.Color(0x263f56), daylight=new THREE.Color(0x8c9da8), night=new THREE.Color(0x070b12), warm=new THREE.Color(0xffaa77);
  // A static reflection probe gives wet surfaces and bodywork a broad horizon highlight.
  const probeCanvas=document.createElement('canvas');probeCanvas.width=128;probeCanvas.height=64;
  const probeCtx=probeCanvas.getContext('2d'),probeGradient=probeCtx.createLinearGradient(0,0,0,64);
  for(const [position,color] of [[0,'#152137'],[.38,'#415c70'],[.49,'#93b6be'],[.54,'#29434e'],[1,'#10191a']]){
    probeGradient.addColorStop(position,color);
  }
  probeCtx.fillStyle=probeGradient;probeCtx.fillRect(0,0,128,64);
  const probeTexture=new THREE.CanvasTexture(probeCanvas);
  probeTexture.encoding=THREE.sRGBEncoding;
  probeTexture.mapping=THREE.EquirectangularReflectionMapping;
  const pmrem=new THREE.PMREMGenerator(renderer);
  const reflectionTarget=pmrem.fromEquirectangular(probeTexture);
  scene.environment=reflectionTarget.texture;
  probeTexture.dispose();pmrem.dispose();

  const graphics=MP98Infinite.graphics(THREE,renderer,scene,roadSegments);
  const graphical={shadows:true,puddles:true,wind:true,bloom:false,ao:false};
  for(const key of Object.keys(graphical)){
    const input=el('world-'+key);
    if(typeof settings[key]==='boolean')graphical[key]=settings[key];
    input.checked=graphical[key];
    if(key==='ao'&&!graphics.supportedAO){input.disabled=true;input.title='Requer WebGL 2';}
    input.onchange=()=>{graphical[key]=settings[key]=input.checked;setQuality(quality,false);write(storage+'.settings',settings);};
  }
  const skyUniforms={horizon:{value:new THREE.Color()},zenith:{value:new THREE.Color()},clock:{value:0},nightfall:{value:1},cloudiness:{value:.6}};
  const sky=new THREE.Mesh(new THREE.SphereGeometry(75,20,12),new THREE.ShaderMaterial({
    uniforms:skyUniforms,side:THREE.BackSide,depthWrite:false,
    vertexShader:`varying vec3 direction;void main(){direction=normalize(position);vec4 p=projectionMatrix*modelViewMatrix*vec4(position,1.);gl_Position=p.xyww;}`,
    fragmentShader:`varying vec3 direction;uniform vec3 horizon,zenith;uniform float clock, nightfall, cloudiness;
    void main(){vec3 d=normalize(direction);float h=smoothstep(-.04,.76,d.y);
      float cloud=sin(d.x*15.+clock*.027+sin(d.z*9.))*sin(d.z*17.-clock*.019);
      vec3 moon=normalize(vec3(.26,.40,-.70));
      float halo=max(0.,dot(d,moon));
      vec2 grid=floor((d.xz/(max(.2,d.y)+.28))*88.);
      float seed=fract(sin(dot(grid,vec2(12.9898,78.233)))*43758.54);
      vec2 cell=fract((d.xz/(max(.2,d.y)+.28))*88.)-.5;
      float stars=step(.988,seed)*(1.-smoothstep(.03,.19,length(cell)))*smoothstep(.08,.3,d.y);
      float veil=cloudiness*smoothstep(-.1,.7,cloud)*h*(1.-h);
      vec3 color=mix(horizon,zenith,h)+veil*.19;
      color+=nightfall*(1.-cloudiness*.65)*(stars*.45+pow(halo,90.)*.09+smoothstep(.998,.999,halo)*.64);
      gl_FragColor=vec4(color,1.);}`
  }));
  sky.renderOrder=-2;sky.frustumCulled=false;scene.add(sky);
  const skyNight=new THREE.Color(0x0b152b), skyDay=new THREE.Color(0x476e96);
  let wetness=.9;
  const geos={box:new THREE.BoxGeometry(1,1,1),cone:new THREE.ConeGeometry(1,1,7),sphere:new THREE.SphereGeometry(1,10,8),cylinder:new THREE.CylinderGeometry(1,1,1,8)};
  const mat=(color,extra={})=>new THREE.MeshStandardMaterial({color,roughness:.92,...extra});
  const mats={wall:mat(0x46524d),roof:mat(0x252c30),floor:mat(0x454640),window:mat(0x365a6b,{emissive:0x183746,emissiveIntensity:.6}),stone:mat(0x303c40),pine:mat(0x153628),bark:mat(0x403c2e),water:mat(0x244f62,{metalness:.25,roughness:.25}),marker:mat(0xb6e9bf,{emissive:0x59aa7b,emissiveIntensity:.8}),rust:mat(0x76533a),skin:mat(0x283536),eye:mat(0xb0ded7,{emissive:0x75efdf,emissiveIntensity:1.2})};
  graphics.wind(mats.pine);
  const mesh=(g,geo,m,x,y,z,sx,sy,sz)=>{const a=new THREE.Mesh(geos[geo],m);a.position.set(x,y,z);a.scale.set(sx,sy,sz);a.castShadow=true;a.receiveShadow=true;g.add(a);return a;};
  const box=(g,m,x,y,z,a,b,c)=>mesh(g,'box',m,x,y,z,a,b,c);
  const sites=new Map();
  let docs=new Set(stats.docs),visited=new Set(stats.visited),collected=new Set(stats.collected);
  const missionList=document.createElement('div');missionList.setAttribute('aria-label','Missões de campo');
  el('aw-mission').after(missionList);
  function refreshMissions(announce=false){
    for(const mission of R.completeMissions(stats)){
      if(announce)notify('MISSÃO CONCLUÍDA · '+mission.title+' · +'+mission.reward+' XP');
    }
    missionList.replaceChildren(...R.missions.map(mission=>{
      const row=document.createElement('p');
      const count=mission.docs.filter(id=>docs.has(id)).length;
      row.textContent=mission.title+' · '+count+'/'+mission.docs.length+' — '+mission.description;
      return row;
    }));
  }
  function site(i){const spec=R.sector(i),g=new THREE.Group();g.position.set(spec.x,0,spec.z);objects.add(g);const walls=[];
    const wall=(x,z,w,d)=>{box(g,mats.wall,x,1.6,z,w,3.2,d);walls.push({x,z,w,d});};
    // A playable open doorway faces the road (+X); the roof and walls have physical boundaries.
    if(spec.kind<=2){box(g,mats.floor,0,.035,0,10,.07,12);wall(-5,0,.35,12);wall(0,-6,10,.35);wall(0,6,10,.35);wall(5,-3.8,.35,4.4);wall(5,3.8,.35,4.4);box(g,mats.roof,0,3.35,0,10.5,.35,12.5);box(g,mats.window,4.8,2.6,0,.2,.45,2.8);box(g,mats.rust,-2.5,.45,-3,2.4,.9,1.2);box(g,mats.rust,-2,.35,3,2,.7,1.4);if(spec.kind===1){box(g,mats.floor,-2,.7,0,3,.3,1.4);box(g,mats.window,-4,1.5,-3,.2,1.1,2);}if(spec.kind===2)for(let k=-1;k<=1;k++)box(g,mats.window,-3,1.2,k*2,.5,1.4,1.1);}
    else if(spec.kind===3){mesh(g,'cylinder',mats.water,-4,.035,0,11,.08,9);for(let j=0;j<7;j++){const a=j*6.28/7;mesh(g,'sphere',mats.stone,Math.cos(a)*11,0.55,Math.sin(a)*9,1.9,1,1.2);}box(g,mats.rust,3,.13,0,5,.25,2.4);}
    else{for(let j=0;j<7;j++){const a=Math.PI/2+j*Math.PI/6;mesh(g,'sphere',mats.stone,Math.cos(a)*5,1.7,Math.sin(a)*5,2.2,3.2,2.2);}mesh(g,'sphere',mats.stone,-2,4.2,0,5,1.6,5);}
    // Walkable annexes run alongside the documented locations without moving old saves.
    if(spec.kind<=2){
      box(g,mats.floor,9,.035,8.1,7,.07,5.4);
      for(const x of [6.1,12])box(g,mats.rust,x,1.25,8.1,.16,2.5,.16);
      box(g,mats.roof,9,2.54,8.1,6.3,.21,4.7);
      box(g,mats.window,9,1.25,10.16,2.35,1.03,.14);
      walls.push({x:9,z:10.16,w:2.35,d:.14});
      for(let k=0;k<4;k++)box(g,mats.rust,7.1+k*1.15,.22,8.9,.65,.44,.65);
    }else{
      box(g,mats.floor,7,.11,5,4.5,.22,3.2);
      for(const x of [5.1,8.9])box(g,mats.bark,x,.67,6.48,.12,1.2,.12);
      box(g,mats.rust,7,1.1,6.48,3.9,.12,.12);
    }
    const marker=box(g,mats.marker,R.markerOffset,.45,0,.65,.65,.65);box(g,mats.rust,9,0.06,0,10,.12,1.8);
    // Label generated locally: no external image assets.
    const c=document.createElement('canvas');c.width=512;c.height=96;const t=c.getContext('2d');t.fillStyle='#0b211d';t.fillRect(0,0,512,96);t.strokeStyle='#82b4a0';t.lineWidth=5;t.strokeRect(4,4,504,88);t.fillStyle='#e1efdd';t.font='bold 30px monospace';t.textAlign='center';t.fillText(spec.type.toUpperCase(),256,56);const tex=new THREE.CanvasTexture(c),signMat=new THREE.MeshBasicMaterial({map:tex,side:THREE.DoubleSide});const sign=new THREE.Mesh(new THREE.PlaneGeometry(5.1,.96),signMat);sign.rotation.y=Math.PI/2;sign.position.set(12,2,0);g.add(sign);box(g,mats.bark,12,.8,0,.16,1.6,.16);
    const node={spec,g,marker,walls,tex,signMat,sign};sites.set(i,node);return node;
  }
  function unload(i,s){objects.remove(s.g);s.sign.geometry.dispose();s.signMat.dispose();s.tex.dispose();sites.delete(i);}
  // Bounded forest geometry: two instanced batches, moved only when segment changes.
  const forests=new THREE.Group();scene.add(forests);const foliage=new THREE.InstancedMesh(geos.cone,mats.pine,192), trunks=new THREE.InstancedMesh(geos.cylinder,mats.bark,96);forests.add(foliage,trunks);foliage.castShadow=trunks.castShadow=true;foliage.frustumCulled=trunks.frustumCulled=false;const dummy=new THREE.Object3D();
  function forestBlock(block){for(let i=0;i<96;i++){const lane=i%2?1:-1, x=lane*(37+((i*37)%19)),z=-(block*96+Math.floor(i/2)*4-70),h=5+(i*13%8);dummy.position.set(x,h*.55,z);dummy.scale.set(2.1,h,2.1);dummy.rotation.set(0,i,0);dummy.updateMatrix();foliage.setMatrixAt(i,dummy.matrix);dummy.position.y=h*.77;dummy.scale.set(1.50,h*.75,1.50);dummy.updateMatrix();foliage.setMatrixAt(i+96,dummy.matrix);dummy.position.y=h*.17;dummy.scale.set(.25,h*.34,.25);dummy.updateMatrix();trunks.setMatrixAt(i,dummy.matrix);}foliage.instanceMatrix.needsUpdate=trunks.instanceMatrix.needsUpdate=true;}
  const hills=new THREE.InstancedMesh(geos.cone,mats.stone,12);forests.add(hills);hills.frustumCulled=false;function hillBlock(block){for(let i=0;i<12;i++){const side=i%2?1:-1;dummy.position.set(side*(70+i%3*14),10+(i%4)*3,-(block*96+Math.floor(i/2)*46-75));dummy.scale.set(25+(i%3)*8,38+(i%4)*8,34);dummy.rotation.set(0,i,0);dummy.updateMatrix();hills.setMatrixAt(i,dummy.matrix);}hills.instanceMatrix.needsUpdate=true;}
  let forestIndex=Infinity;
  const threat=new THREE.Group();objects.add(threat);const torso=mesh(threat,'sphere',mats.skin,0,1.1,0,.34,.85,.28),head=mesh(threat,'sphere',mats.skin,0,2,0,.24,.26,.23),eyeA=box(threat,mats.eye,-.08,2,.20,.045,.04,.025),eyeB=box(threat,mats.eye,.08,2,.20,.045,.04,.025);const arms=[box(threat,mats.skin,-.43,1.1,0,.16,1.05,.16),box(threat,mats.skin,.43,1.1,0,.16,1.05,.16)];threat.visible=false;
  const types=['VIGIA','ERRANTE','ECO'];
  const pos=()=>({x:state.onFoot?state.playerPos.x:state.carX,z:state.onFoot?state.playerPos.z:-state.distanceZ});
  function blocked(){return !state.started||state.paused||!root.hidden||state.registerOpen||state.npcModalOpen||state.fridgeOpen||!chatDialog.hidden||!devDialog.hidden||!leagueDialog.hidden||!!ghost.spectate||performance.now()<ghost.freezeUntil||isPortraitBlocked();}
  function save(){write(storage+'.'+profile,stats);}
  function notify(t){showSubtitle(t,3500);el('aw-notice').textContent=t;}
  function open(){if(blocked())return;clearDrive();state.speed=0;root.hidden=false;renderPanel();el('aw-close').focus();if(document.pointerLockElement)document.exitPointerLock?.();}
  function close(){if(root.contains(document.activeElement))document.activeElement.blur();root.hidden=true;clearDrive();save();}
  function collect(){if(blocked()||!state.onFoot||!nearby||Math.hypot(pos().x-nearby.spec.x-R.markerOffset,pos().z-nearby.spec.z)>R.investigationRadius)return;const s=nearby.spec;if(!docs.has(s.id)){stats.docs.push(s.id);docs.add(s.id);stats.xp+=30;notify('ARQUIVO RECUPERADO • '+s.doc);}if(!collected.has(s.id)&&R.add(stats,s.item)){stats.collected.push(s.id);collected.add(s.id);stats.xp+=10;notify('RECURSO COLETADO • '+R.items[s.item]);}else if(!collected.has(s.id))notify('Mochila cheia.');refreshMissions(true);save();}
  let qualityCooldown=0,lowSamples=0,goodSamples=0;
  const preferredQuality=()=>Object.hasOwn(presets,settings.quality)?settings.quality:'medium';
  function setQuality(q,remember=true){if(!Object.hasOwn(presets,q))return;quality=q;const p=presets[q];renderer.setSize(p.w,p.h,false);renderer.shadowMap.enabled=graphical.shadows&&(q==='high'||q==='ultra');renderer.shadowMap.type=THREE.PCFSoftShadowMap;sunlight.castShadow=renderer.shadowMap.enabled;frameNext=0;camera.far=p.far;camera.updateProjectionMatrix();if(remember){settings.quality=q;write(storage+'.settings',settings);lowSamples=goodSamples=0;}rainGeo.setDrawRange(0,q==='low'?560:q==='medium'?880:RAIN_COUNT*2);el('aw-quality').value=q;}
  function renderPanel(){renderRadio();refreshMissions();el('aw-status').textContent=`Nível ${1+Math.floor(stats.xp/100)} · ${stats.xp} XP · mochila ${R.size(stats)}/${R.capacity(stats)} · save local (${profile==='guest'?'convidado':'conta'})`;const list=el('aw-items');list.replaceChildren();for(const [k,label] of Object.entries(R.items)){const row=document.createElement('div');row.className='aw-item';const a=document.createElement('span');a.textContent=label+' × '+stats.items[k];row.append(a);if(['water','food','kit','filter','battery'].includes(k)){const b=document.createElement('button');b.textContent='Usar';b.disabled=!stats.items[k];b.onclick=()=>{if(R.use(stats,k)){save();renderPanel();}};row.append(b);}list.append(row);}const craft=el('aw-craft');craft.replaceChildren();for(const [k,recipe] of Object.entries(R.recipes)){const b=document.createElement('button');b.textContent=R.items[k]+' • '+Object.entries(recipe).map(([i,n])=>n+' '+R.items[i]).join(' + ');b.disabled=Object.entries(recipe).some(([i,n])=>stats.items[i]<n)||(k==='bag'&&!!stats.items.bag);b.onclick=()=>{if(R.craft(stats,k)){save();renderPanel();}};craft.append(b);}el('aw-docs').replaceChildren(...stats.docs.map(id=>{const p=document.createElement('p');const n=Number(id.slice(7));p.textContent=Number.isInteger(n)?R.sector(n).doc:id;return p;}));el('aw-mission').textContent=stats.ending?'Final: '+(stats.ending==='signal'?'Transmissão':'Silêncio'):stats.docs.length>=3?'Três arquivos encontrados. Sintonize 98.0 e escolha o destino do sinal.':`Investigue os locais fora da estrada: ${Math.min(3,stats.docs.length)}/3 arquivos.`;el('aw-ending').hidden=stats.docs.length<3||tune!==98||!!stats.ending;el('aw-quality').value=quality;el('aw-adaptive').checked=adaptive;}
  function radioTone(freq,volume=.035,worldX=null){if(!audio.ready||audio.muted||!audio.ctx||audio.ctx.state!=='running')return;try{const ac=audio.ctx,osc=ac.createOscillator(),gain=ac.createGain(),now=ac.currentTime;osc.type='sine';osc.frequency.setValueAtTime(freq,now);osc.frequency.exponentialRampToValueAtTime(freq*.62,now+.45);gain.gain.setValueAtTime(.0001,now);gain.gain.exponentialRampToValueAtTime(volume,now+.06);gain.gain.exponentialRampToValueAtTime(.0001,now+.6);osc.connect(gain);if(worldX!==null&&ac.createStereoPanner){const pan=ac.createStereoPanner();pan.pan.value=R.clamp((worldX-pos().x)/12,-1,1);gain.connect(pan);pan.connect(audio.masterGain);osc.onended=()=>{osc.disconnect();gain.disconnect();pan.disconnect();};}else{gain.connect(audio.masterGain);osc.onended=()=>{osc.disconnect();gain.disconnect();};}osc.start();osc.stop(now+.62);}catch(_){}}
  const nextSignal = () => R.nextSignal(docs);
  function renderRadio(){
    const signal = tune === 98 ? nextSignal() : null;
    el('aw-frequency').textContent = tune.toFixed(1) + ' MHz';
    el('aw-transcript').textContent = tune === 98 ? (signal?.clue ?? 'Fim da transmissão. Os cinco arquivos estão na mochila.')
      : tune === 87 ? '87.0: O abrigo permanece aberto.'
      : tune === 105 ? '105.0: Boletim da rodovia.' : '... estática ...';
    const track = el('aw-track');
    track.hidden = !signal;
    if(signal) track.textContent = 'Rastrear no GPS · ' + signal.name;
  }
  function radioTune(n){
    tune = n;
    radioTone(n===98 ? 196 : 120+n*2);
    renderPanel();
  }
  el('aw-track').onclick = () => {
    const signal = nextSignal();
    if(tune !== 98 || !signal || root.hidden) return;
    close();
    selectDestination(signal);
  };
  el('aw-open').onclick=open;el('aw-close').onclick=close;el('aw-collect').onclick=()=>{collect();el('aw-collect').blur();};el('aw-quality').onchange=e=>setQuality(e.target.value);el('aw-adaptive').onchange=e=>{adaptive=e.target.checked;settings.adaptive=adaptive;if(!adaptive)setQuality(preferredQuality(),false);write(storage+'.settings',settings);};el('aw-tune').oninput=e=>radioTune(Number(e.target.value));for(const b of root.querySelectorAll('[data-ending]'))b.onclick=()=>{if(stats.docs.length>=3&&tune===98&&!stats.ending){stats.ending=b.dataset.ending;stats.xp+=100;save();renderPanel();notify('FIM DO CAPÍTULO • '+stats.ending);}};
  window.addEventListener('keydown',e=>{if(!root.hidden){if(e.code==='Escape')close();e.stopImmediatePropagation();if(!['INPUT','SELECT','BUTTON'].includes(e.target.tagName))e.preventDefault();return;}if(e.repeat||blocked()||['INPUT','TEXTAREA','SELECT'].includes(e.target.tagName))return;if(e.code==='KeyI'||e.code==='KeyJ'){e.preventDefault();e.stopImmediatePropagation();e.code==='KeyI'?open():collect();}},true);
  el('btn-restart').addEventListener('click',()=>{threat.visible=false;interference=0;event='';eventTime=0;});
  function collision(x,z){for(const s of sites.values()){for(const w of s.walls){if(Math.abs(x-s.spec.x-w.x)<w.w/2+.24&&Math.abs(z-s.spec.z-w.z)<w.d/2+.24)return true;}}return Math.abs(x)>61;}
  function movementFactor(){return (stats.energy<15?.78:1)*(interference>0?.83:1)*(stats.temp<36?.92:1);}
  function mini(p){ctx.clearRect(0,0,map.width,map.height);ctx.fillStyle='#0b1719';ctx.fillRect(0,0,map.width,map.height);const scale=.62,px=map.width/2-p.x*scale,py=map.height/2;ctx.fillStyle='#263b3b';ctx.fillRect(px-6,0,12,map.height);ctx.strokeStyle='#647b74';ctx.setLineDash([4,5]);ctx.beginPath();ctx.moveTo(px,0);ctx.lineTo(px,map.height);ctx.stroke();ctx.setLineDash([]);for(const s of sites.values()){const x=map.width/2+(s.spec.x-p.x)*scale,y=py+(s.spec.z-p.z)*scale;if(y<0||y>map.height)continue;ctx.fillStyle='#b6ddba';ctx.fillRect(x-3,y-3,6,6);ctx.font='9px monospace';ctx.fillText(String(s.spec.kind+1),x+5,y+3);}ctx.fillStyle='#f0d18b';ctx.beginPath();ctx.arc(map.width/2,py,3,0,Math.PI*2);ctx.fill();}
  function spawn(p){threatType=event==='ECO'?2:Math.floor(Math.random()*2);const yaw=state.onFoot?state.walkYaw:state.carYaw;threat.position.set(R.clamp(p.x-Math.sin(yaw)*17+5,-58,58),0,p.z-Math.cos(yaw)*17);threat.scale.set(threatType===1?1.3:.9,threatType===1?.55:1.18,1);threat.visible=true;threatCooldown=22;lastThreat=0;radioTone([95,147,220][threatType],.045,threat.position.x);notify('O rádio perdeu o sinal...');}
  function frame(dt,elapsed){const p=pos(),nextProfile=league.account?.username?'account.'+league.account.username.toLowerCase():'guest';if(nextProfile!==profile){save();profile=nextProfile;stats=R.normalize(read(storage+'.'+profile,null));docs=new Set(stats.docs);visited=new Set(stats.visited);collected=new Set(stats.collected);refreshMissions();renderRadio();}const ref=-p.z;let i=Math.max(0,Math.round((ref-140)/480));if(i!==index){index=i;for(let k=Math.max(0,i-1);k<=i+1;k++)if(!sites.has(k))site(k);for(const [k,s] of sites)if(Math.abs(k-i)>1)unload(k,s);}const fb=Math.floor(ref/96);if(fb!==forestIndex){forestIndex=fb;forestBlock(fb);hillBlock(fb);}nearby=null;let distance=Infinity;safe=false;for(const s of sites.values()){const d=Math.hypot(p.x-s.spec.x,p.z-s.spec.z);if(d<distance){distance=d;nearby=s;}s.marker.visible=!collected.has(s.spec.id)||!docs.has(s.spec.id);s.marker.rotation.y=elapsed*.65;if(state.onFoot&&d<5.2&&s.spec.kind<=2)safe=true;if(state.started&&state.onFoot&&d<7&&!visited.has(s.spec.id)){stats.visited.push(s.spec.id);visited.add(s.spec.id);stats.xp+=20;notify('LOCAL DESCOBERTO • '+s.spec.type);}}
    const running=!blocked();bar.hidden=!state.started||state.paused;el('aw-collect').hidden=!(running&&state.onFoot&&nearby&&Math.hypot(p.x-nearby.spec.x-R.markerOffset,p.z-nearby.spec.z)<=R.investigationRadius&&(!docs.has(nearby.spec.id)||!collected.has(nearby.spec.id)));
    if(running){worldTime+=dt;R.tick(stats,dt,{moving:state.onFoot&&Object.values(keys).some(Boolean),safe,wet:state.onFoot&&(['rain','storm'].includes(weather)||event==='FRIO')});weatherTimer+=dt;eventWait-=dt;interference=Math.max(0,interference-dt);if(weatherTimer>100){weatherTimer=0;weather=['rain','clear','fog','storm'][(Math.floor(worldTime/100))%4];}if(state.mpConnected)weather=ghost.weather;if(eventWait<=0){event=['ECO','NEBLINA','SINAL','FRIO'][Math.floor(Math.random()*4)];eventTime=28;eventWait=95+Math.random()*45;notify('ANOMALIA • '+event);audio.playSpookyStinger();}if(eventTime>0){eventTime-=dt;if(eventTime<=0)event='';}
      threatCooldown-=dt;if(state.onFoot&&!safe&&!threat.visible&&threatCooldown<=0)spawn(p);if(threat.visible){lastThreat+=dt;const dx=p.x-threat.position.x,dz=p.z-threat.position.z,d=Math.hypot(dx,dz);const yaw=state.walkYaw,facing=(-Math.sin(yaw)*-dx-Math.cos(yaw)*-dz)/Math.max(.01,d);const moving=Object.values(keys).some(Boolean);const speed=(stats.temp<36?.90:1)*(threatType===0?(facing>.72&&state.flashlightOn?0:1.65):threatType===1?(moving?2.5:.65):(event==='ECO'?2.9:1.25));if(d>.9&&state.onFoot&&!safe){const step=speed*dt,tx=threat.position.x,tz=threat.position.z;
        const vx=dx/d*step,vz=dz/d*step;
        const direction=threatType===1?-1:1;
        for(const [nx,nz] of [[tx+vx,tz+vz],[tx-vz*direction,tz+vx*direction],[tx+vz*direction,tz-vx*direction]]){
          if(!collision(nx,nz)){threat.position.x=nx;threat.position.z=nz;break;}
        }threat.rotation.y=Math.atan2(dx,dz);arms[0].rotation.x=Math.sin(elapsed*5)*.28;arms[1].rotation.x=-arms[0].rotation.x;}if(d<1.6&&state.onFoot&&!safe&&interference<=0){stats.health=R.clamp(stats.health-9);interference=6;notify(types[threatType]+' • interferência temporária');}if(!state.onFoot||safe||lastThreat>45||d>70){threat.visible=false;threatCooldown=35;}}
      if(stats.health<=0){stats.health=75;stats.hunger=Math.max(40,stats.hunger);stats.thirst=Math.max(40,stats.thirst);stats.energy=70;stats.rescues++;threat.visible=false;interference=0;ghostTeleport(state.carX,-state.distanceZ,state.carYaw);notify('RESGATE • você retornou ao veículo.');save();}saveTimer+=dt;if(saveTimer>12){saveTimer=0;save();}}
    // Original climate and lighting are augmented after original simulation, preserving ADM room overrides.
    const hour=(state.clockSeconds/3600)%24, sun=R.clamp(Math.sin((hour-6)*Math.PI/12),0,1), twilight=Math.max(0,1-Math.abs(hour-6)/2,1-Math.abs(hour-18)/2)*.4;
    if(state.lightning<.05||weather==='clear'||weather==='fog'){scene.background.copy(night).lerp(dusk,twilight).lerp(daylight,sun*.9);scene.fog.color.copy(scene.background);ambientLight.intensity=.95+sun*.6;hemiLight.intensity=.55+sun*.8;sunlight.intensity=sun*.85;sunlight.color.copy(warm).lerp(daylight,sun);}
    sky.position.set(p.x,1.7,p.z);
    skyUniforms.horizon.value.copy(scene.background);
    skyUniforms.zenith.value.copy(skyNight).lerp(skyDay,sun);
    skyUniforms.clock.value=elapsed;
    skyUniforms.nightfall.value=1-sun;
    skyUniforms.cloudiness.value=weather==='clear'?.16:weather==='storm'?.94:.64;
    wetness+=((weather==='rain'||weather==='storm'?1:0)-wetness)*dt*.18;
    roadMat.roughness=.79-wetness*.57;
    roadMat.metalness=.07+wetness*.18;
    roadMat.envMapIntensity=.18+wetness*.60;
    graphics.update(graphical.wind?elapsed:0,wetness,scene.fog.color,p.z,graphical.puddles);
    sunlight.position.set(p.x-25,42,p.z-22);sunlight.target.position.set(p.x,0,p.z);
    const fog=weather==='fog'||event==='NEBLINA'?.041:weather==='storm'?.027:weather==='clear'?.009:.019;scene.fog.density=state.activeMonsterBuff?.id==='ultra_white'?Math.min(fog,.008):fog;rainSystem.visible=weather==='rain'||weather==='storm';if(!rainSystem.visible){state.thunderTimer=-1;state.lightning=0;}
    effect.style.opacity=String(interference>0?.18+interference*.035:event==='ECO'?.12:0);if(state.started&&state.onFoot&&interference>0)camera.rotation.z=Math.sin(elapsed*2)*.026*interference;else if(state.onFoot)camera.rotation.z=0;
    uiTimer+=dt;if(uiTimer>.22){uiTimer=0;const labels={health:'VIDA',hunger:'FOME',thirst:'SEDE',energy:'ENERGIA'};for(const k in labels){const val=Math.round(stats[k]);el('aw-'+k).textContent=labels[k]+' '+val;el('aw-'+k).style.setProperty('--value',val+'%');}el('aw-world').textContent=`${weather==='rain'?'CHUVA':weather==='storm'?'TEMPESTADE':weather==='fog'?'NEBLINA':'CÉU LIMPO'} · ${stats.temp.toFixed(1)} °C · ${fps||'–'} FPS`;el('aw-target').textContent=nearby?nearby.spec.type+' • '+Math.round(distance)+' m'+(safe?' • ABRIGO':''):'';mini(p);}
  }
  function shouldRender(now){const cap=presets[quality].fps;if(now+1<frameNext)return false;frameNext=frameNext&&now-frameNext<1000/cap*3?frameNext+1000/cap:now+1000/cap;frames++;if(!frameTimer)frameTimer=now;if(now-frameTimer>2500){fps=Math.round(frames*1000/(now-frameTimer));frameTimer=now;frames=0;if(adaptive&&state.started&&!state.paused&&now>=qualityCooldown){
      lowSamples=fps<cap*.79?lowSamples+1:0;goodSamples=fps>=cap*.96?goodSamples+1:0;
      const order=Object.keys(presets),level=order.indexOf(quality);
      const next=lowSamples>=2&&level>0?level-1:goodSamples>=8&&level<order.indexOf(preferredQuality())?level+1:level;
      if(next!==level){lowSamples=goodSamples=0;qualityCooldown=now+6500;setQuality(order[next],false);}
    }}return true;}
  window.addEventListener('pagehide',save);setQuality(quality);renderPanel();return {nextSignal,frame,shouldRender,collision,movementFactor,graphics,draw:view=>graphics.render(view,graphical.bloom,graphical.ao),isOpen:()=>!root.hidden,weather:()=>weather,grip:()=>1-wetness*.16};
})();
