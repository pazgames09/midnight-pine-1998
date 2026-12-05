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

  return { graphics };
});
