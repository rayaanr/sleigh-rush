import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import * as MD from '../models/models.js';
import { makeSleighHQ } from '../models/sleigh.js';
import { makeSpruceHQ, spruceMaterials } from '../models/trees.js';
import { LOOKS, animateRiderHQ, triggerThrow } from '../models/rider.js';
import { animateReindeer } from '../models/reindeer.js';
import * as TR from '../shared/track.ts';
import { RaceSim, makeRacer } from '../shared/sim.ts';
import { Net } from './net.ts';
import { cleanName, SNAP_HZ } from '../shared/protocol.ts';
import { wireRacer, wireBall } from '../shared/wire.ts';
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

// ---------------------------------------------------------------- track (shared with the server)
const { P, T, R, UPV, NS, STEP, START_S, FINISH_S, RUNOUT_END, HALF_W, OFF, KICKERS, frame, mkF, groundH, bankH } = TR;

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
const sim = new RaceSim();
const obstacles = sim.obstacles;
const pickups = sim.pickups;
const rockGeos = [0, 1, 2, 3, 4, 5].map((k) => MD.makeRockGeoHQ(k * 7.3 + 1));
const rockMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, envMapIntensity: 0.6, normalMap: MD.rockNormal(), normalScale: new THREE.Vector2(0.8, 0.8) });
function makeRock(o) {
  const m = new THREE.Mesh(rockGeos[o.geo], rockMat);
  m.scale.set(o.sx, o.sy, o.sz);
  m.position.y = 0.12;
  m.castShadow = true; m.receiveShadow = true;
  const g = new THREE.Group(); g.add(m);
  return g;
}

function placeObject(obj, s, u, lift = 0) {
  const F = frame(s, mkF());
  obj.position.copy(F.p).addScaledVector(F.r, u).addScaledVector(UP, bankH(F.i, u) + lift);
  obj.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(F.r, UP, F.t.clone().negate()));
}

for (const o of obstacles) {
  o.mesh = o.snowman ? MD.makeSnowman() : makeRock(o);
  placeObject(o.mesh, o.s, o.u);
  if (!o.snowman) o.mesh.rotation.y += o.yaw;
  scene.add(o.mesh);
}
for (const p of pickups) {
  p.mesh = p.kind === 'ammo' ? MD.makePile() : MD.makeGift();
  placeObject(p.mesh, p.s, p.u, p.kind === 'ammo' ? 0 : 0.9);
  scene.add(p.mesh);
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
const racers = sim.racers;
for (let k = 0; k < 8; k++) {
  const r = makeRacer(k, NAMES[k], FLAGS[k], k === 0 ? 'input' : 'ai', k === 0);
  r.mesh = makeSleighHQ(COLORS[k], RIDER[k][1], k + 1, { look: LOOKS[RIDER[k][0]], scarf: RIDER[k][2] });
  r.color = COLORS[k]; r.player = k === 0;
  scene.add(r.mesh);
  racers.push(r);
}
let player = racers[0];
/** names, flags and who is who: solo = you in slot 0 + 7 bots; online = what the server says */
function setRoster(list, you) {
  for (const r of racers) {
    const info = list[r.k];
    r.name = info.name; r.flag = info.flag; r.human = info.human;
    r.player = r.k === you;
    r.control = r.player ? 'input' : online ? 'remote' : 'ai';
    if (r.tag) { r.mesh.remove(r.tag); r.tag.material.map.dispose(); r.tag.material.dispose(); r.tag = null; }
    if (!r.player) { r.tag = nameTag(info.name, '#' + r.color.toString(16).padStart(6, '0')); r.mesh.add(r.tag); }
  }
  player = racers[you];
}
const SOLO = NAMES.map((name, k) => ({ k, name, flag: FLAGS[k], human: k === 0 }));
let online = false;
setRoster(SOLO, 0);
const ballMeshes = new Map();
const ballGeo = new THREE.SphereGeometry(0.24, 12, 10);
const ballMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, normalMap: MD.objSnowNormal(), emissive: 0x9fd0ff, emissiveIntensity: 0.15 });

