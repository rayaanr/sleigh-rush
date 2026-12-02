import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const V = THREE.Vector3;
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

// ------------------------------------------------------------ noise
function hash3(x, y, z) {
  const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453;
  return s - Math.floor(s);
}
export function noise3(x, y, z) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const xf = x - xi, yf = y - yi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf), w = zf * zf * (3 - 2 * zf);
  let r = 0;
  for (let a = 0; a < 2; a++) for (let b = 0; b < 2; b++) for (let c = 0; c < 2; c++) {
    r += hash3(xi + a, yi + b, zi + c) * (a ? u : 1 - u) * (b ? v : 1 - v) * (c ? w : 1 - w);
  }
  return r * 2 - 1;
}

// tileable 2D fbm into a Float32Array
export function tileFbm(size, octaves, seed) {
  const out = new Float32Array(size * size);
  let amp = 1, total = 0;
  for (let o = 0; o < octaves.length; o++) {
    const cells = octaves[o];
    const grid = new Float32Array(cells * cells);
    for (let i = 0; i < grid.length; i++) grid[i] = hash3(i, seed, o * 13.7);
    for (let y = 0; y < size; y++) {
      const gy = (y / size) * cells, y0 = Math.floor(gy), fy = gy - y0, sy = fy * fy * (3 - 2 * fy);
      for (let x = 0; x < size; x++) {
        const gx = (x / size) * cells, x0 = Math.floor(gx), fx = gx - x0, sx = fx * fx * (3 - 2 * fx);
        const x1 = (x0 + 1) % cells, y1 = (y0 + 1) % cells;
        const a = grid[y0 * cells + x0], b = grid[y0 * cells + x1], c = grid[y1 * cells + x0], d = grid[y1 * cells + x1];
        out[y * size + x] += ((a * (1 - sx) + b * sx) * (1 - sy) + (c * (1 - sx) + d * sx) * sy) * amp;
      }
    }
    total += amp;
    amp *= 0.55;
  }
  for (let i = 0; i < out.length; i++) out[i] /= total;
  return out;
}

export function heightToNormalTex(h, size, strength) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  const ctx = cv.getContext('2d');
  const img = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const l = h[y * size + ((x - 1 + size) % size)], r = h[y * size + ((x + 1) % size)];
    const u = h[((y - 1 + size) % size) * size + x], d = h[((y + 1) % size) * size + x];
    let nx = (l - r) * strength, ny = (u - d) * strength, nz = 1;
    const len = Math.hypot(nx, ny, nz);
    const i = (y * size + x) * 4;
    img.data[i] = ((nx / len) * 0.5 + 0.5) * 255;
    img.data[i + 1] = ((ny / len) * 0.5 + 0.5) * 255;
    img.data[i + 2] = ((nz / len) * 0.5 + 0.5) * 255;
    img.data[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  return t;
}

// ------------------------------------------------------------ snow textures
export function makeSnowTextures(roadFrac) {
  // detail normal (tileable, used on uv1)
  const N = 256;
  const h = tileFbm(N, [8, 16, 32, 64, 128], 3);
  const normal = heightToNormalTex(h, N, 9);
  normal.channel = 1;

  // colour map: x spans full cross-section, y repeats along track
  const W = 1024, H = 512;
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const x = cv.getContext('2d');
  const n2 = tileFbm(128, [4, 8, 16, 32], 9);
  const img = x.createImageData(W, H);
  const r0 = Math.round(W * (0.5 - roadFrac)), r1 = Math.round(W * (0.5 + roadFrac));
  for (let py = 0; py < H; py++) for (let px = 0; px < W; px++) {
    const nv = n2[(py % 128) * 128 + (px % 128)];
    const i = (py * W + px) * 4;
    const edge = clamp(Math.min(px - r0, r1 - px) / 10, 0, 1);
    // packed snow on the road is a touch bluer/greyer
    const road = edge;
    const base = 250 - road * 14 + nv * 6;
    img.data[i] = base - road * 6;
    img.data[i + 1] = base - road * 2;
    img.data[i + 2] = Math.min(255, base + 4 + road * 4);
    img.data[i + 3] = 255;
  }
  x.putImageData(img, 0, 0);
  // sled grooves
  for (let k = 0; k < 70; k++) {
    const gx = r0 + 8 + Math.random() * (r1 - r0 - 16);
    const w = 1 + Math.random() * 2.5;
    x.fillStyle = `rgba(120,140,170,${0.05 + Math.random() * 0.09})`;
    x.fillRect(gx, 0, w, H);
    x.fillStyle = `rgba(255,255,255,${0.15 + Math.random() * 0.2})`;
    x.fillRect(gx + w, 0, 1, H);
  }
  // road shoulder ridges
  x.fillStyle = 'rgba(255,255,255,0.6)';
  x.fillRect(r0 - 3, 0, 4, H); x.fillRect(r1 - 1, 0, 4, H);
  const map = new THREE.CanvasTexture(cv);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.ClampToEdgeWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.anisotropy = 8;
  return { map, normal };
}

