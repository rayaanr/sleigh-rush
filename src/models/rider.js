// Seated sleigh rider: textured winter clothing, expressive face, per-racer looks, simple rig.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { heightToNormalTex, tileFbm } from './models.js';

const V = THREE.Vector3, V2 = THREE.Vector2;

// ------------------------------------------------------------ cloth textures
let TX;
function tex() {
  if (TX) return TX;
  TX = {};
  const S = 128;
  // puffer jacket: horizontal baffles with stitch seams
  {
    const h = new Float32Array(S * S);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const v = (y % 32) / 32;
      const puff = Math.sin(v * Math.PI);
      const stitch = (y % 32) < 2 && (x % 6) < 3 ? -0.25 : 0;
      h[y * S + x] = Math.pow(puff, 0.5) + stitch;
    }
    TX.quilt = heightToNormalTex(h, S, 4);
    TX.quilt.wrapS = TX.quilt.wrapT = THREE.RepeatWrapping;
  }
  // knit: vertical ribs of little V stitches
  {
    const h = new Float32Array(S * S);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const cx = x % 8, cy = y % 8;
      const vstitch = Math.abs(cx - 4) / 4;
      const row = Math.sin(((cy + vstitch * 4) / 8) * Math.PI * 2) * 0.5 + 0.5;
      h[y * S + x] = row * (1 - vstitch * 0.4) + ((x % 16) < 1 ? -0.4 : 0);
    }
    TX.knit = heightToNormalTex(h, S, 5);
    TX.knit.wrapS = TX.knit.wrapT = THREE.RepeatWrapping;
  }
  // fur: dense noise
  TX.fur = heightToNormalTex(tileFbm(S, [32, 64, 128], 17), S, 10);
  TX.fur.wrapS = TX.fur.wrapT = THREE.RepeatWrapping;
  // skin: faint pores
  TX.skin = heightToNormalTex(tileFbm(S, [64, 128], 23), S, 1.2);
  TX.skin.wrapS = TX.skin.wrapT = THREE.RepeatWrapping;
  return TX;
}

// ------------------------------------------------------------ looks
export const LOOKS = {
  you:   { skin: 0x9a6a48, hair: 0x18120e, hat: 'santa',   beard: false, brows: 0x18120e },
  nimal: { skin: 0x8a5a3c, hair: 0x15100c, hat: 'beanie',  beard: true,  beardC: 0x1a130f, brows: 0x15100c },
  priya: { skin: 0xa8734f, hair: 0x120d0a, hat: 'trapper', beard: false, brows: 0x120d0a, longHair: true },
  jake:  { skin: 0xdfa883, hair: 0x8a5a2b, hat: 'beanie',  beard: false, brows: 0x6b4423 },
  lena:  { skin: 0xe7b292, hair: 0xe0c27a, hat: 'santa',   beard: false, brows: 0xb08a4a, longHair: true },
  kenji: { skin: 0xe3b98f, hair: 0x101010, hat: 'trapper', beard: false, brows: 0x101010 },
  ana:   { skin: 0xc08a62, hair: 0x3b2316, hat: 'beanie',  beard: false, brows: 0x2a180f, longHair: true },
  omar:  { skin: 0xb27a52, hair: 0x1a120c, hat: 'santa',   beard: true,  beardC: 0x1d1510, brows: 0x1a120c },
};

function limb(a, b, r, mat) {
  const len = a.distanceTo(b);
  const m = new THREE.Mesh(new THREE.CapsuleGeometry(r, Math.max(0.01, len - r * 0.4), 4, 10), mat);
  m.position.copy(a).add(b).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(new V(0, 1, 0), b.clone().sub(a).normalize());
  return m;
}