function resetRace() {
  sim.reset();
  finT = 0;
  for (const r of racers) { const rig = r.mesh.userData.rig; rig.rotation.set(0, 0, 0); rig.rotation.order = 'YXZ'; }
  ballMeshes.forEach((m) => scene.remove(m));
  ballMeshes.clear();
  obstacles.forEach((o) => { o.mesh.visible = true; });
  pickups.forEach((p) => { p.mesh.visible = true; });
}

const throwBall = (r) => !!sim.throwBall(r);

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
  timeEl.textContent = fmt(sim.time);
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
  if (e.code === 'Enter' && state === 'menu' && document.activeElement?.tagName !== 'INPUT') quickRace();
  if (e.code === 'Enter' && state === 'results') raceAgain();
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

$('menu').addEventListener('pointerdown', () => initAudio(), { once: true });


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
let countdown = 0, menuAngle = 0, endTimer = 0, waitingShown = false;
function startCountdown() {
  waitingShown = false;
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
  if (online && r.player) net.send({ t: 'fin', time: r.finishTime });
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
  const wasOnline = online, onlineAwards = online && serverResults ? serverResults.awards : null;
  let rk;
  if (online && serverResults) {
    for (const x of serverResults) { const r = racers[x.k]; if (!(r.player && r.finished)) r.finishTime = x.time; }
    rk = serverResults.map((x) => racers[x.k]).sort((a, b) => a.finishTime - b.finishTime);
  } else {
    racers.forEach((r) => { if (!r.finished) { r.finishTime = sim.time + (FINISH_S - r.s) / Math.max(20, r.v); } });
    rk = [...racers].sort((a, b) => a.finishTime - b.finishTime);
  }
  const place = rk.indexOf(player) + 1;
  const suf = place === 1 ? 'st' : place === 2 ? 'nd' : place === 3 ? 'rd' : 'th';
  $('rkN').textContent = place; $('rkS').textContent = suf;
  $('rkLbl').textContent = place === 1 ? 'You won the race' : place <= 3 ? 'Podium finish' : place <= 6 ? 'Good race' : 'Keep practising';
  $('results').dataset.place = place <= 3 ? 'top' : 'rest';
  $('stTime').textContent = fmt(player.finishTime);
  $('stHits').textContent = player.hits || 0;
  const award = onlineAwards ? onlineAwards.find((a) => a.k === player.k) : null;
  const target = award ? award.pts : 0;
  $('stPtsLbl').textContent = !wasOnline ? 'Practice: no points' : award && net.country.name ? 'Points for ' + net.country.name : 'Points';
  let shown = 0;
  const tick = () => { if (!target) { $('stPts').textContent = '0'; return; } shown = Math.min(target, shown + Math.ceil(target / 25)); $('stPts').textContent = '+' + shown; if (shown < target) requestAnimationFrame(tick); };
  $('stPts').textContent = '+0'; setTimeout(tick, 700);
  const lead = rk[0].finishTime;
  $('resList').innerHTML = rk.map((r, i) => `<li class="${r.player ? 'me' : ''} p${i + 1}" style="animation-delay:${200 + i * 90}ms">
    <span class="n">${i + 1}</span><span class="sw" style="background:#${r.color.toString(16).padStart(6, '0')}"></span>
    <span class="nm">${r.player ? 'You' : r.name}</span><span class="fl">${r.flag || ''}</span>
    <span class="tm">${i === 0 ? fmt(r.finishTime) : '+' + (r.finishTime - lead).toFixed(2)}</span></li>`).join('');
  if (online) { for (const r of racers) if (!r.player) r.control = 'ai'; online = false; }
  hud.classList.add('hide');
  results.classList.remove('hide');
  document.body.classList.remove('inrace');
  orbit = 0;
}

// ---------------------------------------------------------------- simulation (shared) + effects
const F = mkF(), F2 = mkF();
const tmpM = new THREE.Matrix4(), tmpV = new V();
/** world position of a point on the course, h metres above the course centreline height */
function at(s, u, y) { frame(s, F2); return F2.p.clone().addScaledVector(F2.r, u).setY(y); }

