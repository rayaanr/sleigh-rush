import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import * as MD from '../models/models.js';
import * as SC from '../models/scenery.js';
import { makeSleighHQ } from '../models/sleigh.js';
import { makeSpruceHQ, spruceMaterials } from '../models/trees.js';
import { LOOKS, animateRiderHQ, triggerThrow } from '../models/rider.js';
import { animateReindeer } from '../models/reindeer.js';
import * as TR from '../shared/track.ts';
import { RaceSim, makeRacer, stylePoints } from '../shared/sim.ts';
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
  Object.assign(Q, [{ nearBack: -30, nearFwd: 70, animR: 30, snow: 400 }, { nearBack: -60, nearFwd: 120, animR: 50, snow: 900 }, { nearBack: -110, nearFwd: 190, animR: 90, snow: 1600 }][level]);
  if (typeof sun !== 'undefined') sun.castShadow = level > 0;
  if (typeof snowGeo !== 'undefined') snowGeo.setDrawRange(0, Q.snow);
  resize();
  const b = document.getElementById('gfx');
  if (b) b.textContent = 'Graphics: ' + (Q.mode === 'auto' ? `Auto (${['low', 'medium', 'high'][level]})` : Q.mode[0].toUpperCase() + Q.mode.slice(1));
}
const scene = new THREE.Scene();
const FOG = 0xdbe7f4;
scene.fog = new THREE.Fog(FOG, 110, 1050);
scene.background = new THREE.Color(FOG);

const camera = new THREE.PerspectiveCamera(68, 1, 0.3, 6000);

function resize() {
  if (typeof camera === 'undefined') return;
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
resize();

// painted sky with thin cloud and sun glow
const sky = SC.makeSky(1800);
scene.add(sky);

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
scene.environment = SC.makeEnvironment(renderer, sky);
scene.environmentIntensity = 0.6;

// ---------------------------------------------------------------- track (shared with the server)
const { STEP, START_S, HALF_W, frame, frameL, mkF, bankH } = TR;
// Height in the world at a race distance. (The sim's own heights keep falling lap after lap; the mountain does not.)
const groundH = (s, u) => TR.groundH(s, u) + TR.yOff(s);
const wy = (o) => o.y + TR.yOff(o.s);

// The scenery is rebuilt whenever a race is on a different track.
let world = null, treeChunks = [], chimneys = [], mapProj = null;
let snowTex = null, treeVariants = null;
const spruceHQ = [makeSpruceHQ(1, 9, 2.6), makeSpruceHQ(2, 7, 2.2), makeSpruceHQ(3, 11, 2.9)], spruceM = spruceMaterials();
function buildWorld() {
if (world) { scene.remove(world); world.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.isInstancedMesh) o.dispose(); }); }
world = new THREE.Group(); world.userData.track = TR.TRACK_ID; scene.add(world);
const { P, R, NS, KICKERS, LAP_END, RUN_L } = TR;
seed = 1337 + TR.TRACKS.findIndex((t) => t.id === TR.TRACK_ID) * 7919;

// Extra relief on the open slopes beyond the fences. Looks only: sleighs never leave the fenced course.
const terrH = (i, u) => {
  const a = Math.abs(u);
  if (a < 15) return bankH(i, u);
  return bankH(i, u) + (MD.noise3(i * 0.085, u * 0.1, 2.3) + MD.noise3(i * 0.29, u * 0.33, 5.1) * 0.3) * Math.min(1, (a - 15) / 9);
};
const CHUNK = 40;   // course samples per scenery chunk (100 m)

// terrain mesh
{
  const OFFV = [-62, -54, -46, -40, -36, -31, -27, -23, -20, -17, -14, -12.5, -11.5, -6, 0, 6, 11.5, 12.5, 14, 17, 20, 23, 27, 31, 36, 40, 46, 54, 62];
  const C = OFFV.length;
  const pos = [], col = [], idx = [], uv = [], uv1 = [];
  const bank = new THREE.Color(0xffffff), far = new THREE.Color(0xe6eef8), cc = new THREE.Color();
  for (let i = 0; i <= NS; i++) {
    for (let k = 0; k < C; k++) {
      const o = OFFV[k];
      const v = P[i].clone().addScaledVector(R[i], o).addScaledVector(UP, terrH(i, o));
      pos.push(v.x, v.y, v.z);
      cc.copy(bank).lerp(far, clamp((Math.abs(o) - 30) / 20, 0, 1));
      col.push(cc.r, cc.g, cc.b);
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
  const tex = snowTex || (snowTex = MD.makeSnowTextures(HALF_W / 220));
  const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, map: tex.map, normalMap: tex.normal, normalScale: new THREE.Vector2(0.55, 0.55), roughness: 0.78, metalness: 0 }));
  m.receiveShadow = true;
  world.add(m);
}

// race gates every 25 m (alternating red and blue, like giant slalom), plus a blue pair at each jump
{
  const marks = [];
  let j = 0;
  for (let s = START_S + 20; s < LAP_END - 5; s += 25) marks.push([s, j++ % 2 ? SC.GATE_BLUE : SC.GATE_RED]);
  for (const k of KICKERS) marks.push([k + 12.3, SC.GATE_BLUE], [k + 0.5, SC.GATE_BLUE]);
  const im = new THREE.InstancedMesh(SC.gateGeo(), SC.gateMat(), marks.length * 2);
  const m = new THREE.Matrix4(), F = mkF(), col = new THREE.Color();
  let n = 0;
  for (const [s, c] of marks) {
    frameL(s, F);
    for (const side of [-1, 1]) {
      const u = side * (HALF_W + 1.8);
      const base = F.p.clone().addScaledVector(F.r, u).addScaledVector(UP, bankH(F.i, u) - 0.05);
      m.makeBasis(F.r.clone().multiplyScalar(side), UP, F.t.clone().multiplyScalar(-side)).setPosition(base);
      im.setMatrixAt(n, m); im.setColorAt(n, col.set(c)); n++;
    }
  }
  im.castShadow = true; im.frustumCulled = false;
  world.add(im);
}

