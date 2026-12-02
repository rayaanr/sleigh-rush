import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import * as MD from '../models/models.js';
import { makeSleighHQ } from '../models/sleigh.js';
import { makeSpruceHQ, spruceMaterials } from '../models/trees.js';
import { LOOKS, animateRiderHQ, triggerThrow } from '../models/rider.js';
import { animateReindeer } from '../models/reindeer.js';
import { initAudio, sfx, updateAudio, setMuted, isMuted, suspendAudio } from './audio.js';

// ---------------------------------------------------------------- helpers
const V = THREE.Vector3;
const UP = new V(0, 1, 0);
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const lerp = (a, b, t) => a + (b - a) * t;
const rand = (a, b) => a + Math.random() * (b - a);
let seed = 1337;
const srand = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
const srange = (a, b) => a + srand() * (b - a);

// ---------------------------------------------------------------- renderer / scene
const canvas = document.getElementById('c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;

// ---------------------------------------------------------------- quality (auto-adjusts to the device)
const Q = { level: 2, mode: 'auto', nearBack: -130, nearFwd: 230, animR: 90, snow: 1600 };
try { Q.mode = localStorage.getItem('sr-gfx') || 'auto'; } catch (e) { /* ignore */ }
const weakDevice = matchMedia('(pointer: coarse)').matches || (navigator.hardwareConcurrency || 8) <= 4 || (navigator.deviceMemory || 8) <= 4;
function applyQuality(level) {
  Q.level = level;
  const dpr = window.devicePixelRatio || 1;
  renderer.setPixelRatio([Math.min(dpr, 0.75), Math.min(dpr, 1), Math.min(dpr, 1.5)][level]);
  Object.assign(Q, [{ nearBack: -40, nearFwd: 90, animR: 30, snow: 400 }, { nearBack: -80, nearFwd: 150, animR: 50, snow: 900 }, { nearBack: -130, nearFwd: 230, animR: 90, snow: 1600 }][level]);
  if (typeof sun !== 'undefined') sun.castShadow = level > 0;
  if (typeof snowGeo !== 'undefined') snowGeo.setDrawRange(0, Q.snow);
  resize();
  const b = document.getElementById('gfx');
  if (b) b.textContent = 'Graphics: ' + (Q.mode === 'auto' ? `Auto (${['low', 'medium', 'high'][level]})` : Q.mode[0].toUpperCase() + Q.mode.slice(1));
}
const scene = new THREE.Scene();
const FOG = 0xdbe7f4;
scene.fog = new THREE.Fog(FOG, 90, 680);
scene.background = new THREE.Color(FOG);

const camera = new THREE.PerspectiveCamera(68, 1, 0.3, 2500);

function resize() {
  if (typeof camera === 'undefined') return;
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
resize();

// sky dome
{
  const g = new THREE.SphereGeometry(1800, 32, 16);
  const col = [];
  const top = new THREE.Color(0x4f86cf), hor = new THREE.Color(0xe3edf7);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const t = clamp(p.getY(i) / 1800, 0, 1);
    const c = hor.clone().lerp(top, Math.pow(t, 0.6));
    col.push(c.r, c.g, c.b);
  }
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  var sky = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false }));
  scene.add(sky);
}

const hemi = new THREE.HemisphereLight(0xe6f0ff, 0xf4f7fb, 0.75);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xfff0d8, 2.4);
sun.castShadow = true;
sun.shadow.mapSize.set(1024, 1024);
const sc = sun.shadow.camera;
sc.left = -34; sc.right = 34; sc.top = 34; sc.bottom = -34; sc.near = 1; sc.far = 220;
sun.shadow.bias = -0.0005;
sun.shadow.normalBias = 0.04;
scene.add(sun, sun.target);
const SUN_OFF = new V(-55, 80, 30);
// sky reflections for glossy paint, metal and snow
{
  const pm = new THREE.PMREMGenerator(renderer);
  const env = new THREE.Scene();
  env.add(new THREE.Mesh(sky.geometry, sky.material));
  const disc = new THREE.Mesh(new THREE.SphereGeometry(60, 16, 12), new THREE.MeshBasicMaterial({ color: new THREE.Color(0xfff1d6).multiplyScalar(12) }));
  disc.position.copy(SUN_OFF).normalize().multiplyScalar(1200);
  env.add(disc);
  scene.environment = pm.fromScene(env, 0.03, 1, 3000).texture;
  scene.environmentIntensity = 0.6;
  pm.dispose();
}

// ---------------------------------------------------------------- track
const pts = [];
const NPTS = 38;
for (let i = 0; i < NPTS; i++) {
  const z = -i * 62;
  const x = Math.sin(i * 0.78) * 52 + Math.sin(i * 0.29 + 1) * 80;
  const y = -i * 13 - Math.sin(i * 0.35) * 14;
  pts.push(new V(x, y, z));
}
const curve = new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.5);
const L = curve.getLength();
const STEP = 2.5;
const NS = Math.floor(L / STEP);
const P = [], T = [], R = [], UPV = [];
for (let i = 0; i <= NS; i++) {
  const tt = Math.min(1, (i * STEP) / L);
  const p = curve.getPointAt(tt);
  const t = curve.getTangentAt(tt).normalize();
  const r = new V().crossVectors(t, UP).normalize();
  const u = new V().crossVectors(t.clone().negate(), r).normalize();
  P.push(p); T.push(t); R.push(r); UPV.push(u);
}
// signed curvature (positive = turning right), smoothed
const CURV = new Float32Array(NS + 1);
{
  const raw = new Float32Array(NS + 1);
  for (let i = 1; i < NS; i++) raw[i] = new V().subVectors(T[i + 1], T[i - 1]).dot(R[i]) / (2 * STEP);
  for (let i = 0; i <= NS; i++) { let s = 0, n = 0; for (let k = -6; k <= 6; k++) { const j = i + k; if (j >= 0 && j <= NS) { s += raw[j]; n++; } } CURV[i] = s / n; }
}
const bankAt = (i) => clamp(CURV[clamp(Math.round(i), 0, NS)] * 20, -0.27, 0.27);
const START_S = 30;
const FINISH_S = (NS - 100) * STEP;
const RUNOUT_END = (NS - 8) * STEP;          // where finished sleighs come to rest
const G = 9.8;
const HALF_W = 10.5;

function frame(s, out) {
  const f = clamp(s / STEP, 0, NS - 1.0001);
  const i = Math.floor(f), a = f - i;
  out.p.lerpVectors(P[i], P[i + 1], a);
  out.t.lerpVectors(T[i], T[i + 1], a).normalize();
  out.r.lerpVectors(R[i], R[i + 1], a).normalize();
  out.u.lerpVectors(UPV[i], UPV[i + 1], a).normalize();
  out.i = f;
  return out;
}
const mkF = () => ({ p: new V(), t: new V(), r: new V(), u: new V(), i: 0 });
function groundH(s, u) {
  const f = clamp(s / STEP, 0, NS - 1.0001), i = Math.floor(f), a = f - i;
  return lerp(P[i].y + bankH(i, u), P[i + 1].y + bankH(i + 1, u), a);
}
function curvAt(s) {
  const f = clamp(s / STEP, 0, NS - 1.0001), i = Math.floor(f), a = f - i;
  return lerp(CURV[i], CURV[i + 1], a);
}
function trackPitch(s) {
  const f = clamp(s / STEP, 0, NS - 1.0001), i = Math.floor(f);
  return Math.asin(clamp(T[i].y, -1, 1));
}

// cross-section: offsets and base heights
const OFF = [-62, -36, -20, -14, -12.5, -11.5, -6, 0, 6, 11.5, 12.5, 14, 20, 36, 62];
const BASEH = [30, 11, 3.2, 1.0, 0.45, 0.12, 0, 0, 0, 0.12, 0.45, 1.0, 3.2, 11, 30];
function noiseAt(i, k) {
  const o = Math.abs(OFF[k]);
  if (o < 19) return 0;
  const amp = o > 50 ? 9 : 3.5;
  return (Math.sin(i * 0.19 + k * 1.7) + Math.sin(i * 0.067 + k * 2.9) * 0.8 + Math.sin(i * 0.53 + k) * 0.25) * amp;
}
const KICKERS = [];
for (let s = 380; s < FINISH_S - 150; s += 470 + (KICKERS.length % 2) * 80) KICKERS.push(s);
function kickerH(s, u) {
  const w = Math.abs(u) < 12 ? 1 : Math.abs(u) < 14.5 ? (14.5 - Math.abs(u)) / 2.5 : 0;
  if (!w) return 0;
  for (const k of KICKERS) {
    const x = s - k;
    if (x < 0 || x > 15) continue;
    if (x <= 12.5) return w * 1.0 * Math.pow(x / 12.5, 1.7);
    return w * 1.0 * (1 - (x - 12.5) / 2.5);
  }
  return 0;
}
function bankH(i, u) {
  const ii = clamp(Math.round(i), 0, NS);
  const kick = kickerH(ii * STEP, u);
  const tilt = Math.abs(u) < 14 ? -u * bankAt(ii) : -Math.sign(u) * 14 * bankAt(ii);
  for (let k = 0; k < OFF.length - 1; k++) {
    if (u <= OFF[k + 1]) {
      const a = clamp((u - OFF[k]) / (OFF[k + 1] - OFF[k]), 0, 1);
      return lerp(BASEH[k] + noiseAt(ii, k), BASEH[k + 1] + noiseAt(ii, k + 1), a) + tilt + kick;
    }
  }
  return BASEH[BASEH.length - 1];
}

