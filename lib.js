// Shared engine for the cloud-sheep scenes: renderer, noise, depth of field, gestures, woolly animals, flyers, sparks.
export const hint = document.getElementById('hint'), canvas = document.getElementById('c');
const fail = m => { hint.textContent = m; hint.classList.remove('off'); };
export let THREE;
try { THREE = await import('https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.min.js'); }
catch { fail('Không tải được thư viện 3D. Kiểm tra mạng rồi tải lại trang.'); throw new Error('three.js failed to load'); }
let renderer;
try { renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' }); }
catch { fail('Trình duyệt này không hỗ trợ WebGL 2.'); throw new Error('WebGL2 unavailable'); }
renderer.autoClear = false;
renderer.outputColorSpace = THREE.LinearSRGBColorSpace; // the final pass encodes sRGB itself

/* ---------- scene menu ---------- */
const SCENES = [['index.html', 'Mây hoá cừu'], ['trang.html', 'Sao xuống hồ'], ['song.html', 'Sóng hoá hải âu'], ['tuyet.html', 'Tuyết hoá gấu'], ['la.html', 'Lá hoá bướm'], ['nang.html', 'Nắng thắp đèn']];
{
  const here = location.pathname.split('/').pop() || 'index.html', d = document.createElement('details');
  d.innerHTML = '<summary>Cảnh khác</summary><nav aria-label="Các cảnh">' + SCENES.map(([f, t]) => `<a href="${f}"${f === here || f === here + '.html' ? ' aria-current="page"' : ''}>${t}</a>`).join('') + '</nav>';
  document.getElementById('bar').prepend(d);
  canvas.addEventListener('pointerdown', () => { d.open = false; });
}

/* ---------- maths ---------- */
export const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
export const small = matchMedia('(max-width: 820px), (pointer: coarse)').matches;
export const TAN_V = Math.tan(20 * Math.PI / 180);
export const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
export const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
export const mix = (a, b, t) => a + (b - a) * t;
let seed = 7;
export const rnd = () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
export const rgb = h => { const c = new THREE.Color(h); return [c.r, c.g, c.b]; };
export const col = h => `vec3(${rgb(h).map(v => v.toFixed(4))})`;

/* ---------- tiling 3D noise: r = soft fbm, g = billowy worley ---------- */
const noiseTex = (() => {
  const S = 48, data = new Uint8Array(S ** 3 * 2), fr = new Float32Array(S ** 3), fg = new Float32Array(S ** 3);
  const lattice = n => Float32Array.from({ length: n ** 3 }, rnd);
  const value = [4, 8, 16].map(n => ({ n, v: lattice(n) }));
  const cells = [5, 11].map(n => ({ n, v: Float32Array.from({ length: n ** 3 * 3 }, rnd) }));
  const at = ({ n, v }, x, y, z) => {
    x *= n; y *= n; z *= n;
    const X = x | 0, Y = y | 0, Z = z | 0, s = t => t * t * (3 - 2 * t), a = s(x - X), b = s(y - Y), c = s(z - Z);
    const g = (i, j, k) => v[((Z + k) % n * n + (Y + j) % n) * n + (X + i) % n];
    return mix(mix(mix(g(0,0,0), g(1,0,0), a), mix(g(0,1,0), g(1,1,0), a), b), mix(mix(g(0,0,1), g(1,0,1), a), mix(g(0,1,1), g(1,1,1), a), b), c);
  };
  const worley = ({ n, v }, x, y, z) => {
    x *= n; y *= n; z *= n; const X = x | 0, Y = y | 0, Z = z | 0; let m = 9;
    for (let k = -1; k < 2; k++) for (let j = -1; j < 2; j++) for (let i = -1; i < 2; i++) {
      const q = (((Z + k + n) % n * n + (Y + j + n) % n) * n + (X + i + n) % n) * 3;
      const dx = X + i + v[q] - x, dy = Y + j + v[q + 1] - y, dz = Z + k + v[q + 2] - z;
      m = Math.min(m, dx * dx + dy * dy + dz * dz);
    }
    return 1 - Math.sqrt(m);
  };
  let i = 0;
  for (let z = 0; z < S; z++) for (let y = 0; y < S; y++) for (let x = 0; x < S; x++, i++) {
    const p = [x / S, y / S, z / S];
    fr[i] = at(value[0], ...p) * .55 + at(value[1], ...p) * .3 + at(value[2], ...p) * .15;
    fg[i] = worley(cells[0], ...p) * .65 + worley(cells[1], ...p) * .35;
  }
  [fr, fg].forEach((f, c) => {
    let lo = 9, hi = -9; for (const v of f) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
    f.forEach((v, k) => data[k * 2 + c] = (v - lo) / (hi - lo) * 255);
  });
  const t = new THREE.Data3DTexture(data, S, S, S);
  t.format = THREE.RGFormat; t.minFilter = t.magFilter = THREE.LinearFilter;
  t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping; t.unpackAlignment = 1; t.needsUpdate = true;
  return t;
})();

const half = { type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter };
export const target = (w = 4, h = 4) => new THREE.WebGLRenderTarget(w, h, { ...half, depthBuffer: false });
export const quad = new THREE.PlaneGeometry(2, 2);
const tri = new THREE.BufferGeometry();
tri.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
const FS = `varying vec2 vUv; void main(){ vUv=position.xy*.5+.5; gl_Position=vec4(position.xy,1.,1.); }`;

/* ---------- stage: one scene with its camera, shared uniforms and post-processing ----------
   glsl may define H(vec2), the terrain height; post is appended to every material that is not { raw: true }. */
export const stage = cfg => {
  const { camY = 1.9, sun = [-.62, .62, .48], glsl = '', post = '', uniforms = {}, focus = 15, blur = .115, dead = .0026, far = .018, soft = 0, bloom = 0, thr = .85, sat = 1.1, contrast = .22 } = cfg;
  const SUN = new THREE.Vector3(...sun).normalize(), rtMask = target(512, 384);
  const U = { uT: { value: 0 }, uAspect: { value: 1 }, uN: { value: noiseTex }, uMask: { value: rtMask.texture }, uRing: { value: new THREE.Vector4() }, ...uniforms };
  const GLSL = `
precision highp float; precision highp sampler3D;
uniform float uT; uniform float uAspect; uniform sampler3D uN; uniform sampler2D uMask; uniform vec4 uRing;
const vec3 SUN=vec3(${SUN.toArray().map(v => v.toFixed(4))}); const float TANV=${TAN_V.toFixed(5)}; const float CAMY=${camY.toFixed(3)};
float hash(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
vec2 maskUv(vec2 p){ return vec2(p.x/64.+.5, -p.y/44.); }
vec2 wind(vec2 p){ float g=texture(uN,vec3(p*.022+vec2(-uT*.035,uT*.012),.3)).r;
  return vec2(.10+.34*g+.035*sin(uT*2.3+p.x*1.7+p.y), .05*sin(uT*1.6+p.y*1.3)); }
vec2 ring(vec2 p){ vec2 q=p-uRing.xy; float r=length(q)+.001, w=r-uRing.z*4.2; return q/r*exp(-w*w*3.5)*uRing.w; }
float stars(vec2 p){ vec2 g=floor(p*46.), f=fract(p*46.)-.5; float h=hash(g); vec2 o=(vec2(hash(g+3.1),hash(g+7.7))-.5)*.7;
  return step(.86,h)*smoothstep(.13*h,.0,length(f-o))*(.55+.45*sin(uT*(1.+h*2.)+h*90.)); }
${glsl}`;
  const mat = (vs, fs, u = {}, { raw, ...opt } = {}) => new THREE.ShaderMaterial({ uniforms: { ...U, ...u }, vertexShader: GLSL + vs, fragmentShader: GLSL + (post && !raw ? fs.replace(/\}\s*$/, post + '}') : fs), ...opt });
  const camera = new THREE.PerspectiveCamera(40, 1, .5, 900); camera.position.set(0, camY, 0);
  const scene = new THREE.Scene(), before = [], onResize = [];
  const add = m => { m.frustumCulled = false; scene.add(m); return m; };
  const render = (s, t, clear) => { renderer.setRenderTarget(t); if (clear) { renderer.setClearColor(0, 0); renderer.clear(); } renderer.render(s, camera); };
  const pass = (fs, u, opt = {}) => {
    const s = new THREE.Scene(), m = new THREE.Mesh(tri, mat(FS, 'varying vec2 vUv;' + fs, u, { raw: true, depthTest: false, depthWrite: false, ...opt }));
    m.frustumCulled = false; s.add(m); return t => render(s, t);
  };
  const sky = (fs, u = {}) => { const m = add(new THREE.Mesh(tri, mat(FS, 'varying vec2 vUv;' + fs, u, { raw: true, depthTest: false, depthWrite: false }))); m.renderOrder = -10; return m; };

  /* post */
  const rtScene = new THREE.WebGLRenderTarget(4, 4, { ...half, samples: 4, depthTexture: new THREE.DepthTexture(4, 4, THREE.UnsignedIntType) });
  const rtCoc = target(), rtBlur = target(), rtB1 = target(), rtB2 = target(), dim = { value: 0 };
  const cocPass = pass(`uniform sampler2D uS,uD;
void main(){ float z=texture2D(uD,vUv).r*2.-1., d=2.*900.*.5/(900.5-z*899.5);
  float c=${blur.toFixed(4)}*(1./${focus.toFixed(2)}-1./d); c=sign(c)*max(abs(c)-${dead.toFixed(4)},0.); gl_FragColor=vec4(min(texture2D(uS,vUv).rgb,vec3(3.)),clamp(c,-.018,${far.toFixed(4)})); }`, // far caps the blur behind the focus
    { uS: { value: rtScene.texture }, uD: { value: rtScene.depthTexture } });
  const blurPass = pass(`uniform sampler2D uS;
void main(){ vec4 c=texture2D(uS,vUv); vec3 s=c.rgb; float w=1., nearW=0., R=.018;
  for(int i=1;i<=56;i++){ float f=sqrt(float(i)/56.)*R, g=float(i)*2.39996; vec4 q=texture2D(uS,vUv+vec2(cos(g)/uAspect,sin(g))*f);
    float k=abs(q.a); if(q.a>c.a) k=min(k,abs(c.a)*2.); float m=smoothstep(f-.0012,f+.0012,k); s+=mix(s/w,q.rgb,m); w+=1.; if(q.a<0.) nearW+=m*step(q.a,c.a); }
  gl_FragColor=vec4(s/w,max(abs(c.a),nearW/56.*.012)); }`, { uS: { value: rtCoc.texture } });
  const spread = (src, dir) => pass(`uniform sampler2D uS; void main(){ vec2 o=vec2(${dir})*1.6/vec2(textureSize(uS,0)); vec3 s=vec3(0.); float w=0.;
    for(int i=-7;i<=7;i++){ float k=exp(-float(i*i)/18.); vec3 c=texture2D(uS,vUv+o*float(i)).rgb; s+=${src === rtCoc ? `max(c-${thr.toFixed(2)},0.)` : 'c'}*k; w+=k; } gl_FragColor=vec4(s/w,1.); }`, { uS: { value: src.texture } });
  const bloomX = spread(rtCoc, '4.,0.'), bloomY = spread(rtB1, '0.,1.');
  const finalPass = pass(`uniform sampler2D uS,uB,uG; uniform float uDim;
void main(){ vec2 o=1.1/vec2(textureSize(uB,0)); vec4 b=.25*(texture2D(uB,vUv+o)+texture2D(uB,vUv-o)+texture2D(uB,vUv+o*vec2(1.,-1.))+texture2D(uB,vUv+o*vec2(-1.,1.)));
  vec3 c=mix(texture2D(uS,vUv).rgb,b.rgb,max(smoothstep(.0004,.0022,b.a),${soft.toFixed(2)})); c+=texture2D(uG,vUv).rgb*${bloom.toFixed(2)};
  c=mix(c,.78+.22*(1.-exp(-(c-.78)/.22)),step(.78,c));
  c=mix(vec3(dot(c,vec3(.2126,.7152,.0722))),c,${sat.toFixed(2)}); c=pow(max(c,0.),vec3(1./2.2)); c=mix(c,c*c*(3.-2.*c),${contrast.toFixed(2)});
  vec2 v=vUv-.5; c*=1.-dot(v,v)*.22; c*=1.-uDim;
  gl_FragColor=vec4(c+(fract(sin(dot(gl_FragCoord.xy,vec2(12.9898,78.233)))*43758.5453)-.5)/255.,1.); }`,
    { uS: { value: rtScene.texture }, uB: { value: rtBlur.texture }, uG: { value: rtB2.texture }, uDim: dim });

  const st = { U, mat, add, pass, sky, render, before, onResize, camera, scene, rtMask, SUN, camY, dim, time: 0, aspect: 1, W: 1, HH: 1 };
  // Screen position (-1..1) to the world point at distance d.
  st.ray = (nx, ny, d) => ({ x: nx * TAN_V * st.aspect * d, y: camY + ny * TAN_V * d });
  st.toScreen = (x, y, z) => [x / (-z * TAN_V * st.aspect), (y - camY) / (-z * TAN_V)];
  // Where the finger's ray meets terrain H; above the ridge it stays at far.
  st.aim = (nx, ny, H, near, far, slack = .7) => {
    for (let d = near; d < far; d += .1) { const r = st.ray(nx, ny, d), h = H(r.x, -d); if (r.y <= h) return { x: r.x, y: h, z: -d, hit: true }; }
    const r = st.ray(nx, ny, far), h = H(r.x, -far); return { x: r.x, y: Math.max(r.y, h), z: -far, hit: r.y < h + slack };
  };

  let dpr = Math.min(devicePixelRatio || 1, small ? 2 : 1.75);
  const resize = () => {
    const W = st.W = innerWidth || 1, HH = st.HH = innerHeight || 1; st.aspect = W / HH;
    renderer.setPixelRatio(dpr); renderer.setSize(W, HH, false);
    const w = Math.max(16, W * dpr | 0), h = Math.max(16, HH * dpr | 0);
    rtScene.setSize(w, h); rtCoc.setSize(w >> 1, h >> 1); rtBlur.setSize(w >> 1, h >> 1); rtB1.setSize(w >> 3, h >> 3); rtB2.setSize(w >> 3, h >> 3);
    camera.aspect = U.uAspect.value = st.aspect; camera.updateProjectionMatrix();
    for (const f of onResize) f(st.aspect);
  };
  st.run = step => {
    addEventListener('resize', resize); resize();
    const tick = dt => { const r = U.uRing.value; r.z += dt; r.w = Math.max(0, r.w - dt * 1.3 * (.3 + r.w)); step(dt); };
    // Fast-forward without drawing; used for checks from the console.
    window.advance = s => { for (let t = 0; t < s; t += 1 / 60) { st.time += 1 / 60; tick(1 / 60); } for (const f of before) f(s); };
    let last = performance.now(), slow = 0, frames = 0;
    const frame = now => {
      const raw = (now - last) / 1000, dt = Math.min(raw, .05); last = now; st.time += dt; U.uT.value = calm ? 0 : st.time;
      tick(dt); for (const f of before) f(dt);
      render(scene, rtScene, true); cocPass(rtCoc); blurPass(rtBlur);
      if (bloom) { bloomX(rtB1); bloomY(rtB2); }
      finalPass(null);
      // Slow device: lower the resolution in steps until it keeps up.
      if (raw < 1 && ++frames > 30) { slow += raw; if (frames === 90) { if (slow / 60 > .024 && dpr > .75) { dpr = Math.max(.75, dpr * .8); resize(); } frames = 29; slow = 0; } }
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  };
  return st;
};

/* ---------- one-finger gesture with a springy follower (sx, sy); auto() plays the gesture for the keyboard ---------- */
export const gesture = ({ can, down, up, auto }) => {
  const g = { on: false }; // can() may return a cursor name instead of true
  const begin = (x, y, id) => { Object.assign(g, { on: true, up: false, id, nx: x, ny: y, sx: x, sy: y, vx: 0, vy: 0, path: null }); down(g); };
  const ndc = e => { const r = canvas.getBoundingClientRect(); return [(e.clientX - r.left) / r.width * 2 - 1, 1 - (e.clientY - r.top) / r.height * 2]; };
  canvas.addEventListener('pointerdown', e => { const p = ndc(e), c = !g.on && e.isPrimary && !e.button && can(...p); if (!c) return; canvas.setPointerCapture(e.pointerId); begin(...p, e.pointerId); canvas.style.cursor = c === true ? 'grabbing' : c; });
  canvas.addEventListener('pointermove', e => { const p = ndc(e); if (g.on && g.id === e.pointerId) [g.nx, g.ny] = p; else if (!g.on) { const c = can(...p); canvas.style.cursor = c === true ? 'grab' : c || ''; } });
  for (const k of ['pointerup', 'pointercancel']) canvas.addEventListener(k, e => { canvas.style.cursor = ''; if (g.on && g.id === e.pointerId) { g.id = null; g.up = true; } });
  canvas.addEventListener('keydown', e => { if (e.key !== 'Enter' && e.key !== ' ') return; e.preventDefault(); if (!g.on) auto(g); });
  g.play = (pts, dur) => { if (g.on) return; begin(...pts[0], 'auto'); g.path = { pts, dur, t: 0 }; };
  g.cancel = () => { g.on = false; };
  g.update = dt => {
    if (!g.on) return;
    if (g.path) {
      const { pts, dur } = g.path, t = clamp((g.path.t += dt) / dur), u = smooth(0, 1, t) * (pts.length - 1), i = Math.min(u | 0, pts.length - 2);
      g.nx = mix(pts[i][0], pts[i + 1][0], u - i); g.ny = mix(pts[i][1], pts[i + 1][1], u - i); if (t >= 1) { g.path = null; g.up = true; }
    }
    g.vx += ((g.nx - g.sx) * 170 - g.vx * 21) * dt; g.vy += ((g.ny - g.sy) * 170 - g.vy * 21) * dt; g.sx += g.vx * dt; g.sy += g.vy * dt;
    if (g.up && Math.hypot(g.nx - g.sx, g.ny - g.sy) < .04) { g.on = false; up(g); } // a quick flick: let the follower catch up first
  };
  return g;
};

/* ---------- geometry helpers ---------- */
export const merge = parts => { // [geometry, colour]
  const P = [], N = [], C = [];
  for (const [g0, hex] of parts) { const g = g0.index ? g0.toNonIndexed() : g0, c = rgb(hex); for (const v of g.attributes.position.array) P.push(v); for (const v of g.attributes.normal.array) N.push(v); for (let i = 0; i < g.attributes.position.count; i++) C.push(...c); }
  const g = new THREE.BufferGeometry(); [['position', P], ['normal', N], ['color', C]].forEach(([k, v]) => g.setAttribute(k, new THREE.Float32BufferAttribute(v, 3))); return g;
};
export const ball = (x, y, z, sx, sy, sz, rz = 0, ry = 0) => new THREE.SphereGeometry(1, 14, 10).scale(sx, sy, sz).rotateZ(rz).rotateY(ry).translate(x, y, z);
const M = new THREE.Matrix4(), Qt = new THREE.Quaternion(), E = new THREE.Euler(), Vp = new THREE.Vector3(), Vs = new THREE.Vector3();
// Instanced mesh refilled every frame: reset(), put()..., flush(). Forward is +x.
export const pool = (st, geo, material, max, attrs = {}) => {
  const g = geo.clone(); for (const [k, n] of Object.entries(attrs)) g.setAttribute(k, new THREE.InstancedBufferAttribute(new Float32Array(max * n), n));
  const m = st.add(new THREE.InstancedMesh(g, material, max)); m.count = m.n = 0;
  m.reset = () => { m.n = 0; };
  m.put = (x, y, z, yaw = 0, pitch = 0, roll = 0, sx = 1, sy = sx, sz = sx, extra) => {
    if (m.n >= max) return; const i = m.n++;
    m.setMatrixAt(i, M.compose(Vp.set(x, y, z), Qt.setFromEuler(E.set(roll, yaw, pitch, 'YZX')), Vs.set(Math.max(sx, 1e-4), Math.max(sy, 1e-4), Math.max(sz, 1e-4))));
    if (extra) for (const k in extra) g.attributes[k].array.set(extra[k], i * attrs[k]);
  };
  m.flush = () => { m.count = m.n; m.instanceMatrix.needsUpdate = true; for (const k in attrs) g.attributes[k].needsUpdate = true; };
  return m;
};
export const solid = st => st.mat(`attribute vec3 color; varying vec3 vN2,vC; void main(){ vN2=normalize(mat3(instanceMatrix)*normal); vC=color; gl_Position=projectionMatrix*viewMatrix*instanceMatrix*vec4(position,1.); }`,
  `varying vec3 vN2,vC; void main(){ float l=dot(normalize(vN2),SUN)*.5+.5; gl_FragColor=vec4(vC*mix(vec3(.42,.44,.66),vec3(1.12,1.06,1.),smoothstep(.2,.9,l)),1.); }`);

/* ---------- distant hills ---------- */
const n2 = (x, y) => { const h = (a, b) => { const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return s - Math.floor(s); }, X = Math.floor(x), Y = Math.floor(y), s = t => t * t * (3 - 2 * t), a = s(x - X), b = s(y - Y); return mix(mix(h(X, Y), h(X + 1, Y), a), mix(h(X, Y + 1), h(X + 1, Y + 1), a), b); };
const ridge = (x, y) => { let s = 0, a = .5; for (let i = 0; i < 5; i++) { s += a * (1 - Math.abs(n2(x, y) * 2 - 1)); x = x * 2.03 + 5; y = y * 2.03 + 9; a *= .5; } return s; };
// detail > 0: gullies, tufts and a grassy crest, for hills that are nearly in focus
export const hills = (st, d0, d1, top, rough, lo, hi, gain = .5, detail = 0) => {
  const g = new THREE.PlaneGeometry(1, 1, detail ? 640 : 220, detail ? 72 : 36), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const v = p.getY(i) + .5, d = mix(d0, d1, v), x = p.getX(i) * d1 * 2.6, rise = Math.sin(Math.min(v * 1.25, 1) * Math.PI / 2);
    p.setXYZ(i, x, -14 + (top(x / d1) * d1 + st.camY + 14) * rise + (ridge(x * 5 / d1 + 3, d * 5 / d1) - .55) * rough * rise, -d);
  }
  g.computeVertexNormals();
  return st.add(new THREE.Mesh(g, st.mat(`varying vec3 vN2,vP; varying float vTop; void main(){ vN2=normal; vP=position; vTop=uv.y; gl_Position=projectionMatrix*viewMatrix*vec4(position,1.); }`,
    detail ? `varying vec3 vN2,vP; varying float vTop;
     float lump(vec3 q){ return texture(uN,q*.013).r*9.+texture(uN,q*.041).r*3.+texture(uN,q*.15).r*.9; }
     void main(){ vec3 q=vP*vec3(1.,.55,1.); float h=lump(q), e=.5; vec3 g=vec3(lump(q+vec3(e,0.,0.))-h,lump(q+vec3(0.,e,0.))-h,lump(q+vec3(0.,0.,e))-h)/e;
       vec3 n=normalize(normalize(vN2)-g*${detail.toFixed(2)}); float l=dot(n,SUN)*.5+.5, tuft=texture(uN,vP*vec3(.23,.4,.23)).g, crest=smoothstep(.45,.80,vTop+(h-6.5)*.03);
       gl_FragColor=vec4(mix(${col(lo)},${col(hi)},clamp(smoothstep(.35,.95,l)*.75+crest*.28-.1+(tuft-.5)*${gain.toFixed(2)},0.,1.)),1.); }`
    : `varying vec3 vN2,vP; void main(){ float l=dot(normalize(vN2),SUN)*.5+.5; float n=texture(uN,vP*.021).g;
     gl_FragColor=vec4(mix(${col(lo)},${col(hi)},clamp(smoothstep(.35,.95,l)*.8+(n-.5)*${gain.toFixed(2)},0.,1.)),1.); }`, {}, { side: THREE.DoubleSide })));
};