// trees: detailed spruces, split into chunks so far-away ones are culled
treeChunks = [];
{
  // far: cheap low-poly cones; near: detailed spruces with bark + needle cards
  const hq = spruceHQ, hqM = spruceM;
  // far away, each spruce is a pair of flat cards showing a picture of the detailed tree
  const variants = treeVariants || (treeVariants = SC.farTreeVariants(renderer, [[1, 9, 2.6], [2, 7, 2.2], [3, 11, 2.9]], hq, hqM, scene.environment));
  const CH = CHUNK;
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), col = new THREE.Color();
  for (let c0 = 0; c0 <= NS; c0 += CH) {
    const lists = variants.map(() => []);
    for (let i = c0; i < Math.min(NS + 1, c0 + CH); i += 2) {
      for (let n = 0; n < 3; n++) {
        const side = srand() < 0.5 ? -1 : 1;
        const near = srand() < 0.6;
        const u = side * (near ? srange(15.5, 30) : srange(30, 60));
        const pos = P[i].clone().addScaledVector(R[i], u).addScaledVector(UP, terrH(i, u) - 0.4);
        const sc = srange(0.75, 1.5);
        q.setFromAxisAngle(UP, srand() * 6.28);
        m.compose(pos, q, new V(sc, sc * srange(0.9, 1.2), sc));
        lists[Math.floor(srand() * variants.length)].push(m.clone());
      }
    }
    const chunk = { s: (c0 + CH / 2) * STEP, near: [], far: [], mid: [] };
    lists.forEach((list, vi) => {
      if (!list.length) return;
      const tints = list.map(() => new THREE.Color(srange(0.85, 1.08), srange(0.9, 1.1), srange(0.85, 1.02)));
      const im = new THREE.InstancedMesh(variants[vi].geo, variants[vi].mat, list.length);
      list.forEach((mm, j) => { im.setMatrixAt(j, mm); im.setColorAt(j, tints[j]); });
      im.computeBoundingSphere();
      world.add(im); chunk.far.push(im);
      for (const part of ['trunk', 'foliage', 'core']) {
        const nm = new THREE.InstancedMesh(hq[vi][part], hqM[part], list.length);
        list.forEach((mm, j) => { nm.setMatrixAt(j, mm); if (part === 'foliage') nm.setColorAt(j, tints[j]); });
        nm.computeBoundingSphere(); nm.castShadow = true; nm.receiveShadow = part !== 'foliage';
        nm.visible = false; world.add(nm); chunk.near.push(nm);
      }
    });
    treeChunks.push(chunk);
  }
}

// log cabins near the start, split-rail fences along the course
chimneys = [];
{
  const spots = [[12, -30, 0.3], [40, 32, -0.4], [75, -38, 0.1], [140, 34, 0.6], [900, -34, 0.2], [1500, 36, -0.3]];
  spots.forEach(([s, u, rot], k) => {
    if (s > LAP_END) return;
    const c = SC.makeCabin(k + 1);
    const F = frameL(s, mkF());
    c.position.copy(F.p).addScaledVector(F.r, u).addScaledVector(UP, terrH(F.i, u) - 0.35);
    c.lookAt(F.p.clone().addScaledVector(UP, c.position.y - F.p.y));
    c.rotateY(Math.PI + rot);
    world.add(c);
    chimneys.push(c);
  });
  // fences: one merged span (post, rails, settled snow) instanced per 100 m chunk
  const spanGeo = SC.fenceSpanGeo(), lists = treeChunks.map(() => []);
  const m = new THREE.Matrix4(), F = mkF(), F2 = mkF(), X = new V(), Z = new V();
  for (let s = START_S - 20; s < RUN_L + 10; s += 3) {
    frameL(s, F); frameL(s + 3, F2);
    for (const side of [-1, 1]) {
      const u = side * 13.2;
      const a = F.p.clone().addScaledVector(F.r, u).addScaledVector(UP, bankH(F.i, u));
      const b = F2.p.clone().addScaledVector(F2.r, u).addScaledVector(UP, bankH(F2.i, u));
      Z.subVectors(b, a).multiplyScalar(1 / 3);
      X.crossVectors(UP, Z).normalize();
      m.makeBasis(X, UP, Z).setPosition(a);        // posts stay upright, rails follow the slope
      lists[clamp(Math.floor(s / STEP / CHUNK), 0, lists.length - 1)].push(m.clone());
    }
  }
  lists.forEach((list, ci) => {
    if (!list.length) return;
    const im = new THREE.InstancedMesh(spanGeo, SC.woodMat(), list.length);
    list.forEach((mm, j) => im.setMatrixAt(j, mm));
    im.computeBoundingSphere(); im.castShadow = true; im.receiveShadow = true;
    world.add(im); treeChunks[ci].mid.push(im);
  });
}

// mountain range all around the valley
{
  let minX = 1e9, maxX = -1e9, minZ = 1e9, maxZ = -1e9;
  for (const p of P) { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z); }
  const baseY = (z) => P[Math.round(clamp((z - P[0].z) / (P[NS].z - P[0].z), 0, 1) * NS)].y;
  world.add(SC.makeRange({ cx: (minX + maxX) / 2, cz: (minZ + maxZ) / 2, A: (maxX - minX) / 2 + 150, B: (maxZ - minZ) / 2 + 150, baseY }));
}

// start + finish gates
for (const [s, label, checker] of [[START_S + 8, 'SLEIGH RUSH', false], [LAP_END, 'FINISH', true]]) {
  const F = frameL(s, mkF());
  const g = SC.makeArch(label, checker, HALF_W, bankH(F.i, HALF_W + 2.8));
  g.position.copy(F.p);
  g.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(F.r, UP, F.t.clone().negate()));
  world.add(g);
}

