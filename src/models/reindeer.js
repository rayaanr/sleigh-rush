// A reindeer in harness, with galloping legs. Forward is -Z.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { tileFbm, heightToNormalTex } from './models.js';

const V = THREE.Vector3, V2 = THREE.Vector2;
let FUR;
function furN() {
  if (!FUR) { FUR = heightToNormalTex(tileFbm(128, [32, 64, 128], 33), 128, 6); FUR.wrapS = FUR.wrapT = THREE.RepeatWrapping; FUR.repeat.set(4, 4); }
  return FUR;
}
function limb(a, b, r, mat) {
  const len = a.distanceTo(b);
  const m = new THREE.Mesh(new THREE.CapsuleGeometry(r, Math.max(0.01, len - r * 0.5), 4, 10), mat);
  m.position.copy(a).add(b).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(new V(0, 1, 0), b.clone().sub(a).normalize());
  return m;
}
const mats = {};
const M = (k, f) => mats[k] || (mats[k] = f());

const UP = new V(0, 1, 0);
const BROWN = new THREE.Color(0x7d5538), BACK = new THREE.Color(0x5a3b26), CREAM = new THREE.Color(0xe9dcc6), DARKC = new THREE.Color(0x40291b), HOOF = new THREE.Color(0x1c1612);
const sstep = THREE.MathUtils.smoothstep;
function paint(g, c) {
  const n = g.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return g;
}
/**
 * Skin a row of elliptical cross-sections into one smooth body part.
 * secs: [x, y, z, halfWidth, halfHeight]; colour(v along 0..1, s = -1 underside .. +1 top) -> THREE.Color
 */
