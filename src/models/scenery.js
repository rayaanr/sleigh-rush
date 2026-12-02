// Scenery and props: sky, mountain range, fences, race gates, arches, cabins,
// snowmen, snowball crates, gifts and distant-tree impostors.
// Everything static is merged into a few meshes that share one wood+snow material.
import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { noise3, tileFbm, heightToNormalTex, objSnowNormal, rockNormal } from './models.js';
import { makeSpruceHQ, spruceMaterials } from './trees.js';

const V = THREE.Vector3;
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const lerp = (a, b, t) => a + (b - a) * t;
const sstep = THREE.MathUtils.smoothstep;
const hash = (a, b = 0) => { const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return s - Math.floor(s); };
const Cyl = THREE.CylinderGeometry;

export const SUN_DIR = new V(-55, 80, 30).normalize();

// ------------------------------------------------------------------ geometry helpers
function setColor(g, hex) {
  const c = new THREE.Color(hex), n = g.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return g;
}
/** use the wood part of the atlas (u 0..0.68); v runs along the grain */
function wood(g, tint = 0xffffff, vScale = 1) {
  const uv = g.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 0.66 + 0.01, uv.getY(i) * vScale);
  return setColor(g, tint);
}
/** use the snow part of the atlas (u 0.8..0.98) */
function snowy(g, tint = 0xffffff) {
  const uv = g.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, 0.8 + Math.abs((((uv.getX(i) % 2) + 2) % 2) - 1) * 0.18, uv.getY(i));
  return setColor(g, tint);
}
const put = (g, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) => { if (rx || ry || rz) g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz))); g.translate(x, y, z); return g; };
const mesh = (g, m) => new THREE.Mesh(g, m);

/** lumpy ball with smooth normals and spherical uvs */
export function blob(r, detail, amp, freq, seed, sy = 1, flatBottom = null) {
  let g = new THREE.IcosahedronGeometry(1, detail);
  g.deleteAttribute('normal'); g.deleteAttribute('uv');
  g = mergeVertices(g);
  const p = g.attributes.position, v = new V(), uv = [];
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const n = 1 + noise3(v.x * freq + seed, v.y * freq, v.z * freq) * amp + noise3(v.x * freq * 2.7, v.y * freq * 2.7 + seed, v.z * freq * 2.7) * amp * 0.35;
    uv.push(Math.atan2(v.z, v.x) / (Math.PI * 2) + 0.5, v.y * 0.5 + 0.5);
    v.multiplyScalar(r * n); v.y *= sy;
    if (flatBottom !== null && v.y < flatBottom) v.y = flatBottom + (v.y - flatBottom) * 0.2;
    p.setXYZ(i, v.x, v.y, v.z);
  }
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  return g;
}
/** soft slab of settled snow: rounded edges, lumpy top */
export function pillow(w, h, d, sx, sz, lump, seed) {
  let g = new THREE.BoxGeometry(w, h, d, sx, 2, sz);
  g.deleteAttribute('normal'); g.deleteAttribute('uv');
  g = mergeVertices(g);
  const p = g.attributes.position, uv = [];
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), z = p.getZ(i); let y = p.getY(i);
    const e = Math.max(Math.abs(x) / (w / 2), Math.abs(z) / (d / 2));
    const round = sstep(e, 0.72, 1);
    if (y > -h * 0.4) y += noise3(x * 1.3 + seed, z * 1.3, seed) * lump * (y > 0 ? 1 : 0.4) - round * h * (y > 0 ? 0.45 : 0.1);
    p.setY(i, y);
    uv.push(x * 0.5, z * 0.5);
  }
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  return g;
}
/** low mound that blends an object into the ground */
export function driftGeo(r, h, seed) {
  // round mound; the rim is sunk well below ground so it also sits cleanly on a slope
  const RS = 5, AS = 18, pos = [0, 0, 0], uv = [0, 0], idx = [];
  for (let a = 0; a < AS; a++) for (let k = 1; k <= RS; k++) {
    const d = k / RS, th = (a / AS) * Math.PI * 2, x = Math.cos(th) * d, z = Math.sin(th) * d;
    pos.push(x, 0, z); uv.push(x, z);
  }
  const at = (a, k) => 1 + ((a + AS) % AS) * RS + (k - 1);
  for (let a = 0; a < AS; a++) {
    idx.push(0, at(a + 1, 1), at(a, 1));
    for (let k = 1; k < RS; k++) idx.push(at(a, k), at(a + 1, k), at(a, k + 1), at(a + 1, k), at(a + 1, k + 1), at(a, k + 1));
  }
  const g = new THREE.BufferGeometry();
  for (let i = 0; i < pos.length; i += 3) {
    const x = pos[i], z = pos[i + 2], d = Math.hypot(x, z);
    const n = 0.75 + noise3(x * 2.2 + seed, z * 2.2, seed) * 0.35;
    pos[i] = x * r; pos[i + 2] = z * r;
    pos[i + 1] = Math.pow(clamp(1 - d, 0, 1), 1.5) * n * h - sstep(d, 0.55, 1) * (0.3 + r * 0.12);
  }
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** merge all static meshes of a group into one mesh per material (keeps uv + vertex colours) */
export function bake(root) {
  root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const buckets = new Map(), victims = [];
  root.traverse((o) => {
    if (!o.isMesh || o.isInstancedMesh) return;
    for (let a = o; a && a !== root; a = a.parent) if (a.userData.keep) return;
    const g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv', 'color'].includes(k)) g.deleteAttribute(k);
    const n = g.attributes.position.count;
    if (!g.attributes.normal) g.computeVertexNormals();
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
    if (!g.attributes.color || g.attributes.color.itemSize !== 3) g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3).fill(1), 3));
    g.clearGroups();
    const m = new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld);
    g.applyMatrix4(m);
    if (m.determinant() < 0) {
      for (const k of ['position', 'normal', 'uv', 'color']) {
        const at = g.attributes[k], s = at.itemSize, arr = at.array;
        for (let i = 0; i < at.count; i += 3) for (let c = 0; c < s; c++) { const t = arr[(i + 1) * s + c]; arr[(i + 1) * s + c] = arr[(i + 2) * s + c]; arr[(i + 2) * s + c] = t; }
      }
    }
    if (!buckets.has(o.material)) buckets.set(o.material, []);
    buckets.get(o.material).push(g);
    victims.push(o);
  });
  for (const v of victims) v.parent.remove(v);
  for (const [mat, geos] of buckets) {
    const merged = mesh(geos.length > 1 ? mergeGeometries(geos, false) : geos[0], mat);
    merged.castShadow = !(mat.transparent || mat.isMeshBasicMaterial); merged.receiveShadow = true;
    root.add(merged);
  }
  return root;
}

