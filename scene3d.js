(function () {
  'use strict';

  const CONFIG = {
    canvasId: 'bg-3d',
    loaderId: 'sceneLoader',
    maxPixelRatio: 1.5,
    minPixelRatio: 1,
    applyCanvasStyles: true,
    fadeInMs: 700,
    idleFps: 30,
    camera: {
      fovLandscape: 50,
      fovPortraitExtra: 28,
      near: 0.3,
      far: 560,
      scrollSmoothTime: 0.5,
      keyframes: [
        { t: 0.00, pos: [14.0, 4.6, 27.0], look: [2.3, 6.4, -11.2] },
        { t: 0.14, pos: [10.4, 4.5, 15.5], look: [0.6, 6.0, -26.0] },
        { t: 0.23, pos: [1.9, 3.5, 4.6], look: [-1.0, 6.2, -40.0] },
        { t: 0.29, pos: [-0.9, 3.1, -6.0], look: [0.0, 7.0, -42.0] },
        { t: 0.36, pos: [0.0, 3.2, -19.5], look: [0.0, 7.8, -42.0] },
        { t: 0.50, pos: [0.0, 5.2, -30.5], look: [0.0, 8.0, -44.0] },
        { t: 0.65, pos: [0.0, 7.1, -39.6], look: [0.0, 7.4, -54.0] },
        { t: 0.74, pos: [0.0, 7.1, -45.2], look: [0.0, 7.7, -62.0] },
        { t: 0.83, pos: [0.9, 7.1, -48.0], look: [-6.5, 7.7, -56.5] },
        { t: 0.92, pos: [-0.8, 7.1, -49.8], look: [5.6, 7.9, -59.0] },
        { t: 1.00, pos: [0.0, 7.15, -50.6], look: [0.0, 7.55, -62.0] }
      ]
    },
    quality: {
      grassDesktop: 3200, grassMobile: 1700,
      rocksDesktop: 150, rocksMobile: 100
    },
    cloudSpeed: 0.006,
    fogDensity: 0.0058
  };

  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const smooth01 = (t) => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
  const sstep = (a, b, v) => smooth01((v - a) / (b - a));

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

  function makeTrack(keys, pick) {
    const n = keys.length;
    const xs = keys.map((k) => k.t);
    const ys = keys.map(pick);
    const d = [];
    for (let i = 0; i < n - 1; i++) d.push((ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]));
    const m = ys.map((_, i) => {
      if (i === 0) return d[0];
      if (i === n - 1) return 0;
      if (d[i - 1] * d[i] <= 0) return 0;
      const w1 = 2 * (xs[i + 1] - xs[i]) + (xs[i] - xs[i - 1]);
      const w2 = (xs[i + 1] - xs[i]) + 2 * (xs[i] - xs[i - 1]);
      return (w1 + w2) / (w1 / d[i - 1] + w2 / d[i]);
    });
    return function (t) {
      t = clamp(t, xs[0], xs[n - 1]);
      let i = 0;
      while (i < n - 2 && t > xs[i + 1]) i++;
      const h = xs[i + 1] - xs[i];
      const u = (t - xs[i]) / h;
      const u2 = u * u;
      const u3 = u2 * u;
      return (2 * u3 - 3 * u2 + 1) * ys[i] + (u3 - 2 * u2 + u) * h * m[i]
        + (-2 * u3 + 3 * u2) * ys[i + 1] + (u3 - u2) * h * m[i + 1];
    };
  }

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
  return uFogColor + uSunColor * (pow(sd, 6.0) * 0.22 + pow(sd, 64.0) * 0.35);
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
  float a = smoothstep(0.0, 0.24, hp);
  float b = smoothstep(0.14, 0.72, hp);
  vec3 col = mix(mix(uFogColor, uMid, a), uZenith, b);
  float sd = max(dot(d, uSunDir), 0.0);
  col += uSunColor * (pow(sd, 6.0) * 0.20 + pow(sd, 64.0) * 0.35 + pow(sd, 1400.0) * 3.0);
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
uniform float uCloudSpeed;
uniform vec3 uMoonDir;
varying vec3 vDir;

float hash31(vec3 p){
  p = fract(p * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}
float cloudNoise(vec2 uv){
  return vnoise(uv * vec2(1.2, 3.2)) * 0.55
       + vnoise(uv * vec2(2.6, 6.8) + 3.7) * 0.30
       + vnoise(uv * vec2(5.8, 14.0) + 9.1) * 0.15;
}
void main(){
  vec3 d = normalize(vDir);
  vec3 col = skyBase(d);
  float sd = max(dot(d, uSunDir), 0.0);

  vec2 base = d.xz / (max(d.y, 0.0) + 0.28) * 1.4;
  float n1 = cloudNoise(base + vec2(uTime * uCloudSpeed, 0.0));
  float n2 = cloudNoise(base * 1.9 + vec2(11.3 + uTime * uCloudSpeed * 1.7, 4.1));
  float c1 = smoothstep(0.50, 0.80, n1) * smoothstep(0.015, 0.09, d.y) * (1.0 - smoothstep(0.28, 0.58, d.y));
  float c2 = smoothstep(0.55, 0.82, n2) * smoothstep(0.05, 0.16, d.y) * (1.0 - smoothstep(0.34, 0.70, d.y));

  vec3 cell = floor(d * 95.0);
  float h = hash31(cell);
  if (h > 0.965) {
    vec3 jit = vec3(hash31(cell + 7.1), hash31(cell + 13.7), hash31(cell + 21.3)) - 0.5;
    vec3 sp = normalize(cell + 0.5 + jit * 0.5);
    float r = 0.0014 + 0.0012 * hash31(cell + 3.3);
    float star = 1.0 - smoothstep(r * 0.35, r, length(d - sp));
    float tw = 0.72 + 0.28 * sin(uTime * (0.7 + hash31(cell + 5.5) * 1.5) + h * 400.0);
    col += vec3(1.0, 0.93, 0.86) * star * tw * smoothstep(0.12, 0.42, d.y) * (1.0 - max(c1, c2));
  }

  float md = length(d - uMoonDir);
  float disc = 1.0 - smoothstep(0.0225, 0.0245, md);
  float cut = smoothstep(0.0200, 0.0228, length(d - normalize(uMoonDir + vec3(0.0125, 0.0070, 0.0))));
  col += vec3(1.0, 0.80, 0.64) * exp(-md * 34.0) * 0.16;
  col = mix(col, vec3(1.0, 0.93, 0.80), disc * cut);

  vec3 lowCol = mix(uMid * 0.78, uSunColor, pow(sd, 2.5) * 0.80 + 0.12);
  vec3 highCol = mix(uZenith * 1.25, uMid * 1.05 + uSunColor * 0.12, 0.55 + 0.45 * sd);
  col = mix(col, highCol, c2 * 0.55);
  col = mix(col, lowCol, c1 * 0.66);
  col += (hash21(gl_FragCoord.xy) - 0.5) * (2.0 / 255.0);
  gl_FragColor = vec4(col, 1.0);
}
`;

  const SOLID_VS = `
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
  vWorld = wp.xyz;
  vNormal = normalize(mat3(modelMatrix) * ln);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

  const SOLID_FS = GLSL_COMMON + `
uniform vec3 uColor;
uniform vec3 uEmissive;
uniform float uRim;
uniform float uPattern;
uniform float uInterior;
uniform vec3 uAmbS;
uniform vec3 uAmbG;
uniform vec3 uFillDir;
uniform vec3 uFillColor;
uniform vec3 uLampA;
uniform vec3 uLampB;
uniform vec3 uLampColor;
varying vec3 vWorld;
varying vec3 vNormal;

float lineAt(float v, float w){
  float f = fract(v);
  return 1.0 - smoothstep(w * 0.5, w, min(f, 1.0 - f));
}
vec3 surface(vec3 base, vec3 p, vec3 n){
  vec2 q = abs(n.y) > 0.6 ? p.xz : (abs(n.x) > abs(n.z) ? p.zy : p.xy);
  if (uPattern > 0.5 && uPattern < 1.5) {
    base *= 0.82 + 0.36 * (vnoise(q * 1.7) * 0.65 + vnoise(q * 6.0) * 0.35);
  } else if (uPattern > 1.5 && uPattern < 2.5) {
    vec2 w = abs(n.y) > 0.6 ? p.xz : q;
    float plank = floor(w.x * 1.6);
    float grain = vnoise(vec2(w.x * 14.0, w.y * 0.9 + hash21(vec2(plank, 1.0)) * 9.0));
    base *= 0.80 + 0.20 * grain + 0.18 * hash21(vec2(plank, 3.0));
    base *= 1.0 - 0.35 * lineAt(w.x * 1.6, 0.05);
  } else if (uPattern > 2.5 && uPattern < 3.5) {
    float row = floor(p.z / 3.2);
    vec2 m = vec2((p.x + mod(row, 2.0) * 0.8) / 1.6, p.z / 3.2);
    base *= 0.92 + 0.12 * vnoise(vec2(p.x * 18.0, p.z * 2.5));
    float edge = max(lineAt(m.x, 0.07), lineAt(m.y, 0.035));
    base = mix(base, vec3(0.13, 0.10, 0.09), edge);
  } else if (uPattern > 3.5 && uPattern < 4.5) {
    float u = abs(n.x) > abs(n.z) ? p.z : p.x;
    base *= 0.80 + 0.30 * abs(sin(u * 7.0));
  } else if (uPattern > 4.5 && uPattern < 5.5) {
    float row = floor(q.y * 1.35);
    float u = q.x * 0.72 + hash21(vec2(row, 5.0)) * 3.0;
    float cellId = hash21(vec2(floor(u), row));
    base *= 0.78 + 0.34 * cellId + 0.14 * vnoise(q * 4.0);
    base *= 1.0 - 0.42 * max(lineAt(q.y * 1.35, 0.09), lineAt(u, 0.05));
  }
  return base;
}
void main(){
  vec3 n = normalize(vNormal);
  if (!gl_FrontFacing) n = -n;
  vec3 V = normalize(cameraPosition - vWorld);
  vec3 base = surface(uColor, vWorld, n);
  vec3 col;
  if (uInterior > 0.5) {
    vec3 light = vec3(0.30, 0.20, 0.19) + vec3(0.07, 0.04, 0.02) * n.y;
    vec3 la = uLampA - vWorld;
    vec3 lb = uLampB - vWorld;
    float da = length(la);
    float db = length(lb);
    light += uLampColor * (0.35 + 0.65 * max(dot(n, la / da), 0.0)) / (1.0 + 0.085 * da * da);
    light += uLampColor * (0.35 + 0.65 * max(dot(n, lb / db), 0.0)) / (1.0 + 0.085 * db * db);
    float nearWin = exp(-max(vWorld.z + 61.8, 0.0) * 0.30);
    light += uSunColor * nearWin * max(n.y, 0.0) * 0.34;
    col = base * light + uEmissive;
  } else {
    float hemi = n.y * 0.5 + 0.5;
    vec3 amb = mix(uAmbG, uAmbS, hemi);
    float ndl = max(dot(n, uSunDir), 0.0);
    float fillK = max(dot(n, uFillDir), 0.0);
    float rim = pow(1.0 - max(dot(n, V), 0.0), 3.0) * smoothstep(-0.3, 0.7, dot(n, uSunDir));
    col = base * (amb + uSunColor * ndl * 0.8 + uFillColor * fillK) + uSunColor * rim * uRim + uEmissive;
    col = applyFog(col, vWorld);
  }
  col += (hash21(gl_FragCoord.xy) - 0.5) * (1.5 / 255.0);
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
varying vec3 vWorld;
void main(){
  float n = vnoise(vWorld.xz * 1.3) * 0.6 + vnoise(vWorld.xz * 5.5) * 0.4;
  vec3 col = mix(uStoneA, uStoneB, n) * (uAmbS * 1.25 + uSunColor * 0.12);
  col = applyFog(col, vWorld);
  gl_FragColor = vec4(col, 1.0);
}
`;

  const MOUNT_VS = `
varying vec3 vWorld;
void main(){
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

  const MOUNT_FS = GLSL_COMMON + GLSL_SKY + `
uniform vec3 uColor;
uniform float uHaze;
uniform float uTop;
varying vec3 vWorld;
void main(){
  vec3 v = normalize(vWorld - cameraPosition);
  vec3 dh = normalize(vec3(v.x, 0.0, v.z - 0.0001));
  float low = 1.0 - smoothstep(0.0, uTop, vWorld.y);
  vec3 col = uColor * (0.92 + 0.16 * vnoise(vWorld.xy * 0.12));
  col = mix(col, hazeAt(dh), clamp(uHaze + low * 0.36, 0.0, 1.0));
  col += (hash21(gl_FragCoord.xy) - 0.5) * (2.0 / 255.0);
  gl_FragColor = vec4(col, 1.0);
}
`;

  const GRASS_VS = `
varying vec3 vWorld;
varying float vTip;
void main(){
  vec4 lp = vec4(position, 1.0);
  #ifdef USE_INSTANCING
    lp = instanceMatrix * lp;
  #endif
  vec4 wp = modelMatrix * lp;
  vWorld = wp.xyz;
  vTip = clamp(position.y, 0.0, 1.0);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

  const GRASS_FS = GLSL_COMMON + `
uniform vec3 uRoot;
uniform vec3 uTip;
varying vec3 vWorld;
varying float vTip;
void main(){
  vec3 col = mix(uRoot, uTip, vTip * vTip);
  col = applyFog(col, vWorld);
  gl_FragColor = vec4(col, 1.0);
}
`;

  const PTS_VS = `
uniform float uSize;
varying vec2 vUvC;
void main(){
  vUvC = position.xy * 2.0;
  vec4 mv = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
  mv.xyz -= normalize(mv.xyz) * 0.55;
  mv.xy += position.xy * uSize;
  gl_Position = projectionMatrix * mv;
}
`;

  const PTS_FS = `
uniform vec3 uColor;
uniform float uAlpha;
varying vec2 vUvC;
void main(){
  float r = length(vUvC);
  float a = pow(max(1.0 - r, 0.0), 2.2) * uAlpha;
  gl_FragColor = vec4(uColor, a);
}
`;

  let resolveReady;
  const readyPromise = new Promise((res) => { resolveReady = res; });

  function hideLoader() {
    const el = document.getElementById(CONFIG.loaderId);
    if (!el) return;
    el.classList.add('is-ready');
    el.setAttribute('aria-hidden', 'true');
    el.style.pointerEvents = 'none';
    setTimeout(() => { el.style.display = 'none'; }, 900);
  }

  function fail(reason) {
    console.warn('[Scene3D] ' + reason);
    hideLoader();
    resolveReady(false);
    window.Scene3D = {
      pause: function () {}, resume: function () {}, dispose: function () {},
      ready: readyPromise, config: CONFIG
    };
  }

  function init() {
    const canvas = document.getElementById(CONFIG.canvasId);
    if (!window.THREE) return fail('THREE belum dimuat');
    if (!canvas) return fail('canvas #' + CONFIG.canvasId + ' tidak ditemukan');
    const THREE = window.THREE;
    const C = CONFIG.camera;

    let renderer;
    try {
      renderer = new THREE.WebGLRenderer({ canvas: canvas, antialias: true, alpha: false, powerPreference: 'high-performance' });
    } catch (err) {
      return fail('WebGL tidak tersedia');
    }

    const isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) || Math.min(window.innerWidth, window.innerHeight) < 640;
    const motionQuery = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
    let reduced = !!(motionQuery && motionQuery.matches);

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

    const pixelRatio = clamp(window.devicePixelRatio || 1, CONFIG.minPixelRatio, CONFIG.maxPixelRatio);

    const listeners = [];
    function on(target, type, fn, opts) {
      target.addEventListener(type, fn, opts);
      listeners.push([target, type, fn, opts]);
    }
    const geos = [];
    const materials = [];
    const instanced = [];

    const V3 = (r, g, b) => new THREE.Vector3(r, g, b);
    const hex3 = (h) => V3(((h >> 16) & 255) / 255, ((h >> 8) & 255) / 255, (h & 255) / 255);

    const sunDir = new THREE.Vector3(0.04, 0.085, -1).normalize();
    const SH = {
      uTime: { value: 0 },
      uSunDir: { value: sunDir },
      uSunColor: { value: hex3(0xffc27f) },
      uFogColor: { value: hex3(0xf3a57e) },
      uFogDensity: { value: CONFIG.fogDensity },
      uMid: { value: hex3(0xb2698c) },
      uZenith: { value: hex3(0x2f2b66) },
      uAmbS: { value: V3(0.42, 0.33, 0.50) },
      uAmbG: { value: V3(0.20, 0.13, 0.17) },
      uFillDir: { value: new THREE.Vector3(0.35, 0.45, 1.0).normalize() },
      uFillColor: { value: V3(0.36, 0.27, 0.38) },
      uCloudSpeed: { value: CONFIG.cloudSpeed },
      uMoonDir: { value: new THREE.Vector3(-0.085, 0.43, -0.90).normalize() },
      uLampA: { value: V3(-1.55, 8.95, -57.2) },
      uLampB: { value: V3(1.55, 8.95, -57.2) },
      uLampColor: { value: V3(1.30, 0.80, 0.42) }
    };

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(C.fovLandscape, 1, C.near, C.far);
    renderer.setClearColor(new THREE.Color(0x2f2b66), 1);
    const world = new THREE.Group();
    scene.add(world);

    const matCache = {};
    function makeSolid(colorHex, o) {
      o = o || {};
      const key = [colorHex, o.emissive || 0, o.rim === undefined ? 0.35 : o.rim, o.pattern || 0, o.interior ? 1 : 0].join('|');
      if (matCache[key]) return matCache[key];
      const u = Object.assign({}, SH, {
        uColor: { value: hex3(colorHex) },
        uEmissive: { value: o.emissive ? hex3(o.emissive) : V3(0, 0, 0) },
        uRim: { value: o.rim === undefined ? 0.35 : o.rim },
        uPattern: { value: o.pattern || 0 },
        uInterior: { value: o.interior ? 1 : 0 }
      });
      const m = new THREE.ShaderMaterial({ uniforms: u, vertexShader: SOLID_VS, fragmentShader: SOLID_FS, side: THREE.DoubleSide });
      materials.push(m);
      matCache[key] = m;
      return m;
    }
    function rawMat(vs, fs, uniforms, extra) {
      const m = new THREE.ShaderMaterial(Object.assign({
        uniforms: Object.assign({}, SH, uniforms || {}),
        vertexShader: vs,
        fragmentShader: fs
      }, extra || {}));
      materials.push(m);
      return m;
    }

    const _m = new THREE.Matrix4();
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

    const buckets = new Map();
    function put(mat, geo, p, r, s) {
      let g = geo;
      if (geo.index) {
        g = geo.toNonIndexed();
        geo.dispose();
      }
      g.applyMatrix4(composeM(_m, p || [0, 0, 0], r || [0, 0, 0], s || [1, 1, 1]));
      let b = buckets.get(mat);
      if (!b) { b = { pos: [], nor: [] }; buckets.set(mat, b); }
      const pa = g.getAttribute('position').array;
      const na = g.getAttribute('normal').array;
      for (let i = 0; i < pa.length; i++) { b.pos.push(pa[i]); b.nor.push(na[i]); }
      g.dispose();
    }
    function box(mat, w, h, d, x, y, z, r) {
      put(mat, new THREE.BoxGeometry(w, h, d), [x, y, z], r);
    }
    function span(mat, x0, x1, y0, y1, z0, z1) {
      box(mat, x1 - x0, y1 - y0, z1 - z0, (x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
    }
    function cyl(mat, rt, rb, h, seg, x, y, z, r) {
      put(mat, new THREE.CylinderGeometry(rt, rb, h, seg), [x, y, z], r);
    }
    function flushBuckets() {
      buckets.forEach((b, mat) => {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
        g.setAttribute('normal', new THREE.Float32BufferAttribute(b.nor, 3));
        geos.push(g);
        world.add(new THREE.Mesh(g, mat));
      });
      buckets.clear();
    }
    function triGeo(verts) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
      g.computeVertexNormals();
      return g;
    }
    function quad(out, a, b, c, d) {
      out.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
      out.push(a[0], a[1], a[2], c[0], c[1], c[2], d[0], d[1], d[2]);
    }
    function part(geo, mat, locals) {
      geos.push(geo);
      return { geo: geo, mat: mat, locals: locals };
    }
    function buildInstanced(parts, placements, parent) {
      if (!placements.length) return;
      parts.forEach((pt) => {
        const lms = pt.locals.map((l) => composeM(new THREE.Matrix4(), l.p || [0, 0, 0], l.r || [0, 0, 0], l.s || [1, 1, 1]));
        const mesh = new THREE.InstancedMesh(pt.geo, pt.mat, placements.length * lms.length);
        let idx = 0;
        placements.forEach((pl) => {
          composeM(_m, pl.p, pl.r || [0, 0, 0], pl.s || [1, 1, 1]);
          lms.forEach((lm) => {
            _m2.multiplyMatrices(_m, lm);
            mesh.setMatrixAt(idx++, _m2);
          });
        });
        mesh.instanceMatrix.needsUpdate = true;
        mesh.frustumCulled = false;
        parent.add(mesh);
        instanced.push(mesh);
      });
    }

    const trackPos = [0, 1, 2].map((i) => makeTrack(C.keyframes, (k) => k.pos[i]));
    const trackLook = [0, 1, 2].map((i) => makeTrack(C.keyframes, (k) => k.look[i]));
    const camSamples = [];
    for (let i = 0; i <= 160; i++) {
      camSamples.push([trackPos[0](i / 160), trackPos[1](i / 160), trackPos[2](i / 160)]);
    }
    function nearCameraPath(x, y, z, radius) {
      for (let i = 0; i < camSamples.length; i++) {
        const c = camSamples[i];
        const dx = c[0] - x;
        const dz = c[2] - z;
        if (dx * dx + dz * dz < radius * radius && y > c[1] - 1.25) return true;
      }
      return false;
    }

    const start = C.keyframes[0];
    const fLen = Math.hypot(start.look[0] - start.pos[0], start.look[2] - start.pos[2]);
    const fwdX = (start.look[0] - start.pos[0]) / fLen;
    const fwdZ = (start.look[2] - start.pos[2]) / fLen;
    const rightX = -fwdZ;
    const rightZ = fwdX;
    function fromStartView(depth, side) {
      return [start.pos[0] + fwdX * depth + rightX * side, start.pos[2] + fwdZ * depth + rightZ * side];
    }

    const pathX = (z) => 16.2 * sstep(-1, 24, z);

    function bump(x, z, depth, side, rd, rs, amp) {
      const dx = x - start.pos[0];
      const dz = z - start.pos[2];
      const d = (dx * fwdX + dz * fwdZ - depth) / rd;
      const s = (dx * rightX + dz * rightZ - side) / rs;
      return amp * Math.exp(-(d * d + s * s));
    }
    function groundY(x, z) {
      const roll = Math.sin(x * 0.21 + z * 0.13) * 0.35 + Math.sin(x * 0.47 - z * 0.31) * 0.18
        + Math.sin(x * 1.13 + z * 0.97) * 0.07 + 0.32;
      let h = roll
        + bump(x, z, 11.0, -3.3, 4.8, 2.6, 3.3)
        + bump(x, z, 16.0, -10.0, 8.0, 5.5, 3.6)
        + bump(x, z, 7.0, -3.0, 3.4, 2.2, 0.8);
      h += sstep(18, 46, Math.abs(x)) * (2.4 + Math.sin(z * 0.11 + x * 0.07) * 1.4);
      h *= sstep(1.8, 4.4, Math.abs(x - pathX(z)));
      const castle = (1 - sstep(15, 21, Math.abs(x))) * (1 - sstep(-26, -20, z)) * sstep(-76, -68, z);
      h *= 1 - castle;
      return h - 0.04;
    }

    const skyGeo = new THREE.SphereGeometry(300, 32, 20);
    geos.push(skyGeo);
    const sky = new THREE.Mesh(skyGeo, rawMat(SKY_VS, SKY_FS, null, { side: THREE.BackSide, depthTest: false, depthWrite: false }));
    sky.frustumCulled = false;
    sky.renderOrder = -10;
    scene.add(sky);

    function makeRidge(z, baseH, amp, seed, colorHex, haze, top) {
      const R = rng(seed);
      const o1 = R() * 10;
      const o2 = R() * 10;
      const o3 = R() * 10;
      const verts = [];
      const N = 150;
      const heightAt = (x) => {
        const peaks = Math.abs(Math.sin(x * 0.019 + o1)) * 0.55 + Math.abs(Math.sin(x * 0.043 + o2)) * 0.30
          + Math.sin(x * 0.117 + o3) * 0.07;
        const dip = 1 - 0.38 * Math.exp(-(x / 55) * (x / 55));
        return (baseH + amp * peaks) * dip + (R() - 0.5) * amp * 0.05;
      };
      let px = -420;
      let ph = heightAt(px);
      for (let i = 1; i <= N; i++) {
        const x = -420 + (840 * i) / N;
        const h = heightAt(x);
        quad(verts, [px, -12, z], [x, -12, z], [x, h, z], [px, ph, z]);
        px = x;
        ph = h;
      }
      const g = triGeo(verts);
      geos.push(g);
      const m = rawMat(MOUNT_VS, MOUNT_FS, {
        uColor: { value: hex3(colorHex) },
        uHaze: { value: haze },
        uTop: { value: top }
      }, { side: THREE.DoubleSide });
      const mesh = new THREE.Mesh(g, m);
      mesh.frustumCulled = false;
      world.add(mesh);
    }
    makeRidge(-250, 24, 40, 11, 0x6d4a78, 0.30, 46);
    makeRidge(-190, 12, 24, 29, 0x4d315c, 0.16, 28);
    makeRidge(-132, 3, 14, 47, 0x2e1d3b, 0.08, 15);

    (function terrain() {
      const verts = [];
      const xs = [];
      const zs = [];
      for (let x = -150; x < -40; x += 6) xs.push(x);
      for (let x = -40; x < 40; x += 1.25) xs.push(x);
      for (let x = 40; x <= 154; x += 6) xs.push(x);
      for (let z = -140; z < -80; z += 5) zs.push(z);
      for (let z = -80; z < 36; z += 1.25) zs.push(z);
      for (let z = 36; z <= 66; z += 3) zs.push(z);
      const pt = (x, z) => [x, groundY(x, z), z];
      for (let i = 0; i < xs.length - 1; i++) {
        for (let j = 0; j < zs.length - 1; j++) {
          quad(verts, pt(xs[i], zs[j + 1]), pt(xs[i + 1], zs[j + 1]), pt(xs[i + 1], zs[j]), pt(xs[i], zs[j]));
        }
      }
      put(makeSolid(0x281c2b, { pattern: 1, rim: 0.03 }), triGeo(verts));
    })();

    (function stonePath() {
      const verts = [];
      for (let z = -27.2; z < 34; z += 1) {
        const z2 = Math.min(z + 1, 34);
        quad(verts,
          [pathX(z2) - 1.75, 0.025, z2], [pathX(z2) + 1.75, 0.025, z2],
          [pathX(z) + 1.75, 0.025, z], [pathX(z) - 1.75, 0.025, z]);
      }
      const g = triGeo(verts);
      geos.push(g);
      world.add(new THREE.Mesh(g, rawMat(PATH_VS, PATH_FS, {
        uStoneA: { value: hex3(0x3a2b36) },
        uStoneB: { value: hex3(0x5b4450) }
      }, { side: THREE.DoubleSide })));

      const R = rng(5);
      const slabs = [];
      for (let z = 31; z > -26.4; z -= 1.08) {
        const slope = Math.atan((pathX(z + 0.5) - pathX(z - 0.5)));
        [-0.68, 0.68].forEach((off) => {
          slabs.push({
            p: [pathX(z) + off + (R() - 0.5) * 0.16, 0.05, z + (R() - 0.5) * 0.18],
            r: [0, slope + (R() - 0.5) * 0.22, 0],
            s: [0.82 + R() * 0.28, 1, 0.78 + R() * 0.18]
          });
        });
      }
      const slab = new THREE.CylinderGeometry(0.66, 0.72, 0.09, 7);
      buildInstanced([part(slab, makeSolid(0x735967, { pattern: 1, rim: 0.1 }), [{}])], slabs, world);
    })();

    function rockGeometry(seed) {
      const g = new THREE.IcosahedronGeometry(1, 1);
      const a = g.getAttribute('position');
      const arr = a.array;
      for (let i = 0; i < arr.length; i += 3) {
        const k = Math.sin(Math.round(arr[i] * 100) * 12.9898 + Math.round(arr[i + 1] * 100) * 78.233
          + Math.round(arr[i + 2] * 100) * 37.719 + seed) * 43758.5453;
        const f = 0.74 + (k - Math.floor(k)) * 0.46;
        arr[i] *= f;
        arr[i + 1] *= f;
        arr[i + 2] *= f;
      }
      a.needsUpdate = true;
      g.computeVertexNormals();
      return g;
    }

    (function rocksAndGrass() {
      const R = rng(97);
      const total = isMobile ? CONFIG.quality.rocksMobile : CONFIG.quality.rocksDesktop;
      const sets = [[], [], []];
      let made = 0;
      let tries = 0;
      while (made < total && tries++ < total * 30) {
        let x;
        let z;
        const hill = made < total * 0.62;
        if (hill) {
          const p = fromStartView(4.5 + R() * 18, -13 + R() * 12.5);
          x = p[0];
          z = p[1];
        } else {
          z = 30 - R() * 55;
          x = pathX(z) + (R() < 0.5 ? -1 : 1) * (3.2 + R() * 17);
        }
        if (Math.abs(x - pathX(z)) < 2.8) continue;
        const big = R() < 0.14;
        const sc = (big ? 0.9 + R() * 0.8 : 0.22 + R() * 0.55) * (hill ? 1 : 0.85);
        const sy = sc * (0.45 + R() * 0.35);
        const y = groundY(x, z) + sy * 0.28;
        if (nearCameraPath(x, y + sy * 1.2, z, sc * 1.25 + 1.1)) continue;
        sets[made % 3].push({
          p: [x, y, z],
          r: [(R() - 0.5) * 0.35, R() * 6.283, (R() - 0.5) * 0.35],
          s: [sc, sy, sc * (0.7 + R() * 0.5)]
        });
        made++;
      }
      [[8.4, -2.5, 0.8], [10.6, -3.5, 1.3], [12.6, -4.9, 1.65], [12.2, -2.4, 0.75], [9.2, -4.8, 1.15], [17.0, -8.5, 2.1], [10.0, -1.9, 0.55]]
        .forEach((b, i) => {
          const p = fromStartView(b[0], b[1]);
          const sc = b[2];
          const y = groundY(p[0], p[1]) + sc * 0.2;
          if (nearCameraPath(p[0], y + sc * 0.8, p[1], sc * 1.25 + 0.8)) return;
          sets[i % 3].push({ p: [p[0], y, p[1]], r: [0.12, i * 1.9, -0.08], s: [sc, sc * 0.68, sc * 0.9] });
        });
      const rockMat = makeSolid(0x33232f, { pattern: 1, rim: 0.12 });
      sets.forEach((set, i) => {
        buildInstanced([part(rockGeometry(3.1 + i * 17), rockMat, [{}])], set, world);
      });

      const blades = [];
      const B = rng(131);
      for (let i = 0; i < 7; i++) {
        const a = (i / 7) * 6.283 + B() * 0.6;
        const ox = Math.cos(a) * (0.05 + B() * 0.2);
        const oz = Math.sin(a) * (0.05 + B() * 0.2);
        const wx = Math.cos(a + 1.571) * 0.035;
        const wz = Math.sin(a + 1.571) * 0.035;
        const h = 0.55 + B() * 0.45;
        blades.push(ox - wx, 0, oz - wz, ox + wx, 0, oz + wz, ox * 2.3, h, oz * 2.3);
      }
      const grassGeo = triGeo(blades);
      const grassMat = rawMat(GRASS_VS, GRASS_FS, {
        uRoot: { value: hex3(0x140d17) },
        uTip: { value: hex3(0x4d2c34) }
      }, { side: THREE.DoubleSide });

      const count = isMobile ? CONFIG.quality.grassMobile : CONFIG.quality.grassDesktop;
      const tufts = [];
      let n = 0;
      let guard = 0;
      while (n < count && guard++ < count * 20) {
        let x;
        let z;
        if (n < count * 0.62) {
          const p = fromStartView(3.5 + R() * 19, -15 + R() * 15.5);
          x = p[0];
          z = p[1];
        } else {
          z = 31 - R() * 56;
          x = pathX(z) + (R() < 0.5 ? -1 : 1) * (2.2 + R() * R() * 20);
        }
        if (Math.abs(x - pathX(z)) < 2.2) continue;
        const sc = 0.42 + R() * 0.55;
        const y = groundY(x, z) - 0.04;
        if (nearCameraPath(x, y + sc, z, 1.0)) continue;
        tufts.push({ p: [x, y, z], r: [0, R() * 6.283, 0], s: [sc, sc * (0.75 + R() * 0.6), sc] });
        n++;
      }
      buildInstanced([part(grassGeo, grassMat, [{}])], tufts, world);
    })();

    const glowGeo = new THREE.PlaneGeometry(1, 1);
    geos.push(glowGeo);
    function glow(x, y, z, size, alpha) {
      const m = rawMat(PTS_VS, PTS_FS, {
        uColor: { value: hex3(0xffa85a) },
        uSize: { value: size },
        uAlpha: { value: alpha }
      }, { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
      const mesh = new THREE.Mesh(glowGeo, m);
      mesh.position.set(x, y, z);
      mesh.frustumCulled = false;
      world.add(mesh);
    }

    function bentBeam(mat, len, h, d, lift, x, y, z) {
      const g = new THREE.BoxGeometry(len, h, d, 16, 1, 1);
      const arr = g.getAttribute('position').array;
      for (let i = 0; i < arr.length; i += 3) {
        const k = Math.abs(arr[i]) / (len / 2);
        arr[i + 1] += lift * k * k * k;
      }
      g.computeVertexNormals();
      put(mat, g, [x, y, z]);
    }

    function torii(z, k) {
      const red = makeSolid(0x8e2f24, { rim: 0.3 });
      const dark = makeSolid(0x24141a, { rim: 0.25 });
      const stone = makeSolid(0x4a3843, { pattern: 1 });
      [-3.25, 3.25].forEach((x) => {
        cyl(red, 0.26 * k, 0.33 * k, 5.9 * k, 12, x * k, 2.95 * k, z);
        cyl(stone, 0.48 * k, 0.58 * k, 0.42, 10, x * k, 0.21, z);
        cyl(dark, 0.36 * k, 0.37 * k, 0.5, 12, x * k, 0.62, z);
      });
      box(red, 7.9 * k, 0.36 * k, 0.34 * k, 0, 4.78 * k, z);
      box(red, 0.34 * k, 0.78 * k, 0.28 * k, 0, 5.33 * k, z);
      box(dark, 0.78 * k, 0.66 * k, 0.12, 0, 5.34 * k, z + 0.2);
      bentBeam(red, 8.7 * k, 0.34 * k, 0.5 * k, 0.28 * k, 0, 5.88 * k, z);
      bentBeam(dark, 9.5 * k, 0.28 * k, 0.66 * k, 0.40 * k, 0, 6.19 * k, z);
    }
    torii(0, 1.0);
    torii(-17.5, 1.08);

    function stoneLantern(x, z) {
      const stone = makeSolid(0x564450, { pattern: 1, rim: 0.3 });
      const fire = makeSolid(0x4a2410, { emissive: 0xffa24a, rim: 0 });
      const y = Math.max(groundY(x, z), 0);
      cyl(stone, 0.46, 0.55, 0.26, 6, x, y + 0.13, z);
      cyl(stone, 0.17, 0.23, 1.05, 6, x, y + 0.76, z);
      cyl(stone, 0.46, 0.28, 0.2, 6, x, y + 1.37, z);
      box(fire, 0.40, 0.42, 0.40, x, y + 1.68, z);
      [[-0.22, -0.22], [0.22, -0.22], [-0.22, 0.22], [0.22, 0.22]].forEach((o) => {
        box(stone, 0.09, 0.46, 0.09, x + o[0], y + 1.69, z + o[1]);
      });
      cyl(stone, 0.10, 0.68, 0.40, 6, x, y + 2.10, z);
      put(stone, new THREE.SphereGeometry(0.13, 8, 6), [x, y + 2.38, z]);
      glow(x, y + 1.68, z, 2.1, 0.55);
    }
    stoneLantern(pathX(9) - 2.9, 9);
    stoneLantern(-5.1, 1.6);
    stoneLantern(-6.1, -25.4);
    stoneLantern(6.1, -25.4);

    function roof(cx, cz, y0, rise, ow, od, iw, id, lift) {
      const tile = makeSolid(0x2b2438, { pattern: 4, rim: 0.4 });
      const under = makeSolid(0x2a1712, { pattern: 2, rim: 0.1 });
      const gold = makeSolid(0xa8743a, { emissive: 0x24140a, rim: 0.5 });
      const verts = [];
      const soffit = [];
      const SU = 20;
      const SV = 6;
      const sides = [
        (u, hw, hd) => [u * hw, hd],
        (u, hw, hd) => [hw, -u * hd],
        (u, hw, hd) => [-u * hw, -hd],
        (u, hw, hd) => [-hw, u * hd]
      ];
      sides.forEach((side) => {
        const at = (u, v, drop) => {
          const p = side(u, lerp(ow, iw, v), lerp(od, id, v));
          const y = y0 + rise * Math.pow(v, 1.55) + lift * Math.pow(Math.abs(u), 4) * (1 - v) * (1 - v) - drop;
          return [cx + p[0], y, cz + p[1]];
        };
        for (let i = 0; i < SU; i++) {
          const a = -1 + (2 * i) / SU;
          const b = -1 + (2 * (i + 1)) / SU;
          for (let j = 0; j < SV; j++) {
            const v0 = j / SV;
            const v1 = (j + 1) / SV;
            quad(verts, at(a, v0, 0), at(b, v0, 0), at(b, v1, 0), at(a, v1, 0));
          }
          quad(soffit, at(a, 0, 0.30), at(b, 0, 0.30), at(b, 0.4, 0.22), at(a, 0.4, 0.22));
          quad(soffit, at(a, 0, 0.30), at(b, 0, 0.30), at(b, 0, 0.02), at(a, 0, 0.02));
        }
      });
      put(tile, triGeo(verts));
      put(under, triGeo(soffit));
      [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach((c) => {
        box(gold, 0.34, 0.16, 0.34, cx + c[0] * ow, y0 + lift + 0.05, cz + c[1] * od);
      });
      span(tile, cx - iw, cx + iw, y0 + rise - 0.12, y0 + rise + 0.06, cz - id, cz + id);
    }

    function castle() {
      const ishi = makeSolid(0x5a4751, { pattern: 5, rim: 0.1 });
      const stair = makeSolid(0x705a62, { pattern: 1, rim: 0.15 });
      const stairDark = makeSolid(0x46353f, { pattern: 1, rim: 0.1 });
      const plaster = makeSolid(0xd6bfae, { pattern: 1, rim: 0.12 });
      const timber = makeSolid(0x3a2019, { pattern: 2, rim: 0.2 });
      const lit = makeSolid(0x3d1f10, { emissive: 0xd9813c, rim: 0 });
      const gold = makeSolid(0xa8743a, { emissive: 0x24140a, rim: 0.5 });

      const STEPS = 20;
      for (let i = 0; i < STEPS; i++) {
        const zf = -27 - i * 0.6;
        const top = (i + 1) * 0.25;
        span(stair, -4.5, 4.5, 0, top, zf - 0.6, zf);
        span(stairDark, -4.5, 4.5, top - 0.05, top + 0.012, zf - 0.07, zf + 0.03);
      }
      const slopeLen = Math.hypot(12, 5);
      const slopeAng = Math.atan2(5, 12);
      [-4.85, 4.85].forEach((x) => {
        box(stairDark, 0.7, 0.62, slopeLen, x, 2.72, -33.0, [slopeAng, 0, 0]);
        span(stairDark, x - 0.45, x + 0.45, 0, 1.25, -27.5, -26.7);
        span(stairDark, x - 0.45, x + 0.45, 5.0, 6.05, -39.7, -38.9);
      });

      span(ishi, -5.2, 5.2, 0, 5, -66, -39);
      [-1, 1].forEach((s) => {
        const v = [];
        const a = s * 5.2;
        const bt = s * 11.8;
        const bb = s * 15.2;
        const tl = [a, 5, -39], tr = [bt, 5, -39], br = [bb, 0, -35.6], bl = [a, 0, -35.6];
        const tl2 = [a, 5, -66], tr2 = [bt, 5, -66], br2 = [bb, 0, -69], bl2 = [a, 0, -69];
        quad(v, bl, br, tr, tl);
        quad(v, br, br2, tr2, tr);
        quad(v, br2, bl2, tl2, tr2);
        quad(v, tl, tr, tr2, tl2);
        quad(v, bl2, bl, tl, tl2);
        put(ishi, triGeo(v));
      });

      const FZ = -42.5;
      [-1, 1].forEach((s) => {
        const mx = (a, b) => [Math.min(s * a, s * b), Math.max(s * a, s * b)];
        let r = mx(2.35, 10);
        span(plaster, r[0], r[1], 5, 11.2, FZ - 0.3, FZ);
        [2.62, 5.0, 7.45, 9.85].forEach((x) => {
          span(timber, s * x - 0.17, s * x + 0.17, 5, 11.15, FZ - 0.05, FZ + 0.14);
        });
        r = mx(2.8, 10.05);
        span(timber, r[0], r[1], 5.0, 6.15, FZ + 0.01, FZ + 0.1);
        span(timber, r[0], r[1], 9.55, 9.85, FZ + 0.01, FZ + 0.12);
        [3.8, 6.2, 8.65].forEach((x) => {
          span(lit, s * x - 0.62, s * x + 0.62, 7.15, 8.75, FZ + 0.01, FZ + 0.05);
          for (let k = -2; k <= 2; k++) {
            span(timber, s * x + k * 0.28 - 0.035, s * x + k * 0.28 + 0.035, 7.1, 8.8, FZ + 0.05, FZ + 0.1);
          }
          span(timber, s * x - 0.72, s * x + 0.72, 8.75, 8.9, FZ + 0.01, FZ + 0.16);
          span(timber, s * x - 0.72, s * x + 0.72, 7.0, 7.15, FZ + 0.01, FZ + 0.16);
        });
        r = mx(9.7, 10);
        span(plaster, r[0], r[1], 5, 11.2, -62.4, FZ - 0.3);
        box(timber, 0.26, 4.5, 2.2, s * 2.9, 7.25, -41.3, [0, s * 0.12, 0]);
        for (let k = 0; k < 4; k++) {
          box(gold, 0.30, 0.09, 2.16, s * 2.9, 5.7 + k * 1.03, -41.3, [0, s * 0.12, 0]);
        }
        span(timber, s * 2.45 - 0.2, s * 2.45 + 0.2, 5, 9.95, FZ - 0.35, FZ + 0.2);
      });
      span(plaster, -2.35, 2.35, 9.75, 11.2, FZ - 0.3, FZ);
      span(timber, -2.75, 2.75, 9.7, 10.12, FZ - 0.35, FZ + 0.24);
      span(gold, -0.55, 0.55, 10.38, 10.92, FZ + 0.02, FZ + 0.12);
      span(timber, -2.35, 2.35, 4.98, 5.14, FZ - 0.35, FZ + 0.12);

      roof(0, -52.4, 11.05, 2.9, 12.6, 12.5, 7.2, 6.6, 0.85);

      function tier(hw, hd, y0, y1, wins) {
        span(plaster, -hw, hw, y0, y1, -52.4 - hd, -52.4 + hd);
        const fz = -52.4 + hd;
        span(timber, -hw - 0.1, hw + 0.1, y1 - 0.5, y1 - 0.25, fz - 0.1, fz + 0.12);
        [-hw, -hw / 3, hw / 3, hw].forEach((x) => {
          span(timber, x - 0.14, x + 0.14, y0, y1, fz - 0.1, fz + 0.1);
        });
        wins.forEach((x) => {
          span(lit, x - 0.55, x + 0.55, y0 + 1.15, y1 - 0.85, fz + 0.01, fz + 0.04);
          [-0.28, 0, 0.28].forEach((o) => {
            span(timber, x + o - 0.035, x + o + 0.035, y0 + 1.1, y1 - 0.8, fz + 0.04, fz + 0.09);
          });
        });
      }
      tier(6.9, 6.3, 13.1, 16.8, [-4.6, 0, 4.6]);
      roof(0, -52.4, 16.55, 2.3, 9.3, 8.7, 4.6, 4.1, 0.7);
      tier(4.3, 3.8, 18.4, 21.7, [-2.8, 0, 2.8]);
      roof(0, -52.4, 21.45, 3.2, 6.6, 6.0, 2.9, 0.18, 0.62);
      [-2.7, 2.7].forEach((x) => {
        cyl(gold, 0.04, 0.24, 0.95, 6, x, 25.1, -52.4, [0, 0, x > 0 ? -0.4 : 0.4]);
      });

      roof(0, -41.7, 10.2, 1.0, 4.1, 1.9, 2.5, 0.5, 0.42);
    }
    castle();

    (function interior() {
      const inn = { interior: true };
      const opt = (extra) => Object.assign({}, inn, extra);
      const plank = makeSolid(0x7a4a2c, opt({ pattern: 2 }));
      const tatami = makeSolid(0xa89460, opt({ pattern: 3 }));
      const wood = makeSolid(0x4a2819, opt({ pattern: 2 }));
      const woodDark = makeSolid(0x2c1710, opt({ pattern: 2 }));
      const wall = makeSolid(0x9a7a62, opt({ pattern: 1 }));
      const paper = makeSolid(0xcdb89c, opt({ emissive: 0x3a2417 }));
      const lamp = makeSolid(0x5a3016, opt({ emissive: 0xffb45c }));

      span(plank, -8.2, 8.2, 4.9, 5.04, -61.9, -42.8);
      span(tatami, -3.6, 3.6, 5.04, 5.07, -60.2, -44.4);
      [-3.68, 3.68].forEach((x) => span(woodDark, x - 0.09, x + 0.09, 5.04, 5.09, -60.2, -44.4));
      [-60.28, -44.32].forEach((z) => span(woodDark, -3.77, 3.77, 5.04, 5.09, z - 0.08, z + 0.08));

      span(woodDark, -8.2, 8.2, 11.02, 11.18, -62.2, -42.8);
      [-45.4, -49.1, -52.8, -56.5, -60.2].forEach((z) => span(wood, -8.1, 8.1, 10.55, 11.04, z - 0.2, z + 0.2));
      [-4.55, 4.55].forEach((x) => span(wood, x - 0.2, x + 0.2, 10.35, 10.75, -61.9, -42.9));

      [-4.55, 4.55].forEach((x) => {
        [-45.4, -50.6, -55.8, -60.5].forEach((z) => {
          cyl(wood, 0.29, 0.32, 5.7, 14, x, 7.87, z);
          box(woodDark, 0.82, 0.2, 0.82, x, 5.14, z);
          box(woodDark, 0.86, 0.24, 0.86, x, 10.5, z);
        });
      });

      [-1, 1].forEach((s) => {
        const lo = (a, b) => [Math.min(s * a, s * b), Math.max(s * a, s * b)];
        let r = lo(8.0, 8.25);
        span(wall, r[0], r[1], 5, 11.05, -62.0, -42.8);
        r = lo(7.9, 8.02);
        span(wood, r[0], r[1], 5, 6.05, -62.0, -42.8);
        span(woodDark, r[0], r[1], 9.35, 9.62, -62.0, -42.8);
        for (let z = -43.4; z >= -61.8; z -= 3.05) span(woodDark, r[0] - 0.05, r[1] + 0.05, 5, 11.05, z - 0.14, z + 0.14);
        for (let z = -44.9; z >= -60.2; z -= 3.05) {
          r = lo(7.95, 8.01);
          span(paper, r[0], r[1], 6.2, 9.2, z - 1.2, z + 1.2);
          r = lo(7.9, 7.96);
          for (let k = -2; k <= 2; k++) span(woodDark, r[0], r[1], 6.2, 9.2, z + k * 0.48 - 0.025, z + k * 0.48 + 0.025);
          [6.95, 7.7, 8.45].forEach((y) => span(woodDark, r[0], r[1], y - 0.025, y + 0.025, z - 1.2, z + 1.2));
        }
        r = lo(2.35, 8.1);
        span(wall, r[0], r[1], 5, 11.05, -42.98, -42.82);
      });
      span(wall, -2.35, 2.35, 9.9, 11.05, -42.98, -42.82);

      const BZ0 = -62.4;
      const BZ1 = -61.9;
      const openings = [[-7.0, -4.9], [-3.3, 3.3], [4.9, 7.0]];
      const SILL = 5.95;
      const HEAD = 9.45;
      span(wall, -9.7, 9.7, 4.9, SILL, BZ0, BZ1);
      span(wall, -9.7, 9.7, HEAD, 11.2, BZ0, BZ1);
      let edge = -9.7;
      openings.forEach((o) => {
        span(wall, edge, o[0], SILL, HEAD, BZ0, BZ1);
        edge = o[1];
      });
      span(wall, edge, 9.7, SILL, HEAD, BZ0, BZ1);

      openings.forEach((o) => {
        span(woodDark, o[0] - 0.2, o[1] + 0.2, SILL - 0.16, SILL + 0.06, BZ1 - 0.05, BZ1 + 0.28);
        span(woodDark, o[0] - 0.2, o[1] + 0.2, HEAD - 0.06, HEAD + 0.2, BZ1 - 0.05, BZ1 + 0.2);
        [o[0], o[1]].forEach((x) => span(woodDark, x - 0.11, x + 0.11, SILL, HEAD, BZ1 - 0.05, BZ1 + 0.16));
        const pw = (o[1] - o[0]) * 0.17;
        [[o[0] + 0.1, o[0] + 0.1 + pw], [o[1] - 0.1 - pw, o[1] - 0.1]].forEach((q) => {
          span(paper, q[0], q[1], SILL + 0.06, HEAD - 0.06, BZ1 + 0.01, BZ1 + 0.04);
          for (let k = 0; k <= 3; k++) {
            const x = lerp(q[0], q[1], k / 3);
            span(woodDark, x - 0.028, x + 0.028, SILL, HEAD, BZ1 + 0.04, BZ1 + 0.09);
          }
          for (let k = 1; k <= 4; k++) {
            const y = lerp(SILL, HEAD, k / 5);
            span(woodDark, q[0], q[1], y - 0.025, y + 0.025, BZ1 + 0.04, BZ1 + 0.09);
          }
        });
        span(woodDark, o[0], o[1], 8.72, 8.8, BZ1 - 0.2, BZ1 - 0.1);
      });
      for (let x = -9; x <= 9.01; x += 1.5) span(woodDark, x - 0.07, x + 0.07, 5.0, 6.15, -65.1, -64.96);
      span(woodDark, -9.2, 9.2, 6.1, 6.22, -65.13, -64.93);
      [-7.9, -4.1, 4.1, 7.9].forEach((x) => span(wood, x - 0.2, x + 0.2, 5, 11.05, BZ1 - 0.02, BZ1 + 0.22));
      span(wood, -8.1, 8.1, 9.9, 10.2, BZ1 - 0.02, BZ1 + 0.18);

      [SH.uLampA.value, SH.uLampB.value].forEach((l) => {
        cyl(woodDark, 0.018, 0.018, 1.4, 5, l.x, 10.12, l.z);
        cyl(lamp, 0.34, 0.34, 0.16, 14, l.x, l.y + 0.30, l.z);
        cyl(lamp, 0.42, 0.42, 0.46, 14, l.x, l.y, l.z);
        cyl(lamp, 0.34, 0.34, 0.16, 14, l.x, l.y - 0.30, l.z);
        [-0.41, 0.41].forEach((dy) => cyl(woodDark, 0.30, 0.30, 0.09, 14, l.x, l.y + dy, l.z));
        [-0.15, 0.15].forEach((dy) => cyl(woodDark, 0.432, 0.432, 0.025, 14, l.x, l.y + dy, l.z));
        glow(l.x, l.y, l.z, 2.7, 0.34);
      });
    })();

    flushBuckets();

    const look = new THREE.Vector3();
    const progress = { value: 0, target: 0, vel: { v: 0 } };
    let scrollRange = 1;
    function measureScroll() {
      const doc = document.documentElement;
      const full = Math.max(doc.scrollHeight, document.body ? document.body.scrollHeight : 0);
      scrollRange = Math.max(0, full - window.innerHeight);
    }
    function readScroll() {
      const y = window.pageYOffset || document.documentElement.scrollTop || 0;
      progress.target = scrollRange > 0 ? clamp(y / scrollRange, 0, 1) : 0;
    }
    function placeCamera(t) {
      camera.position.set(trackPos[0](t), trackPos[1](t), trackPos[2](t));
      look.set(trackLook[0](t), trackLook[1](t), trackLook[2](t));
      camera.lookAt(look);
      sky.position.copy(camera.position);
    }

    let dirty = true;
    let width = 0;
    let height = 0;
    function resize() {
      const w = Math.max(1, canvas.clientWidth || window.innerWidth);
      const h = Math.max(1, canvas.clientHeight || window.innerHeight);
      measureScroll();
      readScroll();
      if (w === width && h === height) return;
      width = w;
      height = h;
      renderer.setPixelRatio(pixelRatio);
      renderer.setSize(w, h, false);
      const aspect = w / h;
      camera.aspect = aspect;
      camera.fov = C.fovLandscape + C.fovPortraitExtra * clamp((1.25 - aspect) / 0.7, 0, 1);
      camera.updateProjectionMatrix();
      dirty = true;
    }

    let raf = 0;
    let userPaused = false;
    let disposed = false;
    let lost = false;
    let last = 0;
    let lastDraw = 0;
    let lastMeasure = 0;
    let elapsed = 0;
    let first = true;

    function frame(now) {
      raf = 0;
      if (disposed || userPaused || lost || document.hidden) return;
      raf = requestAnimationFrame(frame);
      const dt = last ? Math.min((now - last) / 1000, 0.05) : 0.016;
      last = now;
      if (now - lastMeasure > 600) {
        lastMeasure = now;
        measureScroll();
        readScroll();
      }
      if (!reduced) elapsed += dt;

      let moving = false;
      if (progress.value !== progress.target || progress.vel.v !== 0) {
        progress.value = smoothDamp(progress.value, progress.target, progress.vel, reduced ? 0.12 : C.scrollSmoothTime, dt);
        if (Math.abs(progress.target - progress.value) < 0.00004 && Math.abs(progress.vel.v) < 0.0004) {
          progress.value = progress.target;
          progress.vel.v = 0;
        }
        moving = true;
      }

      if (!moving && !dirty) {
        if (reduced) return;
        if (now - lastDraw < 1000 / CONFIG.idleFps - 2) return;
      }
      lastDraw = now;
      dirty = false;
      SH.uTime.value = elapsed;
      placeCamera(clamp(progress.value, 0, 1));
      renderer.render(scene, camera);

      if (first) {
        first = false;
        if (CONFIG.applyCanvasStyles) {
          canvas.style.transition = 'opacity ' + CONFIG.fadeInMs + 'ms ease';
          canvas.style.opacity = '1';
        }
        hideLoader();
        resolveReady(true);
      }
    }
    function startLoop() {
      if (!raf && !disposed && !userPaused && !lost && !document.hidden) {
        last = 0;
        dirty = true;
        raf = requestAnimationFrame(frame);
      }
    }
    function stopLoop() {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
    }

    on(window, 'scroll', readScroll, { passive: true });
    on(window, 'resize', resize, { passive: true });
    on(window, 'load', resize, { passive: true });
    on(document, 'visibilitychange', () => {
      if (document.hidden) stopLoop();
      else startLoop();
    });
    on(canvas, 'webglcontextlost', (e) => {
      e.preventDefault();
      lost = true;
      stopLoop();
    });
    on(canvas, 'webglcontextrestored', () => {
      lost = false;
      startLoop();
    });
    if (motionQuery && motionQuery.addEventListener) {
      on(motionQuery, 'change', (e) => {
        reduced = e.matches;
        dirty = true;
      });
    }

    function pause() {
      userPaused = true;
      stopLoop();
    }
    function resume() {
      userPaused = false;
      startLoop();
    }
    function dispose() {
      if (disposed) return;
      disposed = true;
      stopLoop();
      listeners.forEach((l) => l[0].removeEventListener(l[1], l[2], l[3]));
      listeners.length = 0;
      instanced.forEach((m) => { if (m.dispose) m.dispose(); });
      geos.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
      renderer.dispose();
    }

    window.Scene3D = { pause: pause, resume: resume, dispose: dispose, ready: readyPromise, config: CONFIG };

    resize();
    progress.value = progress.target;
    startLoop();
  }

  function boot() {
    try {
      init();
    } catch (err) {
      console.error(err);
      fail('gagal membangun scene');
    }
  }

  window.Scene3D = {
    pause: function () {}, resume: function () {}, dispose: function () {},
    ready: readyPromise, config: CONFIG
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }
})();
