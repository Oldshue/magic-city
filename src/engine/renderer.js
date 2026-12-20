/**
 * renderer.js — WebGLRenderer, scene, camera, fog for Magic City 1929.
 *
 * Hermetic sizing: no browsing-context globals here. The renderer sizes
 * itself from its container element's own box (clientWidth/clientHeight)
 * and stays in sync via a ResizeObserver on that same element — it never
 * reads innerWidth/innerHeight off a browsing-context root and never
 * listens for a global resize event.
 *
 * Lighting Engineer (M3) notes:
 * - Tone mapping: ACES filmic + sRGB output color space are configured
 *   here once. The actual `toneMappingExposure` value is swept every
 *   frame by sky.js (createSky is handed this renderer) so exposure
 *   tracks the day-night cycle: bright at noon, warm/low at dusk, cool
 *   and dim at night — a fixed exposure otherwise makes ACES flatten the
 *   noon-vs-night contrast that gives the city depth.
 * - Shadows: one soft-filtered shadow-casting light (the sun, wired up in
 *   sky.js) with a tight frustum that follows the camera and is disabled
 *   automatically at night (see sky.js) so cost stays bounded.
 * - The main view renders in linear HDR. Quarter-resolution highlight
 *   extraction and separable blur feed a single filmic output transform.
 *   Reflection cameras retain the original linear render path.
 * - Ambient occlusion approximation: rather than a full SSAO pass, M3
 *   uses (a) the existing hemisphere light's dark ground-color tint
 *   (see sky.js's `hemi` light) plus (b) new soft ground-contact gradient
 *   decals placed under every landmark footprint (see main.js) — cheap,
 *   allocation-free after boot, and one extra draw call total regardless
 *   of building count (InstancedMesh). Documented here per the M3 brief.
 */
import * as THREE from '../../vendor/three.module.min.js';

export const VIEW_EFFECTS_LAYER = 1;