// ------------------------------------------------------------------ textures & materials
function canvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
let _atlas;
/** weathered wood (left 70%) + snow (right strip) in one texture, so one material covers both */
function atlas() {
  if (_atlas) return _atlas;
  const S = 256, f = tileFbm(S, [4, 8, 16, 32, 64], 77), f2 = tileFbm(S, [8, 16, 32, 64, 128], 78), f3 = tileFbm(S, [4, 8, 16], 79);
  const h = new Float32Array(S * S), cv = canvas(S, S), ctx = cv.getContext('2d'), img = ctx.createImageData(S, S);
  const WX = 180;
  for (let y = 0; y < S; y++) {
    const row = y < S / 2 ? y : S - 1 - y;       // mirrored so it tiles along the grain
    for (let x = 0; x < S; x++) {
      const i = y * S + x; let r, g, b;
      if (x < WX) {
        const hv = f[row * S + ((x * 6) % S)] * 0.65 + f2[row * S + ((x * 19) % S)] * 0.35;
        const crack = hv < 0.34 ? 0.55 : 1;
        const t = sstep(hv, 0.25, 0.75), wth = f3[y * S + x];
        r = lerp(88, 190, t) * crack; g = lerp(62, 148, t) * crack; b = lerp(44, 110, t) * crack;
        r = lerp(r, 128, wth * 0.3); g = lerp(g, 122, wth * 0.3); b = lerp(b, 116, wth * 0.3);   // sun-bleached patches
        h[i] = hv * crack;
      } else {
        const n = f2[i];
        r = 244 + n * 10; g = 247 + n * 8; b = 255;
        h[i] = 0.5 + n * 0.25;
      }
      img.data[i * 4] = r; img.data[i * 4 + 1] = g; img.data[i * 4 + 2] = b; img.data[i * 4 + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const map = new THREE.CanvasTexture(cv);
  map.colorSpace = THREE.SRGBColorSpace; map.wrapS = map.wrapT = THREE.RepeatWrapping; map.anisotropy = 4;
  const normal = heightToNormalTex(h, S, 5);
  _atlas = { map, normal };
  return _atlas;
}
const mats = {};
const M = (k, make) => mats[k] || (mats[k] = make());
/** wood + snow, tinted per vertex */
export const woodMat = () => M('wood', () => { const a = atlas(); return new THREE.MeshStandardMaterial({ map: a.map, normalMap: a.normal, normalScale: new THREE.Vector2(0.9, 0.9), roughness: 0.92, vertexColors: true }); });
export const snowMat = () => M('snow', () => new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.86, normalMap: objSnowNormal(), normalScale: new THREE.Vector2(0.7, 0.7) }));
export const rockMaterial = () => M('rock', () => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, envMapIntensity: 0.6, normalMap: rockNormal(), normalScale: new THREE.Vector2(0.8, 0.8) }));
const plain = (k, o) => M(k, () => new THREE.MeshStandardMaterial(o));

