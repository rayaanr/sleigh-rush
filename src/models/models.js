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

// ------------------------------------------------------------ trees
function tierCone(r, h, segs, droop, snowAmt, seed) {
  const g = new THREE.ConeGeometry(r, h, segs, 2, false);
  const p = g.attributes.position;
  const cols = [];
  const dark = new THREE.Color(0x163a2c), mid = new THREE.Color(0x24563f), tip = new THREE.Color(0x3a7155), snow = new THREE.Color(0xf4f8ff);
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i);
    let x = p.getX(i), z = p.getZ(i);
    const ang = Math.atan2(z, x);
    const k = Math.round(((ang + Math.PI) / (Math.PI * 2)) * segs) % segs;
    let c = mid;
    if (y < -h / 2 + 0.01) {
      // bottom ring: star tips + droop
      const tipK = k % 2 === 0;
      const s = tipK ? 1.0 : 0.72;
      x *= s; z *= s;
      p.setY(i, y - (tipK ? droop : droop * 0.3) + (hash3(k, seed, 1) - 0.5) * 0.15);
      c = tipK ? tip : dark;
      if (!x && !z) c = dark;
    } else if (y < h / 2 - 0.01) {
      // middle ring: snow sits on top
      const jit = 1 + (hash3(k, seed, 2) - 0.5) * 0.18;
      x *= jit; z *= jit;
      c = hash3(k, seed, 3) < snowAmt ? snow : mid;
    } else {
      c = hash3(seed, 4, 4) < snowAmt * 1.4 ? snow : mid;
    }
    p.setX(i, x); p.setZ(i, z);
    cols.push(c.r, c.g, c.b);
  }
  g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
  return g.toNonIndexed();
}

function colorize(g, hex) {
  const c = new THREE.Color(hex), cols = [];
  for (let i = 0; i < g.attributes.position.count; i++) cols.push(c.r, c.g, c.b);
  g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
  return g;
}

export function makeSpruceGeo(tiers, height, radius, seed, snowAmt = 0.55) {
  const parts = [];
  const trunk = new THREE.CylinderGeometry(radius * 0.07, radius * 0.12, height * 0.3, 7);
  trunk.translate(0, height * 0.15, 0);
  parts.push(colorize(trunk, 0x4a2f20).toNonIndexed());
  for (let t = 0; t < tiers; t++) {
    const f = t / (tiers - 1);
    const r = radius * (1 - f * 0.82) * (0.92 + hash3(t, seed, 7) * 0.16);
    const h = height * (0.3 - f * 0.1);
    const y = height * 0.2 + f * height * 0.66 + h / 2;
    const c = tierCone(r, h, 14, h * 0.28, snowAmt, seed * 10 + t);
    c.rotateY(hash3(t, seed, 9) * 6.28);
    c.translate(0, y, 0);
    parts.push(c);
  }
  const g = mergeGeometries(parts.map((p) => { p.deleteAttribute('uv'); return p; }));
  g.computeVertexNormals();
  return g;
}

// ------------------------------------------------------------ rocks
export function makeRockGeo(seed) {
  const g = new THREE.IcosahedronGeometry(1, 2);
  const p = g.attributes.position;
  const v = new V();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const n = noise3(v.x * 1.4 + seed, v.y * 1.4, v.z * 1.4) * 0.32 + noise3(v.x * 3.1, v.y * 3.1 + seed, v.z * 3.1) * 0.12;
    v.multiplyScalar(1 + n);
    v.y *= 0.62;
    if (v.y < -0.15) v.y = -0.15 + (v.y + 0.15) * 0.3;
    p.setXYZ(i, v.x, v.y, v.z);
  }
  const ng = g.toNonIndexed();
  ng.computeVertexNormals();
  const np = ng.attributes.normal, pp = ng.attributes.position, cols = [];
  const rock = new THREE.Color(), snow = new THREE.Color(0xf6f9ff);
  for (let i = 0; i < np.count; i += 3) {
    const ny = (np.getY(i) + np.getY(i + 1) + np.getY(i + 2)) / 3;
    const py = (pp.getY(i) + pp.getY(i + 1) + pp.getY(i + 2)) / 3;
    const isSnow = ny > 0.62 - hash3(i, seed, 1) * 0.15 && py > -0.05;
    const shade = 0.36 + hash3(i, seed, 2) * 0.12;
    rock.setRGB(shade * 0.95, shade, shade * 1.08);
    const c = isSnow ? snow : rock;
    for (let k = 0; k < 3; k++) cols.push(c.r, c.g, c.b);
  }
  ng.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
  return ng;
}