// jumps: a blue dye line across the lip, the way real courses mark them
for (const k of KICKERS) {
  const a = [], b = [], F = mkF();
  const pt = (s, u) => frameL(s, F).p.clone().addScaledVector(F.r, u).setY(TR.groundHL(s, u) + 0.04);
  for (let u = -HALF_W - 0.5; u <= HALF_W + 0.51; u += 1) { a.push(pt(k + 12.0, u)); b.push(pt(k + 12.6, u)); }
  const line = new THREE.Mesh(SC.stripGeo(a, b, 8), SC.dyeMat());
  line.receiveShadow = true;
  world.add(line);
}

// minimap projection for this track
{
  let minX = 1e9, maxX = -1e9, minZ = 1e9, maxZ = -1e9;
  for (const p of P) { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z); }
  mapProj = (p) => {
    const W = mapCv.width, H = mapCv.height, pad = 14;
    const sc = Math.min((W - pad * 2) / (maxX - minX), (H - pad * 2) / (maxZ - minZ));
    return [W / 2 + (p.x - (minX + maxX) / 2) * sc, H - pad - (p.z - minZ) * sc - (H - pad * 2 - (maxZ - minZ) * sc) / 2];
  };
}
}
buildWorld();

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
const rockGeos = [0, 1, 2, 3, 4, 5].map((k) => MD.makeRockGeoHQ(k * 7.3 + 1));

