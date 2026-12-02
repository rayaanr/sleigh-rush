import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { makeSleighHQ } from '../models/sleigh.js';
import { objSnowNormal } from '../models/models.js';
import { LOOKS, animateRiderHQ, triggerThrow } from '../models/rider.js';
import { animateReindeer } from '../models/reindeer.js';

const canvas = document.getElementById('c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.0;
const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0xdbe7f4, 18, 60);
scene.background = new THREE.Color(0xdbe7f4);

// sky dome + reflections
const skyG = new THREE.SphereGeometry(200, 32, 16), col = [];
const top = new THREE.Color(0x5a8fd6), hor = new THREE.Color(0xe6eef8);
for (let i = 0; i < skyG.attributes.position.count; i++) { const t = Math.max(0, skyG.attributes.position.getY(i) / 200); const c = hor.clone().lerp(top, Math.pow(t, 0.6)); col.push(c.r, c.g, c.b); }
skyG.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
const sky = new THREE.Mesh(skyG, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false }));
scene.add(sky);
{
  const pm = new THREE.PMREMGenerator(renderer), env = new THREE.Scene();
  env.add(new THREE.Mesh(skyG, sky.material));
  const disc = new THREE.Mesh(new THREE.SphereGeometry(8, 16, 12), new THREE.MeshBasicMaterial({ color: new THREE.Color(0xfff1d6).multiplyScalar(14) }));
  disc.position.set(-60, 80, 40).normalize().multiplyScalar(150); env.add(disc);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), new THREE.MeshBasicMaterial({ color: 0xf2f6fb })); ground.rotation.x = -Math.PI / 2; ground.position.y = -1; env.add(ground);
  scene.environment = pm.fromScene(env, 0.02, 0.1, 500).texture;
  scene.environmentIntensity = 0.8;
}
scene.add(new THREE.HemisphereLight(0xe6f0ff, 0xf4f7fb, 0.6));
const sun = new THREE.DirectionalLight(0xfff0d8, 2.6);
sun.position.set(-6, 9, 5); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -6, right: 6, top: 6, bottom: -6, near: 1, far: 30 });
sun.shadow.bias = -0.0003; sun.shadow.normalBias = 0.02;
scene.add(sun);

// snowy ground with sled tracks
{
  const n = objSnowNormal().clone(); n.repeat.set(10, 10); n.wrapS = n.wrapT = THREE.RepeatWrapping; n.needsUpdate = true;
  const g = new THREE.Mesh(new THREE.CircleGeometry(60, 64), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8, normalMap: n, normalScale: new THREE.Vector2(0.5, 0.5) }));
  g.rotation.x = -Math.PI / 2; g.receiveShadow = true; scene.add(g);
  const trackM = new THREE.MeshStandardMaterial({ color: 0xdce6f2, roughness: 0.6 });
  for (const sx of [-0.6, 0.6]) { const t = new THREE.Mesh(new THREE.PlaneGeometry(0.1, 40), trackM); t.rotation.x = -Math.PI / 2; t.position.set(sx, 0.002, 21); t.receiveShadow = true; scene.add(t); }
}

const camera = new THREE.PerspectiveCamera(38, 1, 0.05, 400);
camera.position.set(-6.5, 2.8, -6);
const controls = new OrbitControls(camera, canvas);
controls.target.set(0, 0.9, -1.2);
const tgt = { face: [0, 1.85, 0.15], face2: [0, 1.82, 0.15], deer: [0, 1.2, -3.6] }; controls.enableDamping = true; controls.autoRotate = true; controls.autoRotateSpeed = 0.8;
controls.maxPolarAngle = Math.PI * 0.49; controls.minDistance = 2.2; controls.maxDistance = 16;