/* ---------- ground and grass. x is stored in screen space, so any aspect ratio is filled. Needs H() in the stage's glsl. ---------- */
export const ground = (st, fs, { nx = 60, ny = 90, d0 = 1.5, d1 = 46, u = {}, head = '' } = {}) => st.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 1, nx, ny),
  st.mat(`varying vec3 vP; void main(){ float d=mix(${d0.toFixed(1)},${d1.toFixed(1)},uv.y*uv.y); vec3 p=vec3(position.x*(d*TANV*uAspect*1.15+1.),0.,-d); p.y=H(p.xz)-.02; vP=p; gl_Position=projectionMatrix*viewMatrix*vec4(p,1.); }`, 'varying vec3 vP;' + head + fs, u)));
export const PLACE = `attribute vec4 a;
vec3 place(out float press,out float shade,out float patch_){ float d=a.y; vec2 p=vec2(a.x*(d*TANV*uAspect*1.12+.8),-d);
  vec2 m=texture2D(uMask,maskUv(p)).rg; shade=min(m.r,1.); press=min(m.g,1.);
  patch_=texture(uN,vec3(p*.055,.45)).r*.65+texture(uN,vec3(p*.16,.8)).r*.35;
  return vec3(p.x,H(p),p.y); }`;
export const scatter = (st, geo, count, d0, d1, pow, material) => {
  const a = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) a.set([rnd() * 2 - 1, d0 * Math.pow(d1 / d0, Math.pow(rnd(), pow)), rnd(), rnd()], i * 4);
  const g = new THREE.InstancedBufferGeometry(); g.index = geo.index; g.setAttribute('position', geo.attributes.position);
  g.setAttribute('a', new THREE.InstancedBufferAttribute(a, 4)); g.instanceCount = count;
  st.onResize.push(aspect => { g.instanceCount = count * clamp(.38 + aspect * .36, .4, 1) | 0; });
  return st.add(new THREE.Mesh(g, material));
};
export const blade = seg => {
  const p = [], ix = [];
  for (let i = 0; i < seg; i++) { p.push(-1, i / seg, 0, 1, i / seg, 0); const k = i * 2; i < seg - 1 ? ix.push(k, k + 1, k + 2, k + 1, k + 3, k + 2) : ix.push(k, k + 1, k + 2); }
  p.push(0, 1, 0); const g = new THREE.BufferGeometry(); g.setIndex(ix); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); return g;
};
export const grass = (st, { root = '#07170c', mid = '#23501f', tipA = '#3f7a2a', tipB = '#a9c25c', glint = '#d9d47a', near = 60000, far = 190000 } = {}) => {
  const m = st.mat(`${PLACE} varying vec4 vC; varying float vK;
void main(){
  float press,shade,pt; vec3 b=place(press,shade,pt); float d=a.y,t=position.y;
  float h=mix(.2,.44,a.z)*mix(.75,1.25,pt)*(1.-.5*press), ang=a.w*6.2832;
  #ifdef VILLAGE_PATH
  h*=smoothstep(-.1,.07,abs(b.x-lane(d))-pathWidth(d));
  #endif
  vec2 side=vec2(cos(ang),sin(ang)); side=normalize(side+vec2(sign(side.x)*.9,0.));
  vec2 w=wind(b.xz)+ring(b.xz)*1.1, lean=(vec2(-side.y,side.x)*(a.z-.3)*1.25+w)*h;
  vec3 p=b; p.xz+=side*position.x*(.007+d*.00105)*(1.-t*.55)+lean*t*t; p.y+=h*t*(1.-.22*t*dot(w,w)*3.);
  float face=abs(dot(normalize(vec2(-side.y,side.x)),normalize(SUN.xz)));
  vC=vec4(t,shade,pt,mix(.35,1.3,face*face)*mix(.6,1.3,a.w)); vK=d;
  gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
}`, `varying vec4 vC; varying float vK;
void main(){
  float t=vC.x; vec3 tip=mix(${col(tipA)},${col(tipB)},smoothstep(.35,.8,vC.z));
  vec3 c=mix(${col(root)},${col(mid)},smoothstep(.1,.65,t)); c=mix(c,tip,smoothstep(.5,1.,t)*.85);
  c*=vC.w*mix(.5,1.1,smoothstep(.28,.72,vC.z)); c+=${col(glint)}*.10*smoothstep(.7,1.,t)*vC.w;
  c=mix(c,c*vec3(.28,.36,.55),vC.y*.95);
  c=mix(c,${col('#6f93a8')},smoothstep(22.,48.,vK)*.16);
  gl_FragColor=vec4(c,1.);
}`, {}, { side: THREE.DoubleSide });
  const Q = small ? .5 : 1; scatter(st, blade(4), near * Q | 0, 3, 13, 1, m); scatter(st, blade(2), far * Q | 0, 12, 43, .8, m);
};