function handleEvent(e) {
  switch (e.t) {
    case 'throw': {
      window.__throws = (window.__throws || 0) + 1;
      if (e.r.mesh.userData.rider) triggerThrow(e.r.mesh.userData.rider);
      if (e.r.player) { sfx.throw(1); if (online) net.send({ t: 'throw', b: wireBall(e.ball) }); }
      const mesh = new THREE.Mesh(ballGeo, ballMat);
      mesh.castShadow = true;
      scene.add(mesh); ballMeshes.set(e.ball.id, mesh);
      break;
    }
    case 'hit': {
      window.__hits = (window.__hits || 0) + 1;
      if (online && e.target.player) net.send({ t: 'hit', id: e.ball.id, by: e.by.k });
      const hit = e.target, by = e.by;
      burst(at(e.ball.s, e.ball.u, e.ball.y), 30, 5);
      if (hit.player || by.player) sfx.hit(1);
      feed(`${who(by)} hit ${who(hit)} with a snowball`);
      if (hit.player) { toast('Hit!', '#ffffff'); shake = 0.45; }
      if (by.player) toast('Nice shot', '#ffffff');
      break;
    }
    case 'ballGone': {
      const m = ballMeshes.get(e.ball.id);
      if (m) { if (!e.hit) burst(m.position, 8, 2); scene.remove(m); ballMeshes.delete(e.ball.id); }
      break;
    }
    case 'wall':
      burst(at(e.r.s, e.r.u, e.r.y + 0.6), 14, 3);
      if (e.r.player) shake = Math.max(shake, 0.3);
      break;
    case 'land':
      if (e.impact < -9) {
        burst(at(e.r.s, e.r.u, e.r.y + 0.2), 26, 4);
        if (e.r.player) { shake = Math.max(shake, clamp(-e.impact * 0.04, 0.15, 0.6)); if (e.loss > 0.08) toast('Hard landing', '#ffffff'); }
      }
      if (e.r.player && e.airT > 0.7) toast(`Air ${e.airT.toFixed(1)}s`, '#ffffff');
      break;
    case 'snowman':
      e.o.mesh.visible = false;
      burst(at(e.o.s, e.o.u, groundH(e.o.s, e.o.u) + 1), 50, 7);
      if (e.r.player) { sfx.smash(0.8); toast('Snowman', '#ffffff'); shake = Math.max(shake, 0.4); feed(`${who(e.r)} smashed a snowman`); }
      break;
    case 'rock':
      burst(at(e.o.s, e.o.u, groundH(e.o.s, e.o.u) + 1), 30, 5);
      if (e.r.player) { sfx.crash(0.8); toast('Oof!', '#ffffff'); shake = Math.max(shake, 0.55); feed(`${who(e.r)} hit a rock`); }
      break;
    case 'pickup':
      e.p.mesh.visible = false;
      burst(at(e.p.s, e.p.u, groundH(e.p.s, e.p.u) + 1), 16, 4);
      if (e.r.player) { if (e.p.kind === 'ammo') { toast('+3 snowballs', '#ffffff'); sfx.pickup(); } else { toast('Boost', '#ffffff'); sfx.boost(); } }
      break;
    case 'bump':
      if ((e.a.player || e.b.player) && -e.rel > 2) { shake = Math.max(shake, clamp(-e.rel * 0.05, 0.1, 0.4)); if (-e.rel > 6) toast('Bump!', '#fff'); }
      break;
    case 'finish': finishRacer(e.r); break;
    case 'stopped': burst(at(e.r.s, e.r.u, e.r.y + 0.4), 40, 4); break;
  }
}