let _dye;
/** blue course dye sprayed on the snow (what real race crews use to mark jumps) */
export function dyeMat() {
  if (_dye) return _dye;
  const cv = canvas(256, 32), x = cv.getContext('2d'), img = x.createImageData(256, 32), f = tileFbm(256, [16, 32, 64, 128], 31);
  for (let y = 0; y < 32; y++) for (let u = 0; u < 256; u++) {
    const i = (y * 256 + u) * 4, edge = 1 - Math.abs(y - 15.5) / 15.5, n = f[(y * 4) * 256 + u];
    img.data[i] = 30; img.data[i + 1] = 104 + n * 30; img.data[i + 2] = 214;
    img.data[i + 3] = 255 * clamp(sstep(edge, 0.05, 0.5) * (0.55 + n * 0.6), 0, 0.92);
  }
  x.putImageData(img, 0, 0);
  const map = new THREE.CanvasTexture(cv); map.colorSpace = THREE.SRGBColorSpace; map.wrapS = THREE.RepeatWrapping;
  _dye = new THREE.MeshStandardMaterial({ map, transparent: true, depthWrite: false, roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  return _dye;
}
/** flat ribbon between two rows of points (dye lines that follow the ground) */
export function stripGeo(a, b, uRepeat = 4) {
  const pos = [], uv = [], idx = [];
  for (let i = 0; i < a.length; i++) {
    pos.push(a[i].x, a[i].y, a[i].z, b[i].x, b[i].y, b[i].z);
    const u = (i / (a.length - 1)) * uRepeat; uv.push(u, 0, u, 1);
    if (i) { const k = i * 2; idx.push(k - 2, k, k - 1, k - 1, k, k + 1); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}

// ------------------------------------------------------------------ sky
/** painted sky dome: horizon-to-zenith gradient, thin high cloud, sun glow */
export function makeSky(R = 1800) {
  const W = 1024, H = 512, cv = canvas(W, H), ctx = cv.getContext('2d'), img = ctx.createImageData(W, H);
  const S = 512, f = tileFbm(S, [3, 6, 12, 24, 48, 96], 5), f2 = tileFbm(S, [2, 4, 8], 9);
  const smp = (a, x, y) => {
    x = ((x % S) + S) % S; y = ((y % S) + S) % S;
    const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0, x1 = (x0 + 1) % S, y1 = (y0 + 1) % S;
    return (a[y0 * S + x0] * (1 - fx) + a[y0 * S + x1] * fx) * (1 - fy) + (a[y1 * S + x0] * (1 - fx) + a[y1 * S + x1] * fx) * fy;
  };
  const top = [58, 118, 196], mid = [128, 176, 226], hor = [221, 232, 244];
  for (let y = 0; y < H; y++) {
    const el = (0.5 - y / (H - 1)) * Math.PI, sy = Math.sin(el), cy = Math.cos(el);
    for (let x = 0; x < W; x++) {
      const ph = (x / W) * Math.PI * 2, dx = -Math.cos(ph) * cy, dz = Math.sin(ph) * cy;
      const t = clamp(sy, 0, 1), a = Math.pow(t, 0.45), b2 = sstep(t, 0, 0.35);
      let r = lerp(lerp(hor[0], mid[0], b2), top[0], a * a), g = lerp(lerp(hor[1], mid[1], b2), top[1], a * a), b = lerp(lerp(hor[2], mid[2], b2), top[2], a * a);
      if (sy > 0.015) {
        const k = 1 / (sy + 0.14), px = dx * k * 62, pz = dz * k * 62;
        const d = smp(f, px, pz) * 0.72 + smp(f2, px * 0.35 + 90, pz * 0.35) * 0.28;
        const lit = smp(f, px + SUN_DIR.x * 9, pz + SUN_DIR.z * 9);
        const c = sstep(d, 0.5, 0.7) * sstep(sy, 0.02, 0.16) * 0.9;
        const shade = clamp(0.86 + (d - lit) * 1.6, 0.7, 1);
        r = lerp(r, 255 * shade, c); g = lerp(g, 255 * shade, c); b = lerp(b, 255 * Math.min(1, shade + 0.03), c);
      }
      const sd = Math.max(0, dx * SUN_DIR.x + sy * SUN_DIR.y + dz * SUN_DIR.z);
      const glow = Math.pow(sd, 900) * 1.2 + Math.pow(sd, 40) * 0.28 + Math.pow(sd, 6) * 0.1;
      r = Math.min(255, r + glow * 255); g = Math.min(255, g + glow * 244); b = Math.min(255, b + glow * 215);
      const i = (y * W + x) * 4;
      img.data[i] = r; img.data[i + 1] = g; img.data[i + 2] = b; img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const map = new THREE.CanvasTexture(cv); map.colorSpace = THREE.SRGBColorSpace; map.wrapS = THREE.RepeatWrapping;
  const sky = mesh(new THREE.SphereGeometry(R, 48, 24), new THREE.MeshBasicMaterial({ map, side: THREE.BackSide, fog: false, depthWrite: false }));
  sky.renderOrder = -1;
  return sky;
}
/** sky reflections for paint, metal and snow */
export function makeEnvironment(renderer, sky) {
  const pm = new THREE.PMREMGenerator(renderer), env = new THREE.Scene();
  const R = sky.geometry.parameters.radius;
  env.add(mesh(sky.geometry, sky.material));
  const disc = mesh(new THREE.SphereGeometry(R / 30, 16, 12), new THREE.MeshBasicMaterial({ color: new THREE.Color(0xfff1d6).multiplyScalar(12) }));
  disc.position.copy(SUN_DIR).multiplyScalar(R * 0.66);
  env.add(disc);
  const tex = pm.fromScene(env, 0.03, 1, R * 2).texture;
  pm.dispose();
  return tex;
}

// ------------------------------------------------------------------ mountain range
/** ring of peaks around the valley. baseY(z) gives the valley floor height at z */
export function makeRange({ cx, cz, A, B, baseY }) {
  const SEG = 420, RINGS = 64, DEPTH = 1500;
  const pos = [], col = [], uv = [], idx = [], HH = [];
  // rounded crests: knife-edge ridges alias into spikes on a mesh this coarse
  const ridged = (x, y, s) => { const n = noise3(x, y, s), r = 1 - Math.sqrt(n * n + 0.03); return r * r; };
  for (let rI = 0; rI <= RINGS; rI++) {
    const d = Math.pow(rI / RINGS, 1.25) * DEPTH;          // distance out from the valley rim; denser rings close in
    for (let sI = 0; sI <= SEG; sI++) {
      const th = (sI / SEG) * Math.PI * 2;
      const x = cx + Math.cos(th) * (A + d), z = cz + Math.sin(th) * (B + d);
      // warp the lookup a little so ridges wander instead of running straight
      const wx = x / 420 + noise3(x / 600, z / 600, 4.2) * 0.4, wz = z / 420 + noise3(x / 600, z / 600, 8.7) * 0.4;
      const ridge = ridged(wx, wz, 3.1) * 0.62 + ridged(wx * 2.1 + 5, wz * 2.1, 6.3) * 0.28 + (noise3(wx * 4.4, wz * 4.4 + 9, 1.7) * 0.5 + 0.5) * 0.1;
      // separate massifs with saddles between them, rather than one continuous wall
      const mass = sstep(noise3(x / 650, z / 650, 11.3), -0.35, 0.4);
      const foot = sstep(d, 0, 300) * (25 + (noise3(x / 180, z / 180, 3.3) * 0.5 + 0.5) * 45);
      const h = foot + sstep(d, 40, 760) * (mass * (130 + ridge * 480) + (1 - mass) * ridge * 90) - 30 * (1 - sstep(d, 0, 120));
      HH.push(h);
      pos.push(x, baseY(z) + h, z);
      uv.push((x + z) / 46, h / 46 + (x - z) / 210);
    }
  }
  for (let rI = 0; rI < RINGS; rI++) for (let sI = 0; sI < SEG; sI++) {
    const a = rI * (SEG + 1) + sI, b = a + 1, c = a + SEG + 1, d = c + 1;
    idx.push(a, b, c, b, d, c);      // counter-clockwise seen from above
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const nrm = geo.attributes.normal, cc = new THREE.Color();
  const snowC = new THREE.Color(0xf3f7fd), snowSh = new THREE.Color(0xd6e2f2), rockC = new THREE.Color(0x5b616b), rockD = new THREE.Color(0x383e47), forestC = new THREE.Color(0x1f3a2c), forestL = new THREE.Color(0x2f5340);
  for (let i = 0; i < HH.length; i++) {
    const ny = Math.abs(nrm.getY(i)), h = HH[i], x = pos[i * 3], z = pos[i * 3 + 2];
    const n1 = noise3(x * 0.012, h * 0.02, z * 0.012), n2 = noise3(x * 0.05, z * 0.05, 1.3);
    cc.copy(rockC).lerp(rockD, clamp(n1 * 0.9 + 0.4, 0, 1));
    // snow clings to gentler faces; steep faces stay bare rock, more so lower down
    const snowK = sstep(ny + n2 * 0.12 + noise3(x * 0.11, h * 0.05, z * 0.11) * 0.1 + clamp(h / 900, 0, 0.12), 0.6, 0.78);
    cc.lerp(snowC, snowK);
    // faces turned away from the sun pick up blue sky light
    const facing = nrm.getX(i) * SUN_DIR.x + nrm.getY(i) * SUN_DIR.y + nrm.getZ(i) * SUN_DIR.z;
    cc.lerp(snowSh, snowK * sstep(facing, 0.5, -0.1) * 0.6);
    // forest on the lower, gentler slopes with a ragged tree line
    const line = 150 + n2 * 45 + noise3(x * 0.01, z * 0.01, 5) * 40;
    if (h < line && ny > 0.5) cc.lerp(noise3(x * 0.09, z * 0.09, 3) > 0 ? forestC : forestL, sstep(line - h, 0, 45) * (0.55 + clamp(noise3(x * 0.03, z * 0.03, 7), -0.3, 0.3)));
    col.push(cc.r, cc.g, cc.b);
  }
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  const range = mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.96, normalMap: rockNormal(), normalScale: new THREE.Vector2(0.9, 0.9), envMapIntensity: 0.5 }));
  // distant peaks get a thinner haze than the valley fog, so their rock and snow still read
  range.material.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace('#include <fog_fragment>', `#ifdef USE_FOG
      float hazeK = smoothstep( fogNear, fogFar * 2.8, vFogDepth ) * 0.6;
      gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, hazeK );
    #endif`);
  };
  range.frustumCulled = false;
  return range;
}

// ------------------------------------------------------------------ distant trees
/**
 * Far-away spruces are flat cards showing a picture of the detailed tree,
 * rendered once at startup. Looks the same from a distance at about 1% of the cost.
 */
export function farTreeVariants(renderer, specs = [[1, 9, 2.6], [2, 7, 2.2], [3, 11, 2.9]], hq = null, hqMats = null, env = null) {
  hqMats = hqMats || spruceMaterials();
  const stage = new THREE.Scene();
  stage.environment = env; stage.environmentIntensity = 0.6;
  stage.add(new THREE.HemisphereLight(0xe6f0ff, 0xf4f7fb, 0.9));
  const sun = new THREE.DirectionalLight(0xfff0d8, 2.2); sun.position.set(-0.55, 0.8, 0.6); stage.add(sun);
  const prevRT = renderer.getRenderTarget(), prevColor = new THREE.Color(), prevAlpha = renderer.getClearAlpha();
  renderer.getClearColor(prevColor);
  const out = specs.map(([seed, h, rad], vi) => {
    const t = hq ? hq[vi] : makeSpruceHQ(seed, h, rad);
    const grp = new THREE.Group();
    for (const part of ['trunk', 'core', 'foliage']) grp.add(mesh(t[part], hqMats[part]));
    stage.add(grp);
    const hw = rad * 1.18, y0 = -0.25, y1 = h * 1.04;
    const cam = new THREE.OrthographicCamera(-hw, hw, y1, y0, 0.1, 100);
    cam.position.set(0, 0, 40); cam.lookAt(0, 0, 0);
    const rt = new THREE.WebGLRenderTarget(256, 512, { samples: 4, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter });
    renderer.setRenderTarget(rt);
    renderer.setClearColor(0x2c5a43, 0); renderer.clear();
    renderer.render(stage, cam);
    stage.remove(grp);
    rt.texture.anisotropy = 4;
    const quads = [0, Math.PI / 2].map((ry) => { const q = new THREE.PlaneGeometry(hw * 2, y1 - y0); q.translate(0, (y0 + y1) / 2, 0); q.rotateY(ry + 0.4); return q; });
    const geo = mergeGeometries(quads, false);
    const mat = new THREE.MeshBasicMaterial({ map: rt.texture, alphaTest: 0.4, side: THREE.DoubleSide });
    return { geo, mat };
  });
  renderer.setRenderTarget(prevRT); renderer.setClearColor(prevColor, prevAlpha);
  return out;
}

// ------------------------------------------------------------------ fences
/** one 3 m span: a post, two split rails, and the snow that has settled on them. z runs along the fence */
export function fenceSpanGeo() {
  const parts = [];
  const post = wood(new Cyl(0.07, 0.095, 1.3, 7, 1), 0xd9c9b4, 0.45); put(post, 0, 0.5, 0);
  parts.push(post);
  const cap = snowy(blob(0.125, 1, 0.12, 2, 3, 0.62)); put(cap, 0, 1.17, 0); parts.push(cap);
  for (const [y, off, tw] of [[0.42, 0.05, 0.12], [0.9, -0.05, -0.1]]) {
    const rail = new Cyl(0.047, 0.058, 3.12, 6, 3);
    const p = rail.attributes.position;
    for (let i = 0; i < p.count; i++) { const t = p.getY(i); p.setX(i, p.getX(i) + Math.sin(t * 2.1 + y * 5) * 0.018); }
    wood(rail, y > 0.6 ? 0xcdbba5 : 0xbda991, 0.9);
    put(rail, off, y, 1.5, Math.PI / 2 + tw * 0.03, 0, tw);
    parts.push(rail);
  }
  const sn = snowy(pillow(0.13, 0.07, 2.5, 2, 9, 0.03, 4)); put(sn, -0.05, 0.975, 1.55); parts.push(sn);
  const base = snowy(driftGeo(0.34, 0.16, 6)); parts.push(base);
  return mergeGeometries(parts.map((g) => (g.index ? g.toNonIndexed() : g)), false);
}
export function fenceDemo() {
  const g = new THREE.Group(), geo = fenceSpanGeo();
  for (let i = -3; i < 3; i++) { const m = mesh(geo, woodMat()); m.position.z = i * 3; m.castShadow = m.receiveShadow = true; g.add(m); }
  g.rotation.y = Math.PI / 2;
  return g;
}

// ------------------------------------------------------------------ race gates
/** giant-slalom style gate: two flexible poles with a fabric panel. Tinted red or blue per instance */
export function gateGeo() {
  const parts = [];
  for (const x of [0, 0.78]) { const p = setColor(new Cyl(0.02, 0.024, 1.95, 6, 1), 0xf2f2f2); put(p, x, 0.93, 0); parts.push(p); }
  const panel = new THREE.PlaneGeometry(0.78, 0.52, 8, 2);
  const pp = panel.attributes.position, pc = [];
  for (let i = 0; i < pp.count; i++) {
    const x = pp.getX(i), y = pp.getY(i);
    pp.setZ(i, Math.sin((x + 0.39) * 9) * 0.025 * (1 - Math.abs(x) / 0.39));
    const hem = Math.abs(y) > 0.2 ? 0.82 : 1; pc.push(hem, hem, hem);
  }
  panel.setAttribute('color', new THREE.Float32BufferAttribute(pc, 3));
  put(panel, 0.39, 1.55, 0);
  parts.push(panel);
  const g = mergeGeometries(parts.map((q) => q.toNonIndexed()), false);
  g.computeVertexNormals();
  return g;
}
export const gateMat = () => M('gate', () => new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.62 }));
export const GATE_RED = 0xd9261c, GATE_BLUE = 0x1f57c9;
export function gateDemo() {
  const g = new THREE.Group(), geo = gateGeo();
  [GATE_RED, GATE_BLUE].forEach((c, i) => {
    const im = new THREE.InstancedMesh(geo, gateMat(), 1);
    im.setMatrixAt(0, new THREE.Matrix4().makeTranslation(i * 2 - 1.4, 0, 0)); im.setColorAt(0, new THREE.Color(c)); im.castShadow = true; g.add(im);
  });
  return g;
}
export function kickerDemo(halfW) {
  const g = new THREE.Group();
  const a = [], b = [];
  for (let u = -halfW; u <= halfW; u += 1.5) { a.push(new V(u, 0.03, -0.3)); b.push(new V(u, 0.03, 0.3)); }
  g.add(mesh(stripGeo(a, b, 10), dyeMat()));
  const gd = gateDemo(); gd.position.x = halfW + 1; g.add(gd);
  return g;
}

// ------------------------------------------------------------------ start / finish arch
function bannerTexture(label, checker) {
  const cv = canvas(2048, 146), x = cv.getContext('2d');
  const draw = () => {
    x.fillStyle = '#b3201f'; x.fillRect(0, 0, 2048, 146);
    if (checker) for (let a = 0; a < 16; a++) for (let b = 0; b < 4; b++) {
      x.fillStyle = (a + b) % 2 ? '#15171c' : '#f4f4f1';
      x.fillRect(a * 36.5, b * 36.5, 36.5, 36.5); x.fillRect(2048 - (a + 1) * 36.5, b * 36.5, 36.5, 36.5);
    }
    // stitched hem and a few soft folds so it reads as cloth
    x.strokeStyle = 'rgba(255,255,255,.55)'; x.lineWidth = 3; x.setLineDash([14, 9]); x.strokeRect(10, 10, 2028, 126); x.setLineDash([]);
    for (let i = 0; i < 26; i++) { const gx = hash(i, 3) * 2048, gr = x.createLinearGradient(gx - 30, 0, gx + 30, 0); gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(0.5, `rgba(0,0,0,${0.05 + hash(i, 5) * 0.08})`); gr.addColorStop(1, 'rgba(0,0,0,0)'); x.fillStyle = gr; x.fillRect(gx - 30, 0, 60, 146); }
    x.fillStyle = '#fff'; x.font = '700 96px Fredoka, system-ui, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
    x.fillText(label.split('').join(' '), 1024, 78);
    if (!checker) { x.font = '600 34px Fredoka, system-ui, sans-serif'; x.fillStyle = 'rgba(255,255,255,.85)'; x.fillText('REINDEER MOUNTAIN', 330, 78); x.fillText('WINTER CUP 2026', 1718, 78); }
  };
  draw();
  const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
  if (document.fonts?.ready) document.fonts.ready.then(() => { draw(); tex.needsUpdate = true; });
  return tex;
}
/** timber gate across the course with a cloth banner and a string of lights. x across, y up */
export function makeArch(label, checker, halfW, groundY = 0) {
  const g = new THREE.Group(), X = halfW + 2.8, HT = 7.8, W = woodMat();
  const fixed = new THREE.Group(); g.add(fixed);
  for (const sx of [-1, 1]) {
    fixed.add(mesh(put(wood(new Cyl(0.19, 0.27, HT, 10, 1), 0xcbb9a2, 2.2), sx * X, HT / 2 - 0.3, 0), W));
    fixed.add(mesh(put(wood(new Cyl(0.085, 0.1, 2.9, 7, 1), 0xb7a48c, 0.9), sx * (X - 1.0), HT - 1.65, 0, 0, 0, sx * 0.78), W));
    fixed.add(mesh(put(snowy(blob(0.27, 2, 0.14, 2, 5 + sx, 0.6)), sx * X, HT - 0.26, 0), W));
    fixed.add(mesh(put(snowy(driftGeo(1.1, 0.5, 9 + sx)), sx * X, groundY, 0), W));
    // iron band and lantern bracket
    fixed.add(mesh(put(new Cyl(0.245, 0.25, 0.09, 12, 1, true), sx * X, 1.5, 0), plain('iron', { color: 0x2b2d31, roughness: 0.55, metalness: 0.7 })));
  }
  const beamY = HT - 0.7, beamL = 2 * X + 1.3;
  fixed.add(mesh(put(wood(new Cyl(0.17, 0.19, beamL, 10, 1), 0xc4b29a, 6), 0, beamY, 0, 0, 0, Math.PI / 2), W));
  fixed.add(mesh(put(snowy(pillow(beamL - 0.4, 0.16, 0.34, 40, 2, 0.05, 2)), 0, beamY + 0.2, 0), W));
  // banner on short rope ties
  const BW = 2 * halfW + 1, BH = 1.5, top = beamY - 0.42;
  const tex = bannerTexture(label, checker);
  const bm = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.78 });
  for (const face of [0, 1]) {
    const pl = new THREE.PlaneGeometry(BW, BH, 48, 3), p = pl.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), low = (BH / 2 - y) / BH;
      p.setZ(i, (Math.sin(x * 1.9) * 0.05 + Math.sin(x * 5.3 + 1) * 0.02) * (0.3 + low) * (face ? -1 : 1) + 0.012);
      p.setY(i, y - Math.cos((x / BW) * Math.PI) * 0.05);
    }
    pl.computeVertexNormals();
    const m = mesh(pl, bm); m.position.set(0, top - BH / 2, 0); m.rotation.y = face ? Math.PI : 0; m.castShadow = true;
    g.add(m);
  }
  const rope = plain('rope', { color: 0xcbb994, roughness: 1 });
  for (let x = -BW / 2; x <= BW / 2 + 0.01; x += BW / 8) fixed.add(mesh(put(new Cyl(0.014, 0.014, 0.34, 5, 1), x, top + 0.13, 0), rope));
  // string of lights in shallow swags under the beam
  const bulbs = [], cols = [0xfff1c4, 0xff4a3d, 0xfff1c4, 0x49d17d, 0xfff1c4, 0x4d9bff, 0xffc247];
  const wirePts = [];
  const swags = 9, per = 8;
  for (let s = 0; s < swags; s++) for (let i = 0; i <= per; i++) {
    const t = i / per, x = -BW / 2 + ((s + t) / swags) * BW, y = beamY - 0.2 - Math.sin(t * Math.PI) * 0.2;
    wirePts.push(new V(x, y, 0.2));
    if (i < per) { const b = setColor(new THREE.SphereGeometry(0.05, 6, 4), cols[(s * per + i) % cols.length]); put(b, x, y - 0.05, 0.2); bulbs.push(b.toNonIndexed()); }
  }
  g.add(mesh(mergeGeometries(bulbs, false), M('bulb', () => new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false }))));
  fixed.add(mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(wirePts), 160, 0.008, 3), plain('wire', { color: 0x1c1f22, roughness: 0.8 })));
  bake(fixed);
  return g;
}

