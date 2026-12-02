// Realistic "Albany cutter" style sleigh, built procedurally with PBR textures.
// Forward is local -Z, up is +Y. Overall ~1.3m wide, ~3.4m long.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { tileFbm, heightToNormalTex, limb } from './models.js';
import { makeRiderHQ, LOOKS } from './rider.js';
import { makeReindeer } from './reindeer.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const V = THREE.Vector3, V2 = THREE.Vector2;
const W = 1.2;          // inner body width
const T = 0.04;         // side panel thickness

// ------------------------------------------------------------------ silhouette
// side panel top edge, rear-bottom -> over the seat -> front scroll -> front-bottom  (z, y)
const TOP = [[1.05, 0.42], [1.1, 0.75], [1.13, 1.04], [1.08, 1.26], [0.96, 1.33], [0.82, 1.28], [0.66, 1.1], [0.45, 0.97], [0.1, 0.9],
  [-0.35, 0.88], [-0.7, 0.93], [-0.98, 1.08], [-1.16, 1.28], [-1.24, 1.47]];
const FRONT = [[-1.31, 1.36], [-1.29, 1.1], [-1.22, 0.8], [-1.1, 0.56], [-0.95, 0.42]];
const silhouette = (() => {
  const s = new THREE.Shape();
  s.moveTo(1.05, 0.42);
  s.splineThru([...TOP.slice(1), ...FRONT].map(([z, y]) => new V2(z, y)));
  s.lineTo(1.05, 0.42);
  return s;
})();
const BOUNDS = { minX: -1.35, maxX: 1.18, minY: 0.38, maxY: 1.55 };

