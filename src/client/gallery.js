// Model gallery: every prop and scenery piece on its own, under the game's lighting.
// Open /gallery.html, or /gallery.html?m=cabin
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import * as MD from '../models/models.js';
import * as SC from '../models/scenery.js';
import { makeSleighHQ } from '../models/sleigh.js';
import { makeSpruceHQ, spruceMaterials } from '../models/trees.js';
import { makeReindeer } from '../models/reindeer.js';
import { LOOKS } from '../models/rider.js';

const canvas = document.getElementById('c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.05;
const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0xdbe7f4, 60, 400);
const sky = SC.makeSky(600);
scene.add(sky);
scene.environment = SC.makeEnvironment(renderer, sky);
scene.environmentIntensity = 0.6;
scene.add(new THREE.HemisphereLight(0xe6f0ff, 0xf4f7fb, 0.75));
const sun = new THREE.DirectionalLight(0xfff0d8, 2.4);
sun.position.set(-55, 80, 30).multiplyScalar(0.5); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -16, right: 16, top: 16, bottom: -16, near: 1, far: 120 });
sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.03;
scene.add(sun);
{
  const n = MD.objSnowNormal().clone(); n.repeat.set(40, 40); n.wrapS = n.wrapT = THREE.RepeatWrapping; n.needsUpdate = true;
  const g = new THREE.Mesh(new THREE.CircleGeometry(300, 64), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8, normalMap: n, normalScale: new THREE.Vector2(0.5, 0.5) }));
  g.rotation.x = -Math.PI / 2; g.receiveShadow = true; scene.add(g);
}
const camera = new THREE.PerspectiveCamera(36, 1, 0.05, 2000);
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;

const treeMats = spruceMaterials();
const MODELS = {
  snowman: () => { const g = new THREE.Group(); [1, 2].forEach((k, i) => { const m = SC.makeSnowman(k); m.position.x = i * 2.6 - 1.3; g.add(m); }); return g; },
  pile: () => SC.makePile(),
  gift: () => { const g = new THREE.Group(); [0, 1, 2, 3].forEach((k) => { const m = SC.makeGift(k); m.position.set(k * 1.5 - 2.25, 0.5, 0); g.add(m); }); return g; },
  cabin: () => SC.makeCabin(),
  rock: () => { const g = new THREE.Group(); [0, 1, 2].forEach((k, i) => { const m = SC.makeRock(MD.makeRockGeoHQ(k * 7.3 + 1), { sx: 1.3, sy: 1.2, sz: 1.4, geo: k, yaw: k }); m.position.x = (i - 1) * 3.6; g.add(m); }); return g; },
  spruce: () => { const g = new THREE.Group(); const t = makeSpruceHQ(1, 9, 2.6); for (const p of ['trunk', 'foliage', 'core']) { const m = new THREE.Mesh(t[p], treeMats[p]); m.castShadow = true; g.add(m); } return g; },
  spruceFar: () => { const g = new THREE.Group(); SC.farTreeVariants(renderer).forEach((v, i) => { const m = new THREE.Mesh(v.geo, v.mat); m.position.x = (i - 1) * 6; g.add(m); }); return g; },
  reindeer: () => makeReindeer(),
  sleigh: () => makeSleighHQ(0xc81e2d, 0x2a6fdb, 1, { look: LOOKS.you }),
  arch: () => SC.makeArch('SLEIGH RUSH', false, 10.5),
  finish: () => SC.makeArch('FINISH', true, 10.5),
  fence: () => SC.fenceDemo(),
  gate: () => SC.gateDemo(),
  kicker: () => SC.kickerDemo(10.5),
};
let cur;
function show(name, az = 0.7, el = 0.28, zoom = 1) {
  if (cur) scene.remove(cur);
  cur = MODELS[name]();
  cur.traverse((o) => { if (o.isMesh) { o.castShadow = true; } });
  scene.add(cur);
  const box = new THREE.Box3().setFromObject(cur), c = box.getCenter(new THREE.Vector3()), sz = box.getSize(new THREE.Vector3());
  const r = Math.max(sz.x, sz.y, sz.z) * 0.5 + 0.3;
  const d = (r / Math.tan((camera.fov * Math.PI) / 360)) * 1.15 / zoom;
  controls.target.copy(c);
  camera.position.set(c.x + Math.sin(az) * Math.cos(el) * d, Math.max(0.25, c.y + Math.sin(el) * d), c.z - Math.cos(az) * Math.cos(el) * d);
  document.querySelectorAll('#bar button').forEach((b) => b.classList.toggle('on', b.textContent === name));
  const tris = { n: 0, meshes: 0 };
  cur.traverse((o) => { if (o.isMesh) { tris.meshes++; const g = o.geometry; tris.n += (g.index ? g.index.count : g.attributes.position.count) / 3 * (o.isInstancedMesh ? o.count : 1); } });
  return tris;
}
const bar = document.getElementById('bar');
for (const n of Object.keys(MODELS)) { const b = document.createElement('button'); b.textContent = n; b.onclick = () => show(n); bar.appendChild(b); }
function resize() { renderer.setSize(innerWidth, innerHeight, false); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); }
addEventListener('resize', resize); resize();
show(new URLSearchParams(location.search).get('m') || 'cabin');
(function loop() { controls.update(); sky.position.copy(camera.position); renderer.render(scene, camera); requestAnimationFrame(loop); })();
window.__g = { show, names: Object.keys(MODELS), hideBar: () => { bar.style.display = 'none'; } };