// terrain mesh
{
  const C = OFF.length;
  const pos = [], col = [], idx = [], uv = [], uv1 = [];
  const bank = new THREE.Color(0xffffff), far = new THREE.Color(0xe6eef8);
  for (let i = 0; i <= NS; i++) {
    for (let k = 0; k < C; k++) {
      const o = OFF[k];
      const h = bankH(i, o);
      const v = P[i].clone().addScaledVector(R[i], o).addScaledVector(UP, h);
      pos.push(v.x, v.y, v.z);
      const c = Math.abs(o) < 40 ? bank : far;
      col.push(c.r, c.g, c.b);
      uv.push((o + 110) / 220, (i * STEP) / 40);
      uv1.push(o / 7, (i * STEP) / 7);
    }
  }
  for (let i = 0; i < NS; i++) {
    for (let k = 0; k < C - 1; k++) {
      const a = i * C + k, b = a + 1, c = a + C, d = c + 1;
      idx.push(a, b, c, b, d, c);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('uv1', new THREE.Float32BufferAttribute(uv1, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  const tex = MD.makeSnowTextures(HALF_W / 220);
  const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, map: tex.map, normalMap: tex.normal, normalScale: new THREE.Vector2(0.55, 0.55), roughness: 0.78, metalness: 0 }));
  m.receiveShadow = true;
  scene.add(m);
}

// course poles every 25m
{
  const n = Math.floor(FINISH_S / 25) * 2;
  const pole = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.07, 0.07, 2.2, 6), new THREE.MeshStandardMaterial({ color: 0x2c3442 }), n);
  const flag = new THREE.InstancedMesh(new THREE.BoxGeometry(0.06, 0.55, 0.8), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.6 }), n);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), F = mkF();
  const cA = new THREE.Color(0xff6a2b), cB = new THREE.Color(0x2b7bff);
  let j = 0;
  for (let s = START_S; s < FINISH_S && j < n; s += 25) {
    frame(s, F);
    for (const side of [-1, 1]) {
      if (j >= n) break;
      const u = side * (HALF_W + 1.4);
      const base = F.p.clone().addScaledVector(F.r, u).addScaledVector(UP, bankH(F.i, u));
      q.setFromRotationMatrix(new THREE.Matrix4().makeBasis(F.r, UP, F.t.clone().negate()));
      m.compose(base.clone().addScaledVector(UP, 1.1), q, new V(1, 1, 1));
      pole.setMatrixAt(j, m);
      m.compose(base.clone().addScaledVector(UP, 1.85).addScaledVector(F.t, -0.42), q, new V(1, 1, 1));
      flag.setMatrixAt(j, m);
      flag.setColorAt(j, side < 0 ? cA : cB);
      j++;
    }
  }
  pole.count = flag.count = j;
  pole.castShadow = flag.castShadow = true;
  scene.add(pole, flag);
}

// trees: detailed spruces, split into chunks so far-away ones are culled
const treeChunks = [];
{
  // far: cheap low-poly cones; near: detailed spruces with bark + needle cards
  const variants = [MD.makeSpruceGeo(7, 9, 2.6, 1), MD.makeSpruceGeo(6, 7, 2.2, 2, 0.7), MD.makeSpruceGeo(8, 11, 2.9, 3, 0.45)];
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.88, color: 0xc8d4cc });
  const hq = [makeSpruceHQ(1, 9, 2.6), makeSpruceHQ(2, 7, 2.2), makeSpruceHQ(3, 11, 2.9)];
  const hqM = spruceMaterials();
  const CH = 40; // samples per chunk (100m)
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), col = new THREE.Color();
  for (let c0 = 0; c0 <= NS; c0 += CH) {
    const lists = variants.map(() => []);
    for (let i = c0; i < Math.min(NS + 1, c0 + CH); i += 2) {
      for (let n = 0; n < 3; n++) {
        const side = srand() < 0.5 ? -1 : 1;
        const near = srand() < 0.6;
        const u = side * (near ? srange(15.5, 30) : srange(30, 60));
        const pos = P[i].clone().addScaledVector(R[i], u).addScaledVector(UP, bankH(i, u) - 0.4);
        const sc = srange(0.75, 1.5);
        q.setFromAxisAngle(UP, srand() * 6.28);
        m.compose(pos, q, new V(sc, sc * srange(0.9, 1.2), sc));
        lists[Math.floor(srand() * variants.length)].push(m.clone());
      }
    }
    const chunk = { s: (c0 + CH / 2) * STEP, near: [], far: [] };
    lists.forEach((list, vi) => {
      if (!list.length) return;
      const tints = list.map(() => new THREE.Color(srange(0.85, 1.08), srange(0.9, 1.1), srange(0.85, 1.02)));
      const im = new THREE.InstancedMesh(variants[vi], mat, list.length);
      list.forEach((mm, j) => { im.setMatrixAt(j, mm); im.setColorAt(j, tints[j]); });
      im.computeBoundingSphere(); im.receiveShadow = true;
      scene.add(im); chunk.far.push(im);
      for (const part of ['trunk', 'foliage', 'core']) {
        const nm = new THREE.InstancedMesh(hq[vi][part], hqM[part], list.length);
        list.forEach((mm, j) => { nm.setMatrixAt(j, mm); if (part === 'foliage') nm.setColorAt(j, tints[j]); });
        nm.computeBoundingSphere(); nm.castShadow = true; nm.receiveShadow = part !== 'foliage';
        nm.visible = false; scene.add(nm); chunk.near.push(nm);
      }
    });
    treeChunks.push(chunk);
  }
}

// log cabins near the start, wooden fences along the banks
const chimneys = [];
{
  const spots = [[12, -30, 0.3], [40, 32, -0.4], [75, -38, 0.1], [140, 34, 0.6], [900, -34, 0.2], [1500, 36, -0.3]];
  for (const [s, u, rot] of spots) {
    if (s > FINISH_S) continue;
    const c = MD.makeCabin();
    const F = frame(s, mkF());
    c.position.copy(F.p).addScaledVector(F.r, u).addScaledVector(UP, bankH(F.i, u) - 0.3);
    c.lookAt(F.p.clone().addScaledVector(UP, c.position.y - F.p.y));
    c.rotateY(Math.PI + rot);
    scene.add(c);
    chimneys.push(c);
  }
  const posts = [], rails = [];
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), F = mkF(), F2 = mkF();
  for (let s = START_S - 20; s < RUNOUT_END + 10; s += 3) {
    for (const side of [-1, 1]) {
      const u = side * 13.2;
      frame(s, F); frame(s + 3, F2);
      const a = F.p.clone().addScaledVector(F.r, u).addScaledVector(UP, bankH(F.i, u));
      const b = F2.p.clone().addScaledVector(F2.r, u).addScaledVector(UP, bankH(F2.i, u));
      q.setFromRotationMatrix(new THREE.Matrix4().makeBasis(F.r, UP, F.t.clone().negate()));
      m.compose(a.clone().addScaledVector(UP, 0.55), q, new V(1, 1, 1)); posts.push(m.clone());
      for (const h of [0.45, 0.9]) {
        const mid = a.clone().lerp(b, 0.5).addScaledVector(UP, h);
        const dir = b.clone().sub(a);
        const rq = new THREE.Quaternion().setFromUnitVectors(new V(0, 0, 1), dir.clone().normalize());
        m.compose(mid, rq, new V(1, 1, dir.length())); rails.push(m.clone());
      }
    }
  }
  const woodM = new THREE.MeshStandardMaterial({ color: 0x6b4a32, roughness: 0.9 });
  const pm = new THREE.InstancedMesh(new THREE.BoxGeometry(0.14, 1.1, 0.14), woodM, posts.length);
  posts.forEach((mm, j) => pm.setMatrixAt(j, mm));
  const rm = new THREE.InstancedMesh(new THREE.BoxGeometry(0.07, 0.1, 1.02), woodM, rails.length);
  rails.forEach((mm, j) => rm.setMatrixAt(j, mm));
  pm.castShadow = rm.castShadow = true;
  scene.add(pm, rm);
}

// mountain range: a ridged heightfield ring all around the valley
{
  let minX = 1e9, maxX = -1e9, minZ = 1e9, maxZ = -1e9;
  for (const p of P) { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z); }
  const cx = (minX + maxX) / 2, cz = (minZ + maxZ) / 2;
  const A = (maxX - minX) / 2 + 150, B = (maxZ - minZ) / 2 + 150;
  // base height follows the track's descent along z
  const baseY = (z) => {
    const f = clamp((z - P[0].z) / (P[NS].z - P[0].z), 0, 1);
    const i = Math.round(f * NS);
    return P[i].y;
  };
  const SEG = 220, RINGS = 26;
  const pos = [], col = [], idx = [];
  const snowC = new THREE.Color(0xf4f8fd), rockC = new THREE.Color(0x6f7680), rockD = new THREE.Color(0x4c535c), forestC = new THREE.Color(0x1f3a2c);
  const ridged = (x, y) => 1 - Math.abs(MD.noise3(x, y, 3.1));
  const H = [];
  for (let rI = 0; rI <= RINGS; rI++) {
    const r = 1 + (rI / RINGS) * 1.6;
    for (let sI = 0; sI <= SEG; sI++) {
      const th = (sI / SEG) * Math.PI * 2;
      const x = cx + Math.cos(th) * A * r, z = cz + Math.sin(th) * B * r;
      const k = (r - 1) / 1.6;
      const px = Math.cos(th) * 7, pz = Math.sin(th) * 7;
      const ridge = ridged(px + r * 2.2, pz + r * 2.2) * 0.65 + ridged(px * 2.3 + r * 5, pz * 2.3) * 0.25 + MD.noise3(px * 6, pz * 6, r * 8) * 0.1;
      const h = Math.pow(Math.min(1, k * 1.6), 1.3) * (180 + ridge * 420) + ridge * 40 * k - 30 * (1 - k);
      H.push(h);
      pos.push(x, baseY(z) + h, z);
    }
  }
  for (let rI = 0; rI < RINGS; rI++) for (let sI = 0; sI < SEG; sI++) {
    const a = rI * (SEG + 1) + sI, b = a + 1, c = a + SEG + 1, d = c + 1;
    idx.push(a, c, b, b, c, d);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const nrm = geo.attributes.normal, cc = new THREE.Color();
  for (let i = 0; i < H.length; i++) {
    const ny = Math.abs(nrm.getY(i)), h = H[i];
    const x = pos[i * 3], z = pos[i * 3 + 2];
    cc.copy(rockC).lerp(rockD, Math.max(0, MD.noise3(x * 0.02, h * 0.03, z * 0.02)));
    const snowK = THREE.MathUtils.smoothstep(ny + MD.noise3(x * 0.03, z * 0.03, 1) * 0.15, 0.62, 0.8);
    cc.lerp(snowC, snowK);
    if (h < 120 && MD.noise3(x * 0.05, z * 0.05, 7) > -0.1 && ny > 0.55) cc.lerp(forestC, THREE.MathUtils.smoothstep(120 - h, 0, 50) * 0.85);
    col.push(cc.r, cc.g, cc.b);
  }
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  const range = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, normalMap: MD.rockNormal(), normalScale: new THREE.Vector2(0.4, 0.4) }));
  range.frustumCulled = false;
  scene.add(range);
}