// ------------------------------------------------------------------ textures (generated once)
let TX;
function textures() {
  if (TX) return TX;
  TX = {};
  // paint: subtle orange-peel
  TX.paintN = heightToNormalTex(tileFbm(256, [16, 32, 64], 41), 256, 3);
  TX.paintN.repeat.set(3, 3);

  // wood grain (floor, seat box)
  {
    const c = document.createElement('canvas'); c.width = 256; c.height = 512;
    const x = c.getContext('2d');
    const n = tileFbm(128, [4, 8, 16], 7);
    const img = x.createImageData(256, 512);
    for (let py = 0; py < 512; py++) for (let px = 0; px < 256; px++) {
      const nv = n[((py >> 2) % 128) * 128 + (px % 128)];
      const ring = Math.sin(px * 0.11 + nv * 9 + Math.sin(py * 0.02) * 2) * 0.5 + 0.5;
      const slat = (px % 64) < 2 ? 0.55 : 1;
      const k = (0.75 + ring * 0.25) * slat;
      const i = (py * 256 + px) * 4;
      img.data[i] = 120 * k; img.data[i + 1] = 78 * k; img.data[i + 2] = 48 * k; img.data[i + 3] = 255;
    }
    x.putImageData(img, 0, 0);
    TX.wood = new THREE.CanvasTexture(c); TX.wood.colorSpace = THREE.SRGBColorSpace;
    TX.wood.wrapS = TX.wood.wrapT = THREE.RepeatWrapping;
  }

  // tufted upholstery: diamond pattern, buttons, folds (normal + AO colour)
  {
    const S = 256;
    const h = new Float32Array(S * S);
    const cell = 64;
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      // diamond grid of buttons
      const u = (x + y) / cell, v = (x - y + S) / cell;
      const fu = u - Math.round(u), fv = v - Math.round(v);
      const d = Math.min(Math.abs(fu), Math.abs(fv));         // distance to fold lines
      const bx = (x % (cell / 2)) - cell / 4, by = (y % (cell / 2)) - cell / 4;
      const isBtnRow = (Math.floor(x / (cell / 2)) + Math.floor(y / (cell / 2))) % 2 === 0;
      const btn = isBtnRow ? Math.max(0, 1 - Math.hypot(bx, by) / 9) : 0;
      h[y * S + x] = Math.pow(Math.min(1, d * 4), 0.6) - btn * 0.8;
    }
    TX.tuftN = heightToNormalTex(h, S, 7);
    const c = document.createElement('canvas'); c.width = c.height = S;
    const x = c.getContext('2d'); const img = x.createImageData(S, S);
    for (let i = 0; i < S * S; i++) { const k = 150 + h[i] * 105; img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = k; img.data[i * 4 + 3] = 255; }
    x.putImageData(img, 0, 0);
    TX.tuftAO = new THREE.CanvasTexture(c); TX.tuftAO.colorSpace = THREE.SRGBColorSpace;
    for (const t of [TX.tuftN, TX.tuftAO]) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(4, 2); }
  }

  // tartan lap robe
  {
    const c = document.createElement('canvas'); c.width = c.height = 256;
    const x = c.getContext('2d');
    x.fillStyle = '#1f4a34'; x.fillRect(0, 0, 256, 256);
    const band = (pos, w, col, a) => { x.globalAlpha = a; x.fillStyle = col; x.fillRect(pos, 0, w, 256); x.fillRect(0, pos, 256, w); };
    for (let k = 0; k < 2; k++) {
      const o = k * 128;
      band(o + 10, 44, '#b3202c', 0.85); band(o + 70, 10, '#0f1d3a', 0.8); band(o + 92, 4, '#f2c14e', 0.9); band(o + 104, 16, '#b3202c', 0.6);
    }
    x.globalAlpha = 0.1;
    for (let i = 0; i < 256; i += 2) { x.fillStyle = i % 4 ? '#000' : '#fff'; x.fillRect(i, 0, 1, 256); }
    x.globalAlpha = 1;
    TX.plaid = new THREE.CanvasTexture(c); TX.plaid.colorSpace = THREE.SRGBColorSpace;
    TX.plaid.wrapS = TX.plaid.wrapT = THREE.RepeatWrapping; TX.plaid.repeat.set(2.6, 2.6);
    TX.clothN = heightToNormalTex(tileFbm(128, [32, 64, 128], 5), 128, 4);
    TX.clothN.repeat.set(6, 6);
  }

  // gold pinstripe + scrollwork, drawn in the side panel's own coordinates
  {
    const C = 1024, Wd = BOUNDS.maxX - BOUNDS.minX, Hd = BOUNDS.maxY - BOUNDS.minY;
    const sc = C / Math.max(Wd, Hd);
    const c = document.createElement('canvas'); c.width = Math.ceil(Wd * sc); c.height = Math.ceil(Hd * sc);
    const x = c.getContext('2d');
    const P = (z, y) => [(z - BOUNDS.minX) * sc, (BOUNDS.maxY - y) * sc];
    const path = new Path2D();
    const pts = silhouette.getPoints(80);
    pts.forEach((p, i) => { const [a, b] = P(p.x, p.y); i ? path.lineTo(a, b) : path.moveTo(a, b); });
    path.closePath();
    x.save(); x.clip(path);
    // two pinstripes need separate layers
    const layer = document.createElement('canvas'); layer.width = c.width; layer.height = c.height;
    const lx = layer.getContext('2d');
    for (const [inset, w] of [[0.045 * sc, 0.012 * sc], [0.085 * sc, 0.006 * sc]]) {
      lx.clearRect(0, 0, layer.width, layer.height);
      lx.save(); lx.clip(path);
      lx.lineJoin = 'round';
      lx.lineWidth = 2 * (inset + w); lx.strokeStyle = '#fff'; lx.stroke(path);
      lx.globalCompositeOperation = 'destination-out'; lx.lineWidth = 2 * inset; lx.stroke(path);
      lx.restore();
      x.drawImage(layer, 0, 0);
    }
    // scrollwork on the panel middle
    x.globalCompositeOperation = 'source-over';
    x.strokeStyle = '#fff'; x.fillStyle = '#fff'; x.lineCap = 'round';
    const scroll = (cz, cy, r, dir, turns) => {
      x.beginPath();
      for (let a = 0; a <= turns * Math.PI * 2; a += 0.05) {
        const rr = r * (1 - a / (turns * Math.PI * 2 + 0.6));
        const [px, py] = P(cz + Math.cos(a) * rr * dir, cy + Math.sin(a) * rr);
        a ? x.lineTo(px, py) : x.moveTo(px, py);
      }
      x.lineWidth = 0.011 * sc; x.stroke();
    };
    const leaf = (z, y, ang, len) => {
      x.save(); const [px, py] = P(z, y); x.translate(px, py); x.rotate(-ang);
      x.beginPath(); x.moveTo(0, 0); x.quadraticCurveTo(len * sc * 0.5, -len * sc * 0.28, len * sc, 0); x.quadraticCurveTo(len * sc * 0.5, len * sc * 0.28, 0, 0); x.fill(); x.restore();
    };
    // central flourish
    const cz = -0.15, cy = 0.66;
    x.lineWidth = 0.012 * sc;
    x.beginPath(); { const [a, b] = P(cz - 0.55, cy); x.moveTo(a, b); const [c1, d1] = P(cz - 0.25, cy + 0.12); const [c2, d2] = P(cz + 0.25, cy - 0.12); const [e, f] = P(cz + 0.55, cy); x.bezierCurveTo(c1, d1, c2, d2, e, f); } x.stroke();
    scroll(cz - 0.55, cy + 0.06, 0.07, -1, 1.4);
    scroll(cz + 0.55, cy - 0.06, 0.07, 1, 1.4);
    for (let k = -2; k <= 2; k++) { if (!k) continue; leaf(cz + k * 0.15, cy - k * 0.03, k > 0 ? 0.9 : 2.2, 0.08); leaf(cz + k * 0.15, cy - k * 0.03, k > 0 ? -0.6 : 3.8, 0.07); }
    { const [a, b] = P(cz, cy); x.beginPath(); x.arc(a, b, 0.03 * sc, 0, 7); x.fill(); }
    // little rear & front scrolls
    scroll(0.82, 0.9, 0.08, 1, 1.5);
    scroll(-0.95, 0.78, 0.07, -1, 1.5);
    x.restore();
    TX.decal = new THREE.CanvasTexture(c);
    TX.decal.repeat.set(1 / Wd, 1 / Hd);
    TX.decal.offset.set(-BOUNDS.minX / Wd, -BOUNDS.minY / Hd);
    TX.decal.anisotropy = 8;
  }
  return TX;
}

