/* Infinite World runtime shared by the web and Android builds. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.MP98Infinite = api;
})(globalThis, function () {
  'use strict';

  // Keep rain audio and windshield updates tied to the same local or room weather.
  function rainEffects() {
    let lastTarget, lastWet, lastLight;
    return {
      updateSound(gain, now, weather, outside, sheltered) {
        const volume = sheltered ? .06 : outside ? .32 : .22;
        const target = weather === 'storm' ? volume * 1.25 : weather === 'rain' ? volume : 0;
        if (target === lastTarget) return;
        gain.setTargetAtTime(target, now, .12);
        lastTarget = target;
      },
      shouldDrawGlass(wet, state) {
        // Only remember what was actually painted. Weather can change while walking.
        if (state.onFoot) return false;
        const changed = wet !== lastWet || state.domeLightOn !== lastLight;
        lastWet = wet;
        lastLight = state.domeLightOn;
        return changed || (wet && state.started);
      }
    };
  }

  function streetLighting(THREE, segments, lights, bulb, halo, pool) {
    const poles = segments.filter(segment => segment.streetlight);
    const nearest = new Array(lights.length);
    const lit = bulb.color.clone();
    const unlit = new THREE.Color(0x68727c);
    const haloOpacity = halo.opacity, poolOpacity = pool.opacity;
    let previousLevel;

    return function update(clockSeconds, refZ, elapsed) {
      // The sky's daylight cycle runs from 06:00 to 18:00, including room time.
      const hour = (clockSeconds / 3600) % 24;
      const level = THREE.MathUtils.smoothstep(Math.abs(hour - 12), 5, 6);
      if (level !== previousLevel) {
        previousLevel = level;
        bulb.color.copy(unlit).lerp(lit, level);
        halo.opacity = haloOpacity * level;
        pool.opacity = poolOpacity * level;
        halo.visible = pool.visible = level > 0;
        if (!level) {
          for (const light of lights) {
            light.visible = false;
            light.intensity = 0;
          }
        }
      }
      if (!level) return;

      // Keep just the nearest poles in the existing light pool. Segment positions
      // and visibility can change as road sections wrap or pass a town.
      nearest.fill(null);
      for (const segment of poles) {
        if (!segment.streetlight.visible) continue;
        const distance = Math.abs(segment.group.position.z + refZ);
        for (let i = 0; i < nearest.length; i++) {
          if (nearest[i] && distance >= Math.abs(nearest[i].group.position.z + refZ)) continue;
          for (let j = nearest.length - 1; j > i; j--) nearest[j] = nearest[j - 1];
          nearest[i] = segment;
          break;
        }
      }
      for (let i = 0; i < lights.length; i++) {
        const light = lights[i], segment = nearest[i];
        light.visible = !!segment;
        if (!segment) {
          light.intensity = 0;
          continue;
        }
        const z = segment.group.position.z;
        light.position.set(segment.streetlight.userData.bulbWorldX, 5.75, z);
        light.intensity = level * (2.05 + Math.sin(elapsed * 24 + z * .13) * .08);
      }
    };
  }

  function graphics(THREE, renderer, scene, segments) {
    const time = { value: 0 };
    const wet = { value: 0 };
    const sky = { value: new THREE.Color(0x506982) };
    const water = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { time, wet, sky, pool: { value: 0 } },
      vertexShader: `
        varying vec2 surface; varying vec3 world;
        void main(){
          surface=uv; vec4 p=modelMatrix*vec4(position,1.0); world=p.xyz;
          gl_Position=projectionMatrix*viewMatrix*p;
        }`,
      fragmentShader: `
        uniform float time, wet, pool; uniform vec3 sky;
        varying vec2 surface; varying vec3 world;
        void main(){
          vec2 p=surface-.5;
          float wave=sin(world.x*1.7+world.z*.7-time*1.9);
          float ripple=cos(world.z*2.4-world.x*.8+time*1.3);
          float shore=1.-smoothstep(.29,.47,length(p)+.035*wave);
          vec3 eye=normalize(cameraPosition-world);
          float grazing=pow(1.-clamp(eye.y+.08*wave,0.,1.),3.);
          float glint=pow(max(0.,wave*ripple),13.)*.095;
          vec3 color=mix(vec3(.024,.075,.082),sky,.22+grazing*.62)+glint;
          float fade=1.-smoothstep(40.,165.,distance(cameraPosition,world));
          gl_FragColor=vec4(color,shore*fade*mix(.91,wet*.73,pool));
        }`
    });
    const puddle = water.clone();
    Object.assign(puddle.uniforms, { time, wet, sky, pool: { value: 1 } });
    const plane = new THREE.PlaneGeometry(1, 1);
    plane.rotateX(-Math.PI / 2);
    const puddles = segments.map(({ group }, i) => {
      const mesh = new THREE.Mesh(plane, puddle);
      mesh.position.set(i % 2 ? -1.65 : 1.4, .013, (i % 3) - 1);
      mesh.scale.set(1.65 + i % 3 * .25, 1, 2.2 + i % 4);
      group.add(mesh);
      return mesh;
    });

    const postScene = new THREE.Scene();
    const postCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const uniforms = {
      color: { value: null }, depth: { value: null }, pixel: { value: new THREE.Vector2() },
      bloom: { value: 0 }, ao: { value: 0 }, near: { value: 0 }, far: { value: 0 }
    };
    postScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
      uniforms, depthTest: false, depthWrite: false,
      vertexShader: 'varying vec2 coord;void main(){coord=uv;gl_Position=vec4(position.xy,0.,1.);}',
      fragmentShader: `
        varying vec2 coord; uniform sampler2D color,depth; uniform vec2 pixel;
        uniform float bloom,ao,near,far;
        float viewDepth(vec2 uv){
          float z=texture2D(depth,uv).r;
          return near*far/(far-z*(far-near));
        }
        vec3 bright(vec2 uv){return max(texture2D(color,uv).rgb-vec3(.72),0.);}
        float contact(float center,vec2 uv){
          float d=center-viewDepth(uv);
          return smoothstep(.035,.15,d)*(1.-smoothstep(.2,1.3,d));
        }
        void main(){
          vec4 c=texture2D(color,coord); vec3 halo=vec3(0.);
          if(bloom>.5){
            vec2 x=vec2(pixel.x*4.,0.),y=vec2(0.,pixel.y*4.);
            halo=(bright(coord+x)+bright(coord-x)+bright(coord+y)+bright(coord-y))*.36;
          }
          if(ao>.5){
            vec2 x=vec2(pixel.x*3.,0.),y=vec2(0.,pixel.y*3.);
            float d=viewDepth(coord);
            if(d<far*.95)c.rgb*=1.-.11*(contact(d,coord+x)+contact(d,coord-x)+contact(d,coord+y)+contact(d,coord-y));
          }
          gl_FragColor=vec4(c.rgb+halo,c.a);
        }`
    })));
    let target;
    const dimensions = new THREE.Vector2();

    return {
      water, plane, supportedAO: renderer.capabilities.isWebGL2,
      wind(material) {
        material.onBeforeCompile = shader => {
          shader.uniforms.mpTime = time;
          shader.vertexShader = 'uniform float mpTime;\n' + shader.vertexShader.replace(
            '#include <begin_vertex>',
            `#include <begin_vertex>
            #ifdef USE_INSTANCING
              float phase=instanceMatrix[3].x*.44+instanceMatrix[3].z*.19;
              transformed.x+=sin(mpTime*1.8+phase)*max(0.0,position.y+.44)*.16;
            #endif`
          );
        };
      },
      update(seconds, wetness, horizon, cameraZ, allowPuddles) {
        time.value = seconds;
        wet.value = wetness;
        sky.value.copy(horizon);
        for (const mesh of puddles) mesh.visible = allowPuddles && wetness > .14 &&
          Math.abs(mesh.parent.position.z - cameraZ) < 62;
      },
      render(camera, bloom, ao) {
        ao = ao && this.supportedAO;
        if (!bloom && !ao) {
          if (target) { target.dispose(); target = undefined; }
          renderer.render(scene, camera);
          return;
        }
        renderer.getDrawingBufferSize(dimensions);
        if (!target) {
          target = new THREE.WebGLRenderTarget(dimensions.x, dimensions.y);
          if (this.supportedAO) target.depthTexture = new THREE.DepthTexture(dimensions.x, dimensions.y);
        } else target.setSize(dimensions.x, dimensions.y);
        uniforms.depth.value = target.depthTexture || target.texture;
        uniforms.color.value = target.texture;
        uniforms.pixel.value.set(1 / dimensions.x, 1 / dimensions.y);
        uniforms.bloom.value = Number(bloom);
        uniforms.ao.value = Number(ao);
        uniforms.near.value = camera.near;
        uniforms.far.value = camera.far;
        renderer.setRenderTarget(target);
        renderer.render(scene, camera);
        renderer.setRenderTarget(null);
        renderer.render(postScene, postCamera);
      }
    };
  }

  function character(THREE, color) {
    const root = new THREE.Group();
    const jacket = new THREE.MeshStandardMaterial({ color, roughness: .84 });
    const cloth = new THREE.MeshStandardMaterial({ color: 0x27333f });
    const face = new THREE.MeshStandardMaterial({ color: 0xc39573 });
    const boot = new THREE.MeshStandardMaterial({ color: 0x252528 });
    const cube = new THREE.BoxGeometry(1, 1, 1);
    function box(parent, material, x, y, z, w, h, d) {
      const mesh = new THREE.Mesh(cube, material);
      mesh.position.set(x, y, z); mesh.scale.set(w, h, d); mesh.castShadow = true;
      parent.add(mesh);
    }
    box(root, jacket, 0, 1.09, 0, .43, .54, .26);
    box(root, face, 0, 1.48, 0, .23, .25, .23);
    box(root, cloth, 0, 1.60, 0, .25, .08, .27);
    box(root, cloth, 0, 1.1, .18, .33, .38, .14);
    const arms = [], legs = [];
    for (const side of [-1, 1]) {
      const arm = new THREE.Group(); arm.position.set(side * .28, 1.30, 0); root.add(arm);
      box(arm, jacket, 0, -.22, 0, .13, .43, .14);
      box(arm, face, 0, -.47, 0, .10, .12, .10);
      arms.push(arm);
      const leg = new THREE.Group(); leg.position.set(side * .115, .84, 0); root.add(leg);
      box(leg, cloth, 0, -.33, 0, .17, .64, .18);
      box(leg, boot, 0, -.75, -.036, .18, .16, .26);
      legs.push(leg);
    }
    let phase = 0, swing = 0;
    function pose(dt, pace, height, entering) {
      phase += dt * (pace > .72 ? 12 : 8);
      swing += (pace - swing) * (1 - Math.exp(-dt * 10));
      for (let i = 0; i < 2; i++) {
        const side = i === 0 ? 1 : -1;
        const stride = Math.sin(phase) * swing * side;
        arms[i].rotation.x = stride * .62 - height * .5;
        legs[i].rotation.x = -stride * .83 - height * (i ? .18 : .67) - entering * .65;
      }
    }
    return { root, pose, jacket };
  }

  function cameraRig(THREE, original, scene, state, collides) {
    const view = new THREE.PerspectiveCamera();
    const aim = new THREE.Vector3(), ideal = new THREE.Vector3(), offset = new THREE.Vector3();
    const destination = new THREE.Vector3(), axis = new THREE.Vector3(0, 1, 0);
    const actor = character(THREE, 0x697453);
    scene.add(actor.root);
    actor.root.visible = false;
    let foot = 'eye', drive = 'cabin', initialized = '', photo = false;
    let yaw = 0, pitch = .25, distance = 6, jumpHeight = 0, velocity = 0;
    let transition = 0, motion = 0, oldX, oldZ, wideFov = 65;
    const names = { eye:'Primeira pessoa', near:'Terceira pessoa', far:'Terceira pessoa distante',
      cabin:'Cabine', hood:'Capô', chase:'Perseguição', cinema:'Cinematográfica' };
    const mode = () => state.onFoot ? foot : drive;
    function update(dt) {
      if (!state.onFoot) { jumpHeight = velocity = 0; motion = 0; oldX = oldZ = undefined; }
      else {
        jumpHeight = Math.max(0, jumpHeight + velocity * dt);
        velocity = jumpHeight > 0 || velocity > 0 ? velocity - dt * 13 : 0;
        const { x, z } = state.playerPos;
        const moved = oldX === undefined ? 0 : Math.hypot(x - oldX, z - oldZ);
        motion = moved > 2 ? 0 : Math.min(1, moved / Math.max(dt, .001) / 7);
        oldX = x; oldZ = z;
        actor.root.position.set(x, jumpHeight - transition * .25, z);
        actor.root.rotation.y = state.walkYaw;
        actor.pose(dt, motion, jumpHeight, transition);
      }
      actor.root.visible = state.started && state.onFoot && (mode() !== 'eye' || photo);
      transition = Math.max(0, transition - dt * 2.2);
    }
    function active(dt, elapsed) {
      const chosen = mode();
      if (!photo && (!state.started || chosen === 'eye' || chosen === 'cabin')) {
        initialized = '';
        if(state.onFoot&&original.fov!==wideFov){original.fov=wideFov;original.updateProjectionMatrix();}
        return original;
      }
      const heading = state.onFoot ? state.walkYaw : state.carYaw;
      aim.set(state.onFoot ? state.playerPos.x : state.carX,
        state.onFoot ? 1.26 + jumpHeight : .94 + state.flightHeight,
        state.onFoot ? state.playerPos.z : -state.distanceZ);
      const range = chosen === 'far' ? 7.4 : chosen === 'near' ? 3.4 : 5.9;
      const angle = photo ? yaw : chosen === 'cinema' ? 1.15 + Math.sin(elapsed * .47) * .52 : 0;
      offset.set(chosen === 'near' && !photo ? .68 : 0, photo ? Math.sin(pitch) * distance : chosen === 'hood' ? .38 : range * .36,
        photo ? Math.cos(pitch) * distance : chosen === 'hood' ? -1.31 : range);
      ideal.copy(aim).add(offset.applyAxisAngle(axis, heading + angle));
      destination.copy(ideal);
      if (chosen !== 'hood' || photo) {
        const steps = Math.max(1, Math.ceil(offset.length() / .20));
        for (let i = 1; i <= steps; i++) {
          destination.copy(aim).lerp(ideal, i / steps);
          if (collides(destination.x, destination.z, destination.y)) {
            destination.copy(aim).lerp(ideal, (i - 1) / steps);
            destination.y = Math.max(destination.y, aim.y + .13);
            break;
          }
        }
      }
      const key = chosen + photo;
      if (key !== initialized) view.position.copy(destination);
      else view.position.lerp(destination, 1 - Math.exp(-dt * 12));
      if(collides(view.position.x,view.position.z,view.position.y))view.position.copy(destination);
      initialized = key;
      if(chosen === 'hood' && !photo)aim.add(offset.set(0,.1,-16).applyAxisAngle(axis,heading));
      view.lookAt(aim);
      const fov = photo ? wideFov : chosen === 'hood' ? Math.min(100,wideFov + 10) : wideFov;
      if(view.fov!==fov || view.aspect!==original.aspect || view.far!==original.far){
        view.fov=fov; view.aspect=original.aspect; view.far=original.far; view.near=.08;
        view.updateProjectionMatrix();
      }
      return view;
    }
    return {
      actor, update, active, mode, photo:()=>photo, height:()=>jumpHeight, pace:()=>motion,
      cycle() {
        const list = state.onFoot ? ['eye','near','far'] : ['cabin','hood','chase','cinema'];
        const next=list[(list.indexOf(mode())+1)%list.length];
        if(state.onFoot)foot=next;else drive=next;
        return names[next];
      },
      setPhoto(value) { photo=value; yaw=.65; pitch=.3; distance=6; },
      orbit(dx, dy) { yaw-=dx*.008; pitch=Math.max(.05,Math.min(1.24,pitch+dy*.008)); },
      zoom(delta) { distance=Math.max(2.4,Math.min(13,distance+delta)); },
      baseFov:()=>wideFov,
      fov(value) { wideFov=Math.max(45,Math.min(92,value)); },
      stepOut() { transition=1; oldX=oldZ=undefined; },
      jump() { if(state.onFoot && jumpHeight===0 && velocity===0)velocity=4.8; }
    };
  }

  const CAR_ENTRY_RADIUS = 3.6;
  const bearings = ['↑ Frente', '↗ Frente à direita', '→ Direita', '↘ Atrás à direita',
    '↓ Atrás', '↙ Atrás à esquerda', '← Esquerda', '↖ Frente à esquerda'];

  function parkedCarGuide(state) {
    const dx = state.carX - state.playerPos.x;
    const dz = -state.distanceZ - state.playerPos.z;
    const distance = Math.hypot(dx, dz);
    // Walking forward is (-sin(yaw), -cos(yaw)). Positive bearings point right.
    const angle = Math.atan2(dx, -dz) + state.walkYaw;
    const sector = Math.round(angle * 4 / Math.PI);
    return {
      meters: Math.round(distance),
      direction: bearings[(sector % 8 + 8) % 8],
      canEnter: distance <= CAR_ENTRY_RADIUS
    };
  }

  const REGION_LENGTH = 256;
  const destinations = [
    ['village','Vila Linha Fria','small town'], ['city','Distrito Ferrugem','urban'],
    ['forest','Mata do Cedro','trail'], ['mountain','Serra da Antena','ridge'],
    ['lake','Lago dos Espelhos','water'], ['river','Ponte da Várzea','bridge'],
    ['beach','Praia da Cinza','beach'], ['tunnel','Túnel 98','tunnel'],
    ['garage','Garagem da Coruja','garage'], ['workshop','Oficina KM Zero','workshop'],
    ['fuel','Posto Horizonte','services'], ['hospital','Hospital do Vale','hospital'],
    ['lab','Estação N-47','lab'], ['hotel','Hotel Aurora','hotel'],
    ['airfield','Aeródromo Pinhão','airfield'], ['secret','Arquivo do Faroleiro','secret']
  ];
  function seeded(seed) {
    let state=seed>>>0;
    return () => {
      state=(Math.imul(state,1664525)+1013904223)>>>0;
      return state/4294967296;
    };
  }
  function region(index) {
    const random=seeded(index^0x1998a40);
    const [kind,name,style]=destinations[((index%destinations.length)+destinations.length)%destinations.length];
    const side=random()>.5?1:-1;
    return { index, kind, name, style, x:side*(27+Math.floor(random()*8)), z:-(index*REGION_LENGTH+74+random()*72), side,
      discoverable:kind!=='secret', variant:Math.floor(random()*4) };
  }

  function signGeometry(THREE) {
    const board = new THREE.BoxGeometry(6.4, 1.6, .14);
    const { uv, normal } = board.attributes;
    // The two outward-facing UV layouts already read left to right. Put the
    // northbound face in the top half of the canvas, southbound in the bottom.
    for (let i = 0; i < uv.count; i++) {
      const z = normal.getZ(i);
      if (z === 0) uv.setXY(i, .003, .003);
      else uv.setY(i, uv.getY(i) * .5 + (z > 0 ? .5 : 0));
    }
    return board;
  }

  function paintSign(texture, spec) {
    const ctx = texture.image.getContext('2d');
    for (const face of [1, -1]) {
      const right = spec.side * face > 0;
      const y = face === 1 ? 0 : 128;
      ctx.fillStyle = '#092725';
      ctx.fillRect(0, y, 512, 128);
      ctx.fillStyle = '#105342';
      ctx.fillRect(8, y + 8, 496, 112);
      ctx.strokeStyle = '#d7f4db';
      ctx.lineWidth = 5;
      ctx.strokeRect(8, y + 8, 496, 112);
      ctx.fillStyle = '#f6ffe9';
      ctx.font = 'bold 58px Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(spec.name, right ? 206 : 306, y + 65, 354);
      // Flip the arrow alone, keeping the lettering readable on both sides.
      ctx.save();
      ctx.translate(right ? 446 : 66, y + 64);
      ctx.scale(right ? 1 : -1, 1);
      ctx.fillStyle = '#ffca55';
      ctx.beginPath();
      ctx.moveTo(-40, -12); ctx.lineTo(1, -12); ctx.lineTo(1, -39);
      ctx.lineTo(42, 0); ctx.lineTo(1, 39); ctx.lineTo(1, 12);
      ctx.lineTo(-40, 12); ctx.closePath(); ctx.fill();
      ctx.restore();
    }
    texture.needsUpdate = true;
  }

  function streaming(THREE, scene, graphics, doc = globalThis.document) {
    const board = doc && signGeometry(THREE);
    const root=new THREE.Group();scene.add(root);
    const box=new THREE.BoxGeometry(1,1,1), cone=new THREE.ConeGeometry(1,1,7);
    const material=(color,extra={})=>new THREE.MeshStandardMaterial({color,roughness:.88,...extra});
    const palette={
      wall:material(0x606b6b), roof:material(0x393a40), road:material(0x434137),
      marker:material(0xc0e2bb,{emissive:0x375c40}), window:material(0x88babd,{emissive:0x27474e}),
      tree:material(0x254f3e), rock:material(0x51515c), sand:material(0x817158)
    };
    graphics.wind(palette.tree);
    box.computeBoundingBox();
    cone.computeBoundingBox();
    // Include the wind shader's maximum lateral displacement before scaling and rotation.
    const swayingTree = cone.boundingBox.clone().expandByVector(new THREE.Vector3(.16, 0, 0));
    const instanceBox = new THREE.Box3();
    const transform=new THREE.Object3D(), live=new Map(), pool=[];
    let center=NaN,lastX=0,lastZ=0;
    function allocate() {
      const group=new THREE.Group(), batches={};
      for(const [key,mat] of Object.entries(palette)){
        // Three r128 tests geometry.boundingSphere. Share vertex buffers, but keep
        // separate bounds for each batch so any active camera can cull it safely.
        const shape = key==='tree'||key==='rock' ? cone : box;
        const geometry = new THREE.BufferGeometry();
        geometry.setIndex(shape.index);
        for (const [name, attribute] of Object.entries(shape.attributes)) geometry.setAttribute(name, attribute);
        geometry.boundingBox = new THREE.Box3();
        geometry.boundingSphere = new THREE.Sphere();
        const mesh = new THREE.InstancedMesh(geometry, mat, 48);
        mesh.frustumCulled = true;
        mesh.count=0;mesh.receiveShadow=true;group.add(mesh);batches[key]=mesh;
      }
      const waterMesh=new THREE.Mesh(graphics.plane,graphics.water);waterMesh.visible=false;group.add(waterMesh);
      // Reuse one two-sided sign per pooled region. No textures are created while driving past it.
      let sign;
      if (board) {
        const canvas = doc.createElement('canvas');
        canvas.width = 512;
        canvas.height = 256;
        const map = new THREE.CanvasTexture(canvas);
        sign = new THREE.Mesh(board, new THREE.MeshBasicMaterial({ map }));
        sign.name = 'junction-sign';
        group.add(sign);
      }
      return { group,batches,water:waterMesh,sign,solid:[],road:null,spec:null };
    }
    function prepare(record,index) {
      const spec=region(index), random=seeded(index^0x4ba1d);
      record.spec=spec;record.solid.length=0;record.road=null;
      record.group.position.set(spec.x,0,spec.z);
      for(const batch of Object.values(record.batches)){
        batch.count=0;
        batch.geometry.boundingBox.makeEmpty();
      }
      record.water.visible=false;
      const block=(kind,x,y,z,w,h,d,solid=false,angle=0)=>{
        const batch=record.batches[kind];
        transform.position.set(x,y,z);transform.rotation.set(0,angle,0);transform.scale.set(w,h,d);transform.updateMatrix();
        batch.setMatrixAt(batch.count++,transform.matrix);
        const bounds = kind==='tree' ? swayingTree : kind==='rock' ? cone.boundingBox : box.boundingBox;
        batch.geometry.boundingBox.union(instanceBox.copy(bounds).applyMatrix4(transform.matrix));
        if(solid)record.solid.push({x,z,w,d,y:y-h/2,top:y+h/2});
      };
      const branch=-spec.x*.52;
      if (record.sign) record.sign.visible = spec.discoverable;
      if(spec.discoverable){
        block('road',branch,.006,0,Math.abs(spec.x)+7,.012,5.8);
        record.road={min:Math.min(spec.x,0)-3,max:Math.max(spec.x,0)+3,z:spec.z};
        if (record.sign) {
          // Cantilever from the opposite shoulder so the turn stays clear.
          const poleX = -spec.side * 7.2;
          block('road', poleX - spec.x, 3.1, 0, .22, 6.2, .22);
          block('road', poleX / 2 - spec.x, 6.2, 0, Math.abs(poleX) + .22, .2, .2);
          record.sign.position.set(-spec.x, 5.3, 0);
          paintSign(record.sign.material.map, spec);
        }
      }
      const building=(x,z,w,d,h)=>{
        block('wall',x-w/2,h/2,z,.26,h,d,true);
        block('wall',x+w/2,h/2,z,.26,h,d,true);
        block('wall',x,h/2,z-d/2,w,h,.26,true);
        for(const side of [-1,1]){
          block('wall',x+side*(w+1.65)/4,h/2,z+d/2,(w-1.65)/2,h,.26,true);
          block('window',x+side*w*.28,h*.59,z+d/2+.145,w*.15,h*.23,.06);
        }
        block('roof',x,h+.10,z,w+.5,.20,d+.5,true);
        block('road',x,.025,z,w,.05,d);
        block('wall',x-w*.31,.38,z-d*.25,w*.27,.72,1.2,true);
        block('marker',x,h+.38,z+d/2,.52,.4,.28);
      };
      switch(spec.style){
        case 'water':case 'bridge':case 'beach':
          record.water.position.set(spec.side*6,.032,11);
          record.water.scale.set(spec.style==='bridge'?15:28,1,22);
          record.water.visible=true;
          if(spec.style==='bridge'){
            block('roof',0,.18,10,4,.29,19);
            for(const x of [-2.05,2.05])block('wall',x,.63,10,.13,.73,19,true);
          }
          if(spec.style==='beach')block('sand',0,.013,7,16,.025,14);
          break;
        case 'ridge':case 'tunnel':
          for(let i=0;i<6;i++)block('rock',spec.side*(i*4+3),4+i*.5,9+i*2,5+i,11+i,7);
          if(spec.style==='tunnel'){
            for(const x of [-2.9,2.9])block('wall',x,1.75,2,.4,3.5,17,true);
            block('roof',0,3.7,2,6.5,.45,17,true);
            block('marker',0,3.55,-4,.8,.15,.26);
          }
          break;
        case 'airfield':
          block('road',spec.side*5,.012,-12,9,.023,36);
          for(let i=0;i<7;i++)block('marker',spec.side*5,.029,4-i*5,.13,.012,2);
          building(-spec.side*5,8,8,6,4);break;
        case 'trail':
          for(let i=0;i<24;i++)block('tree',(random()-.5)*17,3+random(),5+random()*22,1.8,7,2,false,random()*7);
          break;
        default:
          building(0,8,8+spec.variant,7,spec.style==='urban'?8:3.6);
          if(['small town','urban','hospital','services'].includes(spec.style))building(spec.side*10,13,8,8,spec.style==='urban'?10:3.9);
      }
      for(let i=0;i<12;i++)block('tree',spec.side*(9+random()*10),2.4,(random()-.5)*43,1.6,5+random()*3,2,false,random()*7);
      for(const batch of Object.values(record.batches)){
        batch.visible = batch.count > 0;
        if (!batch.visible) continue;
        batch.geometry.boundingBox.getBoundingSphere(batch.geometry.boundingSphere);
        batch.instanceMatrix.needsUpdate=true;
      }
      updateVisibility(record);
      root.add(record.group);
    }
    function updateVisibility(record) {
      const meters = Math.abs(lastZ - record.spec.z);
      record.group.visible = meters < 320;
      record.batches.tree.visible = record.batches.tree.count > 0 && meters < 158;
      record.batches.window.visible = record.batches.window.count > 0 && meters < 125;
    }
    function update(x,z) {
      lastX=x;lastZ=z;
      const next=Math.floor(-z/REGION_LENGTH);
      center=next;
      for(const [index,record] of live){
        if(Math.abs(index-center)>2){root.remove(record.group);live.delete(index);pool.push(record);}
        else updateVisibility(record);
      }
      // At most one region of mesh data per rendered frame.
      for(const index of [center,center+1,center-1,center+2,center-2]){
        if(live.has(index))continue;
        const record=pool.pop()||allocate();prepare(record,index);live.set(index,record);break;
      }
    }
    function collision(x,z,y) {
      for(const {spec,solid} of live.values()){
        if(Math.abs(z-spec.z)>26)continue;
        for(const b of solid)if(y>=b.y-.16&&y<=b.top+.16&&Math.abs(x-spec.x-b.x)<b.w/2+.20&&Math.abs(z-spec.z-b.z)<b.d/2+.20)return true;
      }
      return false;
    }
    function roadAt(x,z) {
      for(const {road} of live.values())if(road&&Math.abs(z-road.z)<3.05&&x>=road.min&&x<=road.max)return road;
      return null;
    }
    function nearby() {
      return Array.from(live.values(),record=>record.spec)
        .filter(spec=>spec.discoverable||Math.hypot(lastX-spec.x,lastZ-spec.z)<15)
        .sort((a,b)=>Math.abs(a.z-lastZ)-Math.abs(b.z-lastZ));
    }
    return {update,collision,roadAt,nearby,count:()=>live.size};
  }

  function ambientTraffic(THREE, scene) {
    const root = new THREE.Group();
    root.name = 'traffic';
    root.visible = false;
    scene.add(root);

    // Keep four fixed batches. Build detail once, with no per-car lights or textures.
    function batch(name, geometry, material, capacity) {
      const mesh = new THREE.InstancedMesh(geometry, material, capacity);
      mesh.name = name;
      mesh.frustumCulled = false;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      root.add(mesh);
      return mesh;
    }
    const paint = new THREE.MeshStandardMaterial({ roughness: .4, metalness: .23 });
    const bodies = batch('body', new THREE.BoxGeometry(1, 1, 1), paint, 4 * 9);
    const glass = new THREE.BoxGeometry(1.55, .54, 2.28);
    const corners = glass.attributes.position;
    for (let i = 0; i < corners.count; i++) {
      if (corners.getY(i) > 0) {
        corners.setX(i, corners.getX(i) * .88);
        corners.setZ(i, corners.getZ(i) * .69 + .11);
      }
    }
    glass.computeVertexNormals();
    const cabins = batch('glass', glass,
      new THREE.MeshStandardMaterial({ color: 0x253d48, roughness: .2, metalness: .35 }), 4);
    const wheel = new THREE.CylinderGeometry(.31, .31, .22, 12);
    wheel.rotateZ(Math.PI / 2);
    const wheels = batch('wheels', wheel,
      new THREE.MeshStandardMaterial({ color: 0x181b21, roughness: .86 }), 16);
    const lamps = batch('lamps', new THREE.BoxGeometry(.35, .13, .07),
      new THREE.MeshBasicMaterial(), 16);
    const paints = [0x967563, 0x485d72, 0x6e867e, 0x993f38];
    const tint = new THREE.Color();
    const slots = [-1, -1, -1, -1];
    function repaint(i, car) {
      slots[i] = car;
      tint.setHex(paints[car]);
      bodies.setColorAt(i * 9, tint);
      bodies.setColorAt(i * 9 + 1, tint);
      bodies.setColorAt(i * 9 + 2, tint.setHex(0x24292e));
      bodies.setColorAt(i * 9 + 3, tint);
      bodies.setColorAt(i * 9 + 4, tint);
      for (let j = 0; j < 4; j++) {
        bodies.setColorAt(i * 9 + 5 + j, tint.setHex(0xb8bab6));
        lamps.setColorAt(i * 4 + j, tint.setHex(j < 2 ? 0xffefc4 : 0xff3221));
      }
      bodies.instanceColor.needsUpdate = true;
      lamps.instanceColor.needsUpdate = true;
    }

    const dummy = new THREE.Object3D();
    function place(mesh, index, x, y, z, w = 1, h = 1, d = 1, spin = 0, yaw = 0) {
      dummy.position.set(x, y, z);
      dummy.scale.set(w, h, d);
      dummy.rotation.set(spin, yaw, 0);
      dummy.updateMatrix();
      mesh.setMatrixAt(index, dummy.matrix);
    }

    // Periodic world positions, independent of the player's current road segment.
    // Recycle only beyond the visible road, never at a shared segment boundary.
    const period = 480;
    function update(z, time, playing) {
      root.visible = playing;
      if (!playing) return;
      let count = 0;
      for (let i = 0; i < 4; i++) {
        const direction = i % 2 ? 1 : -1;
        const x = -direction * 2.5;
        const travel = direction * (direction > 0 ? 14 : 19) * time;
        const worldZ = travel - (i % 2 ? 86 : 48) + (i >> 1) * period / 2;
        const along = worldZ + Math.round((z - worldZ) / period) * period;
        // The road ends about 24 m behind the player. Hide the car off the asphalt.
        if (along > z + 21 || along < z - 225) continue;
        const slot = count++;
        if (slots[slot] !== i) repaint(slot, i);
        const body = slot * 9;
        place(bodies, body, x, .56, along, 1.76, .56, 3.95);
        place(bodies, body + 1, x, 1.38, along - direction * .23, 1.39, .07, 1.60);
        place(bodies, body + 2, x, .36, along, 1.79, .13, 4.04);
        place(bodies, body + 3, x, .57, along - direction * 1.99, 1.82, .13, .1);
        place(bodies, body + 4, x, .57, along + direction * 1.99, 1.82, .13, .1);
        place(cabins, slot, x, 1.10, along - direction * .12, 1, 1, 1, 0, direction > 0 ? Math.PI : 0);
        for (let j = 0; j < 4; j++) {
          const side = j % 2 ? 1 : -1;
          const end = j < 2 ? direction : -direction;
          place(wheels, slot * 4 + j, x + side * .81, .31, along + end * 1.29,
            1, 1, 1, travel / .31);
          place(bodies, body + 5 + j, x + side * .925, .31, along + end * 1.29,
            .025, .09, .34, travel / .31);
          place(lamps, slot * 4 + j, x + side * .59, .72, along + end * 1.98);
        }
      }
      bodies.count = count * 9;
      cabins.count = count;
      lamps.count = wheels.count = count * 4;
      for (const mesh of root.children) mesh.instanceMatrix.needsUpdate = true;
    }
    return { update };
  }

  function telemetry(capacity = 180) {
    const frame = new Float32Array(capacity), draws = new Float32Array(capacity);
    let cursor=0, size=0, previous=0;
    return {
      push(now, drawMs) {
        if(previous && now-previous<400){
          frame[cursor]=now-previous;draws[cursor]=drawMs;
          cursor=(cursor+1)%capacity;size=Math.min(capacity,size+1);
        } else if(previous) {cursor=0;size=0;}
        previous=now;
      },
      summary() {
        if(!size)return null;
        const frameSamples=frame.slice(0,size).sort();
        const drawSamples=draws.slice(0,size).sort();
        const quantile=(array,p)=>array[Math.max(0,Math.ceil(array.length*p)-1)];
        return {fps:1000*size/frameSamples.reduce((sum,ms)=>sum+ms,0),frame95:quantile(frameSamples,.95),draw95:quantile(drawSamples,.95)};
      }
    };
  }
  return { parkedCarGuide, CAR_ENTRY_RADIUS, rainEffects, streetLighting, graphics, character, cameraRig, region, streaming, ambientTraffic, telemetry, REGION_LENGTH };
});