// ------------------------------------------------------------------ snowman
export function makeSnowman(seed = 1) {
  const g = new THREE.Group(), S = snowMat();
  const lean = (hash(seed, 1) - 0.5) * 0.08;
  [[0.74, 0.55, 0.9, 3], [0.53, 1.5, 0.93, 3], [0.36, 2.2, 0.96, 2]].forEach(([r, y, sy, det], i) => {
    const b = mesh(blob(r, det, 0.06, 2.2, seed * 3 + i, sy, i === 0 ? -0.5 : null), S); b.position.set(lean * i * 2, y, 0); g.add(b);
  });
  g.add(mesh(driftGeo(1.25, 0.3, seed), S));
  const hx = lean * 4;
  const carrot = new THREE.ConeGeometry(0.07, 0.44, 8, 4), cp = carrot.attributes.position;
  for (let i = 0; i < cp.count; i++) { const y = cp.getY(i); cp.setX(i, cp.getX(i) * (1 + Math.sin(y * 40) * 0.06) + (y + 0.22) * (y + 0.22) * 0.25); }
  carrot.computeVertexNormals();
  g.add(mesh(put(carrot, hx, 2.2, -0.54, -Math.PI / 2), plain('carrot', { color: 0xe26a17, roughness: 0.75 })));
  const coal = plain('coal', { color: 0x17171a, roughness: 0.45, flatShading: true });
  const lump = (r, x, y, z) => { const c = new THREE.IcosahedronGeometry(r, 0); c.rotateX(x * 9); c.rotateY(y * 7); g.add(mesh(put(c, x, y, z), coal)); };
  for (const sx of [-0.13, 0.13]) lump(0.05, hx + sx, 2.33, -0.315);
  for (let i = 0; i < 6; i++) { const a = -0.6 + i * 0.24; lump(0.03, hx + Math.sin(a) * 0.2, 2.03 + (Math.cos(a) - 1) * -0.16 + 0.0, -0.3 - Math.cos(a) * 0.03); }
  for (const y of [1.72, 1.48, 1.24]) lump(0.055, lean * 2, y, -0.47 - (1.72 - y) * 0.1);
  // twig arms with forks
  const twig = plain('twig', { color: 0x3f2a1b, roughness: 0.95 });
  const stick = (a, b, r0, r1) => { const len = a.distanceTo(b), c = new Cyl(r1, r0, len, 5, 1); c.translate(0, len / 2, 0); const m = mesh(c, twig); m.position.copy(a); m.quaternion.setFromUnitVectors(new V(0, 1, 0), b.clone().sub(a).normalize()); g.add(m); };
  for (const sx of [-1, 1]) {
    const a = new V(sx * 0.42 + lean * 2, 1.62, 0), e = new V(sx * 1.12, 2.02 + sx * 0.08, 0.06), md = a.clone().lerp(e, 0.7);
    stick(a, e, 0.035, 0.018);
    stick(md, md.clone().add(new V(sx * 0.16, 0.26, -0.06)), 0.018, 0.008);
    stick(md, md.clone().add(new V(sx * 0.2, -0.06, 0.14)), 0.016, 0.008);
    stick(e, e.clone().add(new V(sx * 0.1, 0.16, 0.05)), 0.014, 0.006);
  }
  // wool scarf: wrap plus two hanging tails
  const scarfCols = [0xb3261e, 0x1f5fbf, 0x2f7d4f, 0xd98a1f];
  const wool = plain('wool' + (seed % 4), { color: scarfCols[seed % 4], roughness: 1, normalMap: objSnowNormal(), normalScale: new THREE.Vector2(1.4, 1.4) });
  const wrap = new THREE.TorusGeometry(0.34, 0.085, 8, 22); wrap.scale(1, 1, 0.8);
  g.add(mesh(put(wrap, lean * 3, 1.9, 0, Math.PI / 2), wool));
  for (const [dx, len, rz] of [[0.2, 0.62, 0.12], [0.3, 0.46, -0.2]]) {
    const tail = new THREE.BoxGeometry(0.15, len, 0.035, 1, 4, 1), tp = tail.attributes.position;
    for (let i = 0; i < tp.count; i++) tp.setZ(i, tp.getZ(i) - Math.pow((len / 2 - tp.getY(i)) / len, 2) * 0.12);
    tail.computeVertexNormals();
    g.add(mesh(put(tail, lean * 3 + dx, 1.86 - len / 2, -0.36, 0, 0, rz), wool));
  }
  // felt top hat, a little crooked, with snow on the brim
  const felt = plain('felt', { color: 0x1a1a1e, roughness: 0.92 });
  const hat = new THREE.Group(); hat.position.set(hx, 2.46, 0.02); hat.rotation.set(0.06, 0, -0.12 + lean);
  hat.add(mesh(put(new Cyl(0.25, 0.235, 0.44, 18, 1), 0, 0.24, 0), felt));
  const brim = new Cyl(0.42, 0.42, 0.035, 22, 1), bp = brim.attributes.position;
  for (let i = 0; i < bp.count; i++) bp.setY(i, bp.getY(i) + Math.abs(bp.getX(i)) * Math.abs(bp.getX(i)) * 0.35);
  brim.computeVertexNormals();
  hat.add(mesh(brim, felt));
  hat.add(mesh(put(new Cyl(0.243, 0.248, 0.09, 18, 1, true), 0, 0.075, 0), plain('hatBand', { color: 0x9c1f24, roughness: 0.6 })));
  hat.add(mesh(put(blob(0.2, 1, 0.15, 2, seed, 0.25), 0.02, 0.47, 0), S));
  g.add(hat);
  bake(g);
  return g;
}