// start + finish arches
function makeArch(s, label, checker) {
  const F = frame(s, mkF());
  const g = new THREE.Group();
  const postMat = new THREE.MeshStandardMaterial({ color: 0x1d2433, roughness: 0.5 });
  for (const side of [-1, 1]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.6, 7, 0.6), postMat);
    post.position.set(side * (HALF_W + 1.6), 3.5, 0);
    post.castShadow = true;
    g.add(post);
  }
  const cv = document.createElement('canvas');
  cv.width = 1024; cv.height = 128;
  const x = cv.getContext('2d');
  if (checker) {
    for (let a = 0; a < 32; a++) for (let b = 0; b < 4; b++) { x.fillStyle = (a + b) % 2 ? '#111' : '#fff'; x.fillRect(a * 32, b * 32, 32, 32); }
    x.fillStyle = '#ff5a1f'; x.fillRect(312, 14, 400, 100);
  } else { x.fillStyle = '#ff5a1f'; x.fillRect(0, 0, 1024, 128); }
  x.fillStyle = '#fff'; x.font = 'italic 900 84px system-ui, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillText(label, 512, 66);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  const banner = new THREE.Mesh(new THREE.BoxGeometry(2 * HALF_W + 3.8, 1.6, 0.3), [postMat, postMat, postMat, postMat, new THREE.MeshStandardMaterial({ map: tex }), new THREE.MeshStandardMaterial({ map: tex })]);
  banner.position.set(0, 6.6, 0);
  banner.castShadow = true;
  g.add(banner);
  g.position.copy(F.p);
  g.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(F.r, UP, F.t.clone().negate()));
  scene.add(g);
}
makeArch(START_S + 8, 'SLEIGH RUSH', false);
makeArch(FINISH_S, 'FINISH', true);

{
  const lipM = new THREE.MeshStandardMaterial({ color: 0x9fd8ff, emissive: 0x4fb4ff, emissiveIntensity: 1.4, roughness: 0.4 });
  const flagM = new THREE.MeshStandardMaterial({ color: 0xff6a2b, roughness: 0.6 });
  for (const k of KICKERS) {
    const F = frame(k + 12.5, mkF());
    const lip = new THREE.Mesh(new THREE.BoxGeometry(2 * HALF_W + 2, 0.08, 0.35), lipM);
    lip.position.copy(F.p).addScaledVector(UP, groundH(k + 12.5, 0) - F.p.y + 0.05);
    lip.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(F.r, UP, F.t.clone().negate()));
    scene.add(lip);
    for (const side of [-1, 1]) {
      const u = side * (HALF_W + 1.6);
      const f = new THREE.Mesh(new THREE.ConeGeometry(0.35, 2.4, 4), flagM);
      f.position.copy(F.p).addScaledVector(F.r, u).addScaledVector(UP, groundH(k + 12.5, u) - F.p.y + 1.2);
      f.castShadow = true; scene.add(f);
    }
  }
}

// ---------------------------------------------------------------- models
const stdMat = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.55, ...o });
function shadowAll(g) { g.traverse((o) => { if (o.isMesh) { o.castShadow = true; } }); return g; }

function nameTag(text, color) {
  const cv = document.createElement('canvas');
  cv.width = 256; cv.height = 64;
  const x = cv.getContext('2d');
  x.fillStyle = 'rgba(10,18,32,0.72)';
  x.beginPath(); x.roundRect(8, 10, 240, 44, 22); x.fill();
  x.fillStyle = color; x.beginPath(); x.arc(34, 32, 9, 0, 7); x.fill();
  x.fillStyle = '#fff'; x.font = '700 26px system-ui, sans-serif'; x.textBaseline = 'middle';
  x.fillText(text, 52, 33);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, depthWrite: false, transparent: true }));
  sp.scale.set(1.9, 0.48, 1);
  sp.position.set(0, 3.25, 0);
  sp.renderOrder = 10;
  return sp;
}

// ---------------------------------------------------------------- obstacles & pickups
const obstacles = [];
const pickups = [];
const rockGeos = [0, 1, 2, 3, 4, 5].map((k) => MD.makeRockGeoHQ(k * 7.3 + 1));
const rockMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, envMapIntensity: 0.6, normalMap: MD.rockNormal(), normalScale: new THREE.Vector2(0.8, 0.8) });
function makeRock() {
  const m = new THREE.Mesh(rockGeos[Math.floor(srand() * rockGeos.length)], rockMat);
  const sc = srange(1.05, 1.45);
  m.scale.set(sc * srange(0.9, 1.2), sc, sc * srange(0.9, 1.2));
  m.position.y = 0.12;
  m.castShadow = true; m.receiveShadow = true;
  const g = new THREE.Group(); g.add(m); g.userData.r = sc * 1.05;
  return g;
}
const makeSnowman = MD.makeSnowman, makePile = MD.makePile, makeGift = MD.makeGift;

function placeObject(obj, s, u, lift = 0) {
  const F = frame(s, mkF());
  obj.position.copy(F.p).addScaledVector(F.r, u).addScaledVector(UP, bankH(F.i, u) + lift);
  obj.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(F.r, UP, F.t.clone().negate()));
}

{
  let s = 140;
  const nearKick = (s) => KICKERS.some((k) => s > k - 25 && s < k + 45);
  while (s < FINISH_S - 70) {
    if (nearKick(s)) { s += 20; continue; }
    const u = srange(-HALF_W + 1.5, HALF_W - 1.5);
    const snowman = srand() < 0.4;
    const mesh = snowman ? makeSnowman() : makeRock();
    placeObject(mesh, s, u);
    if (!snowman) mesh.rotation.y += srand() * 6;
    scene.add(mesh);
    obstacles.push({ s, u, mesh, r: snowman ? 0.8 : mesh.userData.r * 0.9, snowman, alive: true });
    if (srand() < 0.35) {
      const u2 = clamp(u + (srand() < 0.5 ? -1 : 1) * srange(5, 8), -HALF_W + 1.5, HALF_W - 1.5);
      const s2 = s + srange(-4, 4);
      const m2 = makeRock(); placeObject(m2, s2, u2); scene.add(m2);
      obstacles.push({ s: s2, u: u2, mesh: m2, r: m2.userData.r * 0.9, snowman: false, alive: true });
    }
    s += srange(32, 52);
  }
  s = 90;
  while (s < FINISH_S - 40) {
    const u = srange(-HALF_W + 2, HALF_W - 2);
    const mesh = makePile(); placeObject(mesh, s, u); scene.add(mesh);
    pickups.push({ s, u, mesh, kind: 'ammo', cd: 0 });
    s += srange(55, 85);
  }
  s = 200;
  while (s < FINISH_S - 60) {
    const u = srange(-HALF_W + 2, HALF_W - 2);
    const mesh = makeGift(); placeObject(mesh, s, u, 0.9); scene.add(mesh);
    pickups.push({ s, u, mesh, kind: 'boost', cd: 0 });
    s += srange(150, 220);
  }
}

// ---------------------------------------------------------------- particles
const PMAX = 900;
const pGeo = new THREE.BufferGeometry();
const pPos = new Float32Array(PMAX * 3).fill(-99999);
pGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3));
const dotTex = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const x = c.getContext('2d'); const g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.5, 'rgba(255,255,255,0.8)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = g; x.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c); return t;
})();
const pts3 = new THREE.Points(pGeo, new THREE.PointsMaterial({ size: 0.45, map: dotTex, transparent: true, depthWrite: false, color: 0xffffff }));
pts3.frustumCulled = false;
scene.add(pts3);
const parts = [];
for (let i = 0; i < PMAX; i++) parts.push({ life: 0, p: new V(), v: new V(), g: 9 });
let pCursor = 0;
function emit(p, v, life, grav = 9) {
  const q = parts[pCursor]; pCursor = (pCursor + 1) % PMAX;
  q.p.copy(p); q.v.copy(v); q.life = life; q.g = grav;
}
function burst(p, n, spd) {
  for (let i = 0; i < n; i++) emit(p, new V(rand(-1, 1), rand(0.2, 1.4), rand(-1, 1)).multiplyScalar(spd), rand(0.4, 0.9));
}
function updateParticles(dt) {
  for (let i = 0; i < PMAX; i++) {
    const q = parts[i];
    if (q.life > 0) {
      q.life -= dt;
      q.v.y -= q.g * dt;
      q.p.addScaledVector(q.v, dt);
      pPos[i * 3] = q.p.x; pPos[i * 3 + 1] = q.p.y; pPos[i * 3 + 2] = q.p.z;
      if (q.life <= 0) pPos[i * 3 + 1] = -99999;
    }
  }
  pGeo.attributes.position.needsUpdate = true;
}