// ------------------------------------------------------------ helpers
export function limb(a, b, r, mat) {
  const len = a.distanceTo(b);
  const m = new THREE.Mesh(new THREE.CapsuleGeometry(r, Math.max(0.01, len - r * 0.5), 4, 10), mat);
  m.position.copy(a).add(b).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(new V(0, 1, 0), b.clone().sub(a).normalize());
  return m;
}
const shadowAll = (g) => { g.traverse((o) => { if (o.isMesh) o.castShadow = true; }); return g; };

// ------------------------------------------------------------ sleigh + rider
export function makeSleigh(color, accent, num = 1) {
  const root = new THREE.Group();
  const rig = new THREE.Group();
  root.add(rig);

  const paint = new THREE.MeshPhysicalMaterial({ color, roughness: 0.32, metalness: 0.05, clearcoat: 1, clearcoatRoughness: 0.12 });
  const gold = M('gold', () => std({ color: 0xd9a441, metalness: 1, roughness: 0.22 }));
  const steel = M('steel', () => std({ color: 0x3a3f4a, metalness: 0.9, roughness: 0.28 }));
  const velvet = M('velvet', () => std({ color: 0x6e1220, roughness: 0.95 }));
  const wood = M('wood', () => std({ color: 0x6b4128, roughness: 0.7 }));

  // body: carved side profile with a curled swan-neck front
  const s = new THREE.Shape();
  s.moveTo(1.12, 0.36);
  s.lineTo(1.18, 1.05);
  s.quadraticCurveTo(1.2, 1.38, 0.92, 1.36);
  s.quadraticCurveTo(0.7, 1.32, 0.62, 0.96);
  s.lineTo(-0.35, 0.92);
  s.quadraticCurveTo(-0.95, 0.92, -1.2, 1.3);
  s.quadraticCurveTo(-1.38, 1.62, -1.16, 1.7);
  s.quadraticCurveTo(-0.98, 1.72, -1.02, 1.55);
  s.quadraticCurveTo(-1.08, 1.42, -1.16, 1.48);
  s.quadraticCurveTo(-1.32, 1.2, -1.15, 0.7);
  s.quadraticCurveTo(-1.02, 0.4, -0.7, 0.36);
  s.lineTo(1.12, 0.36);
  const W = 1.22;
  const bodyG = new THREE.ExtrudeGeometry(s, { depth: W, bevelEnabled: true, bevelThickness: 0.06, bevelSize: 0.05, bevelSegments: 3, curveSegments: 18 });
  bodyG.rotateY(-Math.PI / 2);
  bodyG.translate(W / 2, 0, 0);
  rig.add(new THREE.Mesh(bodyG, paint));

  // gold trim tracing the top edge on both sides
  const trimPts = [[1.15, 1.08], [1.05, 1.36], [0.75, 1.3], [0.6, 0.95], [-0.35, 0.93], [-0.95, 0.95], [-1.22, 1.32], [-1.3, 1.6], [-1.12, 1.72]];
  for (const sx of [-W / 2 - 0.065, W / 2 + 0.065]) {
    const c = new THREE.CatmullRomCurve3(trimPts.map(([z, y]) => new V(sx, y, z)));
    rig.add(new THREE.Mesh(new THREE.TubeGeometry(c, 60, 0.035, 6, false), gold));
    // painted side swirl panel
    const sw = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.025, 6, 24, Math.PI * 1.5), gold);
    sw.position.set(sx, 0.66, -0.75); sw.rotation.y = Math.PI / 2; rig.add(sw);
    const sw2 = sw.clone(); sw2.position.z = 0.75; sw2.rotation.z = Math.PI; rig.add(sw2);
  }
  // rear panel: gold frame + race number badge
  const zb = 1.255;
  const frameC = new THREE.CatmullRomCurve3([new V(-0.5, 0.48, zb), new V(0.5, 0.48, zb), new V(0.52, 0.98, zb), new V(-0.52, 0.98, zb)], true, 'catmullrom', 0.05);
  rig.add(new THREE.Mesh(new THREE.TubeGeometry(frameC, 48, 0.025, 6, true), gold));
  const cv = document.createElement('canvas'); cv.width = cv.height = 128;
  const x = cv.getContext('2d');
  x.fillStyle = '#f7f1e3'; x.beginPath(); x.arc(64, 64, 62, 0, 7); x.fill();
  x.fillStyle = '#1b2233'; x.font = 'italic 900 78px system-ui, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(String(num), 64, 70);
  const nt = new THREE.CanvasTexture(cv); nt.colorSpace = THREE.SRGBColorSpace;
  const badge = new THREE.Mesh(new THREE.CircleGeometry(0.2, 28), new THREE.MeshStandardMaterial({ map: nt, roughness: 0.4 }));
  badge.position.set(0, 0.73, zb + 0.01); rig.add(badge);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.205, 0.03, 8, 32), gold); ring.position.set(0, 0.73, zb + 0.01); rig.add(ring);
  for (const sx of [-0.36, 0.36]) {
    const curl = new THREE.Mesh(new THREE.TorusGeometry(0.09, 0.02, 6, 20, Math.PI * 1.6), gold);
    curl.position.set(sx, 0.73, zb + 0.005); curl.rotation.z = sx > 0 ? 0.6 : Math.PI - 0.6; rig.add(curl);
  }

  // seat cushions
  const seat = new THREE.Mesh(new RoundedBoxGeometry(W - 0.1, 0.16, 0.8, 3, 0.06), velvet);
  seat.position.set(0, 0.98, 0.2); rig.add(seat);
  const backC = new THREE.Mesh(new RoundedBoxGeometry(W - 0.12, 0.42, 0.14, 3, 0.06), velvet);
  backC.position.set(0, 1.18, 0.62); backC.rotation.x = 0.2; rig.add(backC);
  // front dash board
  const dash = new THREE.Mesh(new RoundedBoxGeometry(W - 0.1, 0.1, 0.5, 2, 0.04), wood);
  dash.position.set(0, 0.97, -0.6); rig.add(dash);

  // runners curling up at the front
  for (const sx of [-0.58, 0.58]) {
    const c = new THREE.CatmullRomCurve3([
      new V(sx, 0.34, 1.35), new V(sx, 0.1, 1.2), new V(sx, 0.06, 0.2), new V(sx, 0.07, -1.1),
      new V(sx, 0.2, -1.6), new V(sx, 0.55, -1.85), new V(sx, 0.85, -1.7), new V(sx, 0.82, -1.45), new V(sx, 0.62, -1.48)]);
    rig.add(new THREE.Mesh(new THREE.TubeGeometry(c, 80, 0.05, 8, false), steel));
    for (const z of [-0.9, -0.1, 0.8]) {
      const st = limb(new V(sx, 0.08, z), new V(sx * 0.95, 0.42, z), 0.035, steel);
      rig.add(st);
    }
    const ball = new THREE.Mesh(new THREE.SphereGeometry(0.06, 10, 8), gold);
    ball.position.set(sx, 0.64, -1.5); rig.add(ball);
  }
  // lantern on the back
  const lanternPost = limb(new V(0.55, 1.3, 1.08), new V(0.55, 1.62, 1.08), 0.02, steel); rig.add(lanternPost);
  const lantern = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.14, 8), new THREE.MeshStandardMaterial({ color: 0xffd27a, emissive: 0xffb340, emissiveIntensity: 2.2 }));
  lantern.position.set(0.55, 1.68, 1.08); rig.add(lantern);

  // rider
  const rider = makeRider(accent);
  rider.position.set(0, 0, 0.15);
  rig.add(rider);

  root.userData = { rig, rider, scarf: rider.userData.scarf };
  return shadowAll(root);
}