function step(dt) {
  sim.phase = state === 'race' ? 'race' : state === 'results' ? 'after' : 'grid';
  // local input
  player.control = window.__auto ? 'ai' : 'input';
  let s = 0;
  if (keys.ArrowLeft || keys.KeyA) s -= 1;
  if (keys.ArrowRight || keys.KeyD) s += 1;
  if (touchSteer) s = touchSteer;
  player.inSteer = s;
  player.inBrake = !!(keys.ArrowDown || keys.KeyS || touchBrake);
  sim.step(dt);
  for (const e of sim.drain()) handleEvent(e);

  for (const r of racers) {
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
  for (const b of sim.balls) {
    const m = ballMeshes.get(b.id);
    if (!m) continue;
    frame(b.s, F);
    m.position.copy(F.p).addScaledVector(F.r, b.u); m.position.y = b.y;
  }
  const t = performance.now() * 0.001;
  for (const p of pickups) {
    if (p.cd <= 0 && !p.mesh.visible) p.mesh.visible = true;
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


// ---------------------------------------------------------------- online: menu, lobby, network race
const net = new Net();
let startAt = 0, serverResults = null, lobbyEnds = 0, sendT = 0, lastMode = 'quick';
const snaps = racers.map(() => []);     // per racer: [{ts, w}] from the server, oldest first
const nameEl = $('name'), netEl = $('net');
try { nameEl.value = localStorage.getItem('sr-name') || ''; } catch (e) { /* private mode */ }
const myName = () => cleanName(nameEl.value);
nameEl.addEventListener('change', () => { try { localStorage.setItem('sr-name', nameEl.value.trim()); } catch (e) { /* ignore */ } net.setName(myName()); });

const STATUS = { connecting: 'Connecting…', waking: 'Waking up the mountain…', online: 'Online', offline: 'Offline: practice still works' };
function paintNet() {
  netEl.className = 'net ' + (net.status === 'online' ? 'on' : net.status === 'offline' ? 'off' : 'wait');
  netEl.textContent = net.status === 'online' && net.country.name ? `Online from ${net.country.name}` : STATUS[net.status];
}
net.onStatus = (s) => {
  paintNet();
  // lost the server mid-race: everyone else keeps going as bots, so the race still finishes
  if (s !== 'online' && online) {
    if (state === 'race' || state === 'countdown') { for (const r of racers) if (!r.player) { r.control = 'ai'; r.human = false; } online = false; toast('Connection lost', '#fff'); }
    else if (!$('lobby').classList.contains('hide')) { showMenu(); }
  }
};
paintNet();

function showMenu() {
  online = false;
  $('lobby').classList.add('hide'); results.classList.add('hide'); hud.classList.add('hide');
  document.body.classList.remove('inrace', 'done');
  setRoster(SOLO, 0); resetRace();
  state = 'menu'; menu.classList.remove('hide');
}
function solo() { initAudio(); online = false; setRoster(SOLO, 0); startCountdown(); }
function quickRace() {
  initAudio();
  if (!net.online) { solo(); return; }
  lastMode = 'quick'; net.setName(myName()); net.send({ t: 'quick' }); openLobby('Finding racers…');
}
function raceAgain() {
  results.classList.add('hide');
  if (lastMode === 'solo' || !net.online) { lastMode = 'solo'; solo(); } else quickRace();
}
function openLobby(title) {
  menu.classList.add('hide'); results.classList.add('hide');
  $('lbTitle').textContent = title; $('lbWhen').textContent = ''; $('lbList').innerHTML = '';
  $('lbCodeRow').classList.add('hide'); $('lbGo').classList.add('hide'); $('lbNote').textContent = 'Empty spots are filled with bots.';
  $('lobby').classList.remove('hide');
  hud.classList.add('hide'); document.body.classList.remove('inrace', 'done');
  resetRace();
  state = 'lobby';
}
$('play').addEventListener('click', quickRace);
$('solo').addEventListener('click', () => { lastMode = 'solo'; menu.classList.add('hide'); solo(); });
$('friend').addEventListener('click', () => {
  if (!net.online) { netEl.textContent = 'Not connected yet: try again in a moment'; return; }
  initAudio(); lastMode = 'quick'; net.setName(myName()); net.send({ t: 'create' }); openLobby('Race a friend');
});
$('joinForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const code = $('code').value.trim().toUpperCase();
  if (code.length !== 4) { $('code').focus(); return; }
  if (!net.online) { netEl.textContent = 'Not connected yet: try again in a moment'; return; }
  initAudio(); net.setName(myName()); net.send({ t: 'join', code }); openLobby('Joining ' + code + '…');
});
$('lbLeave').addEventListener('click', () => { net.send({ t: 'leave' }); showMenu(); });
$('lbGo').addEventListener('click', () => net.send({ t: 'go' }));
$('lbCopy').addEventListener('click', async () => {
  const link = `${location.origin}${location.pathname}?race=${$('lbCode').textContent}`;
  try { if (navigator.share && matchMedia('(pointer: coarse)').matches) await navigator.share({ title: 'Sleigh Rush', text: 'Race me down the mountain!', url: link }); else { await navigator.clipboard.writeText(link); $('lbCopy').textContent = 'Copied'; setTimeout(() => { $('lbCopy').textContent = 'Copy link'; }, 1500); } } catch (e) { /* cancelled */ }
});
$('again').addEventListener('click', raceAgain);
$('toMenu').addEventListener('click', () => { if (online) net.send({ t: 'leave' }); showMenu(); });
// a shared link (?race=ABCD) joins that race as soon as we're online
const linkCode = new URLSearchParams(location.search).get('race');
if (linkCode) $('code').value = linkCode.toUpperCase().slice(0, 4);

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
function renderLobby(m) {
  $('lbTitle').textContent = m.mode === 'quick' ? 'Quick race' : 'Race a friend';
  $('lbCodeRow').classList.toggle('hide', m.mode !== 'private');
  $('lbCode').textContent = m.code;
  $('lbGo').classList.toggle('hide', !(m.mode === 'private' && m.host));
  $('lbNote').textContent = m.mode === 'private' ? (m.host ? 'Share the code. Start when your friends are in; bots fill the rest.' : 'Waiting for the host to start. Bots fill empty spots.') : 'Empty spots are filled with bots.';
  lobbyEnds = m.startsIn === null ? 0 : performance.now() + m.startsIn * 1000;
  const me = myName();
  const rows = m.players.map((p, i) => `<li class="${p.name === me && i === m.players.findIndex((q) => q.name === me) ? 'me' : ''}"><span class="flag">${esc(p.flag || '··')}</span><span class="nm">${esc(p.name)}</span></li>`);
  for (let i = m.players.length; i < 8; i++) rows.push('<li class="empty"><span class="nm">Bot</span></li>');
  $('lbList').innerHTML = rows.join('');
}

net.onMsg = (m) => {
  switch (m.t) {
    case 'welcome':
      paintNet(); loadBoard();
      if (linkCode && state === 'menu' && !window.__autoJoined) { window.__autoJoined = true; $('joinForm').requestSubmit(); }
      break;
    case 'lobby': if (state === 'lobby') renderLobby(m); break;
    case 'error':
      if (state === 'lobby') { showMenu(); }
      netEl.textContent = m.msg; netEl.className = 'net off';
      setTimeout(paintNet, 4000);
      break;
    case 'start': {
      online = true; serverResults = null; startAt = m.at;
      $('lobby').classList.add('hide');
      setRoster(m.racers, m.you);
      snaps.forEach((b) => { b.length = 0; });
      startCountdown();
      countdown = (startAt - net.serverNow()) / 1000;
      break;
    }
    case 'snap':
      if (!online) break;
      for (const w of m.r) { if (w[0] === player.k) continue; const b = snaps[w[0]]; b.push({ ts: m.ts, w }); if (b.length > 30) b.shift(); }
      break;
    case 'throw': if (online && m.k !== player.k) sim.addBall(m.b, racers[m.k]); break;
    case 'hit': {
      if (!online) break;
      const target = racers[m.target], by = racers[m.by];
      const b = sim.balls.find((x) => x.id === m.id);
      burst(b ? at(b.s, b.u, b.y) : target.mesh.position.clone().setY(target.y + 1.5), 30, 5);
      sim.removeBall(m.id);
      if (by.player) { player.hits++; toast('Nice shot', '#ffffff'); sfx.hit(1); }
      feed(`${who(by)} hit ${who(target)} with a snowball`);
      break;
    }
    case 'fin': if (online && m.k !== player.k) { const r = racers[m.k]; r.finished = true; r.finishTime = m.time; } break;
    case 'left': if (online) feed(`<b>${esc(racers[m.k].name)}</b> left the race`); break;
    case 'results':
      if (!online) break;
      serverResults = m.list; serverResults.awards = m.awards || [];
      setTimeout(loadBoard, 4500);
      // the race is over even if I'm still sliding down
      if (state === 'race' && !player.finished) showResults();
      break;
  }
};
net.connect(myName());

// ---- country leaderboard (points from online races)
async function loadBoard() {
  try {
    const res = await fetch('/api/leaderboard', { cache: 'no-store' });
    if (!res.ok) throw new Error(String(res.status));
    const d = await res.json();
    const myCode = net.country.code || d.you?.code;
    const rows = d.rows.slice(0, 5);
    if (d.you?.row && d.you.rank > 5) rows.push({ ...d.you.row, rank: d.you.rank });
    $('boardList').innerHTML = rows.length
      ? rows.map((r) => `<li class="${r.code === myCode ? 'me' : ''}"${r.rank ? ` style="counter-set:b ${r.rank - 1}"` : ''}><span class="flag">${esc(r.code)}</span><span class="cn">${esc(r.name)}</span><span class="pt">${r.points.toLocaleString()}</span></li>`).join('')
      : '<li class="empty">No points yet. Win a race to put your country on the board.</li>';
    const nm = net.country.name;
    $('boardYou').textContent = !nm ? '' : d.you?.rank ? `${nm} is #${d.you.rank}. Every online race adds points.` : `Race online to score points for ${nm}.`;
  } catch (e) {
    $('boardList').innerHTML = '<li class="empty">Leaderboard is offline right now.</li>';
  }
}
loadBoard();

/** every frame online: send my sleigh, place everyone else from the server's snapshots */
function netFrame(dt) {
  sendT -= dt;
  if (sendT <= 0 && (state === 'race' || state === 'countdown')) { sendT = 1 / SNAP_HZ; net.send({ t: 'st', r: wireRacer(player) }); }
  // show others ~100ms in the past so there are two snapshots to blend between
  const rt = net.serverNow() - 110;
  for (const r of racers) {
    if (r.player || r.control !== 'remote') continue;
    const b = snaps[r.k];
    if (!b.length) continue;
    let i = b.length - 1;
    while (i > 0 && b[i - 1].ts > rt) i--;
    const A = b[i - 1] || b[i], B = b[i];
    let w;
    if (A !== B && rt <= B.ts) {
      const a = clamp((rt - A.ts) / Math.max(1, B.ts - A.ts), 0, 1);
      w = A.w.map((x, j) => j === 9 ? (a < 0.5 ? x : B.w[j]) : lerp(x, B.w[j], a));
    } else {
      // newest snapshot is older than we want: coast on its velocity for a moment
      const ahead = clamp((rt - B.ts) / 1000, 0, 0.25);
      w = B.w.slice(); w[1] += w[3] * ahead; w[2] += w[4] * ahead;
    }
    const keepY = r.air;
    r.s = w[1]; r.u = w[2]; r.vs = w[3]; r.vu = w[4]; r.vy = w[6]; r.psi = w[7]; r.steer = w[8]; r.air = w[9] > 0; r.wobble = w[10]; r.boost = w[11];
    r.y = r.air || keepY ? w[5] : groundH(r.s, r.u);
    r.v = Math.hypot(r.vs, r.vu);
  }
  if (state === 'lobby' && lobbyEnds) $('lbWhen').textContent = 'Starts in ' + Math.max(0, Math.ceil((lobbyEnds - performance.now()) / 1000));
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
    countdown = online ? (startAt - net.serverNow()) / 1000 : countdown - dt;
    const n = Math.ceil(countdown);
    const label = countdown > 0.2 ? String(clamp(n, 1, 3)) : 'GO!';
    if (cdEl.dataset.v !== label) { sfx.beep(label.includes('GO')); cdEl.className = label.includes('GO') ? 'go' : 'n'; cdEl.dataset.v = label; cdEl.textContent = label; cdEl.classList.remove('pop'); void cdEl.offsetWidth; cdEl.classList.add('pop'); }
    if (countdown <= 0) { state = 'race'; setTimeout(() => { cdEl.textContent = ''; cdEl.dataset.v = ''; cdEl.className = ''; }, 800); }
  }
  if (state === 'race' && endTimer > 0) { endTimer -= dt; if (endTimer <= 0) { if (!online || serverResults) showResults(); else { endTimer = 0.25; if (!waitingShown) { waitingShown = true; toast('Waiting for the others', '#fff'); } } } }
  if (online || state === 'lobby') netFrame(dt);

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
    const tag = r.tag;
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
window.__game = { simCore: sim, racers, obs: obstacles, Q, fw, fwQueue, cam: camera, camLook, frameAt: (s) => frame(s, mkF()), KICKERS, FINISH_S, HALF_W, groundH, get state() { return state; }, startCountdown, sim(sec, steer) {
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