// ------------------------------------------------------------------ geometry helpers
// a thin curved panel that follows a 2D profile (z,y), extruded across the width
function bandGeo(points, thick, width, curveSeg = 40) {
  const sp = new THREE.SplineCurve(points.map(([z, y]) => new V2(z, y)));
  const pts = sp.getSpacedPoints(curveSeg);
  const outer = [], inner = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
    const t = new V2().subVectors(b, a).normalize();
    const n = new V2(-t.y, t.x);
    outer.push(pts[i].clone().addScaledVector(n, thick / 2));
    inner.push(pts[i].clone().addScaledVector(n, -thick / 2));
  }
  const s = new THREE.Shape([...outer, ...inner.reverse()]);
  const g = new THREE.ExtrudeGeometry(s, { depth: width, bevelEnabled: true, bevelThickness: 0.008, bevelSize: 0.008, bevelSegments: 2, curveSegments: 4 });
  g.rotateY(-Math.PI / 2);
  g.translate(width / 2, 0, 0);
  return g;
}
// side-to-side across the body: map shape (z,y) onto a panel at x
function sidePanelGeo() {
  const g = new THREE.ExtrudeGeometry(silhouette, { depth: T, bevelEnabled: true, bevelThickness: 0.012, bevelSize: 0.012, bevelSegments: 2, curveSegments: 5 });
  g.rotateY(-Math.PI / 2);          // shape x -> world z, extrude -> world -x
  return g;
}
function mirrorX(mesh) { const m = mesh.clone(); m.scale.x *= -1; m.position.x *= -1; return m; }

// flat steel strap swept along a curve
function strapGeo(curve, w, h, steps = 90) {
  const s = new THREE.Shape();
  s.moveTo(-h / 2, -w / 2); s.lineTo(h / 2, -w / 2); s.lineTo(h / 2, w / 2); s.lineTo(-h / 2, w / 2); s.lineTo(-h / 2, -w / 2);
  return new THREE.ExtrudeGeometry(s, { steps, bevelEnabled: false, extrudePath: curve });
}