function placeObject(obj, s, u, lift = 0) {
  const F = frame(s, mkF());
  obj.position.copy(F.p).addScaledVector(F.r, u).addScaledVector(UP, bankH(F.i, u) + lift);
  obj.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(F.r, UP, F.t.clone().negate()));
}
// Rocks, snowmen, snowball piles and gifts: laid out afresh for every race. Each lap has its
// own stretch of the layout, so only the lap you are on is drawn.
let props = null;
function buildProps() {
  if (props) { scene.remove(props); props.traverse((o) => { if (o.geometry) o.geometry.dispose(); }); }
  props = new THREE.Group(); scene.add(props);
  sim.obstacles.forEach((o, i) => {
    o.lap = TR.lapOf(o.s);
    o.mesh = o.snowman ? SC.makeSnowman(i + 1) : SC.makeRock(rockGeos[o.geo], o);
    placeObject(o.mesh, o.s, o.u);
    if (!o.snowman) o.mesh.children[0].rotation.y = o.yaw; else o.mesh.rotateY((i * 0.7) % 0.8 - 0.4);
    props.add(o.mesh);
  });
  sim.pickups.forEach((p, i) => {
    p.lap = TR.lapOf(p.s);
    p.mesh = p.kind === 'ammo' ? SC.makePile() : SC.makeGift(i);
    placeObject(p.mesh, p.s, p.u, p.kind === 'ammo' ? 0 : 0.9);
    props.add(p.mesh);
  });
}
buildProps();
/** the race about to be run: which track, how many laps, and the seed that places rocks and gifts */
let course = { track: TR.TRACK_ID, laps: 1, seed: sim.seed };
let lastLap = 1;
function setCourse(c) {
  sim.setup(c.track, c.laps, c.seed);
  course = { track: c.track, laps: c.laps, seed: c.seed };
  if (world.userData.track !== TR.TRACK_ID) buildWorld();
  buildProps();
  lastLap = 1; camInit = false;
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
const NAMES = ['You', 'Jake', 'Emma', 'Liam', 'Lena', 'Chloe', 'Lars', 'Sofia'];
const FLAGS = ['LK', 'US', 'GB', 'IE', 'DE', 'FR', 'NO', 'IT'];
const racers = sim.racers, allRacers = [];
for (let k = 0; k < 8; k++) {
  const r = makeRacer(k, NAMES[k], FLAGS[k], k === 0 ? 'input' : 'ai', k === 0);
  r.mesh = makeSleighHQ(COLORS[k], RIDER[k][1], k + 1, { look: LOOKS[RIDER[k][0]], scarf: RIDER[k][2] });
  r.color = COLORS[k]; r.player = k === 0;
  scene.add(r.mesh);
  racers.push(r); allRacers.push(r);
}
let player = racers[0];
/** names, flags and who is who: solo = you in slot 0 + 7 bots; online = what the server says */
function setRoster(list, you) {
  racers.length = 0;
  for (const r of allRacers) {
    const info = list[r.k];
    r.mesh.visible = !!info;
    if (!info) continue;          // a friends race can have fewer than eight sleighs
    racers.push(r); r.g = info.g;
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
  finT = 0; lastLap = 1;
  for (const r of racers) { const rig = r.mesh.userData.rig; rig.rotation.set(0, 0, 0); rig.rotation.order = 'YXZ'; }
  ballMeshes.forEach((m) => scene.remove(m));
  ballMeshes.clear();
}

const throwBall = (r) => !!sim.throwBall(r);

// ---------------------------------------------------------------- HUD
const $ = (id) => document.getElementById(id);
const hud = $('hud'), menu = $('menu'), results = $('results'), cdEl = $('countdown');
const draftEl = $('draft'), draftBar = $('draftBar'), rushEl = $('rush');
const posEl = $('pos'), timeEl = $('time'), feedEl = $('feed'), ammoEl = $('ammo'), toastEl = $('toast');
const mapCv = $('minimap'), mctx = mapCv.getContext('2d');
function drawMap() {
  const W = mapCv.width, H = mapCv.height;
  mctx.clearRect(0, 0, W, H);
  mctx.lineJoin = mctx.lineCap = 'round';
  const path = () => { mctx.beginPath(); for (let i = 0; i <= TR.NS; i += 4) { const [x, y] = mapProj(TR.P[i]); i ? mctx.lineTo(x, y) : mctx.moveTo(x, y); } };
  path(); mctx.strokeStyle = 'rgba(15,25,40,.35)'; mctx.lineWidth = 10; mctx.stroke();
  path(); mctx.strokeStyle = '#ffffff'; mctx.lineWidth = 6; mctx.stroke();
  // finish star
  const [fx, fy] = mapProj(frameL(TR.LAP_END, F2).p);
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
  posEl.innerHTML = `<b>${place}<sup>${ord(place).replace(/\d+/, '')}</sup></b><span>of ${racers.length}</span>`;
  timeEl.textContent = fmt(sim.time);
  $('spd').innerHTML = `${Math.round(player.v * 3.6)}<small>km/h</small>`;
  $('spd').classList.toggle('drift', player.slip > 3);
  ammoEl.innerHTML = [0, 1, 2].map((i) => `<i class="${i < player.ammo ? 'on' : ''}"></i>`).join('');
  // slipstream: a pill that fills as the tow builds, and speed streaks at the screen edges
  const tow = state === 'race' && !player.finished ? player.draft || 0 : 0;
  draftEl.classList.toggle('on', tow > 0.25);
  draftBar.style.width = Math.round(tow * 100) + '%';
  rushEl.style.opacity = state === 'race' && !player.finished ? Math.max(tow * 0.55, player.boost > 0 ? 0.7 : 0).toFixed(2) : '0';
  drawMap();
  $('dist').innerHTML = (TR.LAPS > 1 ? `<b>Lap ${TR.lapOf(player.s) + 1}/${TR.LAPS}</b>` : '') + Math.max(0, Math.round(TR.FINISH_S - player.s)) + ' m to finish';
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
  startTutorial();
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
  if (r.player) endTutorial();
  if (r.player) buzz([40, 60, 40]);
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
    racers.forEach((r) => { if (!r.finished) { r.finishTime = sim.time + (TR.FINISH_S - r.s) / Math.max(20, r.v); } });
    rk = [...racers].sort((a, b) => a.finishTime - b.finishTime);
  }
  const place = rk.indexOf(player) + 1;
  const suf = place === 1 ? 'st' : place === 2 ? 'nd' : place === 3 ? 'rd' : 'th';
  $('rkN').textContent = place; $('rkS').textContent = suf;
  $('resSub').textContent = trackName(course.track) + (course.laps > 1 ? ` · ${course.laps} laps` : '');
  $('rkLbl').textContent = place === 1 ? 'You won the race' : place <= 3 ? 'Podium finish' : place <= 6 ? 'Good race' : 'Keep practising';
  $('results').dataset.place = place <= 3 ? 'top' : 'rest';
  $('stTime').textContent = fmt(player.finishTime);
  const award = onlineAwards ? onlineAwards.find((a) => a.k === player.k) : null;
  $('stHits').textContent = award ? award.hits : player.hits || 0;
  $('stStyle').textContent = '+' + (award ? award.style : stylePoints(player));
  const target = award ? award.pts : 0;
  $('stPtsLbl').textContent = !wasOnline ? 'Practice: no points' : award && !award.pts && racers.length < 2 ? 'Time trial: no points' : award && net.country.name ? 'Points for ' + net.country.name : 'Points';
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

// short buzz on phones that support it (Android; iOS ignores it)
const buzz = (p) => { try { if (navigator.vibrate) navigator.vibrate(p); } catch (err) { /* not allowed yet */ } };

// ---- throw lock: a ring on the sleigh you would hit if you threw right now
const lockSprite = (() => {
  const cv = document.createElement('canvas'); cv.width = cv.height = 128;
  const x = cv.getContext('2d');
  x.strokeStyle = '#fff'; x.lineWidth = 7; x.beginPath(); x.arc(64, 64, 46, 0, Math.PI * 2); x.stroke();
  x.strokeStyle = '#e2343f'; x.lineWidth = 4; x.beginPath(); x.arc(64, 64, 46, 0, Math.PI * 2); x.stroke();
  x.fillStyle = '#e2343f'; for (const [dx, dy] of [[0, -1], [1, 0], [0, 1], [-1, 0]]) x.fillRect(64 + dx * 46 - (dy ? 3 : 10), 64 + dy * 46 - (dx ? 3 : 10), dy ? 6 : 20, dx ? 6 : 20);
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(cv), depthTest: false, transparent: true, fog: false }));
  sp.renderOrder = 20; sp.visible = false; scene.add(sp);
  return sp;
})();
let lockOn = null;
function updateLock(dt) {
  lockOn = null;
  if (state === 'race' && !player.finished && player.ammo > 0 && player.stun <= 0) {
    let best = 1e9;
    for (const o of racers) {
      if (o === player || o.finished) continue;
      const ds = o.s - player.s;
      if (ds > 6 && ds < 34 && ds < best && Math.abs(o.u - (player.u + Math.sin(player.psi) * ds)) < 1.6) { best = ds; lockOn = o; }
    }
  }
  lockSprite.visible = !!lockOn;
  $('throw').classList.toggle('lock', !!lockOn);
  if (lockOn) {
    lockSprite.position.copy(lockOn.mesh.position); lockSprite.position.y += 1.1;
    const sc = 3.4 + Math.sin(performance.now() * 0.012) * 0.25;
    lockSprite.scale.set(sc, sc, 1);
  }
}