// generic small snow normal for objects
let _objNormal;
export function objSnowNormal() {
  if (!_objNormal) { const h = tileFbm(128, [8, 16, 32, 64], 21); _objNormal = heightToNormalTex(h, 128, 6); }
  return _objNormal;
}

// ------------------------------------------------------------ materials
const mats = {};
export function M(key, make) { return mats[key] || (mats[key] = make()); }
const std = (o) => new THREE.MeshStandardMaterial(o);

// ------------------------------------------------------------ helpers
export function limb(a, b, r, mat) {
  const len = a.distanceTo(b);
  const m = new THREE.Mesh(new THREE.CapsuleGeometry(r, Math.max(0.01, len - r * 0.5), 4, 10), mat);
  m.position.copy(a).add(b).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(new V(0, 1, 0), b.clone().sub(a).normalize());
  return m;
}
const shadowAll = (g) => { g.traverse((o) => { if (o.isMesh) o.castShadow = true; }); return g; };

export { mergeGeometries, RoundedBoxGeometry };

// ------------------------------------------------------------ realistic rocks
let _rockN;
export function rockNormal() {
  if (!_rockN) {
    const S = 256, h = tileFbm(S, [8, 16, 32, 64, 128], 61);
    // sharpen into cracks and grain
    for (let i = 0; i < h.length; i++) h[i] = Math.pow(1 - Math.abs(h[i] * 2 - 1), 3) * 0.6 + h[i] * 0.4;
    _rockN = heightToNormalTex(h, S, 10);
    _rockN.repeat.set(2, 2);
  }
  return _rockN;
}
// boulder: ridged noise displacement, layered stone colours, snow cap on the upward faces
export function makeRockGeoHQ(seed) {
  let g = new THREE.IcosahedronGeometry(1, 4);
  g.deleteAttribute('normal'); g.deleteAttribute('uv');
  g = mergeVertices(g);                       // shared vertices -> smooth shading
  const p = g.attributes.position, v = new V();
  const ridged = (x, y, z) => 1 - Math.abs(noise3(x, y, z));
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const n = noise3(v.x * 1.2 + seed, v.y * 1.2, v.z * 1.2) * 0.28
      + (ridged(v.x * 2.6, v.y * 2.6 + seed, v.z * 2.6) - 0.5) * 0.22
      + noise3(v.x * 6, v.y * 6, v.z * 6 + seed) * 0.05;
    v.multiplyScalar(1 + n);
    v.x *= 1.2; v.y *= 0.85;
    // flatten the bottom so it sits in the snow
    if (v.y < -0.2) v.y = -0.2 + (v.y + 0.2) * 0.25;
    p.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  const nrm = g.attributes.normal, cols = [];
  const c = new THREE.Color();
  const stoneA = new THREE.Color(0x4e4a45), stoneB = new THREE.Color(0x6b665e), stoneC = new THREE.Color(0x383b40), snow = new THREE.Color(0xf6f9ff);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const strata = Math.sin(y * 9 + noise3(x * 2, y * 2, z * 2 + seed) * 3) * 0.5 + 0.5;
    c.copy(stoneA).lerp(stoneB, strata).lerp(stoneC, Math.max(0, noise3(x * 4 + seed, y * 4, z * 4)) * 0.8);
    // snow where faces point up, with a ragged edge
    const up = nrm.getY(i) + noise3(x * 3, y * 3 + seed, z * 3) * 0.25;
    const snowK = THREE.MathUtils.smoothstep(up, 0.72, 0.9) * (y > 0.15 ? 1 : 0);
    c.lerp(snow, snowK);
    cols.push(c.r, c.g, c.b);
    if (snowK > 0.5) p.setY(i, y + 0.05 * snowK);           // snow has thickness
  }
  g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
  // spherical UVs for the stone grain normal map
  const uv = [];
  for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i); uv.push(Math.atan2(z, x) / (Math.PI * 2) + 0.5, y * 0.6 + 0.5); }
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  return g;
}