// fireworks (coloured, additive, short-lived)
const FW_MAX = 700;
const fwGeo = new THREE.BufferGeometry();
const fwPos = new Float32Array(FW_MAX * 3).fill(-99999), fwCol = new Float32Array(FW_MAX * 3);
fwGeo.setAttribute('position', new THREE.BufferAttribute(fwPos, 3));
fwGeo.setAttribute('color', new THREE.BufferAttribute(fwCol, 3));
const fwPts = new THREE.Points(fwGeo, new THREE.PointsMaterial({ size: 0.85, map: dotTex, vertexColors: true, transparent: true, depthWrite: false, fog: false }));
fwPts.frustumCulled = false;
scene.add(fwPts);
const fw = []; for (let i = 0; i < FW_MAX; i++) fw.push({ life: 0, max: 1, p: new V(), v: new V(), c: new THREE.Color() });
let fwCursor = 0, fwQueue = [];
const FW_COLS = [0xffc21a, 0xe8323f, 0x1e88ff, 0x22b45a, 0xff5cc0];
function firework(at) {
  const col = new THREE.Color(FW_COLS[Math.floor(Math.random() * FW_COLS.length)]);
  for (let i = 0; i < 110; i++) {
    const q = fw[fwCursor]; fwCursor = (fwCursor + 1) % FW_MAX;
    const dir = new V(rand(-1, 1), rand(-1, 1), rand(-1, 1)).normalize();
    q.p.copy(at); q.v.copy(dir).multiplyScalar(rand(8, 13)); q.max = q.life = rand(1.2, 1.8); q.c.copy(col);
  }
  if (state !== 'menu') sfx.pop();
}
function launchFireworks(extra = 0) {
  for (let k = 0; k < 7; k++) fwQueue.push({ t: extra + 0.15 + k * 0.5 + rand(0, 0.2) });
}
function updateFireworks(dt) {
  for (let i = fwQueue.length - 1; i >= 0; i--) {
    fwQueue[i].t -= dt;
    if (fwQueue[i].t <= 0) {
      // burst above the open road just behind the player's sleigh, inside the finish camera's view
      const s = player.s - rand(26, 50), u = rand(-7, 7);
      frame(s, F2);
      const at = F2.p.clone().addScaledVector(F2.r, u); at.y = groundH(s, u) + rand(4, 8);
      firework(at); fwQueue.splice(i, 1);
    }
  }
  for (let i = 0; i < FW_MAX; i++) {
    const q = fw[i];
    if (q.life <= 0) continue;
    q.life -= dt; q.v.multiplyScalar(Math.exp(-dt * 1.6)); q.v.y -= 4 * dt; q.p.addScaledVector(q.v, dt);
    const k = Math.max(0, q.life / q.max);
    fwPos[i * 3] = q.p.x; fwPos[i * 3 + 1] = q.life > 0 ? q.p.y : -99999; fwPos[i * 3 + 2] = q.p.z;
    fwCol[i * 3] = q.c.r; fwCol[i * 3 + 1] = q.c.g; fwCol[i * 3 + 2] = q.c.b;
    if (k < 0.25) fwPos[i * 3 + 1] = -99999;      // pop out at the end
  }
  fwGeo.attributes.position.needsUpdate = true; fwGeo.attributes.color.needsUpdate = true;
}

// falling snow
const SNOW_N = 1600;
const snowGeo = new THREE.BufferGeometry();
const snowPos = new Float32Array(SNOW_N * 3);
for (let i = 0; i < SNOW_N; i++) { snowPos[i * 3] = rand(-70, 70); snowPos[i * 3 + 1] = rand(-10, 50); snowPos[i * 3 + 2] = rand(-70, 70); }
snowGeo.setAttribute('position', new THREE.BufferAttribute(snowPos, 3));
const snowPts = new THREE.Points(snowGeo, new THREE.PointsMaterial({ size: 0.17, map: dotTex, transparent: true, depthWrite: false, opacity: 0.9 }));
snowPts.frustumCulled = false;
scene.add(snowPts);
function updateSnow(dt, center) {
  snowPts.position.copy(center);
  for (let i = 0; i < SNOW_N; i++) {
    let y = snowPos[i * 3 + 1] - dt * (3 + (i % 5));
    if (y < -10) y += 60;
    snowPos[i * 3 + 1] = y;
    snowPos[i * 3] += Math.sin((y + i) * 0.3) * dt * 0.6;
  }
  snowGeo.attributes.position.needsUpdate = true;
}

// ---------------------------------------------------------------- racers
const COLORS = [0xff6a2b, 0x2b7bff, 0x22b573, 0xf2c14e, 0xb44fe0, 0xe2343f, 0x19b8c4, 0xf26fb1];
// rider look, jacket colour, scarf colour per racer
const RIDER = [['you', 0x2a6fdb, 0xf2c14e], ['nimal', 0xe2343f, 0xf2c14e], ['priya', 0x22b573, 0xffffff], ['jake', 0x2b3a55, 0xff6a2b], ['lena', 0xb44fe0, 0xffffff], ['kenji', 0x19b8c4, 0xe2343f], ['ana', 0xf26fb1, 0x2b7bff], ['omar', 0x1f8a5b, 0xf2c14e]];
const NAMES = ['You', 'Nimal', 'Priya', 'Jake', 'Lena', 'Kenji', 'Ana', 'Omar'];
const FLAGS = ['LK', 'LK', 'IN', 'US', 'DE', 'JP', 'BR', 'AE'];
const racers = [];
for (let k = 0; k < 8; k++) {
  const mesh = makeSleighHQ(COLORS[k], RIDER[k][1], k + 1, { look: LOOKS[RIDER[k][0]], scarf: RIDER[k][2] });
  if (k > 0) mesh.add(nameTag(NAMES[k], '#' + COLORS[k].toString(16).padStart(6, '0')));
  scene.add(mesh);
  racers.push({ k, name: NAMES[k], flag: FLAGS[k], color: COLORS[k], mesh, player: k === 0 });
}
const player = racers[0];
const balls = [];
const ballGeo = new THREE.SphereGeometry(0.24, 12, 10);
const ballMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, normalMap: MD.objSnowNormal(), emissive: 0x9fd0ff, emissiveIntensity: 0.15 });

function resetRace() {
  const grid = [[-7.5, 0], [-2.5, 0], [2.5, 0], [7.5, 0], [-7.5, -7], [-2.5, -7], [2.5, -7], [7.5, -7]];
  const order = [5, 0, 1, 2, 3, 4, 6, 7];
  racers.forEach((r, j) => {
    const gp = grid[order[j]];
    r.s = START_S + gp[1];
    r.u = gp[0];
    r.vs = 0; r.vu = 0; r.v = 0;          // velocity in track frame (m/s)
    r.psi = 0; r.spinW = 0;               // heading vs track tangent, extra yaw rate from hits
    r.y = groundH(r.s, r.u); r.vy = 0; r.air = false; r.airT = 0;
    r.slip = 0; r.brake = 0; r.wobble = 0;
    r.dragMul = r.player ? 1 : rand(0.97, 1.05);
    r.skill = r.player ? 1 : rand(0.97, 1.08); r.pickU = undefined;
    r.steer = 0;
    r.stun = 0;
    r.boost = 0;
    r.ammo = r.player ? 2 : 1;
    r.cd = rand(1.5, 4);
    r.targetU = r.u;
    r.finished = false; r.finishTime = 0; r.stopped = false;
    finT = 0;
    r.hitCd = 0;
    r.hits = 0;
    const rig = r.mesh.userData.rig;
    rig.rotation.set(0, 0, 0); rig.rotation.order = 'YXZ';
  });
  balls.forEach((b) => scene.remove(b.mesh));
  balls.length = 0;
  obstacles.forEach((o) => { o.alive = true; o.mesh.visible = true; });
  pickups.forEach((p) => { p.cd = 0; p.mesh.visible = true; });
  raceTime = 0;
}

function throwBall(r) {
  if (r.ammo <= 0 || r.stun > 0) return false;
  r.ammo--; window.__throws = (window.__throws || 0) + 1;
  if (r.mesh.userData.rider) triggerThrow(r.mesh.userData.rider);
  if (r.player) sfx.throw(1);
  const mesh = new THREE.Mesh(ballGeo, ballMat);
  mesh.castShadow = true;
  scene.add(mesh);
  const c = Math.cos(r.psi), sn = Math.sin(r.psi), V0 = 30;
  // aim along the slope ahead (a real throw is aimed at the target, not at the horizon)
  const bvs = r.vs + V0 * c, slope = (groundH(r.s + 12, r.u) - groundH(r.s, r.u)) / 12;
  balls.push({ s: r.s + c * 1.9, u: r.u + sn * 1.9, y: r.y + 2.2, vs: bvs, vu: r.vu + V0 * sn, vy: slope * bvs + 2.2, life: 1.8, owner: r, mesh });
  return true;
}

// ---------------------------------------------------------------- HUD
const $ = (id) => document.getElementById(id);
const hud = $('hud'), menu = $('menu'), results = $('results'), cdEl = $('countdown');
const posEl = $('pos'), timeEl = $('time'), feedEl = $('feed'), ammoEl = $('ammo'), toastEl = $('toast');
const mapCv = $('minimap'), mctx = mapCv.getContext('2d');
let mapProj;
{
  let minX = 1e9, maxX = -1e9, minZ = 1e9, maxZ = -1e9;
  for (const p of P) { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z); }
  mapProj = (p) => {
    const W = mapCv.width, H = mapCv.height, pad = 14;
    const sc = Math.min((W - pad * 2) / (maxX - minX), (H - pad * 2) / (maxZ - minZ));
    return [W / 2 + (p.x - (minX + maxX) / 2) * sc, H - pad - (p.z - minZ) * sc - (H - pad * 2 - (maxZ - minZ) * sc) / 2];
  };
}
function drawMap() {
  const W = mapCv.width, H = mapCv.height;
  mctx.clearRect(0, 0, W, H);
  mctx.lineJoin = mctx.lineCap = 'round';
  const path = () => { mctx.beginPath(); for (let i = 0; i <= NS; i += 4) { const [x, y] = mapProj(P[i]); i ? mctx.lineTo(x, y) : mctx.moveTo(x, y); } };
  path(); mctx.strokeStyle = 'rgba(15,25,40,.35)'; mctx.lineWidth = 10; mctx.stroke();
  path(); mctx.strokeStyle = '#ffffff'; mctx.lineWidth = 6; mctx.stroke();
  // finish star
  const [fx, fy] = mapProj(frame(FINISH_S, F2).p);
  mctx.beginPath();
  for (let k = 0; k < 10; k++) { const ang = -Math.PI / 2 + k * Math.PI / 5, rr = k % 2 ? 4 : 9; mctx.lineTo(fx + Math.cos(ang) * rr, fy + Math.sin(ang) * rr); }
  mctx.closePath(); mctx.fillStyle = '#f2c14e'; mctx.fill(); mctx.lineWidth = 1.5; mctx.strokeStyle = '#9a6a14'; mctx.stroke();
  for (const r of [...racers].reverse()) {
    const [x, y] = mapProj(r.mesh.position);
    mctx.beginPath(); mctx.arc(x, y, r.player ? 7 : 4.5, 0, 7);
    mctx.fillStyle = '#' + r.color.toString(16).padStart(6, '0'); mctx.fill();
    mctx.lineWidth = r.player ? 3 : 1.5; mctx.strokeStyle = r.player ? '#fff' : 'rgba(0,0,0,.5)'; mctx.stroke();
  }
}
function ord(n) { return n + (n === 1 ? 'st' : n === 2 ? 'nd' : n === 3 ? 'rd' : 'th'); }
function fmt(t) { const m = Math.floor(t / 60), s = t - m * 60; return m + ':' + s.toFixed(2).padStart(5, '0'); }
const feedItems = [];
function feed(html) {
  const el = document.createElement('div');
  el.className = 'feedItem';
  el.innerHTML = html;
  feedEl.prepend(el);
  feedItems.push({ el, t: 3.2 });
  while (feedEl.children.length > 4) feedEl.lastChild.remove();
}
let toastT = 0;
function toast(t, color) { toastEl.textContent = t; toastEl.style.color = color || '#fff'; toastEl.classList.remove('pop'); void toastEl.offsetWidth; toastEl.classList.add('pop'); toastT = 1; }
const who = (r) => r.player ? '<b class="me">You</b>' : `<b>${r.name}</b>`;

