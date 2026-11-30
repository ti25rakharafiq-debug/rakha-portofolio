/* ======================================================================
 *  scene3d.js — Diorama 3D prosedural ala KAGE (Three.js, tanpa gambar)
 *  Butuh: three.js global (THREE), kanvas #bg-3d, preloader #sceneLoader.
 *  API:   window.Scene3D = { pause, resume, dispose, ready, config }
 *
 *  Isi adegan (jauh -> dekat):
 *    langit senja + awan + matahari rendah, 3 punggung gunung berkabut,
 *    danau dengan riak & kilau matahari + pantulan planar (gerbang/lentera),
 *    jalan batu menuju 4 gerbang Torii, lentera batu berpendar,
 *    pulau depan berisi pohon cemara + ribuan helai rumput bergoyang,
 *    kunang-kunang & kelopak sakura melayang.
 * ====================================================================== */
(function () {
  'use strict';

  /* ------------------------------------------------------------------ */
  /*  Konfigurasi (ubah di sini)                                         */
  /* ------------------------------------------------------------------ */
  const CONFIG = {
    canvasId: 'bg-3d',
    loaderId: 'sceneLoader',
    maxPixelRatio: 1.5,          // batas devicePixelRatio (optimasi HP)
    minPixelRatio: 1,            // batas bawah saat kualitas adaptif turun
    applyCanvasStyles: true,     // pasang style fixed + fullscreen + z-index -1
    fadeInMs: 700,               // fade-in kanvas setelah frame pertama
    introSeconds: 2.4,           // dolly-in pembuka (0 = nonaktif)
    introDolly: 7.0,             // kamera mulai sejauh ini di belakang posisi awal

    camera: {
      fovLandscape: 50,          // FOV vertikal (layar lebar)
      fovPortraitExtra: 28,      // tambahan FOV saat layar portrait
      near: 0.3,
      far: 520,
      zStart: 12,                // z kamera saat scroll = 0
      zEnd: -31,                 // z kamera saat scroll = 100% (melewati gerbang pertama)
      height: 2.05,              // tinggi mata
      yRise: 0.55,               // kamera naik sedikit sepanjang scroll
      pitch: 0.05,               // menengadah sedikit (radian)
      swayX: 0.22,               // ayunan kiri-kanan halus sepanjang jalur
      scrollSmoothTime: 0.55,    // detik; makin besar = makin "meluncur"
      fovKick: 0.10,             // FOV melebar saat scroll cepat (0 = nonaktif)
      fovKickMax: 3.0
    },

    pointer: {
      shift: 0.95,               // geser kamera (unit dunia)
      yaw: 0.055,                // rotasi kiri-kanan (radian)
      pitch: 0.035,              // rotasi atas-bawah (radian)
      roll: 0.012,               // miring halus
      breath: 0.07,              // ayunan idle
      smoothTime: 0.42,          // detik; damping tahap 1
      rotLag: 3.2,               // makin kecil = rotasi makin lambat menyusul
      tiltRange: 24              // derajat kemiringan HP untuk gerak penuh
    },

    quality: {
      grassDesktop: 15000, grassMobile: 7500,
      firefliesDesktop: 150, firefliesMobile: 80,
      petalsDesktop: 110, petalsMobile: 60
    },

    wind: 1.0,                   // kekuatan goyangan rumput
    fogDensity: 0.0062
  };

  /* ------------------------------------------------------------------ */
  /*  Util                                                               */
  /* ------------------------------------------------------------------ */
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const smooth01 = (t) => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };

  // Critically-damped smoothing (gaya Unity SmoothDamp): halus, tanpa lonjakan kecepatan awal
  function smoothDamp(cur, target, st, smoothTime, dt) {
    smoothTime = Math.max(0.0001, smoothTime);
    const omega = 2 / smoothTime;
    const x = omega * dt;
    const e = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
    const change = cur - target;
    const temp = (st.v + omega * change) * dt;
    st.v = (st.v - omega * temp) * e;
    return target + (change + temp) * e;
  }

  function rng(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /* ------------------------------------------------------------------ */
  /*  GLSL                                                               */
  /* ------------------------------------------------------------------ */
  const GLSL_COMMON = `
uniform vec3 uFogColor;
uniform float uFogDensity;
uniform vec3 uSunDir;
uniform vec3 uSunColor;

float hash21(vec2 p){
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float vnoise(vec2 p){
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
vec3 hazeAt(vec3 d){
  float sd = max(dot(d, uSunDir), 0.0);
  return uFogColor + uSunColor * (pow(sd, 6.0) * 0.28 + pow(sd, 64.0) * 0.55);
}
vec3 applyFog(vec3 col, vec3 wpos){
  vec3 v = wpos - cameraPosition;
  float dist = length(v);
  float f = 1.0 - exp(-dist * dist * uFogDensity * uFogDensity);
  vec3 dh = normalize(vec3(v.x, 0.0, v.z - 0.0001));
  return mix(col, hazeAt(dh), f);
}
`;

  const GLSL_SKY = `
uniform vec3 uMid;
uniform vec3 uZenith;
vec3 skyBase(vec3 d){
  float hp = max(d.y, 0.0);
  float a = smoothstep(0.0, 0.30, hp);
  float b = smoothstep(0.15, 0.90, hp);
  vec3 col = mix(mix(uFogColor, uMid, a), uZenith, b);
  float sd = max(dot(d, uSunDir), 0.0);
  col += uSunColor * (pow(sd, 6.0) * 0.28 + pow(sd, 64.0) * 0.55 + pow(sd, 1400.0) * 6.0);
  return col;
}
`;

  const SKY_VS = `
varying vec3 vDir;
void main(){
  vDir = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

  const SKY_FS = GLSL_COMMON + GLSL_SKY + `
uniform float uTime;
varying vec3 vDir;
void main(){
  vec3 d = normalize(vDir);
  vec3 col = skyBase(d);
  float sd = max(dot(d, uSunDir), 0.0);
  vec2 cuv = d.xz / (max(d.y, 0.0) + 0.28) * 1.4 + vec2(uTime * 0.006, 0.0);
  float n = vnoise(cuv * vec2(1.2, 3.2)) * 0.55
          + vnoise(cuv * vec2(2.6, 6.8) + 3.7) * 0.30
          + vnoise(cuv * vec2(5.8, 14.0) + 9.1) * 0.15;
  float cl = smoothstep(0.50, 0.80, n) * smoothstep(0.01, 0.10, d.y) * (1.0 - smoothstep(0.30, 0.62, d.y));
  vec3 cloudCol = mix(uMid * 0.9, uSunColor, pow(sd, 2.5) * 0.85 + 0.12);
  col = mix(col, cloudCol, cl * 0.6);
  col += (hash21(gl_FragCoord.xy) - 0.5) * (2.0 / 255.0);
  gl_FragColor = vec4(col, 1.0);
}
`;

  const SOLID_VS = `
uniform float uMirror;
varying vec3 vWorld;
varying vec3 vNormal;
void main(){
  vec4 lp = vec4(position, 1.0);
  vec3 ln = normal;
  #ifdef USE_INSTANCING
    lp = instanceMatrix * lp;
    ln = mat3(instanceMatrix) * ln;
  #endif
  vec4 wp = modelMatrix * lp;
  vec3 wn = normalize(mat3(modelMatrix) * ln);
  if (uMirror > 0.5) { wn.y = -wn.y; }
  vWorld = wp.xyz;
  vNormal = wn;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

  const SOLID_FS = GLSL_COMMON + `
uniform vec3 uColor;
uniform vec3 uEmissive;
uniform float uRim;
uniform vec3 uAmbS;
uniform vec3 uAmbG;
uniform vec3 uFillDir;
uniform vec3 uFillColor;
varying vec3 vWorld;
varying vec3 vNormal;
void main(){
  vec3 n = normalize(vNormal);
  vec3 V = normalize(cameraPosition - vWorld);
  float hemi = n.y * 0.5 + 0.5;
  vec3 amb = mix(uAmbG, uAmbS, hemi);
  float ndl = max(dot(n, uSunDir), 0.0);
  float fillK = max(dot(n, uFillDir), 0.0);
  float rim = pow(1.0 - max(dot(n, V), 0.0), 3.0) * smoothstep(-0.3, 0.7, dot(n, uSunDir));
  vec3 col = uColor * (amb + uSunColor * ndl * 0.8 + uFillColor * fillK) + uSunColor * rim * uRim + uEmissive;
  col = applyFog(col, vWorld);
  gl_FragColor = vec4(col, 1.0);
}
`;

  const PATH_VS = `
varying vec3 vWorld;
void main(){
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

  const PATH_FS = GLSL_COMMON + `
uniform vec3 uStoneA;
uniform vec3 uStoneB;
uniform vec3 uAmbS;
uniform vec3 uFillDir;
uniform vec3 uFillColor;
varying vec3 vWorld;
void main(){
  vec3 toCam = cameraPosition - vWorld;
  float dist = length(toCam);
  vec3 V = toCam / dist;
  vec2 g = vec2(vWorld.x / 1.45, vWorld.z / 1.05);
  g.x += mod(floor(g.y), 2.0) * 0.5;
  vec2 id = floor(g);
  vec2 f = fract(g);
  float r = hash21(id + 3.7);
  float e = min(min(f.x, 1.0 - f.x), min(f.y, 1.0 - f.y));
  float gap = smoothstep(0.0, 0.08, e);
  gap = mix(1.0, gap, 1.0 - smoothstep(14.0, 60.0, dist));
  vec3 base = mix(uStoneA, uStoneB, r);
  base *= mix(0.45, 1.0, gap);
  vec3 up = vec3(0.0, 1.0, 0.0);
  vec3 col = base * (uAmbS * 0.95 + uFillColor * max(dot(up, uFillDir), 0.0));
  vec3 R = reflect(-V, up);
  float sd = max(dot(R, uSunDir), 0.0);
  float wet = mix(0.35, 1.0, r) * gap;
  col += uSunColor * (pow(sd, 120.0) * 1.4 + pow(sd, 14.0) * 0.30) * wet;
  col = applyFog(col, vWorld);
  gl_FragColor = vec4(col, 1.0);
}
`;

  const WATER_VS = `
varying vec3 vWorld;
void main(){
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

  const WATER_FS = GLSL_COMMON + GLSL_SKY + `
uniform float uTime;
uniform vec3 uDeep;
varying vec3 vWorld;
void main(){
  vec3 toCam = cameraPosition - vWorld;
  float dist = length(toCam);
  vec3 V = toCam / dist;
  vec2 p = vWorld.xz;
  float t = uTime;
  float farK = exp(-dist * 0.035);
  vec2 s = vec2(0.0);
  s += vec2(0.80, 0.60) * cos(dot(p, vec2(0.80, 0.60)) * 1.7 + t * 1.1) * 0.35;
  s += vec2(-0.50, 0.87) * cos(dot(p, vec2(-0.50, 0.87)) * 2.9 + t * 1.5) * 0.25;
  s += vec2(0.15, -0.99) * cos(dot(p, vec2(0.15, -0.99)) * 5.3 + t * 2.1) * 0.16 * (0.4 + 0.6 * farK);
  s += vec2(-0.95, -0.31) * cos(dot(p, vec2(-0.95, -0.31)) * 8.7 + t * 2.6) * 0.10 * farK;
  vec3 N = normalize(vec3(-s.x * 0.05, 1.0, -s.y * 0.05));
  vec3 R = reflect(-V, N);
  R.y = abs(R.y);
  vec3 refl = skyBase(R);
  float fres = 0.03 + 0.97 * pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 4.0);
  vec3 col = mix(uDeep, refl, clamp(fres * 1.15 + 0.12, 0.0, 1.0));
  float sd = max(dot(R, uSunDir), 0.0);
  float tw = pow(vnoise(p * 5.0 + vec2(t * 0.8, -t * 0.6)), 6.0);
  col += uSunColor * pow(sd, 24.0) * tw * 2.2;
  col = applyFog(col, vWorld);
  float f = 1.0 - exp(-dist * dist * uFogDensity * uFogDensity);
  float a = mix(0.62, 1.0, f);
  gl_FragColor = vec4(col, a);
}
`;

  const MOUNT_VS = `
attribute float aShade;
varying float vShade;
varying vec3 vWorld;
void main(){
  vShade = aShade;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

  const MOUNT_FS = GLSL_COMMON + `
uniform vec3 uTop;
uniform vec3 uBase;
varying float vShade;
varying vec3 vWorld;
void main(){
  vec3 col = mix(uBase, uTop, pow(clamp(vShade, 0.0, 1.0), 0.8));
  col = applyFog(col, vWorld);
  gl_FragColor = vec4(col, 1.0);
}
`;

  const GRASS_VS = `
attribute vec3 aOffset;
attribute vec3 aParams;
uniform float uTime;
uniform float uWind;
varying float vY;
varying vec3 vWorld;
varying float vPhase;
void main(){
  float h = aParams.x;
  float rot = aParams.y;
  float ph = aParams.z;
  float c = cos(rot);
  float s = sin(rot);
  float y = position.y;
  vec3 local = vec3(position.x * 0.07 * c, y * h, -position.x * 0.07 * s);
  float sway = sin(uTime * 1.6 + aOffset.x * 0.35 + aOffset.z * 0.27 + ph) * 0.6
             + sin(uTime * 2.7 + aOffset.x * 0.9 + ph * 1.7) * 0.25;
  float gust = sin(uTime * 0.5 + aOffset.z * 0.08) * 0.5 + 0.5;
  float bend = y * y * h * 0.22 * uWind * (0.5 + gust);
  local.x += sway * bend;
  local.z += sway * bend * 0.35;
  vec4 w = vec4(aOffset + local, 1.0);
  vWorld = w.xyz;
  vY = y;
  vPhase = ph;
  gl_Position = projectionMatrix * viewMatrix * w;
}
`;

  const GRASS_FS = GLSL_COMMON + `
uniform vec3 uBase;
uniform vec3 uTip;
varying float vY;
varying vec3 vWorld;
varying float vPhase;
void main(){
  vec3 col = mix(uBase, uTip, smoothstep(0.0, 1.0, vY));
  col *= 0.8 + 0.4 * fract(vPhase * 3.1);
  vec3 v = normalize(vWorld - cameraPosition);
  vec3 vh = normalize(vec3(v.x, 0.0, v.z - 0.0001));
  vec3 sh = normalize(vec3(uSunDir.x, 0.0, uSunDir.z));
  float back = pow(max(dot(vh, sh), 0.0), 2.0);
  col += uSunColor * back * vY * vY * 0.55;
  col = applyFog(col, vWorld);
  gl_FragColor = vec4(col, 1.0);
}
`;

  const PTS_VS = `
attribute vec4 aSeed;
uniform float uTime;
uniform float uScale;
uniform float uSize;
uniform float uDrift;
uniform float uFall;
uniform float uWrapH;
uniform float uBaseY;
uniform float uTwinkle;
uniform float uFogDensity;
varying float vAlpha;
void main(){
  vec3 p = position;
  float ph = aSeed.x;
  float spd = aSeed.z;
  p.x += sin(uTime * 0.35 * spd + ph) * uDrift;
  p.z += cos(uTime * 0.27 * spd + ph * 1.7) * uDrift;
  p.y += sin(uTime * 0.5 * spd + ph * 2.3) * uDrift * 0.55;
  if (uFall > 0.0) {
    p.y = uBaseY + mod(p.y - uBaseY - uTime * uFall * spd, uWrapH);
    p.x += sin(uTime * 0.7 + ph * 3.0) * 0.7;
    p.z += cos(uTime * 0.6 + ph * 2.0) * 0.5;
  }
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  float dist = max(-mv.z, 0.3);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = clamp(uSize * aSeed.y * uScale / dist, 1.0, 60.0);
  float tw = (1.0 - uTwinkle) + uTwinkle * (0.5 + 0.5 * sin(uTime * (1.3 + aSeed.y * 1.7) + ph * 5.0));
  float fog = exp(-dist * dist * uFogDensity * uFogDensity);
  vAlpha = tw * fog * smoothstep(0.3, 1.5, dist);
}
`;

  const PTS_FS = `
uniform vec3 uColor;
uniform float uOpacity;
uniform float uSharp;
varying float vAlpha;
void main(){
  vec2 c = gl_PointCoord - 0.5;
  float d = clamp(length(c) * 2.0, 0.0, 1.0);
  float a = pow(1.0 - d, uSharp);
  gl_FragColor = vec4(uColor, a * vAlpha * uOpacity);
}
`;

  /* ------------------------------------------------------------------ */
  /*  Init                                                               */
  /* ------------------------------------------------------------------ */
  function init() {
    const C = CONFIG.camera;
    const PT = CONFIG.pointer;
    const Q = CONFIG.quality;
    const canvas = document.getElementById(CONFIG.canvasId);
    const loader = document.getElementById(CONFIG.loaderId);

    let resolveReady;
    const readyPromise = new Promise((r) => { resolveReady = r; });

    function showLoaderError(msg) {
      console.error('[scene3d]', msg);
      if (loader) {
        const t = loader.querySelector('.scene-loader-text');
        if (t) t.textContent = 'Gagal memuat latar 3D';
        loader.classList.add('is-error');
        setTimeout(() => loader.classList.add('is-ready'), 1200);
      }
      document.documentElement.classList.remove('scene3d-loading');
    }
    function exposeStub() {
      window.Scene3D = {
        pause: function () {},
        resume: function () {},
        dispose: function () {},
        ready: readyPromise,
        config: CONFIG
      };
    }

    if (!canvas || typeof THREE === 'undefined') {
      showLoaderError(!canvas ? 'Kanvas #' + CONFIG.canvasId + ' tidak ditemukan.' : 'three.js belum dimuat.');
      resolveReady(false);
      exposeStub();
      return;
    }

    /* ---- Renderer ---- */
    let renderer;
    try {
      renderer = new THREE.WebGLRenderer({
        canvas: canvas,
        antialias: true,
        alpha: false,
        stencil: false,
        powerPreference: 'high-performance'
      });
    } catch (err) {
      showLoaderError('WebGL tidak tersedia: ' + (err && err.message));
      resolveReady(false);
      exposeStub();
      return;
    }

    const reduceMotion = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    const isCoarse = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
    const mobile = isCoarse || window.innerWidth < 760;

    if (CONFIG.applyCanvasStyles) {
      const s = canvas.style;
      s.position = 'fixed';
      s.top = '0';
      s.left = '0';
      s.width = '100%';
      s.height = '100%';
      s.zIndex = '-1';
      s.display = 'block';
      s.pointerEvents = 'none';
      s.opacity = '0';
    }

    let pixelRatio = clamp(window.devicePixelRatio || 1, CONFIG.minPixelRatio, CONFIG.maxPixelRatio);

    /* ---- Pencatat listener & resource (untuk dispose) ---- */
    const listeners = [];
    function on(target, type, fn, opts) {
      target.addEventListener(type, fn, opts);
      listeners.push([target, type, fn, opts]);
    }
    const geos = [];
    const materials = [];

    /* ---- Helper warna/vektor ---- */
    const V3 = (r, g, b) => new THREE.Vector3(r, g, b);
    const hex3 = (h) => V3(((h >> 16) & 255) / 255, ((h >> 8) & 255) / 255, (h & 255) / 255);

    /* ---- Uniform bersama ---- */
    const sunDir = new THREE.Vector3(0.04, 0.085, -1).normalize();
    const SH = {
      uTime: { value: 0 },
      uSunDir: { value: sunDir },
      uSunColor: { value: hex3(0xffc27f) },
      uFogColor: { value: hex3(0xf3a57e) },
      uFogDensity: { value: CONFIG.fogDensity },
      uMid: { value: hex3(0xb2698c) },
      uZenith: { value: hex3(0x2f2b66) },
      uAmbS: { value: V3(0.42, 0.34, 0.52) },
      uAmbG: { value: V3(0.20, 0.13, 0.17) },
      uFillDir: { value: new THREE.Vector3(0.35, 0.45, 1.0).normalize() },
      uFillColor: { value: V3(0.36, 0.28, 0.40) }
    };
    const uScale = { value: 800 };

    /* ---- Scene & kamera ---- */
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(C.fovLandscape, 1, C.near, C.far);
    camera.rotation.order = 'YXZ';
    renderer.setClearColor(new THREE.Color(0, 0, 0), 1);
    const world = new THREE.Group();
    const mirror = new THREE.Group();   // salinan terbalik di bawah air => pantulan planar
    mirror.scale.set(1, -1, 1);
    scene.add(world);
    scene.add(mirror);

    /* ---- Fabrik material ---- */
    function makeSolid(colorHex, o, isMirror) {
      o = o || {};
      const u = Object.assign({}, SH, {
        uColor: { value: hex3(colorHex) },
        uEmissive: { value: o.emissive ? hex3(o.emissive) : V3(0, 0, 0) },
        uRim: { value: o.rim === undefined ? 0.9 : o.rim },
        uMirror: { value: isMirror ? 1 : 0 }
      });
      const m = new THREE.ShaderMaterial({ uniforms: u, vertexShader: SOLID_VS, fragmentShader: SOLID_FS });
      materials.push(m);
      return m;
    }
    function pair(colorHex, o) {
      return { n: makeSolid(colorHex, o, false), m: makeSolid(colorHex, o, true) };
    }
    function part(geo, matPair, locals) {
      geos.push(geo);
      return { geo: geo, mat: matPair, locals: locals };
    }

    /* ---- Instancing helper ---- */
    const _m1 = new THREE.Matrix4();
    const _m2 = new THREE.Matrix4();
    const _q = new THREE.Quaternion();
    const _e = new THREE.Euler();
    const _p = new THREE.Vector3();
    const _s = new THREE.Vector3();
    function composeM(out, p, r, s) {
      _e.set(r[0], r[1], r[2]);
      _q.setFromEuler(_e);
      _p.set(p[0], p[1], p[2]);
      _s.set(s[0], s[1], s[2]);
      return out.compose(_p, _q, _s);
    }
    function buildInstanced(parts, placements, parent, isMirror) {
      parts.forEach((pt) => {
        const lms = pt.locals.map((l) => composeM(new THREE.Matrix4(), l.p || [0, 0, 0], l.r || [0, 0, 0], l.s || [1, 1, 1]));
        const count = placements.length * lms.length;
        const mesh = new THREE.InstancedMesh(pt.geo, isMirror ? pt.mat.m : pt.mat.n, count);
        let idx = 0;
        placements.forEach((pl) => {
          composeM(_m1, pl.p, pl.r || [0, 0, 0], pl.s || [1, 1, 1]);
          lms.forEach((lm) => {
            _m2.multiplyMatrices(_m1, lm);
            mesh.setMatrixAt(idx++, _m2);
          });
        });
        mesh.instanceMatrix.needsUpdate = true;
        mesh.frustumCulled = false;
        parent.add(mesh);
      });
    }
    function addMeshBoth(geo, matPair, x, y, z) {
      geos.push(geo);
      const a = new THREE.Mesh(geo, matPair.n);
      a.position.set(x, y, z);
      world.add(a);
      const b = new THREE.Mesh(geo, matPair.m);
      b.position.set(x, y, z);
      mirror.add(b);
    }

    /* ================================================================== */
    /*  Langit                                                             */
    /* ================================================================== */
    const skyGeo = new THREE.SphereGeometry(300, 32, 20);
    geos.push(skyGeo);
    const skyMat = new THREE.ShaderMaterial({
      uniforms: Object.assign({}, SH),
      vertexShader: SKY_VS,
      fragmentShader: SKY_FS,
      side: THREE.BackSide,
      depthTest: false,
      depthWrite: false
    });
    materials.push(skyMat);
    const sky = new THREE.Mesh(skyGeo, skyMat);
    sky.frustumCulled = false;
    sky.renderOrder = -10;
    scene.add(sky);

    /* ================================================================== */
    /*  Punggung gunung (3 lapis) + pantulannya                            */
    /* ================================================================== */
    function makeRidge(z, baseAng, ampAng, seed, topHex, baseHex) {
      const r = rng(seed);
      const p1 = r() * 6.28;
      const p2 = r() * 6.28;
      const p3 = r() * 6.28;
      const az = Math.abs(z);
      const W = az * 1.75;
      const N = 220;
      const sunU = sunDir.x / -sunDir.z;
      const pos = new Float32Array((N + 1) * 2 * 3);
      const shade = new Float32Array((N + 1) * 2);
      const idx = [];
      for (let i = 0; i <= N; i++) {
        const x = -W + (2 * W) * i / N;
        const u = x / az;
        const n = (Math.sin(u * 3.1 + p1) * 0.5 + 0.5) * 0.50 +
                  (Math.sin(u * 7.3 + p2) * 0.5 + 0.5) * 0.32 +
                  (Math.sin(u * 17.9 + p3) * 0.5 + 0.5) * 0.18;
        const valley = 0.2 + 0.8 * smooth01(Math.abs(u - sunU) / 0.5);   // lembah di depan matahari
        const h = (baseAng + ampAng * Math.pow(n, 1.6) * valley) * az;
        const b = i * 2;
        pos[b * 3] = x; pos[b * 3 + 1] = 0; pos[b * 3 + 2] = z;
        pos[(b + 1) * 3] = x; pos[(b + 1) * 3 + 1] = h; pos[(b + 1) * 3 + 2] = z;
        shade[b] = 0;
        shade[b + 1] = 1;
        if (i < N) {
          const a0 = b, b0 = b + 1, c0 = b + 2, d0 = b + 3;
          idx.push(a0, c0, b0, b0, c0, d0);
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('aShade', new THREE.BufferAttribute(shade, 1));
      g.setIndex(idx);
      geos.push(g);
      const m = new THREE.ShaderMaterial({
        uniforms: Object.assign({}, SH, { uTop: { value: hex3(topHex) }, uBase: { value: hex3(baseHex) } }),
        vertexShader: MOUNT_VS,
        fragmentShader: MOUNT_FS,
        side: THREE.DoubleSide
      });
      materials.push(m);
      const a = new THREE.Mesh(g, m);
      a.frustumCulled = false;
      world.add(a);
      const b2 = new THREE.Mesh(g, m);
      b2.frustumCulled = false;
      mirror.add(b2);
    }
    makeRidge(-190, 0.012, 0.20, 11, 0x9a6f95, 0xe9a181);
    makeRidge(-150, 0.012, 0.16, 23, 0x7d5a85, 0xd98f7b);
    makeRidge(-115, 0.010, 0.15, 37, 0x5a4574, 0xc87f7a);

    /* ================================================================== */
    /*  Danau                                                              */
    /* ================================================================== */
    const waterGeo = new THREE.PlaneGeometry(1400, 1400, 1, 1);
    waterGeo.rotateX(-Math.PI / 2);
    geos.push(waterGeo);
    const waterMat = new THREE.ShaderMaterial({
      uniforms: Object.assign({}, SH, { uDeep: { value: hex3(0x1e1c40) } }),
      vertexShader: WATER_VS,
      fragmentShader: WATER_FS,
      transparent: true,
      depthWrite: false
    });
    materials.push(waterMat);
    const water = new THREE.Mesh(waterGeo, waterMat);
    water.frustumCulled = false;
    water.renderOrder = 5;
    scene.add(water);

    /* ================================================================== */
    /*  Pulau depan                                                        */
    /* ================================================================== */
    const islandGeo = new THREE.CylinderGeometry(1, 1.06, 1.9, 40, 1);
    geos.push(islandGeo);
    const islandMat = makeSolid(0x1a2e24, { rim: 0.25 }, false);
    const island = new THREE.Mesh(islandGeo, islandMat);
    island.scale.set(40, 1, 15);
    island.position.set(0, 0.3 - 0.95, 10);
    world.add(island);

    /* ================================================================== */
    /*  Jalan batu + tepi                                                  */
    /* ================================================================== */
    const stonePair = pair(0x4a4655, { rim: 0.5 });
    const curbPair = pair(0x3a3646, { rim: 0.6 });
    addMeshBoth(new THREE.BoxGeometry(5.6, 0.35, 134), stonePair, 0, 0.175, -45);
    addMeshBoth(new THREE.BoxGeometry(0.34, 0.3, 134), curbPair, -2.63, 0.5, -45);
    addMeshBoth(new THREE.BoxGeometry(0.34, 0.3, 134), curbPair, 2.63, 0.5, -45);

    const pathGeo = new THREE.PlaneGeometry(5.6, 134, 1, 1);
    pathGeo.rotateX(-Math.PI / 2);
    geos.push(pathGeo);
    const pathMat = new THREE.ShaderMaterial({
      uniforms: Object.assign({}, SH, {
        uStoneA: { value: hex3(0x5a5568) },
        uStoneB: { value: hex3(0x7a7184) }
      }),
      vertexShader: PATH_VS,
      fragmentShader: PATH_FS,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -4
    });
    materials.push(pathMat);
    const pathMesh = new THREE.Mesh(pathGeo, pathMat);
    pathMesh.position.set(0, 0.362, -45);
    world.add(pathMesh);

    /* ================================================================== */
    /*  Gerbang Torii (4 buah) — dengan pantulan                           */
    /* ================================================================== */
    const gateRed = pair(0xc9361f, { rim: 0.8 });
    const gateDark = pair(0x1d1417, { rim: 1.0 });
    const gateParts = [
      part(new THREE.CylinderGeometry(0.34, 0.42, 8.0, 12), gateRed, [{ p: [-3.6, 4.0, 0] }, { p: [3.6, 4.0, 0] }]),
      part(new THREE.CylinderGeometry(0.52, 0.58, 0.9, 12), gateDark, [{ p: [-3.6, 0.45, 0] }, { p: [3.6, 0.45, 0] }]),
      part(new THREE.BoxGeometry(8.7, 0.34, 0.42), gateRed, [{ p: [0, 6.3, 0] }]),
      part(new THREE.BoxGeometry(0.5, 1.5, 0.38), gateRed, [{ p: [0, 7.2, 0] }]),
      part(new THREE.BoxGeometry(10.4, 0.3, 0.72), gateDark, [{ p: [0, 8.15, 0] }]),
      part(new THREE.BoxGeometry(12.2, 0.46, 1.0), gateDark, [{ p: [0, 8.53, 0] }]),
      part(new THREE.BoxGeometry(2.4, 0.46, 1.0), gateDark, [
        { p: [-6.55, 8.78, 0], r: [0, 0, -0.17] },
        { p: [6.55, 8.78, 0], r: [0, 0, 0.17] }
      ])
    ];
    const gateZ = [-24, -42, -62, -84];
    const gateScale = [1.0, 1.08, 1.18, 1.3];
    const gatePl = gateZ.map((z, i) => ({ p: [0, 0, z], r: [0, 0, 0], s: [gateScale[i], gateScale[i], gateScale[i]] }));
    buildInstanced(gateParts, gatePl, world, false);
    buildInstanced(gateParts, gatePl, mirror, true);

    /* ================================================================== */
    /*  Lentera batu — dengan pantulan                                     */
    /* ================================================================== */
    const lanternStone = pair(0x5a566a, { rim: 0.9 });
    const lanternLight = pair(0x000000, { emissive: 0xffa24d, rim: 0.0 });
    const roofGeo = new THREE.ConeGeometry(0.74, 0.42, 4);
    const lanternParts = [
      part(new THREE.CylinderGeometry(0.26, 0.34, 0.32, 8), lanternStone, [{ p: [0, 0.16, 0] }]),
      part(new THREE.CylinderGeometry(0.12, 0.14, 0.8, 8), lanternStone, [{ p: [0, 0.72, 0] }]),
      part(new THREE.BoxGeometry(0.78, 0.1, 0.78), lanternStone, [{ p: [0, 1.17, 0] }]),
      part(new THREE.BoxGeometry(0.44, 0.44, 0.44), lanternLight, [{ p: [0, 1.44, 0] }]),
      part(roofGeo, lanternStone, [{ p: [0, 1.87, 0], r: [0, Math.PI / 4, 0] }]),
      part(new THREE.SphereGeometry(0.09, 8, 6), lanternStone, [{ p: [0, 2.14, 0] }])
    ];
    const lanternPl = [];
    const glowPositions = [];
    for (let z = 12; z >= -108; z -= 8) {
      lanternPl.push({ p: [-1.85, 0.36, z], r: [0, 0, 0], s: [1.1, 1.1, 1.1] });
      lanternPl.push({ p: [1.85, 0.36, z], r: [0, 0, 0], s: [1.1, 1.1, 1.1] });
      glowPositions.push([-1.85, 0.36 + 1.44 * 1.1, z]);
      glowPositions.push([1.85, 0.36 + 1.44 * 1.1, z]);
    }
    buildInstanced(lanternParts, lanternPl, world, false);
    buildInstanced(lanternParts, lanternPl, mirror, true);

    /* ================================================================== */
    /*  Pohon cemara di pulau depan                                        */
    /* ================================================================== */
    const treeLeaf = pair(0x122219, { rim: 1.1 });
    const treeTrunk = pair(0x2a1a16, { rim: 0.4 });
    const treeParts = [
      part(new THREE.CylinderGeometry(0.28, 0.36, 2.2, 7), treeTrunk, [{ p: [0, 1.1, 0] }]),
      part(new THREE.ConeGeometry(2.3, 3.4, 8), treeLeaf, [{ p: [0, 3.4, 0] }]),
      part(new THREE.ConeGeometry(1.8, 3.0, 8), treeLeaf, [{ p: [0, 5.4, 0] }]),
      part(new THREE.ConeGeometry(1.25, 2.6, 8), treeLeaf, [{ p: [0, 7.2, 0] }])
    ];
    const treePl = [];
    (function () {
      const r = rng(77);
      let guard = 0;
      while (treePl.length < 18 && guard < 400) {
        guard++;
        const side = r() < 0.5 ? -1 : 1;
        const x = side * (7 + r() * 23);
        const z = -2 + r() * 24;
        const ex = x / 40;
        const ez = (z - 10) / 15;
        if (ex * ex + ez * ez > 0.78) continue;
        const s = 0.8 + r() * 0.9;
        treePl.push({ p: [x, 0.3, z], r: [0, r() * 6.28, 0], s: [s, s * (0.9 + r() * 0.3), s] });
      }
    })();
    buildInstanced(treeParts, treePl, world, false);

    /* ================================================================== */
    /*  Rumput (instanced, bergoyang di vertex shader)                     */
    /* ================================================================== */
    const grassCount = mobile ? Q.grassMobile : Q.grassDesktop;
    const grassGeo = new THREE.InstancedBufferGeometry();
    grassGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([
      -0.5, 0.0, 0.0,
      0.5, 0.0, 0.0,
      -0.38, 0.5, 0.0,
      0.38, 0.5, 0.0,
      0.0, 1.0, 0.0
    ]), 3));
    grassGeo.setIndex([0, 1, 2, 1, 3, 2, 2, 3, 4]);
    (function () {
      const r = rng(2026);
      const off = new Float32Array(grassCount * 3);
      const prm = new Float32Array(grassCount * 3);
      let n = 0;
      let guard = 0;
      while (n < grassCount && guard < grassCount * 8) {
        guard++;
        let x, z;
        if (r() < 0.55) {
          x = (r() * 2 - 1) * 14;
          z = 2 + r() * 22;
        } else {
          x = (r() * 2 - 1) * 36;
          z = -4 + r() * 28;
        }
        const ex = x / 40;
        const ez = (z - 10) / 15;
        if (ex * ex + ez * ez > 0.92) continue;
        if (Math.abs(x) < 3.0) continue;
        off[n * 3] = x;
        off[n * 3 + 1] = 0.3;
        off[n * 3 + 2] = z;
        prm[n * 3] = 0.45 + r() * r() * 1.2;
        prm[n * 3 + 1] = r() * 6.28;
        prm[n * 3 + 2] = r() * 6.28;
        n++;
      }
      grassGeo.setAttribute('aOffset', new THREE.InstancedBufferAttribute(off, 3));
      grassGeo.setAttribute('aParams', new THREE.InstancedBufferAttribute(prm, 3));
      grassGeo.instanceCount = n;
    })();
    geos.push(grassGeo);
    const grassMat = new THREE.ShaderMaterial({
      uniforms: Object.assign({}, SH, {
        uWind: { value: CONFIG.wind },
        uBase: { value: hex3(0x0d2418) },
        uTip: { value: hex3(0x4e7b3c) }
      }),
      vertexShader: GRASS_VS,
      fragmentShader: GRASS_FS,
      side: THREE.DoubleSide
    });
    materials.push(grassMat);
    const grass = new THREE.Mesh(grassGeo, grassMat);
    grass.frustumCulled = false;
    world.add(grass);

    /* ================================================================== */
    /*  Partikel: halo lentera, kunang-kunang, kelopak sakura              */
    /* ================================================================== */
    const ptsList = [];
    function makePoints(count, gen, seedVal) {
      const r = rng(seedVal);
      const pos = new Float32Array(count * 3);
      const seed = new Float32Array(count * 4);
      for (let i = 0; i < count; i++) {
        const p = gen(i, r);
        pos[i * 3] = p[0]; pos[i * 3 + 1] = p[1]; pos[i * 3 + 2] = p[2];
        seed[i * 4] = r() * 6.28;
        seed[i * 4 + 1] = 0.6 + r() * 0.9;
        seed[i * 4 + 2] = 0.6 + r() * 0.8;
        seed[i * 4 + 3] = r();
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 4));
      geos.push(g);
      return g;
    }
    function addPoints(geo, o, order) {
      const u = Object.assign({}, SH, {
        uScale: uScale,
        uSize: { value: o.size },
        uDrift: { value: o.drift || 0 },
        uFall: { value: o.fall || 0 },
        uWrapH: { value: o.wrapH || 10 },
        uBaseY: { value: o.baseY || 0 },
        uTwinkle: { value: o.twinkle || 0 },
        uColor: { value: hex3(o.color) },
        uOpacity: { value: o.opacity },
        uSharp: { value: o.sharp || 2 }
      });
      const m = new THREE.ShaderMaterial({
        uniforms: u,
        vertexShader: PTS_VS,
        fragmentShader: PTS_FS,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending
      });
      materials.push(m);
      const pts = new THREE.Points(geo, m);
      pts.frustumCulled = false;
      pts.renderOrder = order;
      scene.add(pts);
      ptsList.push({ mat: m, base: o.opacity, pts: pts });
    }

    // halo lentera
    addPoints(makePoints(glowPositions.length, (i) => glowPositions[i], 5), {
      size: 2.8, drift: 0, twinkle: 0.25, color: 0xffa65c, opacity: 0.85, sharp: 2.2
    }, 6);

    // kunang-kunang
    const nFly = mobile ? Q.firefliesMobile : Q.firefliesDesktop;
    addPoints(makePoints(nFly, (i, r) => [(r() * 2 - 1) * 16, 0.5 + r() * 4.5, 18 - r() * 88], 9), {
      size: 0.16, drift: 1.2, twinkle: 0.85, color: 0xffd98a, opacity: 0.95, sharp: 2.0
    }, 7);

    // kelopak sakura
    const nPet = mobile ? Q.petalsMobile : Q.petalsDesktop;
    addPoints(makePoints(nPet, (i, r) => [(r() * 2 - 1) * 18, 0.4 + r() * 9, 18 - r() * 80], 13), {
      size: 0.14, drift: 0.8, fall: 0.35, wrapH: 9, baseY: 0.4, twinkle: 0.35, color: 0xffc8d6, opacity: 0.8, sharp: 1.4
    }, 8);

    /* ================================================================== */
    /*  Ukuran layar, scroll, pointer                                      */
    /* ================================================================== */
    let vw = 0;
    let vh = 0;
    let baseFov = C.fovLandscape;
    let maxScroll = 1;
    let scrollY = window.pageYOffset || document.documentElement.scrollTop || 0;

    function resize(force) {
      const w = Math.max(1, window.innerWidth);
      const h = Math.max(1, window.innerHeight);
      if (!force && w === vw && h === vh) return;
      vw = w;
      vh = h;
      renderer.setPixelRatio(pixelRatio);
      renderer.setSize(vw, vh, false);
      const aspect = vw / vh;
      camera.aspect = aspect;
      baseFov = aspect >= 1 ? C.fovLandscape : C.fovLandscape + (1 - aspect) * C.fovPortraitExtra;
      camera.fov = baseFov;
      camera.updateProjectionMatrix();
      updateScrollMax();
    }
    function updateScrollMax() {
      maxScroll = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
    }
    function onScroll() {
      scrollY = window.pageYOffset || document.documentElement.scrollTop || 0;
    }

    on(window, 'resize', () => resize(false), { passive: true });
    on(window, 'scroll', onScroll, { passive: true });
    let ro = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => updateScrollMax());
      ro.observe(document.body);
      ro.observe(document.documentElement);
    }

    // pointer: mouse, sentuhan, dan kemiringan HP
    const inp = { px: 0, py: 0, active: false, ox: 0, oy: 0, hasOrient: false };
    on(window, 'mousemove', (e) => {
      inp.px = (e.clientX / window.innerWidth) * 2 - 1;
      inp.py = (e.clientY / window.innerHeight) * 2 - 1;
      inp.active = true;
    }, { passive: true });
    on(document, 'mouseleave', () => { inp.active = false; });
    function onTouch(e) {
      const t = e.touches && e.touches[0];
      if (!t) return;
      inp.px = (t.clientX / window.innerWidth) * 2 - 1;
      inp.py = ((t.clientY / window.innerHeight) * 2 - 1) * 0.3;
      inp.active = true;
    }
    on(window, 'touchstart', onTouch, { passive: true });
    on(window, 'touchmove', onTouch, { passive: true });
    on(window, 'touchend', () => { inp.active = false; }, { passive: true });
    on(window, 'touchcancel', () => { inp.active = false; }, { passive: true });

    let o0 = null;
    function onOrient(e) {
      if (e.gamma == null || e.beta == null) return;
      if (!o0) o0 = { g: e.gamma, b: e.beta };
      o0.g += (e.gamma - o0.g) * 0.004;   // kalibrasi pelan: pusat otomatis menyesuaikan
      o0.b += (e.beta - o0.b) * 0.004;
      inp.ox = clamp((e.gamma - o0.g) / PT.tiltRange, -1, 1);
      inp.oy = clamp((e.beta - o0.b) / PT.tiltRange, -1, 1);
      inp.hasOrient = true;
    }
    const DOE = window.DeviceOrientationEvent;
    if (DOE && isCoarse) {
      if (typeof DOE.requestPermission === 'function') {
        on(window, 'touchend', function askOrient() {
          try {
            DOE.requestPermission().then((s) => {
              if (s === 'granted') on(window, 'deviceorientation', onOrient, { passive: true });
            }).catch(() => {});
          } catch (err) { /* abaikan */ }
        }, { once: true, passive: true });
      } else {
        on(window, 'deviceorientation', onOrient, { passive: true });
      }
    }

    /* ================================================================== */
    /*  Loop                                                               */
    /* ================================================================== */
    let rafId = 0;
    let lastT = 0;
    let time = 0;
    let introT = 0;
    let started = false;
    let disposed = false;
    let userPaused = false;
    let frames = 0;
    let emaDt = 1 / 60;
    let firstDone = false;

    resize(true);
    let sp = clamp(scrollY / maxScroll, 0, 1);
    const spV = { v: 0 };
    const ixS = { v: 0 };
    const iyS = { v: 0 };
    let ix = 0;
    let iy = 0;
    let rx = 0;
    let ry = 0;
    let fovKick = 0;

    function pathAt(p) {
      return {
        x: Math.sin(p * 3.4) * C.swayX * Math.sin(p * Math.PI),
        y: C.height + C.yRise * p,
        z: lerp(C.zStart, C.zEnd, p)
      };
    }

    function tick(dt) {
      time += dt * (reduceMotion ? 0.3 : 1);
      SH.uTime.value = time;
      const motionK = reduceMotion ? 0.4 : 1;
      const pk = reduceMotion ? 0.35 : 1;

      /* scroll -> progres 0..1, diluncurkan dengan damping kritis */
      const target = clamp(scrollY / maxScroll, 0, 1);
      sp = smoothDamp(sp, target, spV, C.scrollSmoothTime, dt);
      sp = clamp(sp, 0, 1);
      if (Math.abs(sp - target) < 0.00002 && Math.abs(spV.v) < 0.0002) { sp = target; spV.v = 0; }

      /* intro */
      let introE = 1;
      if (CONFIG.introSeconds > 0 && !reduceMotion) {
        introT += dt;
        const k = clamp(introT / CONFIG.introSeconds, 0, 1);
        introE = 1 - Math.pow(1 - k, 3);
      }

      /* pointer: tahap 1 (posisi) lalu tahap 2 (rotasi menyusul lebih lambat) */
      let tx = 0;
      let ty = 0;
      if (inp.active) { tx = inp.px; ty = inp.py; }
      else if (inp.hasOrient) { tx = inp.ox; ty = inp.oy; }
      ix = smoothDamp(ix, tx, ixS, PT.smoothTime, dt);
      iy = smoothDamp(iy, ty, iyS, PT.smoothTime, dt);
      const lag = 1 - Math.exp(-dt * PT.rotLag);
      rx += (ix - rx) * lag;
      ry += (iy - ry) * lag;

      /* kamera menyusuri kedalaman */
      const path = pathAt(sp);
      const dolly = (1 - introE) * CONFIG.introDolly;
      camera.position.set(
        path.x + ix * PT.shift * pk + Math.sin(time * 0.13) * PT.breath,
        path.y - iy * PT.shift * 0.55 * pk + Math.sin(time * 0.17) * PT.breath * 0.6,
        path.z + dolly
      );
      camera.rotation.set(
        C.pitch - ry * PT.pitch * pk,
        -rx * PT.yaw * pk,
        -rx * PT.roll * pk
      );

      /* sensasi kecepatan: FOV melebar saat scroll cepat */
      const velZ = Math.abs(spV.v) * (C.zStart - C.zEnd);
      const kickTarget = (reduceMotion || !C.fovKick) ? 0 : Math.min(velZ * C.fovKick, C.fovKickMax);
      fovKick += (kickTarget - fovKick) * (1 - Math.exp(-dt * 5));
      const fov = baseFov + fovKick;
      camera.fov = fov;
      camera.updateProjectionMatrix();
      uScale.value = (vh * pixelRatio * 0.5) / Math.tan((fov * Math.PI / 180) * 0.5);

      /* langit & danau mengikuti kamera (tampak tak berujung) */
      sky.position.copy(camera.position);
      water.position.set(camera.position.x, 0, camera.position.z);

      grassMat.uniforms.uWind.value = CONFIG.wind * motionK;

      /* partikel muncul pelan saat intro */
      const fade = smooth01((introE - 0.3) / 0.7);
      for (let i = 0; i < ptsList.length; i++) {
        ptsList[i].mat.uniforms.uOpacity.value = ptsList[i].base * fade;
      }

      renderer.render(scene, camera);
    }

    function onFirstFrame() {
      if (firstDone) return;
      firstDone = true;
      document.documentElement.classList.remove('scene3d-loading');
      document.documentElement.classList.add('scene3d-ready');
      canvas.style.transition = 'opacity ' + CONFIG.fadeInMs + 'ms ease';
      requestAnimationFrame(() => { canvas.style.opacity = '1'; });
      if (loader) requestAnimationFrame(() => loader.classList.add('is-ready'));
      try { window.dispatchEvent(new CustomEvent('scene3d:ready')); } catch (e) { /* abaikan */ }
      resolveReady(true);
    }

    function loop(now) {
      rafId = requestAnimationFrame(loop);
      let dt = (now - lastT) / 1000;
      lastT = now;
      if (!(dt > 0)) return;
      const rawDt = Math.min(dt, 0.25);
      dt = Math.min(dt, 0.05);

      /* kualitas adaptif: turunkan DPR bila perangkat lambat */
      frames++;
      if (frames > 40) {
        emaDt += (rawDt - emaDt) * 0.06;
        if (frames % 90 === 0 && emaDt > 0.027 && pixelRatio > CONFIG.minPixelRatio + 0.01) {
          pixelRatio = Math.max(CONFIG.minPixelRatio, pixelRatio - 0.25);
          resize(true);
          emaDt = 1 / 60;
        }
      }
      tick(dt);
    }

    function start() {
      if (rafId || disposed || userPaused || document.hidden) return;
      lastT = performance.now();
      rafId = requestAnimationFrame(loop);
    }
    function stop() {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = 0;
    }

    on(document, 'visibilitychange', () => {
      if (document.hidden) stop();
      else if (started) start();
    });
    on(canvas, 'webglcontextlost', (e) => { e.preventDefault(); stop(); });
    on(canvas, 'webglcontextrestored', () => { resize(true); if (started) start(); });

    /* ---- Frame pertama (sinkron) lalu mulai loop ---- */
    try {
      tick(1 / 60);
    } catch (err) {
      showLoaderError('Render gagal: ' + (err && err.message));
      resolveReady(false);
      exposeStub();
      return;
    }
    started = true;
    onFirstFrame();
    start();

    /* ================================================================== */
    /*  API publik                                                         */
    /* ================================================================== */
    function dispose() {
      disposed = true;
      stop();
      listeners.forEach((l) => l[0].removeEventListener(l[1], l[2], l[3]));
      if (ro) ro.disconnect();
      geos.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
      renderer.dispose();
    }

    window.Scene3D = {
      pause: () => { userPaused = true; stop(); },
      resume: () => { userPaused = false; if (started) start(); },
      dispose: dispose,
      ready: readyPromise,
      config: CONFIG
    };
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