// ---- first-race hints: one short prompt at a time, each shown once, at the moment it is useful
const hintEl = $('hint'), isTouch = () => document.body.classList.contains('touch');
let tutOn = false, hintT = 0, hintGap = 0, hintUntil = null;
const told = {};
function hint(key, html, secs, until) {
  if (told[key] || hintT > 0 || hintGap > 0) return false;
  told[key] = true; hintEl.innerHTML = html; hintEl.classList.add('on'); hintT = secs; hintUntil = until || null;
  return true;
}
function startTutorial() {
  let seen = 0; try { seen = Number(localStorage.getItem('sr-tut') || 0); } catch (e) { /* private mode */ }
  tutOn = seen < 1; hintT = 0; hintGap = 0; hintEl.classList.remove('on');
  for (const k of Object.keys(told)) delete told[k];
}
function endTutorial() { if (tutOn) { try { localStorage.setItem('sr-tut', '1'); } catch (e) { /* ignore */ } } tutOn = false; hintEl.classList.remove('on'); }
function updateTutorial(dt) {
  if (!tutOn || state !== 'race' || player.finished) { hintEl.classList.remove('on'); return; }
  if (hintT > 0) { hintT -= dt; if (hintT <= 0 || (hintUntil && hintUntil())) { hintT = 0; hintGap = 1.6; hintEl.classList.remove('on'); } return; }
  if (hintGap > 0) { hintGap -= dt; return; }
  const touch = isTouch(), t = sim.time, p = player;
  if (t > 0.8 && hint('steer', touch ? 'Steer with the <kbd>‹</kbd> <kbd>›</kbd> buttons' : 'Steer with <kbd>←</kbd> <kbd>→</kbd>', 6, () => Math.abs(p.inSteer) > 0.5 && sim.time > 2.5)) return;
  if (!told.steer) return;
  if (lockOn && hint('throw', touch ? 'Lined up! Tap <kbd>Throw</kbd>' : 'Lined up! Press <kbd>Space</kbd> to throw', 5, () => !lockOn)) return;
  const ps = TR.loc(p.s), nextK = TR.KICKERS.find((k) => k > ps);
  if (nextK !== undefined && nextK - ps < 75 && hint('jump', 'Jump ahead: land it straight for a boost', 4)) return;
  if (t > 7 && p.draft < 0.3 && racers.some((o) => o !== p && o.s - p.s > 6 && o.s - p.s < 26 && Math.abs(o.u - p.u) < 5) && hint('draft', 'Tuck in right behind a sleigh: its slipstream pulls you along', 7, () => p.draft > 0.6)) return;
  if (told.draft && p.draft > 0.6 && hint('drafting', 'That’s it. Pull out and pass when you’re close', 3)) return;
  if (p.ammo === 0 && hint('ammo', 'Out of snowballs: drive through a blue ring', 4, () => p.ammo > 0)) return;
}

function handleEvent(e) {
  switch (e.t) {
    case 'throw': {
      window.__throws = (window.__throws || 0) + 1;
      if (e.r.mesh.userData.rider) triggerThrow(e.r.mesh.userData.rider);
      if (e.r.player) { buzz(12); sfx.throw(1); if (online) net.send({ t: 'throw', b: wireBall(e.ball) }); }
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
      if (hit.player) { toast('Hit!', '#ffffff'); shake = 0.45; buzz(70); }
      if (by.player) toast('Nice shot', '#ffffff');
      break;
    }
    case 'ballGone': {
      const m = ballMeshes.get(e.ball.id);
      if (m) { if (!e.hit) burst(m.position, 8, 2); scene.remove(m); ballMeshes.delete(e.ball.id); }
      break;
    }
    case 'wall':
      burst(at(e.r.s, e.r.u, wy(e.r) + 0.6), 14, 3);
      if (e.r.player) shake = Math.max(shake, 0.3);
      break;
    case 'land':
      if (e.impact < -9) {
        burst(at(e.r.s, e.r.u, wy(e.r) + 0.2), 26, 4);
        if (e.r.player) { shake = Math.max(shake, clamp(-e.impact * 0.04, 0.15, 0.6)); if (e.loss > 0.08) toast('Hard landing', '#ffffff'); }
      }
      if (e.r.player && e.boost > 0) { toast(`Air ${e.airT.toFixed(1)}s · boost!`, '#ffffff'); sfx.boost(); buzz(20); }
      else if (e.r.player && e.airT > 0.7) toast(`Air ${e.airT.toFixed(1)}s`, '#ffffff');
      break;
    case 'snowman':
      e.o.mesh.visible = false;
      burst(at(e.o.s, e.o.u, groundH(e.o.s, e.o.u) + 1), 50, 7);
      if (e.r.player) { buzz(45); sfx.smash(0.8); toast('Snowman', '#ffffff'); shake = Math.max(shake, 0.4); feed(`${who(e.r)} smashed a snowman`); }
      break;
    case 'rock':
      burst(at(e.o.s, e.o.u, groundH(e.o.s, e.o.u) + 1), 30, 5);
      if (e.r.player) { buzz(90); sfx.crash(0.8); toast('Oof!', '#ffffff'); shake = Math.max(shake, 0.55); feed(`${who(e.r)} hit a rock`); }
      break;
    case 'pickup':
      e.p.mesh.visible = false;
      burst(at(e.p.s, e.p.u, groundH(e.p.s, e.p.u) + 1), 16, 4);
      if (e.r.player) { buzz(15); if (e.p.kind === 'ammo') { toast('+3 snowballs', '#ffffff'); sfx.pickup(); } else { toast('Boost', '#ffffff'); sfx.boost(); } }
      break;
    case 'bump':
      if ((e.a.player || e.b.player) && -e.rel > 2) { shake = Math.max(shake, clamp(-e.rel * 0.05, 0.1, 0.4)); if (-e.rel > 6) toast('Bump!', '#fff'); }
      break;
    case 'finish': finishRacer(e.r); break;
    case 'stopped': burst(at(e.r.s, e.r.u, wy(e.r) + 0.4), 40, 4); break;
  }
}