function ranking() {
  return [...racers].sort((a, b) => {
    if (a.finished && b.finished) return a.finishTime - b.finishTime;
    if (a.finished) return -1;
    if (b.finished) return 1;
    return b.s - a.s;
  });
}

function updateHud() {
  const rk = ranking();
  const place = rk.indexOf(player) + 1;
  posEl.innerHTML = `<b>${place}<sup>${ord(place).replace(/\d+/, '')}</sup></b><span>of 8</span>`;
  timeEl.textContent = fmt(raceTime);
  $('spd').innerHTML = `${Math.round(player.v * 3.6)}<small>km/h</small>`;
  $('spd').classList.toggle('drift', player.slip > 3);
  ammoEl.innerHTML = [0, 1, 2].map((i) => `<i class="${i < player.ammo ? 'on' : ''}"></i>`).join('');
  drawMap();
  $('dist').textContent = Math.max(0, Math.round(FINISH_S - player.s)) + ' m to finish';
}

// ---------------------------------------------------------------- input
const keys = {};
let touchSteer = 0, touchBrake = false;
window.addEventListener('keydown', (e) => {
  keys[e.code] = true;
  if (['Space', 'ArrowUp', 'KeyW'].includes(e.code)) { e.preventDefault(); if (state === 'race' && !player.finished && throwBall(player)) feed(`${who(player)} threw a snowball`); }
  if (e.code === 'Enter' && state === 'menu') startCountdown();
  if (e.code === 'Enter' && state === 'results') { results.classList.add('hide'); startCountdown(); }
});
window.addEventListener('keyup', (e) => { keys[e.code] = false; });
function holdBtn(id, val) {
  const el = $(id);
  const on = (e) => { e.preventDefault(); touchSteer = val; el.classList.add('down'); };
  const off = (e) => { e.preventDefault(); if (touchSteer === val) touchSteer = 0; el.classList.remove('down'); };
  el.addEventListener('pointerdown', on);
  el.addEventListener('pointerup', off);
  el.addEventListener('pointercancel', off);
  el.addEventListener('pointerleave', off);
}
holdBtn('left', -1);
holdBtn('right', 1);
{
  const bb = $('brake');
  const on = (e) => { e.preventDefault(); touchBrake = true; bb.classList.add('down'); };
  const off = (e) => { e.preventDefault(); touchBrake = false; bb.classList.remove('down'); };
  bb.addEventListener('pointerdown', on); bb.addEventListener('pointerup', off); bb.addEventListener('pointercancel', off); bb.addEventListener('pointerleave', off);
}
$('throw').addEventListener('pointerdown', (e) => { e.preventDefault(); if (state === 'race' && !player.finished && throwBall(player)) feed(`${who(player)} threw a snowball`); });
$('play').addEventListener('click', () => startCountdown());
$('menu').addEventListener('pointerdown', () => initAudio(), { once: true });
$('again').addEventListener('click', () => { results.classList.add('hide'); startCountdown(); });
$('toMenu').addEventListener('click', () => { results.classList.add('hide'); resetRace(); state = 'menu'; menu.classList.remove('hide'); });
if (matchMedia('(pointer: coarse)').matches) document.body.classList.add('touch');
{
  const mb = $('mute');
  const paint = () => { mb.classList.toggle('off', isMuted()); mb.setAttribute('aria-label', isMuted() ? 'Turn sound on' : 'Turn sound off'); };
  mb.addEventListener('click', (e) => { e.stopPropagation(); initAudio(); setMuted(!isMuted()); paint(); });
  paint();
  window.addEventListener('keydown', (e) => { if (e.code === 'KeyM') { initAudio(); setMuted(!isMuted()); paint(); } });
  document.addEventListener('visibilitychange', () => { suspendAudio(document.hidden); });
}

// ---------------------------------------------------------------- game state
let state = 'menu';
let raceTime = 0, countdown = 0, menuAngle = 0, endTimer = 0;
function startCountdown() {
  initAudio();
  resetRace();
  state = 'countdown';
  countdown = 3.2;
  menu.classList.add('hide');
  hud.classList.remove('hide');
  document.body.classList.add('inrace'); document.body.classList.remove('done');
  feedEl.innerHTML = '';
}

function finishRacer(r) {
  r.finished = true;
  r.finishTime = raceTime;
  if (r.player) {
    const place = ranking().indexOf(r) + 1;
    toast(place === 1 ? 'You win!' : ord(place) + ' place', '#fff');
    sfx.finish(place <= 3);
    launchFireworks(); launchFireworks(3.6);
    document.body.classList.add('done');
    endTimer = 3.2;
  }
}

function showResults() {
  state = 'results';
  racers.forEach((r) => { if (!r.finished) { r.finishTime = raceTime + (FINISH_S - r.s) / Math.max(20, r.v); } });
  const rk = [...racers].sort((a, b) => a.finishTime - b.finishTime);
  const pts = [100, 80, 65, 50, 40, 30, 20, 10];
  const place = rk.indexOf(player) + 1;
  const suf = place === 1 ? 'st' : place === 2 ? 'nd' : place === 3 ? 'rd' : 'th';
  $('rkN').textContent = place; $('rkS').textContent = suf;
  $('rkLbl').textContent = place === 1 ? 'You won the race' : place <= 3 ? 'Podium finish' : place <= 6 ? 'Good race' : 'Keep practising';
  $('results').dataset.place = place <= 3 ? 'top' : 'rest';
  $('stTime').textContent = fmt(player.finishTime);
  $('stHits').textContent = player.hits || 0;
  const target = pts[place - 1];
  let shown = 0;
  const tick = () => { shown = Math.min(target, shown + Math.ceil(target / 25)); $('stPts').textContent = '+' + shown; if (shown < target) requestAnimationFrame(tick); };
  $('stPts').textContent = '+0'; setTimeout(tick, 700);
  const lead = rk[0].finishTime;
  $('resList').innerHTML = rk.map((r, i) => `<li class="${r.player ? 'me' : ''} p${i + 1}" style="animation-delay:${200 + i * 90}ms">
    <span class="n">${i + 1}</span><span class="sw" style="background:#${r.color.toString(16).padStart(6, '0')}"></span>
    <span class="nm">${r.player ? 'You' : r.name}</span><span class="fl">${r.flag}</span>
    <span class="tm">${i === 0 ? fmt(r.finishTime) : '+' + (r.finishTime - lead).toFixed(2)}</span></li>`).join('');
  hud.classList.add('hide');
  results.classList.remove('hide');
  document.body.classList.remove('inrace');
  orbit = 0;
}

// ---------------------------------------------------------------- simulation
const F = mkF(), F2 = mkF();
const tmpQ = new THREE.Quaternion(), tmpM = new THREE.Matrix4(), tmpV = new V();

// physics constants
const DRAG = 0.00072;          // air drag (per metre)
const MU_ROAD = 0.02, MU_POWDER = 0.06, MU_BRAKE = 0.3;   // runner friction along the runners
const GRIP_ROAD = 1.6, GRIP_POWDER = 0.9;                  // sideways grip of the runners (x g)
const WALL = 12.7;             // fence line