// ------------------------------------------------------------ rider
export function makeRiderHQ(jacketColor = 0x2a6fdb, look = LOOKS.you, accentColor = 0xf2c14e) {
  const tx = tex();
  const g = new THREE.Group();

  const jc = new THREE.Color(jacketColor);
  const quiltN = tx.quilt.clone(); quiltN.needsUpdate = true; quiltN.repeat.set(3, 4);
  const jacket = new THREE.MeshPhysicalMaterial({ color: jc, roughness: 0.5, normalMap: quiltN, normalScale: new V2(0.9, 0.9), sheen: 0.4, sheenColor: jc.clone().lerp(new THREE.Color(1, 1, 1), 0.5), sheenRoughness: 0.4 });
  const jacketArm = jacket.clone(); jacketArm.normalMap = tx.quilt.clone(); jacketArm.normalMap.needsUpdate = true; jacketArm.normalMap.repeat.set(2, 3);
  const furN = tx.fur.clone(); furN.needsUpdate = true; furN.repeat.set(4, 2);
  const fur = new THREE.MeshStandardMaterial({ color: 0xf4efe6, roughness: 1, normalMap: furN, normalScale: new V2(1.2, 1.2) });
  const knitN = tx.knit.clone(); knitN.needsUpdate = true; knitN.repeat.set(8, 3);
  const knit = (c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.95, normalMap: knitN, normalScale: new V2(1, 1) });
  const skinN = tx.skin.clone(); skinN.needsUpdate = true; skinN.repeat.set(3, 3);
  const skin = new THREE.MeshPhysicalMaterial({ color: look.skin, roughness: 0.55, normalMap: skinN, normalScale: new V2(0.3, 0.3), sheen: 0.3, sheenColor: new THREE.Color(0xffd6c4), sheenRoughness: 0.6 });
  const hairM = new THREE.MeshStandardMaterial({ color: look.hair, roughness: 0.6, normalMap: furN, normalScale: new V2(0.6, 0.6) });
  const glove = new THREE.MeshStandardMaterial({ color: 0x23170f, roughness: 0.5 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x141820, roughness: 0.7 });

  // ---- torso: puffer jacket
  const torso = new THREE.Group(); torso.position.set(0, 0.98, 0); g.add(torso);
  const prof = [[0.001, 0.0], [0.27, 0.01], [0.35, 0.08], [0.39, 0.22], [0.4, 0.36], [0.38, 0.5], [0.33, 0.62], [0.22, 0.7], [0.12, 0.73], [0.001, 0.74]].map(([r, y]) => new V2(r, y));
  const body = new THREE.Mesh(new THREE.LatheGeometry(prof, 28), jacket);
  body.scale.set(1, 1, 0.8);
  torso.add(body);
  torso.rotation.x = -0.1;
  const zipPts = prof.filter((p) => p.y > 0.06 && p.y < 0.66).map((p) => new V(0, p.y, -p.x * 0.8 - 0.004));
  const zip = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(zipPts), 24, 0.01, 4, false), new THREE.MeshStandardMaterial({ color: 0x2a2f38, metalness: 0.6, roughness: 0.35 }));
  torso.add(zip);
  const pull = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.045, 0.01), new THREE.MeshStandardMaterial({ color: 0xc9ced6, metalness: 0.9, roughness: 0.25 }));
  pull.position.set(0, 0.58, -0.33 * 0.8 * 1.02 - 0.01); torso.add(pull);
  // chest logo patch (racer accent)
  const patch = new THREE.Mesh(new RoundedBoxGeometry(0.1, 0.06, 0.012, 2, 0.01), new THREE.MeshStandardMaterial({ color: accentColor, roughness: 0.6 }));
  patch.position.set(0.17, 0.5, -0.27); patch.rotation.y = 0.35; torso.add(patch);
  // fur-lined collar/hood rim
  const collar = new THREE.Mesh(new THREE.TorusGeometry(0.17, 0.075, 12, 28), fur);
  collar.rotation.x = Math.PI / 2 + 0.15; collar.position.set(0, 0.72, 0.02); torso.add(collar);
  const hood = new THREE.Mesh(new THREE.SphereGeometry(0.24, 20, 12, 0, Math.PI * 2, 0, Math.PI / 2), jacket);
  hood.scale.set(1, 0.5, 0.9); hood.rotation.x = Math.PI + 1.25; hood.position.set(0, 0.68, 0.2); torso.add(hood);

  // ---- legs (mostly under the lap robe)
  const pants = new THREE.MeshStandardMaterial({ color: 0x1d2433, roughness: 0.8 });
  for (const sx of [-0.15, 0.15]) {
    g.add(limb(new V(sx, 1.02, 0.02), new V(sx * 1.1, 1.13, -0.42), 0.12, pants));
    g.add(limb(new V(sx * 1.1, 1.13, -0.42), new V(sx * 1.1, 0.88, -0.6), 0.1, pants));
  }

  // ---- arms: shoulder -> elbow -> hand, each a pivot so we can animate
  const arms = [];
  for (const sx of [-1, 1]) {
    const shoulder = new THREE.Group(); shoulder.position.set(sx * 0.35, 0.6, 0.0); torso.add(shoulder);
    const upper = limb(new V(0, 0, 0), new V(sx * 0.06, -0.27, -0.14), 0.1, jacketArm); shoulder.add(upper);
    const elbow = new THREE.Group(); elbow.position.set(sx * 0.06, -0.27, -0.14); shoulder.add(elbow);
    const fore = limb(new V(0, 0, 0), new V(-sx * 0.15, -0.06, -0.24), 0.088, jacketArm); elbow.add(fore);
    const cuff = new THREE.Mesh(new THREE.TorusGeometry(0.085, 0.035, 8, 16), fur);
    cuff.position.set(-sx * 0.13, -0.052, -0.21); cuff.lookAt(elbow.localToWorld(new V(-sx * 0.3, -0.1, -0.45))); elbow.add(cuff);
    const hand = new THREE.Group(); hand.position.set(-sx * 0.16, -0.065, -0.27); elbow.add(hand);
    const mitt = new THREE.Mesh(new THREE.SphereGeometry(0.085, 16, 12), glove); mitt.scale.set(1, 0.75, 1.25); hand.add(mitt);
    const thumb = new THREE.Mesh(new THREE.CapsuleGeometry(0.03, 0.05, 4, 8), glove); thumb.position.set(sx * 0.06, 0.02, -0.03); thumb.rotation.set(0.4, 0, -sx * 0.6); hand.add(thumb);
    arms.push({ shoulder, elbow, sx, rest: { sx: shoulder.rotation.x, ex: elbow.rotation.x } });
  }

  // ---- scarf (knit, striped) + tail that flaps
  const scarfC = new THREE.Color(accentColor);
  const scarfM = knit(scarfC);
  const wrap = new THREE.Mesh(new THREE.TorusGeometry(0.15, 0.065, 10, 24), scarfM);
  wrap.rotation.x = Math.PI / 2; wrap.position.set(0, 0.78, 0.0); torso.add(wrap);
  const tailG = new THREE.PlaneGeometry(0.15, 0.85, 1, 12);
  tailG.translate(0, -0.42, 0); tailG.rotateX(-Math.PI / 2 + 0.3);
  const tail = new THREE.Mesh(tailG, new THREE.MeshStandardMaterial({ color: scarfC, roughness: 0.95, normalMap: knitN, side: THREE.DoubleSide }));
  tail.position.set(0.1, 0.77, 0.12); torso.add(tail);
  tail.userData.base = Float32Array.from(tailG.attributes.position.array);

  // ---- head
  const head = new THREE.Group(); head.position.set(0, 0.86, -0.01); torso.add(head);
  const skull = new THREE.Mesh(new THREE.SphereGeometry(0.2, 22, 16), skin);
  skull.scale.set(0.95, 1.08, 1); skull.position.y = 0.13; head.add(skull);
  const jaw = new THREE.Mesh(new THREE.SphereGeometry(0.16, 24, 16), skin); jaw.scale.set(1, 0.8, 1); jaw.position.set(0, 0.04, -0.03); head.add(jaw);
  const nose = new THREE.Mesh(new THREE.SphereGeometry(0.03, 14, 10), skin); nose.scale.set(0.85, 1.05, 1.25); nose.position.set(0, 0.11, -0.195); head.add(nose);
  for (const sx of [-1, 1]) {
    const ear = new THREE.Mesh(new THREE.SphereGeometry(0.045, 10, 8), skin); ear.scale.set(0.5, 1, 0.8); ear.position.set(sx * 0.19, 0.13, 0.01); head.add(ear);
    // eyes: white, iris, pupil, glint
    const eye = new THREE.Group(); eye.position.set(sx * 0.072, 0.16, -0.165); head.add(eye);
    const white = new THREE.Mesh(new THREE.SphereGeometry(0.034, 16, 12), new THREE.MeshPhysicalMaterial({ color: 0xf6f2ec, roughness: 0.2, clearcoat: 1 })); eye.add(white);
    const iris = new THREE.Mesh(new THREE.CircleGeometry(0.02, 20), new THREE.MeshStandardMaterial({ color: 0x4a2e1a, roughness: 0.35 })); iris.position.z = -0.0335; iris.rotation.y = Math.PI; eye.add(iris);
    const pupil = new THREE.Mesh(new THREE.CircleGeometry(0.011, 16), new THREE.MeshBasicMaterial({ color: 0x050505 })); pupil.position.z = -0.034; pupil.rotation.y = Math.PI; eye.add(pupil);
    const glint = new THREE.Mesh(new THREE.CircleGeometry(0.0055, 10), new THREE.MeshBasicMaterial({ color: 0xffffff })); glint.position.set(0.007, 0.008, -0.0345); glint.rotation.y = Math.PI; eye.add(glint);
    const lash = new THREE.Mesh(new THREE.TorusGeometry(0.034, 0.0045, 4, 16, Math.PI * 0.8), new THREE.MeshBasicMaterial({ color: 0x1a120e })); lash.position.set(0, 0.002, -0.006); lash.rotation.set(-0.35, 0, Math.PI * 0.1); eye.add(lash);
    // brows
    const brow = new THREE.Mesh(new RoundedBoxGeometry(0.06, 0.014, 0.018, 2, 0.006), new THREE.MeshStandardMaterial({ color: look.brows, roughness: 0.8 }));
    brow.scale.set(1.1, 1.3, 1); brow.position.set(sx * 0.076, 0.222, -0.168); brow.rotation.set(0.2, -sx * 0.25, -sx * 0.08); head.add(brow);
    // rosy cheeks from the cold
    const cheek = new THREE.Mesh(new THREE.CircleGeometry(0.03, 16), new THREE.MeshBasicMaterial({ color: 0xff8a7a, transparent: true, opacity: 0.1, depthWrite: false }));
    cheek.position.set(sx * 0.1, 0.085, -0.165); cheek.rotation.y = Math.PI + sx * 0.5; head.add(cheek);
  }
  // smile
  const smile = new THREE.Group(); smile.position.set(0, 0.056, -0.197); smile.rotation.x = 0.3; head.add(smile);
  {
    const ms = new THREE.Shape(); ms.moveTo(-0.05, 0.008); ms.quadraticCurveTo(0, -0.004, 0.05, 0.008); ms.quadraticCurveTo(0.03, -0.045, 0, -0.046); ms.quadraticCurveTo(-0.03, -0.045, -0.05, 0.008);
    const mouth = new THREE.Mesh(new THREE.ShapeGeometry(ms, 10), new THREE.MeshBasicMaterial({ color: 0x4a1416 })); mouth.rotation.y = Math.PI; smile.add(mouth);
    const ts = new THREE.Shape(); ts.moveTo(-0.042, 0.004); ts.quadraticCurveTo(0, -0.006, 0.042, 0.004); ts.lineTo(0.036, -0.012); ts.quadraticCurveTo(0, -0.02, -0.036, -0.012); ts.lineTo(-0.042, 0.004);
    const teeth = new THREE.Mesh(new THREE.ShapeGeometry(ts, 8), new THREE.MeshBasicMaterial({ color: 0xf7f3ea })); teeth.rotation.y = Math.PI; teeth.position.z = -0.002; smile.add(teeth);
  }
  // hair showing under the hat
  const hairCap = new THREE.Mesh(new THREE.SphereGeometry(0.205, 24, 12, 0, Math.PI * 2, 0, Math.PI * 0.55), hairM);
  hairCap.scale.set(0.98, 1.08, 1.03); hairCap.position.set(0, 0.14, 0.012); hairCap.rotation.x = 0.35; head.add(hairCap);
  if (look.longHair) {
    const back = new THREE.Mesh(new THREE.CapsuleGeometry(0.14, 0.18, 6, 14), hairM); back.position.set(0, 0.0, 0.1); back.scale.set(1.15, 1, 0.7); head.add(back);
  }
  if (look.beard) {
    const bm = new THREE.MeshStandardMaterial({ color: look.beardC, roughness: 0.9, normalMap: furN });
    const bG = new THREE.SphereGeometry(0.2, 24, 16, Math.PI, Math.PI, Math.PI * 0.45, Math.PI * 0.48);
    const beard = new THREE.Mesh(bG, bm); bm.side = THREE.DoubleSide;
    beard.scale.set(0.92, 1.0, 0.95); beard.position.set(0, 0.075, -0.045); head.add(beard);
    smile.position.z = -0.228; smile.position.y = 0.058;
    const mous = new THREE.Mesh(new THREE.CapsuleGeometry(0.02, 0.08, 4, 8), bm); mous.rotation.z = Math.PI / 2; mous.position.set(0, 0.085, -0.215); head.add(mous);
  }

  // ---- hats
  const gogMat = new THREE.MeshPhysicalMaterial({ color: 0xff9c3a, metalness: 0.95, roughness: 0.06, iridescence: 1, iridescenceIOR: 1.7 });
  const strapM = new THREE.MeshStandardMaterial({ color: 0x15171c, roughness: 0.6 });
  let gogY = 0.27;
  if (look.hat === 'santa') {
    const red = knit(0xc4202c);
    const c = new THREE.CatmullRomCurve3([new V(0, 0.27, 0.0), new V(0, 0.5, 0.04), new V(0, 0.6, 0.2), new V(0, 0.48, 0.38)]);
    const hg = new THREE.TubeGeometry(c, 28, 1, 18, false);
    const hp = hg.attributes.position;
    for (let i = 0; i < hp.count; i++) { const ring = Math.floor(i / 19) / 28; const pt = c.getPointAt(ring); const d = new V(hp.getX(i), hp.getY(i), hp.getZ(i)).sub(pt).setLength(0.205 * (1 - ring) + 0.025); hp.setXYZ(i, pt.x + d.x, pt.y + d.y, pt.z + d.z); }
    hg.computeVertexNormals();
    head.add(new THREE.Mesh(hg, red));
    const brim = new THREE.Mesh(new THREE.TorusGeometry(0.2, 0.06, 12, 32), fur); brim.rotation.x = Math.PI / 2; brim.position.y = 0.27; head.add(brim);
    const pom = new THREE.Mesh(new THREE.IcosahedronGeometry(0.075, 3), fur); pom.position.set(0, 0.45, 0.42); head.add(pom);
    gogY = 0.33;
  } else if (look.hat === 'beanie') {
    const bm = knit(new THREE.Color(accentColor).lerp(new THREE.Color(0x222833), 0.35));
    const dome = new THREE.Mesh(new THREE.SphereGeometry(0.215, 28, 16, 0, Math.PI * 2, 0, Math.PI * 0.55), bm); dome.scale.set(1, 1.05, 1.02); dome.position.y = 0.215; head.add(dome);
    const cuffH = new THREE.Mesh(new THREE.CylinderGeometry(0.222, 0.215, 0.075, 28, 1, true), bm); cuffH.position.y = 0.255; head.add(cuffH);
    const pom = new THREE.Mesh(new THREE.IcosahedronGeometry(0.07, 3), new THREE.MeshStandardMaterial({ color: 0xf6f1e8, roughness: 1, normalMap: furN })); pom.position.y = 0.46; head.add(pom);
    gogY = 0.3;
  } else {
    // trapper: fur-lined with ear flaps
    const shell = new THREE.MeshStandardMaterial({ color: 0x3a2a20, roughness: 0.7 });
    const dome = new THREE.Mesh(new THREE.SphereGeometry(0.22, 28, 16, 0, Math.PI * 2, 0, Math.PI * 0.55), shell); dome.scale.set(1, 1.0, 1.02); dome.position.y = 0.22; head.add(dome);
    const band = new THREE.Mesh(new THREE.TorusGeometry(0.215, 0.045, 10, 28), fur); band.rotation.x = Math.PI / 2; band.position.y = 0.262; head.add(band);
    for (const sx of [-1, 1]) { const flap = new THREE.Mesh(new RoundedBoxGeometry(0.06, 0.18, 0.15, 3, 0.03), fur); flap.position.set(sx * 0.205, 0.12, 0.03); flap.rotation.z = sx * 0.1; head.add(flap); }
    gogY = 0.31;
  }
  g.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  g.userData = { torso, head, arms, scarf: tail, throwT: 0 };
  return g;
}