// ------------------------------------------------------------------ materials (shared)
const shared = {};
function mat(key, make) { return shared[key] || (shared[key] = make()); }

// Merge every static mesh into one mesh per material, keeping animated pivots separate.
export function bakeStatic(root, animated, dynamic) {
  root.updateMatrixWorld(true);
  const owners = [root, ...animated];
  const buckets = new Map();           // owner -> Map(material -> [geo])
  const victims = [];
  root.traverse((o) => {
    if (!o.isMesh || dynamic.has(o)) return;
    let a = o.parent; while (a && !owners.includes(a)) a = a.parent;
    if (!a) return;
    const geo = (o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone());
    const keepCol = !!o.material.vertexColors;
    for (const k of Object.keys(geo.attributes)) if (!['position', 'normal', 'uv'].includes(k) && !(keepCol && k === 'color')) geo.deleteAttribute(k);
    if (keepCol && !geo.attributes.color) geo.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(geo.attributes.position.count * 3).fill(1), 3));
    if (!geo.attributes.uv) geo.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(geo.attributes.position.count * 2), 2));
    if (!geo.attributes.normal) geo.computeVertexNormals();
    geo.clearGroups();
    const m = new THREE.Matrix4().copy(a.matrixWorld).invert().multiply(o.matrixWorld);
    geo.applyMatrix4(m);
    if (m.determinant() < 0) {
      // mirrored parts: restore triangle winding so faces don't turn inside out
      for (const k of ['position', 'normal', 'uv', 'color']) {
        const at = geo.attributes[k]; if (!at) continue;
        const n = at.itemSize, arr = at.array;
        for (let i = 0; i < at.count; i += 3) for (let c = 0; c < n; c++) { const t = arr[(i + 1) * n + c]; arr[(i + 1) * n + c] = arr[(i + 2) * n + c]; arr[(i + 2) * n + c] = t; }
      }
    }
    if (!buckets.has(a)) buckets.set(a, new Map());
    const mb = buckets.get(a);
    if (!mb.has(o.material)) mb.set(o.material, []);
    mb.get(o.material).push(geo);
    victims.push(o);
  });
  for (const v of victims) v.parent.remove(v);
  for (const [owner, mb] of buckets) for (const [mat, geos] of mb) {
    const merged = new THREE.Mesh(geos.length > 1 ? mergeGeometries(geos, false) : geos[0], mat);
    merged.castShadow = !(mat.transparent || mat.isMeshBasicMaterial); merged.receiveShadow = true;
    owner.add(merged);
  }
}