function maxCornerSpeed(kap) {
  const lat = (GRIP_ROAD * 0.5 + Math.min(0.27, Math.abs(kap) * 20)) * G * 0.88;
  return Math.sqrt(lat / Math.max(1e-4, Math.abs(kap)));
}
function aiThink(r, dt) {
  const sp = Math.max(6, Math.hypot(r.vs, r.vu));
  const lookObs = 16 + sp * 1.1;
  // score candidate lanes: obstacles ahead, slower racers, distance to move
  let best = r.targetU, bestCost = 1e9;
  for (let cand = -HALF_W + 1.2; cand <= HALF_W - 1.2; cand += 0.8) {
    let cost = Math.abs(cand - r.u) * 0.12 + Math.abs(cand - r.targetU) * 0.06 + Math.abs(cand) * 0.02;
    for (const o of obstacles) {
      if (!o.alive) continue;
      const ds = o.s - r.s;
      if (ds < 2 || ds > lookObs) continue;
      const clear = Math.abs(o.u - cand) - (o.r + 1.4);
      if (clear < 0) cost += 8 + 10 * (1 - ds / lookObs);
      else if (clear < 1.2) cost += (1.2 - clear) * 2;
      // can we get there in time?
      const tReach = ds / sp, need = Math.abs(cand - r.u);
      if (clear < 0.5 && need > tReach * sp * 0.35) cost += 6;
    }
    for (const o of racers) {
      if (o === r) continue;
      const ds = o.s - r.s;
      if (ds > 1 && ds < 18 && Math.abs(o.u - cand) < 2 && o.v < r.v + 1.5) cost += 2.5;
    }
    if (r.pickU !== undefined && Math.abs(cand - r.pickU) < 1) cost -= 1.5;
    if (cost < bestCost) { bestCost = cost; best = cand; }
  }
  if (Math.random() < dt * 0.5) {
    r.pickU = undefined;
    for (const p of pickups) { const ds = p.s - r.s; if (p.cd <= 0 && ds > 20 && ds < 70) { r.pickU = p.u; break; } }
  }
  r.targetU = lerp(r.targetU, best, 1 - Math.exp(-dt * 6));
  // brake before corners that are too fast to hold
  let brake = 0;
  for (let ahead = 5; ahead < 10 + sp * 2.2; ahead += 6) {
    const vmax = maxCornerSpeed(curvAt(r.s + ahead)) * (r.skill || 1);
    const decel = (MU_ROAD + MU_BRAKE) * G;
    if (sp * sp - vmax * vmax > 2 * decel * ahead * 0.9) { brake = 1; break; }
  }
  r.brake = brake;
  // heading controller: aim at the target line, damp sideways drift, lean into curves
  const look = 14 + sp * 0.35;
  const kap = curvAt(r.s + sp * 0.4);
  const psiD = clamp(Math.atan2(r.targetU - r.u, look) - (r.vu / sp) * 0.9 + kap * sp * 0.55, -0.5, 0.5);
  r.steer = clamp((psiD - r.psi) * 4, -1, 1);
  // throw at whoever is lined up ahead
  r.cd -= dt;
  if (r.cd <= 0 && r.ammo > 0) {
    for (const o of racers) {
      if (o === r || o.finished) continue;
      const ds = o.s - r.s;
      if (ds > 6 && ds < 34 && Math.abs(o.u - (r.u + Math.sin(r.psi) * ds)) < 1.6) {
        if (throwBall(r)) r.cd = rand(2.5, 6);
        break;
      }
    }
  }
  // rubber band through drag (a tuck vs sitting up)
  const gap = r.s - player.s;
  r.band = gap < -70 ? 0.86 : gap < -30 ? 0.93 : gap > 100 ? 1.12 : gap > 50 ? 1.05 : 1;
}

const wrapA = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const near = (s) => clamp(1 - Math.abs(s - player.s) / 70, 0, 1);

function physics(r, dt, racing) {
  const active = racing || r.finished || state === 'results';
  const gh = groundH(r.s, r.u);
  if (!active) { r.y = gh; r.vy = 0; r.v = 0; return; }

  const c = Math.cos(r.psi), sn = Math.sin(r.psi);
  const sp = Math.hypot(r.vs, r.vu);
  const offroad = Math.abs(r.u) > HALF_W;
  const brake = r.finished ? 0 : r.brake;

  // ---- runner friction & grip (only when touching snow)
  if (!r.air) {
    let vl = r.vs * c + r.vu * sn;      // along the runners
    let vt = -r.vs * sn + r.vu * c;     // across the runners
    const mu = (offroad ? MU_POWDER : MU_ROAD) + brake * MU_BRAKE;
    vl -= Math.sign(vl) * Math.min(Math.abs(vl), mu * G * dt);
    const grip = (offroad ? GRIP_POWDER : GRIP_ROAD) * (1 + brake * 0.25) * (r.stun > 0 ? 0.45 : 1);
    const maxT = grip * G * dt;
    vt -= clamp(vt, -maxT, maxT);
    r.slip = Math.abs(vt);
    r.vs = vl * c - vt * sn;
    r.vu = vl * sn + vt * c;
  } else r.slip = 0;

  // ---- external forces
  let as = 0, au = 0;
  if (!r.air) {
    const hS = (groundH(r.s + 0.6, r.u) - groundH(r.s - 0.6, r.u)) / 1.2;   // slope along the track
    const hU = (groundH(r.s, r.u + 0.4) - groundH(r.s, r.u - 0.4)) / 0.8;   // slope across (banking, side walls)
    as -= G * hS; au -= G * hU;
  }
  const k = DRAG * r.dragMul * (r.band || 1);
  as -= k * sp * r.vs; au -= k * sp * r.vu;
  const kap = curvAt(r.s);
  as += kap * r.vs * r.vu;           // track frame rotating under us
  au -= kap * r.vs * r.vs * 0.5;     // corners push you outward (softened for fun)
  let thrust = 0;
  if (racing && !r.finished && sp < 34) thrust += 9 * (1 - sp / 34);   // push & tuck: quick start, never sluggish
  if (r.boost > 0) thrust += 13;
  if (!r.air) { as += thrust * c; au += thrust * sn; }
  r.vs += as * dt; r.vu += au * dt;

  // ---- heading (yaw)
  const spN = Math.hypot(r.vs, r.vu);
  const steerable = r.stun <= 0;
  const yaw = (steerable ? r.steer : 0) * (2.1 + brake * 0.8) * (r.air ? 0.5 : 1);
  const beta = spN > 2 ? Math.atan2(r.vu, r.vs) : r.psi;
  const align = r.air ? 0 : 3.5;
  r.psi = clamp(wrapA(r.psi + (yaw + r.spinW + wrapA(beta - r.psi) * align - kap * r.vs) * dt), -0.7, 0.7);
  r.spinW *= Math.exp(-dt * 6);
  if (!r.air && Math.abs(r.steer) < 0.15) r.psi -= wrapA(r.psi) * Math.min(1, dt * 2.5);   // auto-straighten
  if (spN < 7 && !r.air) r.psi -= r.psi * Math.min(1, dt * 2.5);

  // ---- after the finish: ease down along the run-out, then glide to a stop
  if (r.finished) {
    const dist = r.s - FINISH_S, R = RUNOUT_END - FINISH_S;
    const vt = dist < R - 45 ? lerp(26, 13, clamp(dist / (R - 45), 0, 1)) : Math.max(0, 13 * (RUNOUT_END - r.s) / 45);
    const vv = Math.hypot(r.vs, r.vu);
    if (vv > 0.05) { const f = lerp(vv, vt, 1 - Math.exp(-dt * 1.3)) / vv; r.vs *= f; r.vu *= f; }
    if (vt < 3 && !r.stopped && vv < 4) { r.stopped = true; frame(r.s, F2); burst(F2.p.clone().addScaledVector(F2.r, r.u).addScaledVector(UP, r.y - F2.p.y + 0.4), 40, 4); }
  }
  // ---- top speed cap (keeps pack shunts from launching anyone)
  { const vv = Math.hypot(r.vs, r.vu), cap = r.boost > 0 ? 60 : 53; if (vv > cap) { r.vs *= cap / vv; r.vu *= cap / vv; } }
  // ---- integrate position
  r.s += r.vs * dt;
  r.u += r.vu * dt;
  r.v = Math.hypot(r.vs, r.vu);

  // ---- fences
  if (Math.abs(r.u) > WALL) {
    const sg = Math.sign(r.u);
    r.u = sg * WALL;
    if (r.vu * sg > 0) {
      const imp = Math.abs(r.vu);
      if (imp > 3) r.nWall = (r.nWall || 0) + 1;
      r.vu = -r.vu * 0.1; r.vs *= 0.985;
      r.psi *= 0.5;
      if (imp > 4) { frame(r.s, F2); burst(F2.p.clone().addScaledVector(F2.r, r.u).addScaledVector(UP, r.y - F2.p.y + 0.6), 14, 3); if (r.player) shake = Math.max(shake, 0.3); }
    }
  }

  // ---- vertical: ground following, take-off, flight, landing
  const nh = groundH(r.s, r.u);
  if (r.air) {
    r.vy -= G * dt;
    r.y += r.vy * dt;
    r.airT += dt;
    if (r.y <= nh) {
      const gvy = (nh - groundH(r.s - r.vs * dt, r.u - r.vu * dt)) / dt;
      const impact = r.vy - gvy;
      r.y = nh; r.air = false;
      r.vy = gvy;
      if (impact < -9) {
        const loss = clamp((-impact - 9) * 0.015, 0, 0.1);
        r.vs *= 1 - loss; r.vu *= 1 - loss;
        frame(r.s, F2); burst(F2.p.clone().addScaledVector(F2.r, r.u).addScaledVector(UP, nh - F2.p.y + 0.2), 26, 4);
        if (r.player) { shake = Math.max(shake, clamp(-impact * 0.04, 0.15, 0.6)); if (loss > 0.08) toast('Hard landing', '#ffffff'); }
      }
      if (r.player && r.airT > 0.7) toast(`Air ${r.airT.toFixed(1)}s`, '#ffffff');
      r.airT = 0;
    }
  } else {
    const gvy = (nh - r.y) / dt;
    if (r.vy - gvy > 2.6 && spN > 12) { r.air = true; r.airT = 0; r.y += r.vy * dt; }
    else { r.vy = gvy; r.y = nh; }
  }

  r.stun = Math.max(0, r.stun - dt);
  r.boost = Math.max(0, r.boost - dt);
  r.hitCd = Math.max(0, r.hitCd - dt);
}

