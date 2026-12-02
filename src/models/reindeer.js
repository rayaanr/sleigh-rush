// A reindeer in harness, with galloping legs. Forward is -Z.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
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

export function makeReindeer() {
  const fur = M('fur', () => new THREE.MeshStandardMaterial({ color: 0x7a5236, roughness: 0.95, normalMap: furN(), normalScale: new V2(0.8, 0.8) }));
  const dark = M('dark', () => new THREE.MeshStandardMaterial({ color: 0x4a301f, roughness: 0.95, normalMap: furN() }));
  const cream = M('cream', () => new THREE.MeshStandardMaterial({ color: 0xe6d6bd, roughness: 1, normalMap: furN(), normalScale: new V2(1.2, 1.2) }));
  const antlerM = M('antler', () => new THREE.MeshStandardMaterial({ color: 0xcdb48e, roughness: 0.7 }));
  const hoofM = M('hoof', () => new THREE.MeshStandardMaterial({ color: 0x1f1813, roughness: 0.5 }));
  const nose = M('nose', () => new THREE.MeshPhysicalMaterial({ color: 0x1a1412, roughness: 0.25, clearcoat: 1 }));
  const eyeM = M('eye', () => new THREE.MeshPhysicalMaterial({ color: 0x0d0907, roughness: 0.1, clearcoat: 1 }));
  const leather = M('harness', () => new THREE.MeshStandardMaterial({ color: 0x9e1b24, roughness: 0.45 }));
  const gold = M('gold', () => new THREE.MeshStandardMaterial({ color: 0xdcaa52, metalness: 1, roughness: 0.25 }));

  const root = new THREE.Group();          // whole animal (bobs)
  const body = new THREE.Group(); root.add(body);

  // torso: deep chest, slimmer hindquarters, pale belly
  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.33, 0.85, 8, 16), fur);
  torso.rotation.x = Math.PI / 2; torso.position.set(0, 1.02, 0); torso.scale.set(1, 1, 0.92); body.add(torso);
  const chest = new THREE.Mesh(new THREE.SphereGeometry(0.36, 18, 14), fur); chest.position.set(0, 1.04, -0.42); body.add(chest);
  const rump = new THREE.Mesh(new THREE.SphereGeometry(0.32, 18, 14), fur); rump.position.set(0, 1.06, 0.5); body.add(rump);
  const belly = new THREE.Mesh(new THREE.CapsuleGeometry(0.25, 0.75, 6, 12), cream); belly.rotation.x = Math.PI / 2; belly.position.set(0, 0.86, 0.02); belly.scale.set(0.95, 1, 0.7); body.add(belly);
  const ruff = new THREE.Mesh(new THREE.SphereGeometry(0.27, 16, 12), cream); ruff.position.set(0, 0.98, -0.66); ruff.scale.set(0.95, 1.15, 0.8); body.add(ruff);
  const tail = new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.18, 8), cream); tail.position.set(0, 1.18, 0.8); tail.rotation.x = 2.2; body.add(tail);

  // neck
  const neck = limb(new V(0, 1.15, -0.55), new V(0, 1.55, -0.86), 0.16, fur); body.add(neck);
  const mane = limb(new V(0, 1.06, -0.7), new V(0, 1.42, -0.92), 0.13, cream); mane.scale.set(1, 1, 0.8); body.add(mane);

  // head (separate pivot so it can nod)
  const head = new THREE.Group(); head.position.set(0, 1.6, -0.9); body.add(head);
  const skull = new THREE.Mesh(new THREE.SphereGeometry(0.16, 18, 14), fur); skull.scale.set(0.92, 0.95, 1.15); head.add(skull);
  const snout = limb(new V(0, -0.03, -0.08), new V(0, -0.09, -0.34), 0.09, fur); head.add(snout);
  const muzzle = new THREE.Mesh(new THREE.SphereGeometry(0.085, 14, 10), dark); muzzle.position.set(0, -0.1, -0.36); muzzle.scale.set(1.05, 0.9, 1); head.add(muzzle);
  const nz = new THREE.Mesh(new THREE.SphereGeometry(0.04, 12, 10), nose); nz.position.set(0, -0.08, -0.44); nz.scale.set(1.3, 0.9, 0.8); head.add(nz);
  for (const sx of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.026, 10, 8), eyeM); eye.position.set(sx * 0.11, 0.03, -0.1); head.add(eye);
    const ear = new THREE.Mesh(new THREE.SphereGeometry(0.07, 10, 8), fur); ear.scale.set(0.45, 1.25, 0.25); ear.position.set(sx * 0.15, 0.1, 0.05); ear.rotation.z = -sx * 1.0; head.add(ear);
    // antlers: a sweeping main beam with tines
    const beam = new THREE.CatmullRomCurve3([new V(sx * 0.06, 0.13, 0.02), new V(sx * 0.16, 0.32, 0.08), new V(sx * 0.24, 0.52, 0.0), new V(sx * 0.22, 0.7, -0.12), new V(sx * 0.15, 0.78, -0.2)]);
    head.add(new THREE.Mesh(new THREE.TubeGeometry(beam, 16, 0.025, 6, false), antlerM));
    for (const [t, dir, len] of [[0.25, new V(sx * 0.02, 0.4, -1), 0.17], [0.5, new V(sx * 0.3, 0.6, -0.7), 0.16], [0.72, new V(sx * 0.6, 0.6, 0.3), 0.13], [0.86, new V(-sx * 0.1, 0.7, -0.7), 0.1]]) {
      const p0 = beam.getPointAt(t), p1 = p0.clone().addScaledVector(dir.normalize(), len);
      const tine = new THREE.CatmullRomCurve3([p0, p0.clone().lerp(p1, 0.5).add(new V(0, 0.02, 0)), p1]);
      head.add(new THREE.Mesh(new THREE.TubeGeometry(tine, 6, 0.016, 5, false), antlerM));
    }
  }

  // harness: collar with bells, girth strap, saddle pad
  const collar = new THREE.Mesh(new THREE.TorusGeometry(0.21, 0.045, 8, 24), leather); collar.position.set(0, 1.28, -0.66); collar.rotation.x = 1.05; body.add(collar);
  for (let k = -3; k <= 3; k++) {
    const a = k * 0.32;
    const b = new THREE.Mesh(new THREE.SphereGeometry(0.035, 10, 8), gold);
    b.position.set(Math.sin(a) * 0.24, 1.28 - Math.cos(a) * 0.2 * 0.5 - 0.05, -0.7 - Math.cos(a) * 0.06); body.add(b);
  }
  const girth = new THREE.Mesh(new THREE.TorusGeometry(0.35, 0.035, 6, 28), leather); girth.position.set(0, 1.0, -0.12); girth.scale.set(1, 1.05, 1); body.add(girth);
  const pad = new THREE.Mesh(new RoundedBoxGeometry(0.42, 0.06, 0.34, 2, 0.03), leather); pad.position.set(0, 1.37, -0.12); body.add(pad);
  const pom = new THREE.Mesh(new THREE.SphereGeometry(0.05, 10, 8), gold); pom.position.set(0, 1.43, -0.12); body.add(pom);

  // legs: hip -> knee pivots so they can gallop
  const legs = [];
  for (const [sx, z, front] of [[-0.19, -0.42, true], [0.19, -0.42, true], [-0.18, 0.45, false], [0.18, 0.45, false]]) {
    const hip = new THREE.Group(); hip.position.set(sx, 0.98, z); body.add(hip);
    hip.add(limb(new V(0, 0, 0), new V(0, -0.42, front ? 0.02 : 0.08), front ? 0.085 : 0.1, fur));
    const knee = new THREE.Group(); knee.position.set(0, -0.42, front ? 0.02 : 0.08); hip.add(knee);
    knee.add(limb(new V(0, 0, 0), new V(0, -0.42, front ? -0.02 : -0.08), 0.05, dark));
    const sock = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.055, 0.07, 10), cream); sock.position.set(0, -0.37, front ? -0.02 : -0.07); knee.add(sock);
    const hoof = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.065, 0.07, 10), hoofM); hoof.position.set(0, -0.44, front ? -0.03 : -0.09); knee.add(hoof);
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