export function makeSleighHQ(color = 0xc81e2d, accent = 0x2a6fdb, num = 1, { rider = true, look = LOOKS.you, scarf = 0xf2c14e, bake = true, reindeer = true } = {}) {
  const tx = textures();
  const root = new THREE.Group();
  const rig = new THREE.Group();
  root.add(rig);

  const paint = new THREE.MeshPhysicalMaterial({ color: new THREE.Color(color).multiplyScalar(0.78), roughness: 0.42, metalness: 0.0, envMapIntensity: 0.55, clearcoat: 0.9, clearcoatRoughness: 0.1, normalMap: tx.paintN, normalScale: new V2(0.12, 0.12) });
  const paintIn = new THREE.MeshStandardMaterial({ color: new THREE.Color(color).multiplyScalar(0.55), roughness: 0.6 });
  const gold = mat('gold', () => new THREE.MeshStandardMaterial({ color: 0xdcaa52, metalness: 1, roughness: 0.24 }));
  const goldLeaf = mat('goldLeaf', () => new THREE.MeshStandardMaterial({ color: 0xe8b85a, metalness: 0.9, roughness: 0.3, map: tx.decal, alphaTest: 0.35, transparent: false, polygonOffset: true, polygonOffsetFactor: -2 }));
  const iron = mat('iron', () => new THREE.MeshStandardMaterial({ color: 0x23262d, metalness: 0.85, roughness: 0.38 }));
  const steelShoe = mat('steelShoe', () => new THREE.MeshStandardMaterial({ color: 0xb9c0c8, metalness: 1, roughness: 0.18 }));
  const wood = mat('woodM', () => new THREE.MeshStandardMaterial({ map: tx.wood, roughness: 0.65 }));
  const velvet = mat('velvet', () => new THREE.MeshPhysicalMaterial({ color: 0x6a0f1c, map: tx.tuftAO, normalMap: tx.tuftN, normalScale: new V2(0.9, 0.9), roughness: 0.85, sheen: 1, sheenColor: new THREE.Color(0xff8a9a), sheenRoughness: 0.45 }));
  const leather = mat('leather', () => new THREE.MeshStandardMaterial({ color: 0x3b2116, roughness: 0.55 }));
  const plaid = mat('plaid', () => new THREE.MeshPhysicalMaterial({ map: tx.plaid, normalMap: tx.clothN, normalScale: new V2(0.6, 0.6), roughness: 0.95, sheen: 0.6, sheenColor: new THREE.Color(0xffffff), sheenRoughness: 0.8, side: THREE.DoubleSide }));
  const glass = mat('lampGlass', () => new THREE.MeshStandardMaterial({ color: 0xffe2a8, emissive: 0xffa53a, emissiveIntensity: 2.6, roughness: 0.1 }));

  const add = (geo, m, pos, rot) => { const o = new THREE.Mesh(geo, m); if (pos) o.position.set(...pos); if (rot) o.rotation.set(...rot); rig.add(o); return o; };

  // ---- body: two carved side panels, curved dash, curved back, floor
  const sideG = sidePanelGeo();
  const left = add(sideG, paint, [-W / 2, 0, 0]);
  rig.add(mirrorX(left));
  // painted gold pinstripe + scrollwork on both outer faces
  const decalG = new THREE.ShapeGeometry(silhouette, 6);
  decalG.rotateY(-Math.PI / 2);
  const decL = add(decalG, goldLeaf, [-W / 2 - T - 0.0125, 0, 0]);
  rig.add(mirrorX(decL));
  // inner faces are a darker satin (less glare inside the body)
  const innerG = new THREE.ShapeGeometry(silhouette, 4); innerG.rotateY(-Math.PI / 2);
  paintIn.side = THREE.DoubleSide;
  const inL = add(innerG, paintIn, [-W / 2 + 0.014, 0, 0]);
  rig.add(mirrorX(inL));

  add(bandGeo([[-0.95, 0.44], [-1.09, 0.6], [-1.2, 0.9], [-1.25, 1.18], [-1.24, 1.42]], 0.035, W), paint);   // dash
  add(bandGeo([[1.03, 0.44], [1.08, 0.75], [1.1, 1.04], [1.05, 1.25], [0.95, 1.31]], 0.035, W), paint);      // back
  // dash decoration: pinstripe frame following the curve + snowflake medallion
  {
    const dashPts = [[-1.0, 0.5], [-1.1, 0.62], [-1.2, 0.9], [-1.245, 1.16], [-1.245, 1.33]];
    const off = (z, y, d) => [z - d, y];
    for (const sx of [-0.47, 0.47]) {
      const c = new THREE.CatmullRomCurve3(dashPts.map(([z, y]) => { const [zz, yy] = off(z, y, 0.045); return new V(sx, yy, zz); }));
      add(new THREE.TubeGeometry(c, 20, 0.009, 4, false), gold);
    }
    for (const [z, y] of [dashPts[0], dashPts[4]]) {
      const [zz, yy] = off(z, y, 0.045);
      add(new THREE.CylinderGeometry(0.009, 0.009, 0.94, 5), gold, [0, yy, zz], [0, 0, Math.PI / 2]);
    }
    const med = new THREE.Group(); med.position.set(0, 0.92, -1.275); med.rotation.x = 0.22; rig.add(med);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.018, 8, 48), gold); med.add(ring);
    const disc = new THREE.Mesh(new THREE.CircleGeometry(0.15, 40), new THREE.MeshPhysicalMaterial({ color: 0xf5efe1, roughness: 0.35, clearcoat: 1 })); disc.rotation.y = Math.PI; disc.position.z = 0.003; med.add(disc);
    for (let k = 0; k < 6; k++) {
      const arm = new THREE.Group(); arm.rotation.z = (k * Math.PI) / 3; arm.position.z = -0.008; med.add(arm);
      const bar = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.22, 0.01), gold); arm.add(bar);
      for (const sy of [0.05, 0.075]) for (const sg of [-1, 1]) { const tw = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.045, 0.008), gold); tw.position.set(sg * 0.014, sy + 0.012, 0); tw.rotation.z = -sg * 0.75; arm.add(tw); tw.position.y = sy; }
    }
    const hub = new THREE.Mesh(new THREE.SphereGeometry(0.022, 10, 8), gold); hub.position.z = -0.01; med.add(hub);
  }
  add(new THREE.BoxGeometry(W, 0.04, 2.0), wood, [0, 0.46, 0.05]);                                          // floor
  // body sill moulding
  for (const sx of [-1, 1]) add(new THREE.BoxGeometry(0.05, 0.05, 2.05), gold, [sx * (W / 2 + T / 2), 0.43, 0.05]);

  // brass top rail following the panel edge
  const railPts = [...TOP.slice(1), [-1.29, 1.4]].map(([z, y]) => [z, y + 0.012]);
  for (const sx of [-1, 1]) {
    const c = new THREE.CatmullRomCurve3(railPts.map(([z, y]) => new V(sx * (W / 2 + T / 2), y, z)));
    add(new THREE.TubeGeometry(c, 56, 0.022, 6, false), gold);
  }
  // front scroll finials
  for (const sx of [-1, 1]) {
    const pts = [];
    for (let a = 0; a <= Math.PI * 3.2; a += 0.12) { const r = 0.11 * (1 - a / (Math.PI * 3.6)); pts.push(new V(sx * (W / 2 + T / 2), 1.5 + Math.sin(a) * r, -1.24 - Math.cos(a) * r + 0.11)); }
    add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 40, 0.02, 6, false), gold);
  }

  // ---- seat: wooden box, tufted velvet cushion & backrest
  add(new RoundedBoxGeometry(W - 0.02, 0.34, 0.74, 2, 0.03), wood, [0, 0.63, 0.55]);
  const cushion = add(new RoundedBoxGeometry(W - 0.08, 0.15, 0.7, 4, 0.06), velvet, [0, 0.87, 0.53]);
  cushion.geometry.attributes.uv && (cushion.material = velvet);
  const backG = bandGeo([[0.92, 0.9], [0.97, 1.08], [0.97, 1.22], [0.9, 1.3]], 0.12, W - 0.1, 30);
  add(backG, velvet, [0, 0, 0]);
  // brass buttons on the backrest
  for (let i = -2; i <= 2; i++) for (const [z, y] of [[0.905, 1.03], [0.905, 1.18]]) add(new THREE.SphereGeometry(0.018, 8, 6), gold, [i * 0.22 + (y > 1.1 ? 0.11 : 0), y, z]);

  // ---- runners: flat steel straps with a polished shoe, swan-neck front curl
  const runnerZ = (sx) => new THREE.CatmullRomCurve3([
    new V(sx, 0.3, 1.38), new V(sx, 0.12, 1.25), new V(sx, 0.045, 0.9), new V(sx, 0.04, -0.4), new V(sx, 0.05, -1.1),
    new V(sx, 0.18, -1.55), new V(sx, 0.48, -1.82), new V(sx, 0.86, -1.8), new V(sx, 1.02, -1.6), new V(sx, 0.94, -1.43), new V(sx, 0.8, -1.5), new V(sx, 0.83, -1.62)], false, 'catmullrom', 0.5);
  for (const sx of [-0.6, 0.6]) {
    const curve = runnerZ(sx);
    add(strapGeo(curve, 0.07, 0.04), iron);
    // polished shoe on the running surface
    const shoe = new THREE.CatmullRomCurve3([new V(sx, 0.022, 1.15), new V(sx, 0.02, 0.9), new V(sx, 0.019, -0.4), new V(sx, 0.028, -1.1), new V(sx, 0.12, -1.5)]);
    add(strapGeo(shoe, 0.074, 0.012, 40), steelShoe);
    // curved iron knees from runner up to the body sill
    for (const z of [-0.78, 0.05, 0.86]) {
      const kc = new THREE.CatmullRomCurve3([new V(sx, 0.05, z), new V(sx * 1.05, 0.17, z + 0.08), new V(sx * 1.04, 0.32, z + 0.04), new V(sx, 0.43, z - 0.04)]);
      add(new THREE.TubeGeometry(kc, 12, 0.024, 6, false), iron);
      add(new THREE.TorusGeometry(0.045, 0.012, 6, 16, Math.PI * 1.4), gold, [sx * 1.06, 0.25, z + 0.07], [0, Math.PI / 2, 0.4]);
    }
    // brace from runner curl back to the dash
    add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([new V(sx, 0.74, -1.78), new V(sx, 0.86, -1.55), new V(sx, 0.95, -1.32)]), 12, 0.018, 6, false), iron);
    // brass knob on the curl
    add(new THREE.SphereGeometry(0.045, 14, 10), gold, [sx, 0.83, -1.6]);
  }
  for (const z of [-0.78, 0.86]) add(new THREE.CylinderGeometry(0.02, 0.02, 1.2, 8), iron, [0, 0.18, z], [0, 0, Math.PI / 2]);

  // ---- carriage lamps on the dash corners
  for (const sx of [-1, 1]) {
    const lamp = new THREE.Group();
    lamp.position.set(sx * (W / 2 + 0.13), 1.18, -1.0);
    rig.add(lamp);
    const bracket = limb(new V(-sx * 0.12, -0.02, 0), new V(0, -0.02, 0), 0.012, gold); lamp.add(bracket);
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.04, 0.05, 12), gold); base.position.y = 0; lamp.add(base);
    const gl = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.048, 0.13, 12), glass); gl.position.y = 0.09; lamp.add(gl);
    for (let k = 0; k < 4; k++) { const post = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.13, 4), gold); const a = k * Math.PI / 2 + Math.PI / 4; post.position.set(Math.cos(a) * 0.05, 0.09, Math.sin(a) * 0.05); lamp.add(post); }
    const cap = new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.08, 12), gold); cap.position.y = 0.195; lamp.add(cap);
    const fin = new THREE.Mesh(new THREE.SphereGeometry(0.018, 8, 6), gold); fin.position.y = 0.25; lamp.add(fin);
  }

  // ---- strap of sleigh bells along each side
  for (const sx of [-1, 1]) {
    const x0 = sx * (W / 2 + T + 0.025);
    const strap = new THREE.CatmullRomCurve3([new V(x0, 0.72, 0.85), new V(x0, 0.64, 0.3), new V(x0, 0.62, -0.25), new V(x0, 0.66, -0.75)]);
    add(new THREE.TubeGeometry(strap, 20, 0.016, 5, false), leather);
    for (let k = 0; k <= 5; k++) {
      const p = strap.getPointAt(0.06 + k * 0.175);
      const bell = add(new THREE.SphereGeometry(0.042, 10, 7), gold, [p.x + sx * 0.02, p.y - 0.035, p.z]);
      const slot = new THREE.Mesh(new THREE.TorusGeometry(0.03, 0.006, 3, 10), iron); slot.rotation.y = Math.PI / 2; slot.position.set(sx * 0.03, -0.012, 0); bell.add(slot);
    }
  }

  // ---- rear: gold frame + race number roundel
  {
    const rear = new THREE.Group(); rear.position.set(0, 0.76, 1.115); rear.rotation.x = -0.12; rig.add(rear);
    const fr = new THREE.CatmullRomCurve3([new V(-0.48, -0.22, 0), new V(0.48, -0.22, 0), new V(0.5, 0.2, 0), new V(-0.5, 0.2, 0)], true, 'catmullrom', 0.05);
    rear.add(new THREE.Mesh(new THREE.TubeGeometry(fr, 32, 0.02, 5, true), gold));
    const cv = document.createElement('canvas'); cv.width = cv.height = 128;
    const x = cv.getContext('2d');
    x.fillStyle = '#f5efe1'; x.beginPath(); x.arc(64, 64, 62, 0, 7); x.fill();
    x.fillStyle = '#16202f'; x.font = 'italic 900 80px Georgia, serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(String(num), 64, 70);
    const nt = new THREE.CanvasTexture(cv); nt.colorSpace = THREE.SRGBColorSpace;
    const badge = new THREE.Mesh(new THREE.CircleGeometry(0.15, 32), new THREE.MeshPhysicalMaterial({ map: nt, roughness: 0.3, clearcoat: 1 })); badge.position.z = 0.01; rear.add(badge);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.155, 0.022, 8, 40), gold); ring.position.z = 0.01; rear.add(ring);
    for (const sx of [-1, 1]) { const cl = new THREE.Mesh(new THREE.TorusGeometry(0.07, 0.014, 6, 20, Math.PI * 1.6), gold); cl.position.set(sx * 0.3, 0, 0.012); cl.rotation.z = sx > 0 ? 0.6 : Math.PI - 0.6; rear.add(cl); }
  }

  // ---- plaid lap robe draped over the rider's knees and the sides
  {
    const g = new THREE.PlaneGeometry(1.36, 1.25, 18, 20);
    const p = g.attributes.position;
    const prof = new THREE.SplineCurve([new V2(0.3, 1.0), new V2(0.0, 1.1), new V2(-0.42, 1.17), new V2(-0.72, 1.07), new V2(-0.92, 0.96)]);
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), t = (p.getY(i) + 0.625) / 1.25;
      const q = prof.getPoint(1 - t);
      let y = q.y, xx = x;
      const ax = Math.abs(x);
      if (ax > 0.52) { const over = ax - 0.52; y -= over * 2.2; xx = Math.sign(x) * (0.56 + over * 0.12); }   // hangs over the side panels
      y += Math.sin(x * 9 + t * 4) * 0.012 + Math.sin(t * 17) * 0.008;                                           // soft folds
      p.setXYZ(i, xx, y, q.x);
    }
    g.computeVertexNormals();
    const robe = add(g, plaid);
    robe.userData.robe = true;
  }

  if (rider) {
    const r = makeRiderHQ(accent, look, scarf);
    r.position.set(0, -0.06, 0.24);
    rig.add(r);
    root.userData.rider = r;
  }

  if (reindeer) {
    const rd = makeReindeer();
    rd.position.set(0, 0, -3.5);
    rig.add(rd);
    root.userData.reindeer = rd;
    // wooden shafts from the dash to the harness, with brass ferrules
    for (const sx of [-1, 1]) {
      const a = new V(sx * 0.66, 0.98, -1.15), b = new V(sx * 0.4, 1.02, -3.55);
      add(limb(a, b, 0.028, wood).geometry, wood).position.copy(a).add(b).multiplyScalar(0.5);
      const sh = rig.children[rig.children.length - 1]; sh.quaternion.setFromUnitVectors(new V(0, 1, 0), b.clone().sub(a).normalize());
      for (const p of [a, b]) add(new THREE.CylinderGeometry(0.036, 0.036, 0.08, 10), gold, [p.x, p.y, p.z]).quaternion.copy(sh.quaternion);
      // traces (leather straps) hanging slightly
      const tr = new THREE.CatmullRomCurve3([new V(sx * 0.5, 0.82, -1.25), new V(sx * 0.42, 0.72, -2.4), new V(sx * 0.36, 0.95, -3.3)]);
      add(new THREE.TubeGeometry(tr, 16, 0.014, 4, false), leather);
    }
  }

  root.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  root.userData.rig = rig;
  if (bake) {
    const ru = root.userData.rider?.userData;
    const rdu = root.userData.reindeer?.userData;
    const animated = ru ? [root.userData.rider, ru.torso, ru.head, ...ru.arms.flatMap((a) => [a.shoulder, a.elbow])] : [];
    if (rdu) animated.push(rdu.body, rdu.head, ...rdu.legs.flatMap((l) => [l.hip, l.knee]));
    bakeStatic(rig, animated, new Set(ru ? [ru.scarf] : []));
  }
  return root;
}