/* ---------- woolly bodies (stacked shells), their glow while still a tuft, and the shadow/press map ----------
   put(x,y,z,yaw,pitch,sx,sy,sz,{morph,seed,size,grow,coat:[r,g,b],puff,lift}) */
// fine: 1 = curly fleece, 3 = short fur; shade: tint of the side away from the sun
export const woolly = (st, max, fine = 1, shade = [.21, .225, .47]) => {
  const F = fine.toFixed(1), away = st.SUN.clone().multiplyScalar(-.42 / st.SUN.y); // shadows fall away from the sun
  const SHELLS = small ? 8 : 11, s = new THREE.IcosahedronGeometry(1, small ? 6 : 8).attributes.position.array, P = [], S = [];
  for (let k = 0; k < SHELLS; k++) for (let i = 0; i < s.length; i += 3) { P.push(s[i], s[i + 1], s[i + 2]); S.push(k / (SHELLS - 1)); }
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); geo.setAttribute('sh', new THREE.Float32BufferAttribute(S, 1));
  const wool = pool(st, geo, st.mat(`attribute float sh; attribute vec4 info,coat; varying vec3 vO,vNw; varying vec2 vI; varying float vSh; varying vec4 vCo;
void main(){ vec3 n=normalize(position); float l=texture(uN,n*.21+info.y).g;
  vec3 p=n*(.86+.2*l/${F}+sh*mix(.20,.12,info.x)/${F}); vO=n; vSh=sh; vI=info.xy; vCo=coat;
  vNw=normalize(mat3(instanceMatrix)*n); gl_Position=projectionMatrix*viewMatrix*instanceMatrix*vec4(p,1.); }`,
`varying vec3 vO,vNw; varying vec2 vI; varying float vSh; varying vec4 vCo;
void main(){ vec3 o=normalize(vO); float f=texture(uN,o*1.25*${F}+vI.y).g*.6+texture(uN,o*2.6*${F}+vI.y).r*.4;
  float e=f-vSh*.78-.02, al=clamp(e/max(fwidth(e),.001)+.5,0.,1.); if(al<.02) discard;
  vec3 n=normalize(vNw+(texture(uN,o*.42+vI.y).g-.5)*vec3(-.5,.9,.3));
  float l=dot(n,SUN)*.5+.5;
  vec3 body=vCo.rgb*mix(vec3(${shade}),vec3(1.06),smoothstep(.3,.84,l)); body*=mix(.66,1.04,vSh)*mix(.8,1.1,f);
  vec3 puff=mix(${col('#a3acdc')},vec3(1.06),smoothstep(.12,.88,l))*mix(.86,1.04,vSh)*vCo.w;
  gl_FragColor=vec4(mix(puff,body,clamp(vI.x,0.,1.)),al); }`, {}, { alphaToCoverage: true }), max, { info: 4, coat: 4 });
  const glow = pool(st, quad, st.mat(`attribute vec4 info; varying vec2 vQ; varying float vA; void main(){ vQ=position.xy; vA=(1.-clamp(info.x,0.,1.))*info.w;
  vec4 c=viewMatrix*vec4(instanceMatrix[3].xyz,1.); c.xy+=position.xy*info.z*1.55*step(.01,vA); c.z+=.1; gl_Position=projectionMatrix*c; }`,
  `varying vec2 vQ; varying float vA; void main(){ float r=length(vQ); gl_FragColor=vec4(vec3(1.,.98,.95)*pow(max(0.,1.-r),2.2)*.42*vA,1.); }`, {}, { raw: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }), max, { info: 4 });
  glow.renderOrder = 5;
  const shadows = new THREE.Scene(), flat = { add: m => { m.frustumCulled = false; shadows.add(m); return m; } };
  const mask = pool(flat, quad, st.mat(`attribute vec4 spot,info; varying vec2 vQ; varying vec4 vI; void main(){ vQ=position.xy*2.6; vI=vec4(spot.z,info.xzw);
  gl_Position=vec4(maskUv(spot.xy+vQ*info.z)*2.-1.,0.,1.); }`,
  `varying vec2 vQ; varying vec4 vI; void main(){ float h=max(vI.x,0.); vec2 o=vec2(${away.x.toFixed(3)},${away.z.toFixed(3)})*(1.+h*1.6); vec2 q=(vQ-o)/vec2(1.,.72);
   float s=exp(-dot(q,q)*1.5/(1.+h))/(1.+h*.9); gl_FragColor=vec4(s*1.15,exp(-dot(vQ,vQ)*2.6)*exp(-h*5.),0.,1.)*vI.w; }`, {}, { raw: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending, transparent: true }), max, { spot: 4, info: 4 });
  st.before.push(() => st.render(shadows, st.rtMask, true));
  const all = [wool, glow, mask];
  return {
    reset: () => all.forEach(m => m.reset()), flush: () => all.forEach(m => m.flush()),
    put(x, y, z, yaw, pitch, sx, sy, sz, { morph, seed, size, grow = 1, coat, puff = 1, lift = 0 }) {
      const info = [morph, seed, size, grow];
      wool.put(x, y, z, yaw, pitch, 0, sx, sy, sz, { info, coat: [...coat, puff] });
      glow.put(x, y, z, 0, 0, 0, 1, 1, 1, { info: [morph, seed, size, grow * puff] }); mask.put(0, 0, 0, 0, 0, 0, 1, 1, 1, { info, spot: [x, z, lift, 0] });
    },
  };
};