// ------------------------------------------------------------------ snowball crate (ammo pickup)
export function makePile() {
  const g = new THREE.Group(), W = woodMat();
  const cw = 1.15, ch = 0.5, cd = 0.8, th = 0.045;
  const board = (w, h, d, x, y, z, tintK) => { const b = new THREE.BoxGeometry(w, h, d); const uv = b.attributes.uv; const longX = w > d; for (let i = 0; i < uv.count; i++) { const u = uv.getX(i), v = uv.getY(i); uv.setXY(i, longX ? v : u, longX ? u : v); } g.add(mesh(put(wood(b, [0xd8c6ad, 0xc9b79e, 0xe0d0b8][tintK % 3], 0.45), x, y, z), W)); };
  for (let r = 0; r < 3; r++) {
    const y = 0.1 + r * 0.17 + 0.075;
    for (const sz of [-1, 1]) board(cw, 0.15, th, 0, y, sz * (cd / 2), r + (sz > 0 ? 1 : 0));
    for (const sx of [-1, 1]) board(th, 0.15, cd - th, sx * (cw / 2 - th / 2), y, 0, r + 2);
  }
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) g.add(mesh(put(wood(new THREE.BoxGeometry(0.07, ch + 0.12, 0.07), 0xb9a58b, 0.4), sx * (cw / 2 - 0.02), ch / 2 + 0.06, sz * (cd / 2 + 0.01)), W));
  board(cw - 0.1, 0.03, cd - 0.1, 0, 0.1, 0, 1);
  // heaped snowballs
  const S = snowMat(), ballG = blob(0.165, 2, 0.05, 2.5, 4);
  const spots = [[-0.34, 0.5, -0.18], [0, 0.5, -0.2], [0.34, 0.5, -0.17], [-0.36, 0.5, 0.17], [0, 0.5, 0.18], [0.35, 0.5, 0.18], [-0.17, 0.73, 0], [0.18, 0.73, -0.02], [0.01, 0.94, 0.0], [-0.17, 0.5, 0], [0.18, 0.5, 0]];
  spots.forEach(([x, y, z], i) => { const b = mesh(ballG, S); b.position.set(x, y, z); b.rotation.set(i, i * 2, i * 3); g.add(b); });
  g.add(mesh(put(snowy(pillow(cw + 0.04, 0.05, 0.08, 8, 1, 0.02, 3)), 0, ch + 0.12, cd / 2), W));
  g.add(mesh(put(snowy(pillow(cw + 0.04, 0.05, 0.08, 8, 1, 0.02, 5)), 0, ch + 0.12, -cd / 2), W));
  g.add(mesh(driftGeo(1.1, 0.2, 2), S));
  bake(g);
  // dye ring on the snow marks the pickup
  const ring = new THREE.RingGeometry(1.2, 1.5, 48, 1), ru = ring.attributes.uv, rp = ring.attributes.position;
  for (let i = 0; i < ru.count; i++) { const a = Math.atan2(rp.getY(i), rp.getX(i)), r = Math.hypot(rp.getX(i), rp.getY(i)); ru.setXY(i, (a / Math.PI) * 6, (r - 1.2) / 0.3); }
  const rm = mesh(put(ring, 0, 0.035, 0, -Math.PI / 2), dyeMat()); rm.receiveShadow = true;
  g.add(rm);
  return g;
}