function collideObstacles(r) {
  if (r.hitCd > 0) return;
  for (const o of obstacles) {
    if (!o.alive) continue;
    if (o.s - r.s > 6 || o.s - r.s < -3) continue;
    if (r.y - groundH(o.s, o.u) > (o.snowman ? 2.4 : 1.3)) continue;        // flying over it
    // sleigh = capsule along its heading, 2.6m long
    const c = Math.cos(r.psi), sn = Math.sin(r.psi);
    const ds = o.s - r.s, du = o.u - r.u;
    const t = clamp(ds * c + du * sn, -1.3, 4.3);
    const cs = r.s + c * t, cu = r.u + sn * t;
    let ns = cs - o.s, nu = cu - o.u;
    const d = Math.hypot(ns, nu), rad = o.r + 0.5;
    if (d >= rad) continue;
    ns /= d || 1; nu /= d || 1;
    frame(o.s, F2);
    const at = F2.p.clone().addScaledVector(F2.r, o.u).addScaledVector(UP, groundH(o.s, o.u) - F2.p.y + 1);
    if (o.snowman) {
      o.alive = false; o.mesh.visible = false;
      r.vs *= 0.85; r.vu *= 0.8; r.wobble = 0.4;
      burst(at, 50, 7); if (r.player) sfx.smash(0.8);
      if (r.player) { toast('Snowman', '#ffffff'); shake = Math.max(shake, 0.4); feed(`${who(r)} smashed a snowman`); }
    } else {
      // push out and bounce off the rock
      r.s += ns * (rad - d); r.u += nu * (rad - d);
      const vn = r.vs * ns + r.vu * nu;
      if (vn < 0) { r.vs -= 1.1 * vn * ns; r.vu -= 1.1 * vn * nu; }
      r.vs = Math.max(r.vs * 0.7, 14); r.vu *= 0.5;
      r.wobble = 0.6;
      burst(at, 30, 5); if (r.player) sfx.crash(0.8);
      r.nRock = (r.nRock || 0) + 1;
      if (r.player) { toast('Oof!', '#ffffff'); shake = Math.max(shake, 0.55); feed(`${who(r)} hit a rock`); }
    }
    r.hitCd = 0.5;
    break;
  }
}

function step(dt) {
  if (state === 'race') raceTime += dt;
  const racing = state === 'race';
  for (const r of racers) {
    if (racing && !r.finished) {
      if (r.player && !window.__auto) {
        let s = 0;
        if (keys.ArrowLeft || keys.KeyA) s -= 1;
        if (keys.ArrowRight || keys.KeyD) s += 1;
        if (touchSteer) s = touchSteer;
        r.steer = lerp(r.steer, s, 1 - Math.exp(-dt * 12));
        r.brake = (keys.ArrowDown || keys.KeyS || touchBrake) ? 1 : 0;
      } else aiThink(r, dt);
    } else if (r.finished || state === 'results') {
      r.cd = 99; aiThink(r, dt);
      const lane = clamp((r.k - 3.5) * 1.6, -6, 6);
      r.targetU = lerp(r.targetU, lane, 1 - Math.exp(-dt * 1.5));
    }
    physics(r, dt, racing);
    if (racing && !r.finished && r.s >= FINISH_S) finishRacer(r);
    if (racing) collideObstacles(r);

    if (racing) {
      for (const p of pickups) {
        if (p.cd > 0) continue;
        if (p.s - r.s > -2 && p.s - r.s < 4.6 && Math.abs(p.u - r.u) < 1.8 && r.y - groundH(p.s, p.u) < 2.2) {
          if (p.kind === 'ammo') { if (r.ammo >= 3) continue; r.ammo = 3; if (r.player) { toast('+3 snowballs', '#ffffff'); sfx.pickup(); } }
          else { r.boost = 1.6; if (r.player) { toast('Boost', '#ffffff'); sfx.boost(); } }
          p.cd = 4; p.mesh.visible = false;
          frame(p.s, F2); burst(F2.p.clone().addScaledVector(F2.r, p.u).addScaledVector(UP, groundH(p.s, p.u) - F2.p.y + 1), 16, 4);
        }
      }
    }

    // ---- place mesh from physics state
    frame(r.s, F);
    r.mesh.position.copy(F.p).addScaledVector(F.r, r.u);
    r.mesh.position.y = r.y;
    tmpM.makeBasis(F.r, UP, F.t.clone().setY(0).normalize().negate());
    r.mesh.quaternion.setFromRotationMatrix(tmpM);
    const rig = r.mesh.userData.rig;
    const hS = (groundH(r.s + 1.2, r.u) - groundH(r.s - 1.2, r.u)) / 2.4;
    const pitchT = r.air ? Math.atan2(r.vy, Math.max(5, r.v)) * 0.8 : Math.atan(hS);
    const hU = (groundH(r.s, r.u + 0.6) - groundH(r.s, r.u - 0.6)) / 1.2;
    const rollT = -Math.atan(hU) * 0.9 - r.steer * 0.12 - clamp(r.slip * 0.03, 0, 0.12) * Math.sign(r.steer || 1);
    r.wobble = Math.max(0, (r.wobble || 0) - dt);
    rig.rotation.y = -r.psi + Math.sin(r.wobble * 30) * r.wobble * 0.5;
    rig.rotation.x = lerp(rig.rotation.x, pitchT, 1 - Math.exp(-dt * (r.air ? 3 : 14)));
    rig.rotation.z = lerp(rig.rotation.z, rollT, 1 - Math.exp(-dt * 10));
    rig.position.y = r.air ? 0 : Math.sin(performance.now() * 0.02 + r.k) * 0.015 * clamp(r.v / 40, 0, 1);
    if (r.mesh.userData.reindeer && (Math.abs(r.s - player.s) < Q.animR || state === 'menu')) animateReindeer(r.mesh.userData.reindeer, dt, r.v, r.air);
    if (Math.abs(r.s - player.s) < Math.min(60, Q.animR) || state === 'menu') animateRiderHQ(r.mesh.userData.rider, performance.now() * 0.001 + r.k, dt, { steer: r.steer, speed: r.v, air: r.air });
    // runner spray: more when carving or drifting
    const sprayRate = r.air ? 0 : clamp((r.v - 8) / 40, 0, 1) * 0.6 + clamp(r.slip * 0.15, 0, 1);
    if (Math.random() < sprayRate * (r.player ? 1 : 0.3)) {
      for (const sx of [-0.6, 0.6]) {
        tmpV.copy(r.mesh.position).addScaledVector(F.r, sx).addScaledVector(F.t, 1.2).addScaledVector(UP, 0.15);
        emit(tmpV, F.t.clone().multiplyScalar(-rand(2, 6)).addScaledVector(F.r, sx * rand(1, 4) - Math.sign(r.vu) * r.slip * 0.4).addScaledVector(UP, rand(1.5, 3.5) + r.slip * 0.2), rand(0.25, 0.55));
      }
    }
  }

  // ---- sleigh-to-sleigh collisions with momentum (equal mass, restitution 0.35)
  if (racing) {
    for (let i = 0; i < racers.length; i++) for (let j = i + 1; j < racers.length; j++) {
      const a = racers[i], b = racers[j];
      if (Math.abs(a.y - b.y) > 1.5) continue;
      const ds = b.s - a.s, du = b.u - a.u;
      const ox = 1.55 - Math.abs(du), oy = 5.9 - Math.abs(ds);
      // (gentle, arcade bumps)
      if (ox <= 0 || oy <= 0) continue;
      let ns = 0, nu = 0, pen;
      if (ox < oy * 0.55) { nu = du === 0 ? 1 : Math.sign(du); pen = ox; } else { ns = Math.sign(ds) || 1; pen = oy; }
      a.s -= ns * pen / 2; a.u -= nu * pen / 2; b.s += ns * pen / 2; b.u += nu * pen / 2;
      const rel = (b.vs - a.vs) * ns + (b.vu - a.vu) * nu;
      if (rel < 0) {
        const j2 = -(1 + 0.1) * rel / 2;
        a.vs -= j2 * ns; a.vu -= j2 * nu; b.vs += j2 * ns; b.vu += j2 * nu;
        const tw = clamp(-rel * 0.18, 0, 2.5);

        if ((a.player || b.player) && -rel > 2) { shake = Math.max(shake, clamp(-rel * 0.05, 0.1, 0.4)); if (-rel > 6) toast('Bump!', '#fff'); }
      }
      a.u = clamp(a.u, -WALL, WALL); b.u = clamp(b.u, -WALL, WALL);
    }
  }

  // ---- snowballs: real arcs
  for (let i = balls.length - 1; i >= 0; i--) {
    const b = balls[i];
    b.vy -= G * dt;
    b.s += b.vs * dt; b.u += b.vu * dt; b.y += b.vy * dt;
    b.life -= dt;
    frame(b.s, F);
    b.mesh.position.copy(F.p).addScaledVector(F.r, b.u); b.mesh.position.y = b.y;
    let hit = null;
    for (const r of racers) {
      if (r === b.owner || r.finished) continue;
      const rel = b.s - r.s;
      if (rel > -1.7 && rel < 4.6 && Math.abs(r.u - b.u) < 1.0 && b.y > r.y - 0.2 && b.y < r.y + 2.6) { hit = r; break; }
    }
    if (hit) {
      window.__hits = (window.__hits || 0) + 1;
      const side = Math.sign(b.u - hit.u) || 1;
      hit.vs = Math.max(hit.vs - 6, 12); hit.vu -= side * 1.2;
      hit.wobble = 0.8;
      b.owner.hits = (b.owner.hits || 0) + 1;
      burst(b.mesh.position, 30, 5);
      if (hit.player || b.owner.player) sfx.hit(1);
      feed(`${who(b.owner)} hit ${who(hit)} with a snowball`);
      if (hit.player) { toast('Hit!', '#ffffff'); shake = 0.45; }
      if (b.owner.player) toast('Nice shot', '#ffffff');
    }
    const gnd = groundH(b.s, b.u);
    if (!hit) { const why = b.life <= 0 ? 'life' : b.y < gnd + 0.15 ? 'ground' : Math.abs(b.u) > WALL + 1 ? 'wall' : null; if (why) { window.__miss = window.__miss || {}; window.__miss[why] = (window.__miss[why] || 0) + 1; } }
    if (hit || b.life <= 0 || b.y < gnd + 0.15 || Math.abs(b.u) > WALL + 1) { if (!hit) burst(b.mesh.position, 8, 2); scene.remove(b.mesh); balls.splice(i, 1); }
  }

  const t = performance.now() * 0.001;
  for (const p of pickups) {
    if (p.cd > 0) { p.cd -= dt; if (p.cd <= 0) p.mesh.visible = true; }
    if (p.kind === 'boost') { const sp = p.mesh.userData.spin; sp.rotation.y = t * 2; sp.position.y = Math.sin(t * 3 + p.s) * 0.2; }
  }
}