function loft(secs, colour, seg = 14) {
  const pos = [], uv = [], col = [], idx = [], n = secs.length;
  const cs = secs.map((s) => new V(s[0], s[1], s[2]));
  for (let i = 0; i < n; i++) {
    const t = cs[Math.min(n - 1, i + 1)].clone().sub(cs[Math.max(0, i - 1)]).normalize();
    const side = new V().crossVectors(UP, t).normalize(), up2 = new V().crossVectors(t, side).normalize();
    for (let j = 0; j <= seg; j++) {
      const a = (j / seg) * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
      const p = cs[i].clone().addScaledVector(side, ca * secs[i][3]).addScaledVector(up2, sa * secs[i][4]);
      pos.push(p.x, p.y, p.z); uv.push(j / seg, i / (n - 1) * 2);
      const c = colour(i / (n - 1), sa, ca); col.push(c.r, c.g, c.b);
    }
  }
  for (let i = 0; i < n - 1; i++) for (let j = 0; j < seg; j++) {
    const a = i * (seg + 1) + j, b = a + 1, c = a + seg + 1, d = c + 1;
    idx.push(a, c, b, b, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  // make sure it faces outward, then close the seam in the shading
  const nr = g.attributes.normal, mid = Math.floor(n / 2) * (seg + 1);
  const out = new V(pos[mid * 3], pos[mid * 3 + 1], pos[mid * 3 + 2]).sub(cs[Math.floor(n / 2)]);
  if (out.dot(new V(nr.getX(mid), nr.getY(mid), nr.getZ(mid))) < 0) { for (let k = 0; k < idx.length; k += 3) { const t = idx[k + 1]; idx[k + 1] = idx[k + 2]; idx[k + 2] = t; } g.setIndex(idx); g.computeVertexNormals(); }
  const nn = g.attributes.normal;
  for (let i = 0; i < n; i++) {
    const a = i * (seg + 1), b = a + seg, x = nn.getX(a) + nn.getX(b), y = nn.getY(a) + nn.getY(b), z = nn.getZ(a) + nn.getZ(b), l = Math.hypot(x, y, z) || 1;
    nn.setXYZ(a, x / l, y / l, z / l); nn.setXYZ(b, x / l, y / l, z / l);
  }
  return g.toNonIndexed();
}
const xf = (g, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) => { g.applyMatrix4(new THREE.Matrix4().compose(new V(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new V(sx, sy, sz))); return g.index ? g.toNonIndexed() : g; };
const join = (list) => mergeGeometries(list.map((g) => { for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv', 'color'].includes(k)) g.deleteAttribute(k); return g; }), false);
const mix = (a, b, t) => a.clone().lerp(b, THREE.MathUtils.clamp(t, 0, 1));

export function makeReindeer() {
  // one fur material for the whole coat; brown, cream and dark areas are painted per vertex
  const fur = M('furVC', () => new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.96, normalMap: furN(), normalScale: new V2(1.1, 1.1) }));
  const antlerM = M('antler', () => new THREE.MeshStandardMaterial({ color: 0xcdb48e, roughness: 0.7 }));
  const gloss = M('gloss', () => new THREE.MeshPhysicalMaterial({ color: 0x120d0b, roughness: 0.18, clearcoat: 1 }));
  const leather = M('harness', () => new THREE.MeshStandardMaterial({ color: 0x9e1b24, roughness: 0.45 }));
  const gold = M('gold', () => new THREE.MeshStandardMaterial({ color: 0xdcaa52, metalness: 1, roughness: 0.25 }));
  const add = (parent, geo, mat) => { const m = new THREE.Mesh(geo, mat); parent.add(m); return m; };

  const root = new THREE.Group();          // whole animal (bobs)
  const body = new THREE.Group(); root.add(body);

  // ---- trunk: deep chest, tucked belly, rounded hindquarters. Cream belly and rump patch, darker back
  const trunkCol = (v, s) => {
    let c = mix(BROWN, BACK, sstep(s, 0.45, 0.95) * 0.8);
    c = mix(c, CREAM, sstep(-s, 0.5, 0.85) * 0.9);                      // belly
    c = mix(c, CREAM, sstep(0.16 - v, 0, 0.1) * sstep(s, -0.9, 0.3));  // rump patch
    return mix(c, CREAM, sstep(v, 0.86, 0.97) * sstep(-s, -0.4, 0.3)); // chest
  };
  const trunk = loft([
    [0, 1.12, 0.76, 0.02, 0.03], [0, 1.1, 0.7, 0.15, 0.17], [0, 1.08, 0.56, 0.255, 0.285], [0, 1.05, 0.34, 0.285, 0.305], [0, 1.02, 0.08, 0.29, 0.3],
    [0, 1.01, -0.18, 0.3, 0.33], [0, 1.02, -0.4, 0.295, 0.365], [0, 1.05, -0.56, 0.235, 0.33], [0, 1.09, -0.67, 0.14, 0.22], [0, 1.11, -0.72, 0.02, 0.04],
  ], trunkCol, 16);
  // ---- neck with a pale mane down the throat
  const neck = loft([
    [0, 0.96, -0.43, 0.15, 0.2], [0, 1.1, -0.57, 0.155, 0.235], [0, 1.26, -0.7, 0.13, 0.2], [0, 1.42, -0.8, 0.105, 0.15], [0, 1.55, -0.88, 0.092, 0.115], [0, 1.62, -0.92, 0.07, 0.08],
  ], (v, s) => mix(mix(BROWN, BACK, sstep(s, 0.5, 1) * 0.6), CREAM, sstep(-s, -0.15, 0.6) * (1 - v * 0.35)), 12);
  const tail = paint(new THREE.ConeGeometry(0.075, 0.2, 8), CREAM);
  add(body, join([trunk, neck, xf(tail, 0, 1.14, 0.78, 2.3)]), fur);

  // ---- head (separate pivot so it can nod): skull narrowing to a soft dark muzzle
  const head = new THREE.Group(); head.position.set(0, 1.6, -0.9); body.add(head);
  const skull = loft([
    [0, 0.03, 0.14, 0.02, 0.02], [0, 0.035, 0.08, 0.095, 0.1], [0, 0.03, -0.02, 0.118, 0.124], [0, -0.01, -0.14, 0.1, 0.1], [0, -0.05, -0.26, 0.078, 0.074], [0, -0.085, -0.36, 0.072, 0.066], [0, -0.1, -0.425, 0.052, 0.046], [0, -0.105, -0.45, 0.01, 0.01],
  ], (v, s) => mix(mix(BROWN, DARKC, sstep(v, 0.62, 0.86)), CREAM, sstep(-s, 0.3, 0.9) * sstep(0.7 - v, 0, 0.3) * 0.8), 12);
  const headParts = [skull];
  for (const sx of [-1, 1]) {
    const ear = paint(new THREE.ConeGeometry(0.055, 0.19, 8), BROWN);
    headParts.push(xf(ear, sx * 0.17, 0.115, 0.07, 0.35, 0, -sx * 1.15, 1, 1, 0.4));
    const inner = paint(new THREE.ConeGeometry(0.036, 0.13, 6), CREAM);
    headParts.push(xf(inner, sx * 0.165, 0.11, 0.058, 0.35, 0, -sx * 1.15, 1, 1, 0.3));
  }
  add(head, join(headParts), fur);
  const glossy = [xf(new THREE.SphereGeometry(0.042, 12, 10), 0, -0.085, -0.445, 0, 0, 0, 1.3, 0.9, 0.8)];
  for (const sx of [-1, 1]) glossy.push(xf(new THREE.SphereGeometry(0.027, 10, 8), sx * 0.106, 0.035, -0.09));
  add(head, join(glossy), gloss);
  // antlers: a sweeping main beam with tines
  const horn = [];
  for (const sx of [-1, 1]) {
    const beam = new THREE.CatmullRomCurve3([new V(sx * 0.06, 0.11, 0.03), new V(sx * 0.17, 0.33, 0.09), new V(sx * 0.26, 0.56, 0.0), new V(sx * 0.24, 0.76, -0.13), new V(sx * 0.16, 0.86, -0.22)]);
    horn.push(new THREE.TubeGeometry(beam, 16, 0.024, 6, false).toNonIndexed());
    for (const [t, dir, len] of [[0.22, new V(sx * 0.02, 0.4, -1), 0.19], [0.48, new V(sx * 0.3, 0.6, -0.7), 0.18], [0.7, new V(sx * 0.6, 0.6, 0.3), 0.15], [0.85, new V(-sx * 0.1, 0.7, -0.7), 0.11]]) {
      const p0 = beam.getPointAt(t), p1 = p0.clone().addScaledVector(dir.normalize(), len);
      horn.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([p0, p0.clone().lerp(p1, 0.5).add(new V(0, 0.02, 0)), p1]), 6, 0.015, 5, false).toNonIndexed());
    }
  }
  add(head, join(horn), antlerM);

  // ---- harness: collar with bells, girth strap, saddle pad
  const straps = [
    xf(new THREE.TorusGeometry(0.215, 0.04, 8, 24), 0, 1.2, -0.63, 0.95),
    xf(new THREE.TorusGeometry(0.325, 0.03, 6, 28), 0, 1.02, -0.14, 0, 0, 0, 0.98, 1.08, 1),
    xf(new RoundedBoxGeometry(0.4, 0.05, 0.32, 2, 0.02), 0, 1.36, -0.14),
  ];
  add(body, join(straps), leather);
  const bells = [xf(new THREE.SphereGeometry(0.045, 10, 8), 0, 1.41, -0.14)];
  for (let k = -3; k <= 3; k++) { const a = k * 0.34; bells.push(xf(new THREE.SphereGeometry(0.034, 10, 8), Math.sin(a) * 0.235, 1.2 - Math.cos(a) * 0.14 - 0.03, -0.66 - Math.cos(a) * 0.1)); }
  add(body, join(bells), gold);

  // ---- legs: muscled upper leg, slim cannon bone, cream sock, dark hoof. hip -> knee pivots gallop
  const legs = [];
  for (const [sx, z, front] of [[-0.17, -0.4, true], [0.17, -0.4, true], [-0.17, 0.46, false], [0.17, 0.46, false]]) {
    const hip = new THREE.Group(); hip.position.set(sx, 0.98, z); body.add(hip);
    const kz = front ? 0.02 : 0.09, top = front ? 0.1 : 0.135;
    const upper = loft([[0, 0.14, front ? -0.02 : -0.05, top * 0.7, top * 0.9], [0, 0.02, 0, top * 0.82, top * 1.15], [0, -0.16, kz * 0.4, top * 0.62, top * 0.8], [0, -0.33, kz * 0.85, 0.05, 0.058], [0, -0.42, kz, 0.047, 0.05], [0, -0.45, kz, 0.03, 0.03]],
      (v) => mix(BROWN, DARKC, sstep(v, 0.35, 0.9)), 9);
    add(hip, upper, fur);
    const knee = new THREE.Group(); knee.position.set(0, -0.42, kz); hip.add(knee);
    const fz = front ? -0.02 : -0.08;
    const lower = loft([[0, 0.03, 0, 0.04, 0.04], [0, 0, 0, 0.048, 0.052], [0, -0.1, fz * 0.3, 0.036, 0.04], [0, -0.3, fz * 0.8, 0.034, 0.038], [0, -0.36, fz * 0.92, 0.046, 0.05], [0, -0.4, fz, 0.047, 0.052], [0, -0.405, fz, 0.052, 0.06], [0, -0.47, fz - 0.012, 0.058, 0.07], [0, -0.475, fz - 0.012, 0.01, 0.01]],
      (v) => (v > 0.76 ? HOOF : v > 0.58 ? CREAM : DARKC), 9);
    add(knee, lower, fur);
    legs.push({ hip, knee, front, side: sx });
  }

  root.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  root.userData = { body, head, legs, phase: Math.random() * 6 };
  return root;
}

// gallop: rotary gait, faster with speed; tucked "flying" pose when airborne
const OFFS = [0, 0.7, 3.3, 4.0];
export function animateReindeer(rd, dt, speed, air) {
  const u = rd.userData;
  const freq = Math.min(3.4, speed / 9);
  u.phase += dt * freq * Math.PI * 2;
  const p = u.phase, run = Math.min(1, speed / 6);
  u.legs.forEach((l, i) => {
    const ph = p + OFFS[i];
    if (air) {
      l.hip.rotation.x = THREE.MathUtils.lerp(l.hip.rotation.x, l.front ? -0.9 : 0.8, 1 - Math.exp(-dt * 8));
      l.knee.rotation.x = THREE.MathUtils.lerp(l.knee.rotation.x, l.front ? 1.3 : -0.4, 1 - Math.exp(-dt * 8));
    } else {
      l.hip.rotation.x = Math.sin(ph) * 0.75 * run;
      l.knee.rotation.x = (l.front ? 1 : -0.6) * Math.max(0, Math.sin(ph + 1.2)) * 1.1 * run;
    }
  });
  u.body.position.y = air ? 0 : Math.abs(Math.sin(p)) * 0.07 * run;
  u.body.rotation.x = air ? -0.12 : Math.sin(p * 2) * 0.035 * run;
  u.head.rotation.x = air ? 0.25 : -Math.sin(p * 2) * 0.08 * run;
}