export function makeRider(accent) {
  const g = new THREE.Group();
  const jacketC = new THREE.Color(accent).multiplyScalar(1);
  const jacket = std({ color: jacketC, roughness: 0.8 });
  const quilt = std({ color: jacketC.clone().multiplyScalar(0.8), roughness: 0.85 });
  const fur = M('fur', () => std({ color: 0xf6f2ea, roughness: 1 }));
  const pants = M('pants', () => std({ color: 0x1c2333, roughness: 0.85 }));
  const boot = M('boot', () => std({ color: 0x2a1c14, roughness: 0.6 }));
  const skin = M('skin', () => std({ color: 0xe9b995, roughness: 0.65 }));
  const red = M('santa', () => std({ color: 0xc8202c, roughness: 0.9 }));
  const mitt = std({ color: new THREE.Color(accent).multiplyScalar(0.55), roughness: 0.9 });

  // legs, knees up toward the dash
  for (const sx of [-0.17, 0.17]) {
    g.add(limb(new V(sx, 1.08, 0.05), new V(sx * 1.1, 1.18, -0.45), 0.12, pants));
    g.add(limb(new V(sx * 1.1, 1.18, -0.45), new V(sx * 1.1, 1.0, -0.72), 0.11, pants));
    const b = new THREE.Mesh(new RoundedBoxGeometry(0.2, 0.18, 0.34, 2, 0.06), boot);
    b.position.set(sx * 1.1, 1.0, -0.82); g.add(b);
  }
  // puffy jacket (lathe)
  const prof = [[0.001, 0.98], [0.3, 1.0], [0.37, 1.12], [0.4, 1.3], [0.38, 1.48], [0.31, 1.62], [0.16, 1.7], [0.001, 1.71]].map(([r, y]) => new THREE.Vector2(r, y));
  const torso = new THREE.Mesh(new THREE.LatheGeometry(prof, 20), jacket);
  torso.scale.set(1, 1, 0.82); torso.rotation.x = -0.12; g.add(torso);
  for (const y of [1.17, 1.37]) {
    const band = new THREE.Mesh(new THREE.TorusGeometry(0.385, 0.035, 6, 24), quilt);
    band.rotation.x = Math.PI / 2; band.scale.set(1, 0.82, 1); band.position.y = y; g.add(band);
  }
  const zip = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.62, 0.02), M('zip', () => std({ color: 0xcfd3da, metalness: 0.8, roughness: 0.3 })));
  zip.position.set(0, 1.35, -0.33); zip.rotation.x = -0.12; g.add(zip);
  // collar
  const collar = new THREE.Mesh(new THREE.TorusGeometry(0.17, 0.08, 8, 18), fur);
  collar.rotation.x = Math.PI / 2; collar.position.y = 1.7; g.add(collar);
  // arms reaching to the dash rail
  for (const sx of [-1, 1]) {
    const sh = new V(sx * 0.36, 1.55, 0.02), el = new V(sx * 0.42, 1.26, -0.12), ha = new V(sx * 0.24, 1.15, -0.36);   // hands resting on the lap
    g.add(limb(sh, el, 0.105, jacket));
    g.add(limb(el, ha, 0.095, jacket));
    const cuff = new THREE.Mesh(new THREE.TorusGeometry(0.09, 0.035, 6, 12), fur);
    cuff.position.copy(el.clone().lerp(ha, 0.82)); cuff.lookAt(ha); g.add(cuff);
    const m = new THREE.Mesh(new THREE.SphereGeometry(0.1, 12, 10), mitt);
    m.scale.set(1, 0.85, 1.2); m.position.copy(ha); g.add(m);
  }
  // head
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.22, 24, 18), skin);
  head.scale.set(1, 1.08, 1); head.position.set(0, 1.93, -0.02); g.add(head);
  const nose = new THREE.Mesh(new THREE.SphereGeometry(0.045, 10, 8), M('nose', () => std({ color: 0xe48f7a, roughness: 0.6 })));
  nose.position.set(0, 1.9, -0.235); g.add(nose);
  for (const sx of [-0.22, 0.22]) {
    const ear = new THREE.Mesh(new THREE.SphereGeometry(0.05, 8, 6), skin); ear.position.set(sx, 1.93, 0); g.add(ear);
  }
  // goggles
  const strap = new THREE.Mesh(new THREE.TorusGeometry(0.225, 0.025, 6, 28), M('strap', () => std({ color: 0x15171c, roughness: 0.6 })));
  strap.position.set(0, 1.99, -0.02); strap.rotation.x = Math.PI / 2 + 0.08; g.add(strap);
  const lens = new THREE.Mesh(new RoundedBoxGeometry(0.34, 0.11, 0.08, 2, 0.035),
    M('lens', () => new THREE.MeshPhysicalMaterial({ color: 0xff9c3a, metalness: 0.9, roughness: 0.08, iridescence: 1, iridescenceIOR: 1.6 })));
  lens.position.set(0, 1.99, -0.21); g.add(lens);
  // santa hat with a floppy tip
  const hatCurve = new THREE.CatmullRomCurve3([new V(0, 2.04, -0.02), new V(0, 2.3, 0.02), new V(0, 2.42, 0.16), new V(0, 2.32, 0.36)]);
  const hatG = new THREE.TubeGeometry(hatCurve, 24, 1, 14, false);
  const hp = hatG.attributes.position;
  // taper the tube radius along its length
  for (let i = 0; i < hp.count; i++) {
    const ring = Math.floor(i / 15) / 24;
    const pt = hatCurve.getPointAt(ring);
    const r = 0.21 * (1 - ring) + 0.02;
    const d = new V(hp.getX(i), hp.getY(i), hp.getZ(i)).sub(pt);
    d.setLength(r);
    hp.setXYZ(i, pt.x + d.x, pt.y + d.y, pt.z + d.z);
  }
  hatG.computeVertexNormals();
  g.add(new THREE.Mesh(hatG, red));
  const brim = new THREE.Mesh(new THREE.TorusGeometry(0.215, 0.065, 10, 28), fur);
  brim.rotation.x = Math.PI / 2; brim.position.set(0, 2.06, -0.02); g.add(brim);
  const pom = new THREE.Mesh(new THREE.IcosahedronGeometry(0.08, 2), fur);
  pom.position.set(0, 2.29, 0.38); g.add(pom);

  // scarf tail (animated ribbon)
  const scarfG = new THREE.PlaneGeometry(0.16, 0.9, 1, 10);
  scarfG.translate(0, -0.45, 0);
  scarfG.rotateX(-Math.PI / 2 + 0.3);
  const scarfMat = std({ color: accent === 0xffffff ? 0xd7353a : 0xffffff, roughness: 0.95, side: THREE.DoubleSide });
  const knit = new THREE.Mesh(new THREE.TorusGeometry(0.2, 0.06, 8, 20), scarfMat);
  knit.rotation.x = Math.PI / 2; knit.position.y = 1.76; g.add(knit);
  const scarf = new THREE.Mesh(scarfG, scarfMat);
  scarf.position.set(0.1, 1.74, 0.15);
  scarf.userData.base = Float32Array.from(scarfG.attributes.position.array);
  g.add(scarf);
  g.userData.scarf = scarf;
  return g;
}