const flashEl = document.getElementById('flash');
function newLap(n) {
  camInit = false;
  flashEl.classList.remove('go'); void flashEl.offsetWidth; flashEl.classList.add('go');
  toast(n >= TR.LAPS ? 'Final lap' : `Lap ${n} of ${TR.LAPS}`, '#fff');
  sfx.beep(true); buzz(20);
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
  updateLock(dt); updateTutorial(dt);
  // crossing the lap line puts you back at the top of the mountain
  const lapNow = TR.lapOf(player.s) + 1;
  if (lapNow !== lastLap) { if (lapNow > lastLap && state === 'race' && !player.finished) newLap(lapNow); lastLap = lapNow; }

  for (const r of racers) {
    // ---- place mesh from physics state
    frame(r.s, F);
    r.mesh.position.copy(F.p).addScaledVector(F.r, r.u);
    r.mesh.position.y = r.wy = wy(r);
    tmpM.makeBasis(F.r, UP, F.t.clone().setY(0).normalize().negate());
    r.mesh.quaternion.setFromRotationMatrix(tmpM);
    const rig = r.mesh.userData.rig;
    const hS = (TR.groundH(r.s + 1.2, r.u) - TR.groundH(r.s - 1.2, r.u)) / 2.4;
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
    m.position.copy(F.p).addScaledVector(F.r, b.u); m.position.y = wy(b);
  }
  const t = performance.now() * 0.001;
  for (const p of sim.pickups) {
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
  // high enough to see your own reindeer over the rider's hat
  const dist = portrait ? 9.8 : 7.6, hgt = portrait ? 4.9 : 4.1;
  frame(r.s, F);
  const sp = Math.max(4, r.v);
  // direction of travel in world space (so drifts/spins don't whip the camera)
  const dir = F.t.clone().multiplyScalar(r.vs / sp).addScaledVector(F.r, r.vu / sp).setY(0).normalize();
  if (r.v < 4) dir.copy(F.t).setY(0).normalize();
  const want = r.mesh.position.clone().addScaledVector(dir, -dist);
  want.y = Math.max(r.wy, TR.groundH(r.s - dist, r.u) + TR.yOff(r.s)) + hgt;
  const look = r.mesh.position.clone().addScaledVector(dir, 11); look.y = r.wy + 1.3 - (r.air ? 0 : 0.3);
  if (!camInit) { camPos.copy(want); camLook.copy(look); camInit = true; }
  camPos.x = lerp(camPos.x, want.x, 1 - Math.exp(-dt * 20));
  camPos.z = lerp(camPos.z, want.z, 1 - Math.exp(-dt * 20));
  camPos.y = lerp(camPos.y, want.y, 1 - Math.exp(-dt * (r.air ? 5 : 14)));
  camLook.lerp(look, 1 - Math.exp(-dt * 14));
  camera.position.copy(camPos);
  if (shake > 0) { camera.position.add(new V(rand(-1, 1), rand(-1, 1), rand(-1, 1)).multiplyScalar(shake * 0.18)); shake = Math.max(0, shake - dt * 1.2); }
  camera.lookAt(camLook);
  const fovT = 62 + clamp(r.v / 60, 0, 1) * 16 + (r.boost > 0 ? 8 : 0) + (r.draft || 0) * 4;
  camera.fov = lerp(camera.fov, fovT, 1 - Math.exp(-dt * 4));
  camera.updateProjectionMatrix();
}


// ---------------------------------------------------------------- online: menu, lobby, network race
const net = new Net();
let startAt = 0, serverResults = null, lobbyEnds = 0, sendT = 0, lastMode = 'quick';
const snaps = allRacers.map(() => []);     // per racer: [{ts, w}] from the server, oldest first
const nameEl = $('name'), netEl = $('net');
try { nameEl.value = localStorage.getItem('sr-name') || ''; } catch (e) { /* private mode */ }
const myName = () => cleanName(nameEl.value);
nameEl.addEventListener('change', () => { try { localStorage.setItem('sr-name', nameEl.value.trim()); } catch (e) { /* ignore */ } net.setName(myName()); });

const STATUS = { connecting: 'Connecting…', waking: 'Waking up the mountain…', online: 'Online', offline: 'Offline: practice still works' };
let live = null;             // what the server says is happening right now
function paintNet() {
  netEl.className = 'net ' + (net.status === 'online' ? 'on' : net.status === 'offline' ? 'off' : 'wait');
  let txt = net.status === 'online' && net.country.name ? `Online from ${net.country.name}` : STATUS[net.status];
  netEl.textContent = txt;
  paintLive();
}
const ORD = (n) => n + (n === 1 ? 'st' : n === 2 ? 'nd' : n === 3 ? 'rd' : 'th');
function ago(ms) { const s = Math.max(0, ms / 1000); return s < 50 ? 'just now' : s < 3300 ? Math.round(s / 60) + ' min ago' : Math.round(s / 3600) + ' h ago'; }
/** the menu's live card: straight from the game server, refreshed every few seconds */
function paintLive() {
  const now = $('liveNow'), list = $('liveList');
  if (net.status !== 'online' || !live) { now.textContent = net.status === 'offline' ? 'Server unreachable' : 'Connecting to the mountain…'; now.className = 'idle'; list.innerHTML = ''; return; }
  const busy = live.racing > 0;
  now.className = busy ? '' : 'idle';
  now.textContent = busy ? `${live.racing} racing now in ${live.races} ${live.races === 1 ? 'race' : 'races'}` : live.online > 1 ? `${live.online} riders online` : 'Quiet right now: start a race';
  list.innerHTML = (live.recent || []).slice(0, 3).map((a) => `<li><span class="flag">${esc(a.flag || '··')}</span><span class="cn">${esc(a.name)} finished ${ORD(a.place)}, +${a.pts}</span><span class="pt">${ago((net.rtt < 900 ? net.serverNow() : Date.now()) - a.at)}</span></li>`).join('');
}
// A dropped connection (network blip, server restart) should not end anything.
// Mid-race the other sleighs carry on locally while we reconnect and rejoin the same race;
// in a lobby we ask for our place back. Only after LINK_PATIENCE seconds do we give up.
const LINK_PATIENCE = 14;
let raceId = '', linkLost = false, lostT = 0, lobbyInfo = null;
function goOffline() {
  linkLost = false;
  if (!online) return;
  for (const r of racers) if (!r.player) { r.control = 'ai'; r.human = false; }
  online = false;
  toast('Connection lost: racing bots', '#fff');
}
net.onStatus = (s) => {
  paintNet();
  const racing = online && (state === 'race' || state === 'countdown');
  if (s !== 'online') {
    if (racing && !linkLost) {
      linkLost = true; lostT = 0;
      for (const r of racers) if (!r.player) r.control = 'ai';     // keep everyone moving meanwhile
      toast('Reconnecting…', '#fff');
    } else if (state === 'lobby' && !linkLost) { linkLost = true; lostT = 0; $('lbWhen').textContent = 'Reconnecting…'; lobbyEnds = 0; }
    return;
  }
  if (!linkLost) return;
  if (racing) {
    net.send({ t: 'resume', race: raceId, k: player.k, startAt, course, roster: racers.map((r) => ({ k: r.k, name: r.name, flag: r.flag, human: r.human, ...(r.g === undefined ? {} : { g: r.g }) })), states: racers.map(wireRacer), fin: racers.filter((r) => r.finished).map((r) => [r.k, r.finishTime]), hits: player.hits });
  } else if (state === 'lobby') {
    linkLost = false;
    if (lobbyInfo && lobbyInfo.mode === 'private') net.send({ t: 'create', code: lobbyInfo.code }); else net.send({ t: 'quick' });
  } else linkLost = false;
};
paintNet();

// ---- track and laps pickers (practice on the menu, the host's choice in a friends lobby)
const trackName = (id) => (TR.TRACK_LIST.find((t) => t.id === id) || TR.TRACK_LIST[0]).name;
const km = (m) => (m / 1000).toFixed(1) + ' km';
for (const id of ['soloTrack', 'lbTrack']) $(id).innerHTML = TR.TRACK_LIST.map((t) => `<option value="${t.id}">${t.name} · ${km(t.length)}</option>`).join('');
for (const id of ['soloLaps', 'lbLaps']) $(id).innerHTML = [1, 2, 3].map((n) => `<option value="${n}">${n} ${n === 1 ? 'lap' : 'laps'}</option>`).join('');
try { const o = JSON.parse(localStorage.getItem('sr-solo') || '{}'); if (TR.isTrack(o.track)) $('soloTrack').value = o.track; if ([1, 2, 3].includes(o.laps)) $('soloLaps').value = o.laps; } catch (e) { /* ignore */ }
const soloCourse = () => ({ track: $('soloTrack').value, laps: Number($('soloLaps').value) || 1, seed: 1 + Math.floor(Math.random() * 1e9) });
/** put a course on screen without starting a race (menu and lobby backdrops) */
function showCourse(c) {
  if (c.track === course.track && c.laps === course.laps) return;
  setCourse({ ...c, seed: c.seed || course.seed });
  resetRace();
}
const paintTitle = () => { $('ribbon').textContent = trackName($('soloTrack').value); };
for (const id of ['soloTrack', 'soloLaps']) $(id).addEventListener('change', () => {
  try { localStorage.setItem('sr-solo', JSON.stringify({ track: $('soloTrack').value, laps: Number($('soloLaps').value) })); } catch (e) { /* ignore */ }
  paintTitle();
  if (state === 'menu') showCourse(soloCourse());
});
paintTitle();
showCourse(soloCourse());      // the menu backdrop is the track you last practised on

function showMenu() {
  online = false; linkLost = false;
  $('lobby').classList.add('hide'); results.classList.add('hide'); hud.classList.add('hide');
  document.body.classList.remove('inrace', 'done');
  setRoster(SOLO, 0); showCourse(soloCourse()); resetRace();
  state = 'menu'; menu.classList.remove('hide');
}
function solo() { initAudio(); online = false; setCourse(soloCourse()); setRoster(SOLO, 0); startCountdown(); }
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
  $('lbCodeRow').classList.add('hide'); $('lbGo').classList.add('hide'); $('lbOpts').classList.add('hide'); $('lbNote').textContent = '';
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
$('lbTrack').addEventListener('change', () => net.send({ t: 'set', track: $('lbTrack').value }));
$('lbLaps').addEventListener('change', () => net.send({ t: 'set', laps: Number($('lbLaps').value) }));
$('lbBots').addEventListener('change', () => net.send({ t: 'set', bots: $('lbBots').checked }));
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
  lobbyInfo = { mode: m.mode, code: m.code };
  $('lbTitle').textContent = m.mode === 'quick' ? 'Quick race' : 'Race a friend';
  $('lbCodeRow').classList.toggle('hide', m.mode !== 'private');
  $('lbCode').textContent = m.code;
  $('lbGo').classList.toggle('hide', !(m.mode === 'private' && m.host));
  // the course: the host of a friends race chooses, everyone else just sees it
  const mine = m.mode === 'private' && m.host;
  $('lbOpts').classList.remove('hide');
  $('lbTrack').value = m.track; $('lbLaps').value = m.laps; $('lbBots').checked = m.bots;
  $('lbTrack').disabled = $('lbLaps').disabled = $('lbBots').disabled = !mine;
  $('lbBotsRow').classList.toggle('hide', m.mode !== 'private');
  showCourse({ track: m.track, laps: m.laps });
  const alone = m.players.length < 2;
  $('lbNote').textContent = m.mode !== 'private' ? 'Empty spots are filled with bots.'
    : m.bots ? (m.host ? 'Share the code. Start when your friends are in; bots fill the rest.' : 'Waiting for the host to start. Bots fill empty spots.')
    : alone ? 'Friends only, no bots. Share the code; riding alone is a time trial with no points.'
    : m.host ? 'Friends only, no bots. Start when everyone is in.' : 'Friends only, no bots. Waiting for the host to start.';
  lobbyEnds = m.startsIn === null ? 0 : performance.now() + m.startsIn * 1000;
  const me = myName();
  const rows = m.players.map((p, i) => `<li class="${p.name === me && i === m.players.findIndex((q) => q.name === me) ? 'me' : ''}"><span class="flag">${esc(p.flag || '··')}</span><span class="nm">${esc(p.name)}</span></li>`);
  if (m.bots) for (let i = m.players.length; i < 8; i++) rows.push('<li class="empty"><span class="nm">Bot</span></li>');
  else if (m.players.length < 8) rows.push('<li class="empty"><span class="nm">Waiting for friends…</span></li>');
  $('lbList').innerHTML = rows.join('');
}