/* ---------- things with wings ---------- */
const wingGeo = (body, wings) => { // wings: rows of [z, xFront, xBack, colour], mirrored; y stays 0 and the shader flaps them
  const g = merge(body), P = [...g.attributes.position.array], N = [...g.attributes.normal.array], C = [...g.attributes.color.array], W = P.slice(0, P.length / 3).fill(0);
  for (const rows of wings) for (const s of [1, -1]) for (let i = 0; i < rows.length - 1; i++) {
    const [a, b] = [rows[i], rows[i + 1]], v = [[a[1], a[0], a[3]], [a[2], a[0], a[3]], [b[1], b[0], b[3]], [a[2], a[0], a[3]], [b[2], b[0], b[3]], [b[1], b[0], b[3]]];
    for (const [x, z, c] of v) { P.push(x, 0, z * s); N.push(0, 1, 0); C.push(...rgb(c)); W.push(1); }
  }
  const o = new THREE.BufferGeometry(); [['position', P, 3], ['normal', N, 3], ['color', C, 3], ['wing', W, 1]].forEach(([k, v, n]) => o.setAttribute(k, new THREE.Float32BufferAttribute(v, n))); return o;
};
const WHITE = '#ffffff', GREY = '#c9d0dc';
export const BIRD = () => wingGeo([
  [ball(0,0,0,.39,.13,.125),WHITE], [ball(.29,.055,0,.2,.106,.1,.32),WHITE],
  [ball(.417,.116,0,.127,.111,.106),WHITE],
  [new THREE.ConeGeometry(.043,.21,9).rotateZ(-Math.PI/2).translate(.603,.097,0),'#f7ad36'],
  ...[-1,1].flatMap(side => [
    [ball(.454,.14,.097*side,.021,.021,.015),'#182433'],
    [ball(-.395,.016,.063*side,.23,.027,.083,.05,.23*side),WHITE]
  ])
],[[[.035,.18,-.2,WHITE],[.23,.26,-.21,GREY],[.48,.31,-.135,GREY],
  [.66,.285,-.08,GREY],[.89,.13,-.115,'#aab7cb'],[.96,.065,-.135,'#303d52'],
  [1.13,-.09,-.175,'#20293e'],[1.24,-.2,-.21,WHITE]]]);