export function animateScarf(scarf, t, speed) {
  const p = scarf.geometry.attributes.position, b = scarf.userData.base;
  const k = clamp(speed / 45, 0, 1);
  for (let i = 0; i < p.count; i++) {
    const z = b[i * 3 + 2];
    const along = clamp(z / 0.9, 0, 1);
    p.setX(i, b[i * 3] + Math.sin(t * 14 + along * 6) * 0.08 * along * (0.3 + k));
    p.setY(i, b[i * 3 + 1] + along * 0.35 * k + Math.sin(t * 11 + along * 5) * 0.05 * along);
  }
  p.needsUpdate = true;
}

// ------------------------------------------------------------ props
export function makeSnowman() {
  const g = new THREE.Group();
  const snowMat = M('snowObj', () => std({ color: 0xffffff, roughness: 0.9, normalMap: objSnowNormal(), normalScale: new THREE.Vector2(0.6, 0.6) }));
  [[0.72, 0.6], [0.52, 1.52], [0.36, 2.2]].forEach(([r, y]) => {
    const s = new THREE.Mesh(new THREE.SphereGeometry(r, 24, 18), snowMat); s.position.y = y; s.scale.y = 0.94; g.add(s);
  });
  const carrot = new THREE.Mesh(new THREE.ConeGeometry(0.075, 0.42, 10), M('carrot', () => std({ color: 0xf06a14, roughness: 0.7 })));
  carrot.rotation.x = -Math.PI / 2; carrot.position.set(0, 2.2, -0.52); g.add(carrot);
  const coal = M('coal', () => std({ color: 0x141414, roughness: 0.5 }));
  for (const sx of [-0.13, 0.13]) { const e = new THREE.Mesh(new THREE.SphereGeometry(0.045, 8, 6), coal); e.position.set(sx, 2.32, -0.31); g.add(e); }
  for (let i = 0; i < 5; i++) { const a = -0.5 + i * 0.25; const e = new THREE.Mesh(new THREE.SphereGeometry(0.03, 6, 4), coal); e.position.set(Math.sin(a) * 0.3, 2.08 - Math.cos(a) * 0.12 + 0.04, -0.26 - Math.cos(a) * 0.05); g.add(e); }
  for (const y of [1.7, 1.45, 1.2]) { const b = new THREE.Mesh(new THREE.SphereGeometry(0.05, 8, 6), coal); b.position.set(0, y, -0.5 + (1.7 - y) * -0.1); g.add(b); }
  const stick = M('stick', () => std({ color: 0x4a3020, roughness: 0.9 }));
  for (const sx of [-1, 1]) {
    g.add(limb(new V(sx * 0.4, 1.6, 0), new V(sx * 1.05, 2.0, 0.05), 0.03, stick));
    g.add(limb(new V(sx * 0.85, 1.88, 0.03), new V(sx * 1.0, 2.15, 0.05), 0.02, stick));
  }
  const scarf = new THREE.Mesh(new THREE.TorusGeometry(0.34, 0.07, 8, 20), M('smScarf', () => std({ color: 0x2b6fd6, roughness: 0.95 })));
  scarf.rotation.x = Math.PI / 2; scarf.position.y = 1.9; g.add(scarf);
  const hatM = M('hatBlack', () => std({ color: 0x18181b, roughness: 0.5 }));
  const hat = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.26, 0.42, 20), hatM); hat.position.y = 2.68; g.add(hat);
  const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 0.04, 24), hatM); rim.position.y = 2.48; g.add(rim);
  const band = new THREE.Mesh(new THREE.CylinderGeometry(0.262, 0.262, 0.08, 20), M('hatBand', () => std({ color: 0xc8202c }))); band.position.y = 2.54; g.add(band);
  return shadowAll(g);
}