const COLORS = [['Santa red', 0xc81e2d], ['Racing orange', 0xff6a2b], ['Royal blue', 0x1f4fb8], ['Forest green', 0x1d6b45], ['Midnight', 0x1b2233], ['Ivory', 0xefe6d2]];
const RIDERS = [['Rayaan', 'you', 0x2a6fdb, 0xf2c14e], ['Nimal', 'nimal', 0xe2343f, 0xf2c14e], ['Priya', 'priya', 0x22b573, 0xffffff], ['Jake', 'jake', 0x2b3a55, 0xff6a2b], ['Lena', 'lena', 0xb44fe0, 0xffffff], ['Kenji', 'kenji', 0x19b8c4, 0xe2343f], ['Ana', 'ana', 0xf26fb1, 0x2b7bff], ['Omar', 'omar', 0x1f8a5b, 0xf2c14e]];
let sleigh, colorIdx = 0, withRider = true, riderIdx = 0, steer = 0;
function build() {
  if (sleigh) scene.remove(sleigh);
  const R = RIDERS[riderIdx];
  sleigh = makeSleighHQ(COLORS[colorIdx][1], R[2], riderIdx + 1, { rider: withRider, look: LOOKS[R[1]], scarf: R[3] });
  scene.add(sleigh);
}
build();

const sw = document.getElementById('swatches');
sw.innerHTML = COLORS.map(([n, c], i) => `<button type="button" class="sw${i === 0 ? ' on' : ''}" data-i="${i}" aria-label="${n}" title="${n}" style="background:#${c.toString(16).padStart(6, '0')}"></button>`).join('');
sw.addEventListener('click', (e) => { const b = e.target.closest('.sw'); if (!b) return; colorIdx = +b.dataset.i; sw.querySelectorAll('.sw').forEach((x) => x.classList.toggle('on', x === b)); document.getElementById('cname').textContent = COLORS[colorIdx][0]; build(); });
document.getElementById('rider').addEventListener('change', (e) => { withRider = e.target.checked; build(); });
const rs = document.getElementById('riders');
rs.innerHTML = RIDERS.map(([n], i) => `<option value="${i}">${n}</option>`).join('');
rs.addEventListener('change', () => { riderIdx = +rs.value; build(); });
document.getElementById('throw').addEventListener('click', () => { if (sleigh?.userData.rider) triggerThrow(sleigh.userData.rider); });
document.getElementById('steer').addEventListener('input', (e) => { steer = +e.target.value; });
const views = { face2: [-0.15, 1.92, -1.0], deer: [-3.2, 2.0, -5.4], side: [-7.5, 1.8, -1.4], front: [-2.2, 1.6, -5], back: [1.8, 1.9, 5.2], top: [-3, 5, -2.4], close: [-2.2, 1.5, -1.9], face: [-0.25, 2.05, -1.25] };
document.getElementById('views').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; const v = views[b.dataset.v]; camera.position.set(...v); controls.target.set(...(tgt[b.dataset.v] || [0, 0.9, -1.2])); controls.autoRotate = false; document.getElementById('spin').checked = false; });
document.getElementById('spin').addEventListener('change', (e) => { controls.autoRotate = e.target.checked; });

function resize() { const w = canvas.clientWidth, h = canvas.clientHeight; renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); }
new ResizeObserver(resize).observe(canvas); resize();
const clock = new THREE.Clock();
renderer.setAnimationLoop(() => {
  const t = clock.getElapsedTime();
  controls.update();
  if (sleigh?.userData.rider) animateRiderHQ(sleigh.userData.rider, t, 1 / 60, { steer, speed: 25 });
  if (sleigh?.userData.reindeer) animateReindeer(sleigh.userData.reindeer, 1 / 60, 22, false);
  renderer.render(scene, camera);
});
window.__ws = { setView: (v) => { camera.position.set(...views[v]); controls.target.set(...(tgt[v] || [0, 0.9, -1.2])); controls.autoRotate = false; controls.update(); }, color: (i) => { colorIdx = i; build(); }, rider: (i) => { riderIdx = i; build(); }, throw: () => triggerThrow(sleigh.userData.rider), steer: (v) => { steer = v; } };