export const BUTTERFLY = () => wingGeo([
  [ball(-.06,0,0,.32,.044,.041),'#241722'], [ball(.21,0,0,.075,.067,.066),'#231923'],
  ...[-1,1].map(side=>[ball(.348,.04,.068*side,.153,.011,.011,.24,-side*.45),'#382430'])
],[[[.016,.23,-.04,WHITE],[.3,.52,-.03,WHITE],[.6,.63,.05,WHITE],[.75,.58,.17,WHITE],
  [.82,.49,.29,'#241825'],[.84,.43,.37,'#241825']],
  [[.02,.035,-.22,WHITE],[.26,.015,-.49,WHITE],[.43,-.02,-.54,WHITE],
  [.57,-.1,-.48,WHITE],[.66,-.2,-.39,'#241825'],[.68,-.26,-.32,'#241825']]]);
export const flyers = (st, geo, { max, speed, turn = 2, target, flap = [9, .55], size = 1, sway = 0, lit = 1, butterfly = false }) => {
  const mesh = pool(st, geo, st.mat(`attribute vec3 color,tint; attribute float wing; attribute vec4 fl;
varying vec3 vC,vN2,vWing;
void main(){
  vec3 p=position; float s=abs(p.z), phase=uT*fl.y+fl.x;
  vWing=vec3(p.x,s,wing);
  float th=${butterfly ? 'fl.z*(sin(phase-s*.35)+.24)' :
    '.13+.23*sin(s*3.5)+fl.z*mix(.06,1.,smoothstep(-.45,.45,sin(phase*.18)))*sin(phase-s*.95)'};
  p=mix(p,vec3(p.x,s*sin(th),p.z*cos(th)),wing);
  vN2=mat3(instanceMatrix)*normalize(mix(normal,vec3(0.,cos(th),-sign(p.z)*sin(th)),wing));
  vC=color*tint; gl_Position=projectionMatrix*viewMatrix*instanceMatrix*vec4(p,1.);
}`, `varying vec3 vC,vN2,vWing;
void main(){
  vec3 c=vC;
  if(vWing.z>.5){
    vec2 q=vWing.xy;
    ${butterfly ? `
    float span=q.x>0.?length(q*vec2(.68,1.)):length(q*vec2(.79,1.12));
    float vein=abs(sin(atan(q.x,q.y)*9.));
    float ink=max(smoothstep(.68,.75,span),.48*(1.-smoothstep(.03,.22,vein)));
    c=mix(c*1.35,vec3(.028,.014,.024),ink);
    float dots=length(vec2((span-.76)*1.45,.1*cos(atan(q.x,q.y)*14.)));
    c=mix(c,vec3(1.,.87,.57),1.-smoothstep(.018,.042,dots));` :
    `c*=1.-.16*smoothstep(.48,1.,q.y)*smoothstep(.05,-.12,q.x)*(.5+.5*cos(66.*q.y+15.*q.x));`}
  }
  float l=abs(dot(normalize(vN2),SUN))*.6+.4;
  gl_FragColor=vec4(c*mix(vec3(.55,.58,.78),vec3(1.1),l)*${lit.toFixed(2)},1.);
}`, {}, { side: THREE.DoubleSide }), max + 12, { fl: 4, tint: 3 });
  const list = [];
  return {
    list,
    spawn(o) {
      list.push({ vx: 0, vy: speed * .5, vz: 0, s: 0, seed: rnd() * 9, tint: [1, 1, 1], to: target(), wait: 6, yaw: 0, roll: 0, gone: 0, k: size * (.85 + rnd() * .3), ...o });
      const here = list.filter(b => !b.gone); if (here.length > max) here[0].gone = .01; // too many: the oldest leaves
    },
    update(dt) {
      mesh.reset();
      for (let i = list.length; i--;) {
        const b = list[i]; b.wait -= dt; if (b.gone) b.gone += dt;
        const dx = b.to.x - b.x, dy = b.to.y + (b.gone ? b.gone * 4 : 0) - b.y, dz = b.to.z - b.z, l = Math.hypot(dx, dy, dz) || 1;
        if (l < 1 || b.wait < 0) { b.to = target(); b.wait = 5 + rnd() * 6; }
        const k = 1 - Math.exp(-turn * dt); b.vx += (dx / l * speed - b.vx) * k; b.vy += (dy / l * speed * .8 + Math.sin(st.time * 7 + b.seed * 9) * sway - b.vy) * k; b.vz += (dz / l * speed - b.vz) * k;
        b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt; b.s = clamp(b.s + dt * (b.gone > 2 ? -1 : 2.5)); if (b.gone > 2 && !b.s) { list.splice(i, 1); continue; }
        const a = Math.atan2(-b.vz, b.vx); let da = a - b.yaw; da = Math.atan2(Math.sin(da), Math.cos(da)); b.yaw += da * Math.min(1, dt * 6); b.roll += (clamp(-da * 1.6, -.7, .7) - b.roll) * Math.min(1, dt * 4);
        mesh.put(b.x, b.y, b.z, b.yaw, Math.atan2(b.vy, Math.hypot(b.vx, b.vz) + .3) * .6, b.roll, b.k * smooth(0, 1, b.s), undefined, undefined, { fl: [b.seed * 7, flap[0] * (.85 + (b.seed % 1) * .3), flap[1], 0], tint: b.tint });
      }
      mesh.flush();
    },
  };
};