export function makePile() {
  const g = new THREE.Group();
  const geo = new THREE.SphereGeometry(1, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2);
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const n = 1 + noise3(x * 2, y * 2, z * 2) * 0.15;
    p.setXYZ(i, x * n, y * 0.75 * n, z * n);
  }
  geo.computeVertexNormals();
  const snowMat = M('pileMat', () => std({ color: 0xffffff, roughness: 0.9, emissive: 0x4fa8ff, emissiveIntensity: 0.18, normalMap: objSnowNormal() }));
  g.add(new THREE.Mesh(geo, snowMat));
  const ballMat = M('ballMat', () => std({ color: 0xffffff, roughness: 0.85, normalMap: objSnowNormal() }));
  [[0, 0.88, 0], [-0.28, 0.7, 0.22], [0.3, 0.7, -0.12], [0.05, 0.66, 0.35]].forEach(([x, y, z]) => {
    const b = new THREE.Mesh(new THREE.SphereGeometry(0.2, 14, 10), ballMat); b.position.set(x, y, z); g.add(b);
  });
  const ring = new THREE.Mesh(new THREE.TorusGeometry(1.35, 0.05, 6, 40), M('ring', () => new THREE.MeshBasicMaterial({ color: 0x5fb4ff, transparent: true, opacity: 0.85 })));
  ring.rotation.x = Math.PI / 2; ring.position.y = 0.04; g.add(ring);
  return shadowAll(g);
}