// ---------------------------------------------------------------- camera
let shake = 0, orbit = 0, finT = 0;
const camPos = new V(), camLook = new V();
let camInit = false;
function updateCamera(dt) {
  if (player.finished && (state === 'race' || state === 'results')) {
    finT += dt;
    const portrait = camera.aspect < 1;
    frame(player.s, F);
    const fwd = F.t.clone().setY(0).normalize();
    const side = F.r.clone().multiplyScalar(-Math.sign(player.u || 1));      // road side, away from the trees
    const swing = 2.45 * (1 - Math.pow(1 - clamp(finT / 2.6, 0, 1), 3));     // ease out: behind -> in front, looking back up the road
    const ang = swing + (finT > 2.6 ? Math.sin((finT - 2.6) * 0.25) * 0.25 : 0);
    const d = portrait ? 9.5 : 7.4;
    const h = lerp(3.2, 1.6, clamp(finT / 2.6, 0, 1));
    const c = player.mesh.position;
    const want = c.clone().addScaledVector(fwd, -Math.cos(ang) * d).addScaledVector(side, Math.sin(ang) * d);
    want.y = Math.max(c.y + h, groundH(player.s, player.u) + 1.2);
    // aim a little past the sleigh, up the road, so the sky (and fireworks) are in the shot
    const look = c.clone().addScaledVector(fwd, lerp(1.4, -7, clamp(finT / 2.6, 0, 1))).addScaledVector(UP, lerp(1.1, 3.2, clamp(finT / 2.6, 0, 1)));
    // smooth during the swing, then lock on (a lagging camera drifts to a flat side view at speed)
    const k = finT < 2.6 ? 1 - Math.exp(-dt * 10) : 1;
    camPos.lerp(want, k);
    camLook.lerp(look, k);
    camera.position.copy(camPos);
    camera.lookAt(camLook);
    camera.fov = lerp(camera.fov, 52, 1 - Math.exp(-dt * 2)); camera.updateProjectionMatrix();
    return;
  }
  if (state === 'menu') {
    menuAngle += dt * 0.15;
    frame(START_S - 2, F);
    const c = F.p.clone().addScaledVector(UP, 1.5);
    const target = c.clone().add(new V(Math.sin(menuAngle) * 16, 6 + Math.sin(menuAngle * 0.7) * 1.5, Math.cos(menuAngle) * 16));
    camera.position.copy(target);
    camera.lookAt(c);
    camInit = false;
    camera.fov = 55;
    camera.updateProjectionMatrix();
    return;
  }
  const r = player;
  const portrait = camera.aspect < 1;
  const dist = portrait ? 9.5 : 7.2, hgt = portrait ? 3.9 : 3.2;
  frame(r.s, F);
  const sp = Math.max(4, r.v);
  // direction of travel in world space (so drifts/spins don't whip the camera)
  const dir = F.t.clone().multiplyScalar(r.vs / sp).addScaledVector(F.r, r.vu / sp).setY(0).normalize();
  if (r.v < 4) dir.copy(F.t).setY(0).normalize();
  const want = r.mesh.position.clone().addScaledVector(dir, -dist);
  want.y = Math.max(r.y, groundH(r.s - dist, r.u)) + hgt;
  const look = r.mesh.position.clone().addScaledVector(dir, 11); look.y = r.y + 1.3 - (r.air ? 0 : 0.3);
  if (!camInit) { camPos.copy(want); camLook.copy(look); camInit = true; }
  camPos.x = lerp(camPos.x, want.x, 1 - Math.exp(-dt * 20));
  camPos.z = lerp(camPos.z, want.z, 1 - Math.exp(-dt * 20));
  camPos.y = lerp(camPos.y, want.y, 1 - Math.exp(-dt * (r.air ? 5 : 14)));
  camLook.lerp(look, 1 - Math.exp(-dt * 14));
  camera.position.copy(camPos);
  if (shake > 0) { camera.position.add(new V(rand(-1, 1), rand(-1, 1), rand(-1, 1)).multiplyScalar(shake * 0.18)); shake = Math.max(0, shake - dt * 1.2); }
  camera.lookAt(camLook);
  const fovT = 62 + clamp(r.v / 60, 0, 1) * 16 + (r.boost > 0 ? 8 : 0);
  camera.fov = lerp(camera.fov, fovT, 1 - Math.exp(-dt * 4));
  camera.updateProjectionMatrix();
}

// ---------------------------------------------------------------- loop
let last = performance.now();
let fpsAcc = 0, fpsN = 0, fpsPrev = performance.now();
let hudT = 0;
resetRace();
applyQuality(Q.mode === 'high' ? 2 : Q.mode === 'low' ? 0 : weakDevice ? 1 : 2);
$('gfx').addEventListener('click', () => {
  Q.mode = { auto: 'high', high: 'low', low: 'auto' }[Q.mode];
  try { localStorage.setItem('sr-gfx', Q.mode); } catch (e) { /* ignore */ }
  applyQuality(Q.mode === 'high' ? 2 : Q.mode === 'low' ? 0 : weakDevice ? 1 : 2);
});
function loop(now) {
  // never negative: the first rAF timestamp can predate performance.now() at load
  const dt = clamp((now - last) / 1000, 0, 0.05);
  last = Math.max(last, now);

  if (state === 'countdown') {
    countdown -= dt;
    const n = Math.ceil(countdown);
    const label = countdown > 0.2 ? String(Math.max(1, n - 0)) : 'GO!';
    if (cdEl.dataset.v !== label) { sfx.beep(label.includes('GO')); cdEl.className = label.includes('GO') ? 'go' : 'n'; cdEl.dataset.v = label; cdEl.textContent = label; cdEl.classList.remove('pop'); void cdEl.offsetWidth; cdEl.classList.add('pop'); }
    if (countdown <= 0) { state = 'race'; setTimeout(() => { cdEl.textContent = ''; cdEl.dataset.v = ''; cdEl.className = ''; }, 800); }
  }
  if (state === 'race' && endTimer > 0) { endTimer -= dt; if (endTimer <= 0) showResults(); }

  step(dt);
  updateAudio(dt, { speed: player.v, slip: player.slip, air: player.air, racing: state === 'race' && !player.finished, menu: state === 'menu' || state === 'results' });
  updateCamera(dt);
  // racers right in front of the lens (e.g. the reindeer of someone just behind you) hide themselves
  if (state !== 'menu') for (const r of racers) {
    if (r.player) { r.mesh.visible = true; continue; }
    const p = r.mesh.position, d1 = camera.position.distanceTo(p);
    frame(r.s + 3.5, F2);
    const d2 = Math.hypot(camera.position.x - (F2.p.x + F2.r.x * r.u), camera.position.z - (F2.p.z + F2.r.z * r.u));
    r.mesh.visible = d1 > 3.2 && d2 > 2.6;
  }
  updateParticles(dt);
  updateFireworks(dt);
  updateSnow(dt, camera.position);
  sky.position.copy(camera.position);

  // sun follows player
  const focus = state === 'menu' ? frame(START_S, F).p : player.mesh.position;
  sun.position.copy(focus).add(SUN_OFF);
  sun.target.position.copy(focus);

  // cull far tree chunks
  const fs = state === 'menu' ? START_S : player.s;
  for (const c of treeChunks) {
    const d = c.s - fs;
    const near = d > Q.nearBack && d < Q.nearFwd;
    for (const m of c.near) m.visible = near;
    for (const m of c.far) m.visible = !near && d > -180 && d < 760;
  }
  // chimney smoke
  for (const c of chimneys) {
    if (Math.random() < 0.25) { const p = c.localToWorld(c.userData.chimney.clone()); emit(p, new V(rand(-0.3, 0.3) + 0.6, rand(1.2, 2), rand(-0.3, 0.3)), rand(1.5, 2.5), -0.2); }
  }
  // name tags: hide far ones
  for (const r of racers) {
    if (r.player) continue;
    const tag = r.mesh.children[1];
    if (tag) { const d = r.s - player.s; tag.visible = state !== 'menu' && state !== 'results' && d > -4 && d < 70; tag.material.opacity = clamp(1 - (d - 40) / 30, 0, 1); }
  }

  // auto quality: measure real frame times during races and step down if the device struggles
  if (Q.mode === 'auto' && state === 'race') {
    fpsAcc += (now - fpsPrev); fpsN++;
    if (fpsAcc > 2500) { const fps = 1000 * fpsN / fpsAcc; if (fps < 40 && Q.level > 0) applyQuality(Q.level - 1); fpsAcc = 0; fpsN = 0; }
  }
  fpsPrev = now;
  hudT -= dt;
  if (hudT <= 0 && state !== 'menu') { updateHud(); hudT = 0.1; }
  for (let i = feedItems.length - 1; i >= 0; i--) { const f = feedItems[i]; f.t -= dt; if (f.t <= 0) { f.el.remove(); feedItems.splice(i, 1); } }

  renderer.render(scene, camera);
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);
window.__game = { racers, obs: obstacles, Q, fw, fwQueue, cam: camera, camLook, frameAt: (s) => frame(s, mkF()), KICKERS, FINISH_S, HALF_W, groundH, get state() { return state; }, startCountdown, sim(sec, steer) {
  for (let t = 0; t < sec; t += 1 / 30) {
    if (state === 'countdown') { countdown -= 1 / 30; if (countdown <= 0) state = 'race'; }
    if (state === 'race' && endTimer > 0) { endTimer -= 1 / 30; if (endTimer <= 0) { showResults(); break; } }
    if (steer !== undefined) touchSteer = Math.sin(t * 0.7) * steer;
    else touchSteer = 0;
    if (state === 'race' && Math.random() < 0.02) throwBall(player);
    step(1 / 30); updateParticles(1 / 30); updateFireworks(1 / 30); updateCamera(1 / 30);
  }
  touchSteer = 0; updateHud();
} };