/* ---------- round glows (camera-facing dots, tone = r,g,b,strength) and sparks: splashes, snow dust, trails ---------- */
export const glows = (st, max, additive = true) => {
  const m = pool(st, quad, st.mat(`attribute vec4 tone; varying vec2 vQ; varying vec4 vT; void main(){ vQ=position.xy; vT=tone; vec4 c=viewMatrix*vec4(instanceMatrix[3].xyz,1.); c.xy+=position.xy*length(instanceMatrix[0].xyz); gl_Position=projectionMatrix*c; }`,
    `varying vec2 vQ; varying vec4 vT; void main(){ float r=length(vQ); float a=${additive ? 'pow(max(0.,1.-r),2.)' : 'smoothstep(1.,.3,r)'}*vT.a; gl_FragColor=vec4(vT.rgb${additive ? '*a,1.' : ',a'}); }`, {}, { raw: true, transparent: true, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending }), max, { tone: 4 });
  m.renderOrder = 6; return m;
};
export const sparks = (st, max = 240, additive = true) => {
  const m = glows(st, max, additive), list = [];
  return {
    spawn: o => { if (list.length >= max) list.shift(); list.push({ vx: 0, vy: 0, vz: 0, g: 0, drag: 1, life: 1, age: 0, size: .1, tone: [1, 1, 1], ...o }); },
    burst(n, x, y, z, v, o) { for (let i = 0; i < n; i++) { const a = rnd() * 6.283, r = v * (.3 + rnd() * .7); this.spawn({ x, y, z, vx: Math.cos(a) * r, vy: v * (.4 + rnd()), vz: Math.sin(a) * r * .6, ...o, size: (o.size || .1) * (.5 + rnd()) }); } },
    update(dt) {
      m.reset();
      for (let i = list.length; i--;) { const p = list[i]; if ((p.age += dt) > p.life) { list.splice(i, 1); continue; } const f = Math.exp(-p.drag * dt); p.vx *= f; p.vz *= f; p.vy = p.vy * f - p.g * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt; m.put(p.x, p.y, p.z, 0, 0, 0, p.size, undefined, undefined, { tone: [...p.tone, 1 - p.age / p.life] }); }
      m.flush();
    },
  };
};

