// Realistic snowy spruces: bark trunk + alpha-cut needle branch cards in drooping whorls.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { tileFbm, heightToNormalTex } from './models.js';

const V = THREE.Vector3;
let TX;
function rnd(seed) { let s = seed >>> 0 || 1; return () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; }; }

function textures() {
  if (TX) return TX;
  TX = {};
  // ---- bark: vertical fissures
  {
    const Wd = 128, Hd = 256;
    const n = tileFbm(128, [4, 8, 16, 32], 77);
    const h = new Float32Array(Wd * Hd);
    for (let y = 0; y < Hd; y++) for (let x = 0; x < Wd; x++) {
      const nv = n[((y >> 1) % 128) * 128 + x];
      const fiss = Math.abs(Math.sin(x * 0.32 + nv * 5)) ;
      h[y * Wd + x] = Math.pow(fiss, 0.6) * 0.8 + nv * 0.4;
    }
    const c = document.createElement('canvas'); c.width = Wd; c.height = Hd;
    const x = c.getContext('2d'); const img = x.createImageData(Wd, Hd);
    for (let i = 0; i < Wd * Hd; i++) { const k = 0.45 + h[i] * 0.55; img.data[i * 4] = 92 * k; img.data[i * 4 + 1] = 64 * k; img.data[i * 4 + 2] = 48 * k; img.data[i * 4 + 3] = 255; }
    x.putImageData(img, 0, 0);
    TX.bark = new THREE.CanvasTexture(c); TX.bark.colorSpace = THREE.SRGBColorSpace;
    TX.bark.wrapS = TX.bark.wrapT = THREE.RepeatWrapping; TX.bark.repeat.set(2, 3);
    // normal map needs a square tileable height: resample
    const hs = new Float32Array(128 * 128);
    for (let y = 0; y < 128; y++) for (let xx = 0; xx < 128; xx++) hs[y * 128 + xx] = h[(y * 2) * Wd + xx];
    TX.barkN = heightToNormalTex(hs, 128, 6); TX.barkN.repeat.set(2, 3);
  }
  // ---- branch card: stem, side twigs, needles, snow on top
  {
    const Wd = 128, Hd = 256;
    const c = document.createElement('canvas'); c.width = Wd; c.height = Hd;
    const x = c.getContext('2d');
    const R = rnd(9);
    const greens = ['#1d4a33', '#255c3f', '#2e6b4a', '#387a55', '#214f37', '#2a5f43'];
    const needle = (px, py, ang, len) => {
      x.strokeStyle = greens[Math.floor(R() * greens.length)];
      x.lineWidth = 1.6 + R() * 1.2;
      x.beginPath(); x.moveTo(px, py); x.lineTo(px + Math.cos(ang) * len, py + Math.sin(ang) * len); x.stroke();
    };
    const twig = (x0, y0, x1, y1, dens, sub = true) => {
      x.strokeStyle = '#4a3324'; x.lineWidth = sub ? 2 : 1.2; x.beginPath(); x.moveTo(x0, y0); x.lineTo(x1, y1); x.stroke();
      const L = Math.hypot(x1 - x0, y1 - y0), dir = Math.atan2(y1 - y0, x1 - x0);
      // side shoots make the bough read as a dense spray, not a feather
      if (sub) for (let t = 7; t < L - 4; t += 8) {
        const px = x0 + Math.cos(dir) * t, py = y0 + Math.sin(dir) * t, sl = (15 - (t / L) * 6) * (0.8 + R() * 0.4);
        for (const sd of [-1, 1]) { const a = dir + sd * (0.55 + R() * 0.25); twig(px, py, px + Math.cos(a) * sl, py + Math.sin(a) * sl, dens * 0.8, false); }
      }
      for (let t = 0; t < L; t += 1.3) {
        const px = x0 + Math.cos(dir) * t, py = y0 + Math.sin(dir) * t;
        const len = (8 + R() * 6) * (1 - (t / L) * 0.35) * dens;
        needle(px, py, dir + 0.9 + (R() - 0.5) * 0.5, len);
        needle(px, py, dir - 0.9 + (R() - 0.5) * 0.5, len);
        if (R() < 0.5) needle(px, py, dir + (R() - 0.5) * 0.6, len * 0.6);
      }
    };
    x.lineCap = 'round';
    // main stem from base (bottom) to tip (top)
    const twigs = [];
    const stem = (t) => [Wd / 2 + Math.sin(t * 3) * 4, Hd - 6 - t * (Hd - 18)];
    for (let k = 0; k < 11; k++) {
      const t = 0.08 + k * 0.08;
      const [sx, sy] = stem(t);
      const len = (52 - k * 4) * (0.8 + R() * 0.3);
      for (const side of [-1, 1]) {
        const ang = -Math.PI / 2 + side * (0.75 + R() * 0.2);
        const ex = sx + Math.cos(ang) * len, ey = sy + Math.sin(ang) * len;
        twig(sx, sy, ex, ey, 0.9); twigs.push([sx, sy, ex, ey]);
      }
    }
    { const [x0, y0] = stem(0), [x1, y1] = stem(1); twig(x0, y0, x1, y1, 1.15); }
    // snow settles in clumps along the tops of the twigs and the stem
    const snowStroke = (x0, y0, x1, y1, w) => {
      const L = Math.hypot(x1 - x0, y1 - y0), steps = Math.ceil(L / 3);
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        if (Math.sin(t * 9 + x0) > 0.55) continue;            // gaps between clumps
        const px = x0 + (x1 - x0) * t + (R() - 0.5) * 3, py = y0 + (y1 - y0) * t + (R() - 0.5) * 3;
        const r = w * (1 - t * 0.6) * (0.7 + R() * 0.5);
        const gr = x.createRadialGradient(px - r * 0.3, py - r * 0.4, 0.5, px, py, r);
        gr.addColorStop(0, '#ffffff'); gr.addColorStop(0.6, '#f1f6fc'); gr.addColorStop(1, 'rgba(205,220,238,0.95)');
        x.fillStyle = gr; x.beginPath(); x.ellipse(px, py, r * 1.25, r * 0.85, Math.atan2(y1 - y0, x1 - x0), 0, 7); x.fill();
      }
    };
    { const [x0, y0] = stem(0.05), [x1, y1] = stem(0.85); snowStroke(x0, y0, x1, y1, 7); }
    for (const tw of twigs) if (R() < 0.8) snowStroke(tw[0], tw[1], tw[0] + (tw[2] - tw[0]) * 0.7, tw[1] + (tw[3] - tw[1]) * 0.7, 5);
    TX.branch = new THREE.CanvasTexture(c); TX.branch.colorSpace = THREE.SRGBColorSpace;
    TX.branch.anisotropy = 4;
  }
  return TX;
}