net.onMsg = (m) => {
  switch (m.t) {
    case 'welcome':
      live = m.stats; paintNet(); loadBoard();
      if (linkCode && state === 'menu' && !window.__autoJoined) { window.__autoJoined = true; $('joinForm').requestSubmit(); }
      break;
    case 'lobby': if (state === 'lobby') renderLobby(m); break;
    case 'stats': live = m.stats; if (state === 'menu' || state === 'lobby') paintLive(); break;
    case 'resumed':
      linkLost = false;
      snaps.forEach((b) => { b.length = 0; });
      for (const r of racers) if (!r.player) r.control = 'remote';
      toast('Back online', '#fff');
      break;
    case 'back': if (online) feed(`<b>${esc(racers[m.k].name)}</b> is back`); break;
    case 'error':
      if (linkLost && online) { goOffline(); break; }     // our race is gone: finish it against bots
      if (state === 'lobby') { showMenu(); }
      netEl.textContent = m.msg; netEl.className = 'net off';
      setTimeout(paintNet, 4000);
      break;
    case 'start': {
      online = true; serverResults = null; startAt = m.at; raceId = m.race; linkLost = false;
      $('lobby').classList.add('hide');
      setCourse(m.course);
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
      burst(b ? at(b.s, b.u, wy(b)) : target.mesh.position.clone().setY(wy(target) + 1.5), 30, 5);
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
  if (linkLost) {
    lostT += dt;
    if (lostT > LINK_PATIENCE) { if (state === 'lobby') { linkLost = false; showMenu(); } else goOffline(); }
  }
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
    r.y = r.air || keepY ? w[5] : TR.groundH(r.s, r.u);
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
  else if (state === 'menu' && net.age() > 20 * 60) net.refresh();     // connections are cut at 30 minutes: renew while idle

  step(dt);
  updateAudio(dt, { speed: player.v, slip: player.slip, air: player.air, racing: state === 'race' && !player.finished, menu: state === 'menu' || state === 'results' });
  updateCamera(dt);
  // racers right in front of the lens (e.g. the reindeer of someone just behind you) hide themselves
  if (state !== 'menu') for (const r of racers) {
    if (r.player) { r.mesh.visible = true; continue; }
    const p = r.mesh.position, d1 = camera.position.distanceTo(p);
    frame(r.s + 3.5, F2);
    const d2 = Math.hypot(camera.position.x - (F2.p.x + F2.r.x * r.u), camera.position.z - (F2.p.z + F2.r.z * r.u));
    // anything between the camera and your own sleigh would fill the screen: hide it
    const lim = camera.aspect < 1 ? 8.6 : 6.6;
    r.mesh.visible = d1 > lim && d2 > lim;
  }
  // debug free camera in course coordinates: __cam = {s,u,h, ls,lu,lh, fov}
  if (window.__cam) { const c = window.__cam; camera.position.copy(at(c.s, c.u, groundH(c.s, c.u) + c.h)); camera.lookAt(at(c.ls, c.lu, groundH(c.ls, c.lu) + c.lh)); camera.fov = c.fov || 50; camera.updateProjectionMatrix(); }
  updateParticles(dt);
  updateFireworks(dt);
  updateSnow(dt, camera.position);
  sky.position.copy(camera.position);

  // sun follows player
  const focus = state === 'menu' ? frame(START_S, F).p : player.mesh.position;
  sun.position.copy(focus).add(SUN_OFF);
  sun.target.position.copy(focus);

  // cull far tree chunks
  const fs = window.__cam ? window.__cam.s : state === 'menu' ? START_S : player.s;
  const fl = TR.loc(fs), lapV = TR.lapOf(fs);
  for (const c of treeChunks) {
    const d = c.s - fl;
    const near = d > Q.nearBack && d < Q.nearFwd;
    for (const m of c.near) m.visible = near;
    for (const m of c.far) m.visible = !near && d > -180 && d < 1150;
    for (const m of c.mid) { m.visible = d > -170 && d < 620; m.castShadow = d > -90 && d < 140; }
  }
  // props far up or down the course are not drawn
  for (const o of sim.obstacles) { const d = o.s - fs; o.mesh.visible = o.alive && o.lap === lapV && d > -80 && d < 520; }
  for (const p of sim.pickups) { const d = p.s - fs; p.mesh.visible = p.cd <= 0 && p.lap === lapV && d > -80 && d < 520; }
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
window.__game = { simCore: sim, get pickups() { return sim.pickups; }, TR, setCourse, get course() { return course; }, info: renderer.info, applyQuality, net, get link() { return { online, linkLost, raceId, live }; }, racers, get obs() { return sim.obstacles; }, Q, fw, fwQueue, cam: camera, camLook, frameAt: (s) => frame(s, mkF()), get KICKERS() { return TR.KICKERS; }, get FINISH_S() { return TR.FINISH_S; }, HALF_W, groundH, get state() { return state; }, startCountdown, sim(sec, steer) {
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