// ------------------------------------------------------------------ gift (boost pickup)
const GIFTS = [['#b81f2a', '#e9c15a', 0xe7c35c], ['#1f6b46', '#f1efe6', 0xc92a2e], ['#1f4f9e', '#dfe6ef', 0xd9dde4], ['#f1ece2', '#c9302c', 0xc92a2e]];
function paperTexture(k) {
  const [bg, fg] = GIFTS[k], cv = canvas(256, 256), x = cv.getContext('2d');
  x.fillStyle = bg; x.fillRect(0, 0, 256, 256);
  x.fillStyle = fg; x.strokeStyle = fg; x.lineWidth = 3;
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) {
    const cx = i * 64 + ((j % 2) ? 32 : 0) + 16, cy = j * 64 + 32;
    if (k % 2 === 0) { x.beginPath(); for (let a = 0; a < 10; a++) { const r = a % 2 ? 5 : 12, t = (a / 10) * Math.PI * 2 - Math.PI / 2; x.lineTo(cx + Math.cos(t) * r, cy + Math.sin(t) * r); } x.fill(); }
    else { for (let a = 0; a < 3; a++) { const t = (a / 3) * Math.PI; x.beginPath(); x.moveTo(cx - Math.cos(t) * 12, cy - Math.sin(t) * 12); x.lineTo(cx + Math.cos(t) * 12, cy + Math.sin(t) * 12); x.stroke(); } }
  }
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4;
  return t;
}
export function makeGift(k = 0) {
  k = ((k % GIFTS.length) + GIFTS.length) % GIFTS.length;
  const g = new THREE.Group();
  const paper = M('paper' + k, () => new THREE.MeshPhysicalMaterial({ map: paperTexture(k), roughness: 0.42, clearcoat: 0.35, clearcoatRoughness: 0.4 }));
  const satin = M('satin' + k, () => new THREE.MeshPhysicalMaterial({ color: GIFTS[k][2], roughness: 0.3, metalness: 0.25, sheen: 1, sheenColor: new THREE.Color(0xffffff), sheenRoughness: 0.35 }));
  g.add(mesh(new RoundedBoxGeometry(1, 0.86, 1, 3, 0.035), paper));
  g.add(mesh(put(new RoundedBoxGeometry(1.07, 0.2, 1.07, 3, 0.03), 0, 0.43, 0), paper));
  g.add(mesh(put(new THREE.BoxGeometry(1.085, 1.075, 0.17), 0, 0.005, 0), satin));
  g.add(mesh(put(new THREE.BoxGeometry(0.17, 1.075, 1.085), 0, 0.005, 0), satin));
  // bow: two flat loops, a knot and two tails
  for (const sx of [-1, 1]) {
    const loop = new THREE.TorusGeometry(0.15, 0.03, 6, 18); loop.scale(1.25, 0.8, 4.2);
    g.add(mesh(put(loop, sx * 0.2, 0.65, 0, 0, 0, sx * -0.45), satin));
    const tail = new THREE.BoxGeometry(0.34, 0.012, 0.15, 4, 1, 1), tp = tail.attributes.position;
    for (let i = 0; i < tp.count; i++) tp.setY(i, tp.getY(i) - Math.pow(tp.getX(i) + 0.17, 2) * 0.9);
    tail.computeVertexNormals();
    g.add(mesh(put(tail, sx * 0.24, 0.585, 0.13 * sx, 0, sx > 0 ? 0.5 : Math.PI - 0.5, 0), satin));
  }
  g.add(mesh(put(new RoundedBoxGeometry(0.13, 0.1, 0.19, 2, 0.03), 0, 0.6, 0), satin));
  bake(g);
  g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  const outer = new THREE.Group(); outer.add(g); outer.userData.spin = g;
  return outer;
}