// one bent card from the trunk out along `dir`, drooping; `roll` tilts it about its own axis
function cardGeo(base, dir, len, width, droop, roll) {
  const seg = 3;
  const pos = [], uv = [], nrm = [], col = [], idx = [];
  const side = new V().crossVectors(dir, new V(0, 1, 0)).normalize();
  const up = new V(0, 1, 0);
  const sideR = side.clone().multiplyScalar(Math.cos(roll)).addScaledVector(up, Math.sin(roll));
  for (let i = 0; i <= seg; i++) {
    const t = i / seg;
    const c = base.clone().addScaledVector(dir, len * t).addScaledVector(up, -droop * len * Math.pow(t, 1.6) + 0.06 * len * Math.pow(t, 3));
    const w = width * (0.55 + 0.45 * Math.sin(Math.min(1, t * 1.3) * Math.PI * 0.5)) * (1 - t * 0.25);
    for (const s of [-1, 1]) {
      const p = c.clone().addScaledVector(sideR, s * w / 2);
      pos.push(p.x, p.y, p.z);
      uv.push(s < 0 ? 0 : 1, t);
      // soft, rounded lighting: blend up with outward
      const n = up.clone().multiplyScalar(0.8).addScaledVector(dir, 0.55).normalize();
      nrm.push(n.x, n.y, n.z);
      const ao = 0.7 + 0.3 * t;            // a bit darker near the trunk
      col.push(ao, ao, ao);
    }
  }
  for (let i = 0; i < seg; i++) { const a = i * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  return g.toNonIndexed();
}

// returns { trunk, foliage, core } geometries for one spruce variant
export function makeSpruceHQ(seed, height = 9, radius = 2.7) {
  const R = rnd(seed * 97 + 13);
  const trunk = new THREE.CylinderGeometry(radius * 0.03, radius * 0.11, height * 0.84, 8, 1);
  trunk.translate(0, height * 0.42, 0);
  // dark inner cone so the tree reads dense, not see-through
  const core = new THREE.ConeGeometry(radius * 0.5, height * 0.8, 8, 1);
  core.translate(0, height * 0.54, 0);
  const cards = [];
  const tiers = 16;
  for (let t = 0; t < tiers; t++) {
    const f = t / (tiers - 1);
    const y = height * (0.16 + f * 0.8);
    const len = radius * (1.05 - f * 0.82) * (0.9 + R() * 0.2);
    const n = t > tiers - 3 ? 5 : t > tiers - 7 ? 7 : 8;
    const off = R() * Math.PI * 2;
    for (let b = 0; b < n; b++) {
      const a = off + (b / n) * Math.PI * 2 + (R() - 0.5) * 0.4;
      const dir = new V(Math.cos(a), 0, Math.sin(a));
      const base = new V(0, y, 0).addScaledVector(dir, radius * 0.05);
      const droop = 0.32 + (1 - f) * 0.25 + R() * 0.1;
      const w = len * 1.22;
      cards.push(cardGeo(base, dir, len, w, droop, 0.0));
      cards.push(cardGeo(base.clone().addScaledVector(new V(0, 1, 0), -0.12), dir, len * 0.92, w * 0.9, droop * 1.15, 0.75 * (R() < 0.5 ? 1 : -1)));
    }
  }
  // leader at the top
  cards.push(cardGeo(new V(0, height * 0.93, 0), new V(0.05, 1, 0).normalize(), height * 0.12, radius * 0.35, 0, 0));
  cards.push(cardGeo(new V(0, height * 0.93, 0), new V(0.05, 1, 0).normalize(), height * 0.12, radius * 0.35, 0, Math.PI / 2));
  const foliage = mergeGeometries(cards, false);
  return { trunk, foliage, core };
}

export function spruceMaterials() {
  const tx = textures();
  return {
    trunk: new THREE.MeshStandardMaterial({ map: tx.bark, normalMap: tx.barkN, roughness: 0.95 }),
    foliage: new THREE.MeshStandardMaterial({ map: tx.branch, alphaTest: 0.42, side: THREE.DoubleSide, vertexColors: true, roughness: 0.9 }),
    core: new THREE.MeshStandardMaterial({ color: 0x1c4430, roughness: 1 }),
  };
}