export function makeGift() {
  const g = new THREE.Group();
  const wrap = M('wrap', () => new THREE.MeshPhysicalMaterial({ color: 0xc81e2d, roughness: 0.35, clearcoat: 0.6, emissive: 0x8a0010, emissiveIntensity: 0.25 }));
  const rib = M('rib', () => std({ color: 0xf2c14e, metalness: 0.75, roughness: 0.25, emissive: 0x6b4a00, emissiveIntensity: 0.3 }));
  g.add(new THREE.Mesh(new RoundedBoxGeometry(1, 0.9, 1, 3, 0.06), wrap));
  const lid = new THREE.Mesh(new RoundedBoxGeometry(1.08, 0.18, 1.08, 3, 0.05), wrap); lid.position.y = 0.48; g.add(lid);
  g.add(new THREE.Mesh(new THREE.BoxGeometry(1.1, 1.0, 0.16), rib));
  g.add(new THREE.Mesh(new THREE.BoxGeometry(0.16, 1.0, 1.1), rib));
  for (const a of [0.6, -0.6]) {
    const loop = new THREE.Mesh(new THREE.TorusGeometry(0.17, 0.05, 8, 20), rib);
    loop.position.set(a * 0.3, 0.68, 0); loop.rotation.set(0, Math.PI / 2, a); loop.scale.set(1, 1, 0.5); g.add(loop);
  }
  const outer = new THREE.Group(); outer.add(g); outer.userData.spin = g;
  return shadowAll(outer);
}