// ------------------------------------------------------------------ log cabin
let _win;
function windowTexture() {
  if (_win) return _win;
  const cv = canvas(128, 128), x = cv.getContext('2d');
  const gr = x.createRadialGradient(64, 78, 6, 64, 70, 90); gr.addColorStop(0, '#fff0b8'); gr.addColorStop(0.5, '#ffb347'); gr.addColorStop(1, '#b85a12');
  x.fillStyle = gr; x.fillRect(0, 0, 128, 128);
  x.fillStyle = 'rgba(150,40,30,.55)'; x.beginPath(); x.moveTo(0, 0); x.quadraticCurveTo(46, 30, 8, 128); x.lineTo(0, 128); x.fill();
  x.beginPath(); x.moveTo(128, 0); x.quadraticCurveTo(82, 30, 120, 128); x.lineTo(128, 128); x.fill();
  x.fillStyle = 'rgba(240,247,255,.85)'; x.beginPath(); x.moveTo(0, 128); x.quadraticCurveTo(64, 100, 128, 128); x.fill();   // frost at the sill
  x.fillStyle = '#3b2a1f'; x.fillRect(59, 0, 10, 128); x.fillRect(0, 59, 128, 10);
  _win = new THREE.CanvasTexture(cv); _win.colorSpace = THREE.SRGBColorSpace;
  return _win;
}
export function makeCabin(seed = 1) {
  const g = new THREE.Group(), Wd = woodMat(), S = snowMat();
  const W = 6, D = 5, H = 3.2, lr = 0.2;
  const tints = [0xb99675, 0xa9845f, 0xc2a07c, 0x9c7856];
  for (let i = 0; i < 8; i++) {
    const y = 0.2 + i * 0.4;
    for (const sz of [-1, 1]) g.add(mesh(put(wood(new Cyl(lr, lr, W + 0.7, 9, 1), tints[(i + (sz > 0 ? 1 : 0)) % 4], 2.2), 0, y, sz * D / 2, 0, 0, Math.PI / 2), Wd));
    for (const sx of [-1, 1]) g.add(mesh(put(wood(new Cyl(lr, lr, D + 0.7, 9, 1), tints[(i + 2 + (sx > 0 ? 1 : 0)) % 4], 1.9), sx * W / 2, y + 0.2, 0, Math.PI / 2), Wd));
  }
  g.add(mesh(put(setColor(new THREE.BoxGeometry(W - 0.15, H, D - 0.15), 0x3a2a1e), 0, H / 2, 0), plain('dark', { color: 0xffffff, vertexColors: true, roughness: 1 })));
  // plank gables
  for (const sz of [-1, 1]) {
    const gs = new THREE.Shape(); gs.moveTo(-W / 2, 0); gs.lineTo(W / 2, 0); gs.lineTo(0, 2.2); gs.lineTo(-W / 2, 0);
    const gab = new THREE.ShapeGeometry(gs), uv = gab.attributes.uv, p = gab.attributes.position;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, ((p.getX(i) * 1.6) % 1 + 1) % 1, p.getY(i) * 0.4);
    wood(gab, 0xa88763, 1);
    if (sz < 0) gab.rotateY(Math.PI);
    g.add(mesh(put(gab, 0, H + 0.05, sz * (D / 2 - 0.02)), Wd));
  }
  // roof: plank deck, a thick lumpy blanket of snow, icicles along the eaves
  const slope = Math.atan2(2.2, W / 2), len = Math.hypot(W / 2, 2.2) + 0.85, roofD = D + 1.3;
  const ice = plain('ice', { color: 0xe6f3ff, roughness: 0.12, metalness: 0, transparent: true, opacity: 0.82, envMapIntensity: 1.4 });
  for (const sx of [-1, 1]) {
    const piv = new THREE.Group(); piv.position.set(sx * (W / 4 + 0.16), H + 1.02, 0); piv.rotation.z = -sx * slope; g.add(piv);
    piv.add(mesh(wood(new THREE.BoxGeometry(len, 0.12, roofD), 0x6e543f, 1.2), Wd));
    piv.add(mesh(put(pillow(len + 0.12, 0.42, roofD + 0.14, 12, 10, 0.07, seed + sx), 0.04 * sx, 0.27, 0), S));
    const icG = [];
    for (let i = 0; i < 16; i++) {
      const l = 0.18 + hash(i, seed + sx) * 0.5, c = new THREE.ConeGeometry(0.03 + l * 0.03, l, 5, 1); c.rotateX(Math.PI);
      c.translate(0, -l / 2, 0); c.rotateZ(sx * slope);      // hang straight down, whatever the roof pitch
      icG.push(put(c, sx * (len / 2 + 0.04), 0.06, -roofD / 2 + 0.15 + (i + hash(i, 9) * 0.6) * (roofD - 0.3) / 16).toNonIndexed());
    }
    piv.add(mesh(mergeGeometries(icG, false), ice));
  }
  g.add(mesh(put(pillow(0.7, 0.3, roofD + 0.1, 3, 10, 0.05, 7), 0, H + 2.42, 0), S));     // ridge
  // windows and door on the front (-z)
  const glow = M('window', () => new THREE.MeshStandardMaterial({ map: windowTexture(), emissive: 0xffffff, emissiveMap: windowTexture(), emissiveIntensity: 1.5, roughness: 0.3 }));
  const fz = -D / 2 - lr;
  for (const sx of [-1.65, 1.65]) {
    g.add(mesh(put(new THREE.PlaneGeometry(0.95, 0.9), sx, 1.75, fz - 0.03, 0, Math.PI), glow));
    for (const [w, h, x, y] of [[1.2, 0.11, 0, 0.5], [1.2, 0.11, 0, -0.5], [0.11, 1.1, 0.54, 0], [0.11, 1.1, -0.54, 0]]) g.add(mesh(put(wood(new THREE.BoxGeometry(w, h, 0.13), 0xe7dcc8, 0.3), sx + x, 1.75 + y, fz - 0.04), Wd));
    g.add(mesh(put(snowy(pillow(1.3, 0.09, 0.2, 6, 1, 0.02, sx)), sx, 1.2, fz - 0.1), Wd));
    for (const sh of [-1, 1]) g.add(mesh(put(wood(new THREE.BoxGeometry(0.4, 1.0, 0.05), 0x5d7a55, 0.5), sx + sh * 0.82, 1.75, fz - 0.02), Wd));
  }
  g.add(mesh(put(wood(new THREE.BoxGeometry(1.05, 2.05, 0.1), 0xa5432f, 0.8), 0, 1.05, fz - 0.02), Wd));
  for (const [w, h, x, y] of [[1.3, 0.13, 0, 2.12], [0.13, 2.1, 0.6, 1.05], [0.13, 2.1, -0.6, 1.05]]) g.add(mesh(put(wood(new THREE.BoxGeometry(w, h, 0.16), 0xe7dcc8, 0.4), x, y, fz - 0.03), Wd));
  g.add(mesh(put(new THREE.SphereGeometry(0.05, 8, 6), 0.36, 1.02, fz - 0.1), plain('brass', { color: 0xc9a24a, metalness: 0.9, roughness: 0.3 })));
  // wreath on the door
  const wreath = new THREE.TorusGeometry(0.27, 0.085, 7, 18), wp = wreath.attributes.position;
  for (let i = 0; i < wp.count; i++) { const n = 1 + noise3(wp.getX(i) * 9, wp.getY(i) * 9, wp.getZ(i) * 9) * 0.25; wp.setXYZ(i, wp.getX(i) * n, wp.getY(i) * n, wp.getZ(i) * n); }
  wreath.computeVertexNormals();
  g.add(mesh(put(wreath, 0, 1.5, fz - 0.1), plain('fir', { color: 0x1f4a30, roughness: 1, flatShading: true })));
  g.add(mesh(put(new THREE.SphereGeometry(0.075, 8, 6), 0, 1.25, fz - 0.17), plain('bow', { color: 0xc4212a, roughness: 0.5 })));
  // doorstep
  g.add(mesh(put(wood(new THREE.BoxGeometry(1.7, 0.16, 0.8), 0x8f7a66, 0.5), 0, 0.06, fz - 0.42), Wd));
  g.add(mesh(put(pillow(1.75, 0.1, 0.84, 6, 3, 0.03, 4), 0, 0.17, fz - 0.42), S));
  // fieldstone chimney
  const chG = new THREE.BoxGeometry(0.9, 3.4, 0.9, 3, 9, 3).toNonIndexed(), cp = chG.attributes.position, cc = [];
  for (let i = 0; i < cp.count; i += 6) {
    const cx = (cp.getX(i) + cp.getX(i + 1) + cp.getX(i + 2) + cp.getX(i + 4)) / 4, cy = (cp.getY(i) + cp.getY(i + 1) + cp.getY(i + 2) + cp.getY(i + 4)) / 4, cz = (cp.getZ(i) + cp.getZ(i + 1) + cp.getZ(i + 2) + cp.getZ(i + 4)) / 4;
    const v = 0.36 + hash(Math.round(cx * 7) + Math.round(cy * 5) * 13, Math.round(cz * 7)) * 0.3;
    for (let k = 0; k < 6; k++) cc.push(v, v * 0.98, v * 0.95);
  }
  chG.setAttribute('color', new THREE.Float32BufferAttribute(cc, 3));
  g.add(mesh(put(chG, 1.6, H + 1.4, 1.0), rockMaterial()));
  g.add(mesh(put(pillow(1.05, 0.22, 1.05, 4, 4, 0.04, 2), 1.6, H + 3.2, 1.0), S));
  // snow banked against the walls
  for (const [x, z, r] of [[-W / 2 - 0.2, -1, 1.6], [W / 2 + 0.3, 0.6, 1.8], [-1.5, D / 2 + 0.3, 2.2], [1.8, D / 2 + 0.2, 1.9], [-2.3, -D / 2 - 0.5, 1.2], [2.4, -D / 2 - 0.5, 1.2]]) g.add(mesh(put(driftGeo(r, 0.75, x + z), x, 0, z), S));
  g.userData.chimney = new V(1.6, H + 3.4, 1.0);
  bake(g);
  g.traverse((o) => { if (o.isMesh) { o.castShadow = !o.material.transparent; o.receiveShadow = true; } });
  return g;
}

/** boulder sitting in a drift */
export function makeRock(geo, o) {
  const g = new THREE.Group();
  const m = mesh(geo, rockMaterial());
  m.scale.set(o.sx, o.sy, o.sz); m.position.y = 0.12; m.castShadow = m.receiveShadow = true;
  g.add(m);
  const d = mesh(driftGeo(Math.max(o.sx, o.sz) * 1.6, 0.42 * o.sy, o.geo + 1), snowMat()); d.receiveShadow = true; d.rotation.y = o.yaw || 0;
  g.add(d);
  return g;
}