/* ---------- fireflies; amount is a uniform 0..1 ---------- */
export const fireflies = (st, n, amount, { d0 = 5, d1 = 26, y0 = .3, y1 = 1.8, colour = '#ffe36a' } = {}) => {
  const m = scatter(st, quad, n, d0, d1, 1, st.mat(`attribute vec4 a; uniform float uAmt; varying vec2 vQ; varying float vA;
void main(){ float d=a.y, s=a.z*40.; vec3 p=vec3(a.x*(d*TANV*uAspect*1.05+.3),0.,-d); p.x+=sin(uT*.31+s)*.7+sin(uT*.83+s*2.)*.2; p.z+=cos(uT*.27+s*3.)*.6;
  p.y=H(p.xz)+mix(${y0.toFixed(2)},${y1.toFixed(2)},a.w)+sin(uT*.6+s*1.7)*.25; vQ=position.xy; vA=uAmt*pow(.5+.5*sin(uT*(1.1+a.w)+s*5.),3.);
  vec4 c=viewMatrix*vec4(p,1.); c.xy+=position.xy*(.05+d*.0035)*step(.01,uAmt); gl_Position=projectionMatrix*c; }`,
    `varying vec2 vQ; varying float vA; void main(){ float r=length(vQ); gl_FragColor=vec4((${col(colour)}*pow(max(0.,1.-r),2.)*1.6+vec3(1.,1.,.8)*smoothstep(.28,.1,r)*1.5)*vA,1.); }`, { uAmt: amount }, { raw: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
  m.renderOrder = 6; return m;
};

/* ---------- toolbar button ---------- */
export const button = (text, fn) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = text; b.onclick = () => fn(b); document.getElementById('bar').append(b); return b; };
let hintTimer;
export const say = (text, seconds = 0) => { clearTimeout(hintTimer); hint.textContent = text; hint.classList.remove('off'); if (seconds) hintTimer = setTimeout(() => hint.classList.add('off'), seconds * 1000); };
