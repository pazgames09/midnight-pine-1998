/* Infinite World runtime shared by the web and Android builds. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.MP98Infinite = api;
})(globalThis, function () {
  'use strict';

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
      fov(value) { wideFov=Math.max(45,Math.min(92,value)); },
      stepOut() { transition=1; oldX=oldZ=undefined; },
      jump() { if(state.onFoot && jumpHeight===0 && velocity===0)velocity=4.8; }
    };
  }

  return { graphics, character, cameraRig };
});