// ------------------------------------------------------------ animation
export function animateRiderHQ(r, t, dt, { steer = 0, speed = 0, air = false } = {}) {
  const u = r.userData;
  // body leans into turns, head looks where you're steering
  u.torso.rotation.z = THREE.MathUtils.lerp(u.torso.rotation.z, -steer * 0.16, 1 - Math.exp(-dt * 8));
  u.torso.rotation.x = -0.1 - Math.min(0.15, speed / 300) + Math.sin(t * 1.6) * 0.012;   // tuck at speed + breathing
  u.head.rotation.y = THREE.MathUtils.lerp(u.head.rotation.y, -steer * 0.45, 1 - Math.exp(-dt * 6));
  u.head.rotation.x = air ? -0.15 : 0.05;
  // arms: brace when steering; right arm throws
  for (const a of u.arms) {
    const pull = steer * a.sx;
    a.shoulder.rotation.x = 0.1 + pull * 0.15;
    a.shoulder.rotation.z = air ? a.sx * 0.5 : 0;
    a.elbow.rotation.x = -pull * 0.1;
  }
  if (u.throwT > 0) {
    u.throwT = Math.max(0, u.throwT - dt);
    const k = 1 - u.throwT / 0.45;                               // 0 -> 1
    const arm = u.arms[1];
    const wind = k < 0.4 ? k / 0.4 : 1 - (k - 0.4) / 0.6;      // back, then whip forward
    arm.shoulder.rotation.x = k < 0.4 ? 0.1 + wind * 2.4 : 2.5 - (k - 0.4) / 0.6 * 3.4;
    arm.shoulder.rotation.z = 0.25 * Math.sin(k * Math.PI);
    arm.elbow.rotation.x = -wind * 0.9;
  }
  // scarf tail flaps with speed
  const p = u.scarf.geometry.attributes.position, b = u.scarf.userData.base;
  const kk = Math.min(1, speed / 45);
  for (let i = 0; i < p.count; i++) {
    const along = Math.min(1, Math.max(0, b[i * 3 + 2] / 0.85));
    p.setX(i, b[i * 3] + Math.sin(t * 15 + along * 6) * 0.09 * along * (0.3 + kk));
    p.setY(i, b[i * 3 + 1] + along * 0.38 * kk + Math.sin(t * 11 + along * 5) * 0.05 * along);
  }
  p.needsUpdate = true;
}
export function triggerThrow(r) { r.userData.throwT = 0.45; }