export function makeCabin() {
  const g = new THREE.Group();
  const logM = M('log', () => std({ color: 0x6e4a30, roughness: 0.85 }));
  const darkLog = M('log2', () => std({ color: 0x5a3a24, roughness: 0.85 }));
  const W = 6, D = 5, H = 3.2;
  // stacked logs
  for (let i = 0; i < 8; i++) {
    const y = 0.22 + i * 0.4;
    const m = i % 2 ? logM : darkLog;
    for (const sz of [-1, 1]) {
      const l = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, W + 0.6, 8), m); l.rotation.z = Math.PI / 2; l.position.set(0, y, sz * D / 2); g.add(l);
    }
    for (const sx of [-1, 1]) {
      const l = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, D + 0.6, 8), m); l.rotation.x = Math.PI / 2; l.position.set(sx * W / 2, y + 0.2, 0); g.add(l);
    }
  }
  const core = new THREE.Mesh(new THREE.BoxGeometry(W - 0.2, H, D - 0.2), darkLog); core.position.y = H / 2; g.add(core);
  // gable
  const gs = new THREE.Shape(); gs.moveTo(-W / 2, 0); gs.lineTo(W / 2, 0); gs.lineTo(0, 2.2); gs.lineTo(-W / 2, 0);
  const gable = new THREE.ExtrudeGeometry(gs, { depth: D - 0.2, bevelEnabled: false }); gable.translate(0, H, -(D - 0.2) / 2);
  g.add(new THREE.Mesh(gable, logM));
  // roof with thick snow
  const roofM = M('roof', () => std({ color: 0x3b2a22, roughness: 0.8 }));
  const snowM = M('roofSnow', () => std({ color: 0xffffff, roughness: 0.9, normalMap: objSnowNormal() }));
  const slope = Math.atan2(2.2, W / 2), len = Math.hypot(W / 2, 2.2) + 0.7;
  for (const sx of [-1, 1]) {
    const r = new THREE.Mesh(new THREE.BoxGeometry(len, 0.18, D + 1.2), roofM);
    r.position.set(sx * (W / 4), H + 1.1 + 0.05, 0); r.rotation.z = -sx * slope; g.add(r);
    const sn = new THREE.Mesh(new RoundedBoxGeometry(len + 0.1, 0.42, D + 1.3, 3, 0.18), snowM);
    sn.position.set(sx * (W / 4) - sx * Math.sin(slope) * 0.26, H + 1.1 + Math.cos(slope) * 0.28, 0); sn.rotation.z = -sx * slope; g.add(sn);
  }
  // windows + door
  const glow = M('window', () => std({ color: 0xffc46b, emissive: 0xff9a2e, emissiveIntensity: 2.4 }));
  const frame = M('frame', () => std({ color: 0xece4d6, roughness: 0.6 }));
  for (const sx of [-1.6, 1.6]) {
    const f = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.95, 0.12), frame); f.position.set(sx, 1.7, -D / 2 - 0.25); g.add(f);
    const w = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.75, 0.14), glow); w.position.set(sx, 1.7, -D / 2 - 0.26); g.add(w);
    const bar = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.75, 0.16), frame); bar.position.set(sx, 1.7, -D / 2 - 0.27); g.add(bar);
  }
  const door = new THREE.Mesh(new THREE.BoxGeometry(1.0, 2.0, 0.14), M('door', () => std({ color: 0x8a2a22, roughness: 0.6 }))); door.position.set(0, 1.0, -D / 2 - 0.25); g.add(door);
  // chimney
  const ch = new THREE.Mesh(new THREE.BoxGeometry(0.8, 2.2, 0.8), M('stone', () => std({ color: 0x77777c, roughness: 0.95 }))); ch.position.set(1.6, H + 2.0, 1.0); g.add(ch);
  const chs = new THREE.Mesh(new RoundedBoxGeometry(0.95, 0.25, 0.95, 2, 0.1), snowM); chs.position.set(1.6, H + 3.15, 1.0); g.add(chs);
  g.userData.chimney = new V(1.6, H + 3.3, 1.0);
  g.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  return g;
}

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