// The vendored shader still evaluates the BRDF for point and spot lights
// whose range function returned zero. Keep their shadows and attenuation,
// and skip shading for those lights when they cannot contribute.
function skipUnlitDirectShading() {
  const code = THREE.ShaderChunk.lights_fragment_begin;
  const start = code.indexOf('#if ( NUM_POINT_LIGHTS > 0 ) && defined( RE_Direct )');
  const end = code.indexOf('#if ( NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct )', start);
  if (start < 0 || end < 0) return;
  const ranged = code.slice(start,end).replace(/\n\t\t(RE_Direct\([^\n]+;)/g,
    '\n\t\tif ( directLight.visible ) { $1 }');
  THREE.ShaderChunk.lights_fragment_begin = code.slice(0,start) + ranged + code.slice(end);
}
skipUnlitDirectShading();

/**
 * Create the renderer bundle.
 * @param {HTMLElement} container - element the canvas is appended to and
 *   sized from (defaults to document.body, which the page's own CSS
 *   stretches to fill the viewport).
 * @returns {{renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera}}
 */
export function createRenderer(container = document.body) {
  const renderer = new THREE.WebGLRenderer({ antialias: false });
  const canvas = renderer.domElement;
  container.appendChild(canvas);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  // Neutral starting point; sky.js's update() sweeps this every frame once
  // wired via createSky(scene, fog, renderer) so exposure tracks day phase.
  renderer.toneMappingExposure = 1.0;

  // Shadow mapping: one soft-filtered shadow-casting light (the sun, wired
  // up in sky.js) with a tight frustum kept near the camera by sky.js's
  // update(), and turned off entirely at night by sky.js (no light, no
  // shadow map cost). PCFSoftShadowMap trades a little cost for much
  // softer, less "cardboard" shadow edges than the default PCF.
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(70, 1, 0.1, 6000);
  camera.layers.enable(VIEW_EFFECTS_LAYER);

  const fogColor = new THREE.Color(0x9fb4c8); // updated by sky each frame
  scene.fog = new THREE.Fog(fogColor.getHex(), 60, 900);

  function currentSize() {
    const w = container.clientWidth || document.documentElement.clientWidth || 1;
    const h = container.clientHeight || document.documentElement.clientHeight || 1;
    return { w, h };
  }

  function applySize() {
    const { w, h } = currentSize();
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
  }

  // devicePixelRatio is a plain global identifier (not a browsing-context
  // root token) — capped at 2x so an ordinary laptop stays near 60fps.
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
  applySize();

  // ResizeObserver delivers one notification immediately on observe() with
  // the element's current box, then again on every later layout change —
  // the canvas/container-scoped replacement for a global resize listener.
  const resizeObserver = new ResizeObserver(applySize);
  resizeObserver.observe(container);

  return { renderer, scene, camera };
}

/** Render only the player view through the optical pipeline. */
export function createFilm(renderer) {
  const hdr = renderer.extensions.has('EXT_color_buffer_float') || renderer.extensions.has('EXT_color_buffer_half_float');
  const type = hdr ? THREE.HalfFloatType : THREE.UnsignedByteType;
  const target = depthBuffer => new THREE.WebGLRenderTarget(1,1,{
    type, depthBuffer, minFilter:THREE.LinearFilter, magFilter:THREE.LinearFilter,
    generateMipmaps:false,
  });
  const world=target(true), bright=target(false), horizontal=target(false);
  const size=new THREE.Vector2();
  const scene=new THREE.Scene(), lens=new THREE.OrthographicCamera(-1,1,1,-1,0,1);
  const geo=new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.Float32BufferAttribute([-1,-1,0,3,-1,0,-1,3,0],3));
  const vertexShader=`varying vec2 coord;
    void main(){coord=position.xy*.5+.5;gl_Position=vec4(position,1.);}`;
  function pass(uniforms, fragmentShader, toneMapped=false){
    return new THREE.ShaderMaterial({uniforms,vertexShader,fragmentShader:'varying vec2 coord;\n'+fragmentShader,
      depthTest:false,depthWrite:false,blending:THREE.NoBlending,toneMapped});
  }
  const pixel={value:new THREE.Vector2()};
  const extract=pass({image:{value:world.texture},pixel},`
    uniform sampler2D image;
    uniform vec2 pixel;
    vec3 highlight(vec2 p){
      vec3 c=min(texture2D(image,p).rgb,vec3(9.));
      float peak=max(c.r,max(c.g,c.b));
      return c*smoothstep(.44,1.28,peak);
    }
    void main(){
      vec2 d=pixel*vec2(1.,-1.);
      gl_FragColor=vec4(.25*(highlight(coord-pixel)+highlight(coord+pixel)+highlight(coord-d)+highlight(coord+d)),1.);
    }`);
  function blur(texture){
    return pass({image:{value:texture},axis:{value:new THREE.Vector2()}},`
      uniform sampler2D image;
      uniform vec2 axis;
      void main(){
        vec3 sum=texture2D(image,coord).rgb*.227027;
        sum+=(texture2D(image,coord+axis*1.384615).rgb+texture2D(image,coord-axis*1.384615).rgb)*.316216;
        sum+=(texture2D(image,coord+axis*3.230769).rgb+texture2D(image,coord-axis*3.230769).rgb)*.070270;
        gl_FragColor=vec4(sum,1.);
      }`);
  }
  const blurX=blur(bright.texture),blurY=blur(horizontal.texture);
  const finish=pass({image:{value:world.texture},halo:{value:bright.texture},pixel,frame:{value:0}},`
    uniform sampler2D image,halo;
    uniform vec2 pixel;
    uniform float frame;
    float mcFilmLuma(vec3 c){return dot(c,vec3(.2126,.7152,.0722));}
    void main(){
      vec3 c=texture2D(image,coord).rgb;
      vec3 a=texture2D(image,coord+vec2(pixel.x,0.)).rgb;
      vec3 b=texture2D(image,coord-vec2(pixel.x,0.)).rgb;
      vec3 d=texture2D(image,coord+vec2(0.,pixel.y)).rgb;
      vec3 e=texture2D(image,coord-vec2(0.,pixel.y)).rgb;
      // Smooth thin high-contrast edges while retaining low-contrast surface grain.
      vec2 edge=abs(vec2(mcFilmLuma(a-b),mcFilmLuma(d-e)));
      vec3 along=edge.x>edge.y ? (d+e)*.5 : (a+b)*.5;
      c=mix(c,along,.32*smoothstep(.055,.42,max(edge.x,edge.y)));
      vec3 bloom=texture2D(halo,coord).rgb;
      c+=bloom*vec3(.235,.186,.15);
      c*=mix(vec3(.98,1.,1.035),vec3(1.055,1.012,.952),smoothstep(.1,1.4,mcFilmLuma(c)));
      gl_FragColor=vec4(max(c,vec3(0.)),1.);
      #include <tonemapping_fragment>
      vec3 film=gl_FragColor.rgb;
      float l=mcFilmLuma(film);
      film+=vec3(.0045,.006,.009)*(1.-smoothstep(.0,.24,l));
      film=mix(film,film*film*(3.-2.*film),.065);
      vec2 offset=coord-.5;
      film*=1.-.14*smoothstep(.09,.5,dot(offset,offset));
      gl_FragColor=vec4(film,1.);
      #include <colorspace_fragment>
      float grain=fract(52.9829189*fract(dot(gl_FragCoord.xy+frame,vec2(.06711056,.00583715))))-.5;
      gl_FragColor.rgb+=grain*.007;
    }`,true);
  const screen=new THREE.Mesh(geo,extract);
  screen.frustumCulled=false;
  scene.add(screen);
  function draw(material,destination){
    screen.material=material;
    renderer.setRenderTarget(destination);
    renderer.render(scene,lens);
  }
  function render(city,camera){
    renderer.getDrawingBufferSize(size);
    const w=Math.max(1,size.x),h=Math.max(1,size.y);
    if(world.width!==w || world.height!==h || !pixel.value.x){
      const x=Math.ceil(w/4),y=Math.ceil(h/4);
      world.setSize(w,h);bright.setSize(x,y);horizontal.setSize(x,y);
      pixel.value.set(1/w,1/h);
      blurX.uniforms.axis.value.set(1.55/x,0);
      blurY.uniforms.axis.value.set(0,1.55/y);
    }
    const previous=renderer.getRenderTarget();
    try{
      renderer.setRenderTarget(world);
      renderer.render(city,camera);
      const calls=renderer.info.render.calls;
      draw(extract,bright);draw(blurX,horizontal);draw(blurY,bright);
      finish.uniforms.frame.value=(finish.uniforms.frame.value+1)%64;
      draw(finish,previous);
      return calls+4;
    }finally{renderer.setRenderTarget(previous);}
  }
  function dispose(){
    for(const resource of [world,bright,horizontal,geo,extract,blurX,blurY,finish])resource.dispose();
  }
  return {render,dispose,hdr};
}
