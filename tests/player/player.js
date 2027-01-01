// Draws a player whose every movement is known: a toy of the maker, with real hands. He stands in for a webcam.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { FILM, moment } from './story.js';

const size = Number(new URLSearchParams(location.search).get('size') ?? 1);
const W = FILM.width * size;
const H = FILM.height * size;
const FINGERS = ['index-finger', 'middle-finger', 'ring-finger', 'pinky-finger'];
const CHAINS = [
  ['thumb-metacarpal', 'thumb-phalanx-proximal', 'thumb-phalanx-distal', 'thumb-tip'],
  ...FINGERS.map((f) =>
    ['metacarpal', 'phalanx-proximal', 'phalanx-intermediate', 'phalanx-distal', 'tip'].map((joint) => `${f}-${joint}`),
  ),
];

const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setSize(W, H);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x15181c);
const camera = new THREE.PerspectiveCamera(38, W / H, 0.05, 5);
camera.position.z = 0.75;
scene.add(new THREE.HemisphereLight(0xffffff, 0x30343c, 1.5));
const key = new THREE.DirectionalLight(0xfff1e0, 2.8);
key.position.set(-0.7, 0.8, 1);
scene.add(key);
const rim = new THREE.DirectionalLight(0xbfd4ff, 1.6);
rim.position.set(0.9, 0.4, -0.5);
scene.add(rim);

const load = async (file) => (await new GLTFLoader().loadAsync(new URL(file, import.meta.url).href)).scene;

/* ---------- hands ---------- */
const skin = new THREE.MeshStandardMaterial({ color: 0xdfa884, roughness: 0.6 });
const hands = {};
for (const side of ['left', 'right']) {
  const root = await load(`./hand-${side}.glb`);
  const bones = {};
  root.traverse((o) => {
    if (o.name) bones[o.name] = o;
    if (o.isMesh) {
      o.material = skin;
      o.frustumCulled = false;
    }
  });
  // the model keeps every joint beside the others, but a finger only folds if each joint carries the next one
  root.updateMatrixWorld(true);
  for (const chain of CHAINS) {
    let parent = bones.wrist;
    for (const joint of chain) {
      parent.attach(bones[joint]);
      parent = bones[joint];
    }
  }
  const rest = Object.fromEntries(Object.entries(bones).map(([name, bone]) => [name, bone.quaternion.clone()]));
  const group = new THREE.Group();
  group.add(root);
  scene.add(group);
  hands[side] = { side, mirror: side === 'left' ? -1 : 1, group, bones, rest };
}

const X = new THREE.Vector3(1, 0, 0);
const Y = new THREE.Vector3(0, 1, 0);
const Z = new THREE.Vector3(0, 0, 1);
const spare = new THREE.Quaternion();
function bend({ bones, rest }, name, x, y = 0, z = 0) {
  const { quaternion } = bones[name];
  quaternion.copy(rest[name]);
  quaternion
    .multiply(spare.setFromAxisAngle(Y, y))
    .multiply(spare.setFromAxisAngle(Z, z))
    .multiply(spare.setFromAxisAngle(X, x));
}

/** `pinch` and `curl` from 0 to 1. The thumb's angles were searched for, so that it meets the index finger. */
function pose(hand, { pinch, curl }) {
  FINGERS.forEach((finger, i) => {
    const c = Math.max(curl, pinch * (i ? 0.1 * i : 0.642));
    bend(hand, `${finger}-phalanx-proximal`, c * -1.35);
    bend(hand, `${finger}-phalanx-intermediate`, c * -1.6);
    bend(hand, `${finger}-phalanx-distal`, c * -1.1);
  });
  const k = Math.max(pinch, curl * 0.75);
  bend(hand, 'thumb-metacarpal', k * -0.221, hand.mirror * k * 0.141, hand.mirror * k * -0.09);
  bend(hand, 'thumb-phalanx-proximal', k * -0.711);
  bend(hand, 'thumb-phalanx-distal', k * -0.102);
}

const a = new THREE.Vector3();
const b = new THREE.Vector3();
/** Puts the palm, or the spot where two fingers meet, at x, y of the picture: 0 to 1 from the top left. */
function place({ group, bones, mirror }, { x, y, tilt = 0, yaw = 0, by }) {
  group.rotation.set(0, mirror * (Math.PI / 2) + yaw, Math.PI + tilt, 'ZYX');
  group.position.set(0, 0, 0);
  group.updateMatrixWorld(true);
  const points =
    by === 'pinch' ? ['thumb-tip', 'index-finger-tip'] : ['wrist', ...FINGERS.map((f) => `${f}-phalanx-proximal`)];
  a.set(0, 0, 0);
  for (const name of points) a.add(bones[name].getWorldPosition(b));
  a.divideScalar(points.length);
  const tall = 2 * camera.position.z * Math.tan((camera.fov * Math.PI) / 360);
  group.position.set((x - 0.5) * tall * camera.aspect - a.x, (0.5 - y) * tall - a.y, -a.z);
  group.updateMatrixWorld(true);
}

/* ---------- the toy ---------- */
const UPPER = 0.5;
const LOWER = 0.53;
const DOWN = new THREE.Vector3(0, -1, 0);
const toy = new THREE.Group();
const model = await load('./toy.glb');
const parts = Object.fromEntries(
  ['body', 'head', 'upperL', 'upperR', 'lowerL', 'lowerR'].map((name) => [name, model.getObjectByName(name)]),
);
toy.add(...Object.values(parts));
toy.scale.setScalar(0.205);
toy.position.set(0, -0.315, -0.28);
scene.add(toy);

const aim = new THREE.Vector3();
const out = new THREE.Vector3();
const elbow = new THREE.Vector3();
/** Bends an arm so that it ends at a wrist; it grows a little when the wrist is far away, as toys may. */
function arm(s, wrist) {
  const sign = s === 'L' ? 1 : -1;
  const upper = parts[`upper${s}`];
  const lower = parts[`lower${s}`];
  upper.position.set(sign * 0.7, 1, 0);
  if (wrist) toy.worldToLocal(aim.copy(wrist)).sub(upper.position);
  else aim.set(sign * 0.12, -0.95, 0.25);
  const far = aim.length();
  const grow = Math.max(1, far / (UPPER + LOWER - 0.03));
  const d = Math.min(far, (UPPER + LOWER) * grow - 0.01);
  aim.normalize();
  out.set(sign * 0.9, -0.55, -0.35);
  out.addScaledVector(aim, -out.dot(aim)).normalize();
  const [u, l] = [UPPER * grow, LOWER * grow];
  const c = Math.min(1, Math.max(-1, (u * u + d * d - l * l) / (2 * u * d)));
  elbow
    .copy(aim)
    .multiplyScalar(u * c)
    .addScaledVector(out, u * Math.sqrt(1 - c * c));
  upper.quaternion.setFromUnitVectors(DOWN, out.copy(elbow).normalize());
  lower.position.copy(upper.position).add(elbow);
  lower.quaternion.setFromUnitVectors(DOWN, aim.multiplyScalar(d).sub(elbow).normalize());
  upper.scale.set(1, grow, 1);
  lower.scale.set(1, grow, 1);
}

/* ---------- the picture ---------- */
const page = Object.assign(document.createElement('canvas'), { width: W, height: H });
const ink = page.getContext('2d');
document.body.append(page);

/** Draws one moment of the story. */
function draw(time, grip) {
  const now = moment(time, grip);
  for (const side of ['left', 'right']) {
    const wanted = now[side];
    const hand = hands[side];
    hand.group.visible = !!wanted;
    if (wanted) {
      pose(hand, wanted);
      place(hand, wanted);
    }
    arm(side === 'left' ? 'L' : 'R', wanted && hand.bones.wrist.getWorldPosition(b));
  }
  parts.head.position.set(0, 1.82, 0.02);
  parts.head.rotation.set(-0.06 + now.nod * 0.12, 0, 0);
  renderer.render(scene, camera);
}

const grain = Object.assign(document.createElement('canvas'), { width: 256, height: 256 });
{
  const c = grain.getContext('2d');
  const dots = c.createImageData(256, 256);
  for (let i = 0, seed = 1; i < dots.data.length; i += 4) {
    seed = (seed * 16807) % 2147483647;
    dots.data.fill(seed % 256, i, i + 3);
    dots.data[i + 3] = 26;
  }
  c.putImageData(dots, 0, 0);
}

/**
 * One picture as a cheap webcam in a dim room takes it: smeared over its exposure, and grainy. The blocks in the top
 * corner are the picture's number, so that a test can tell them apart.
 */
window.show = (time, { number, exposure = 1 / 50, steps = 5, noise = true, grip } = {}) => {
  for (let i = 0; i < steps; i++) {
    draw(time + exposure * ((i + 0.5) / steps - 0.5), grip);
    ink.globalAlpha = 1 / (i + 1);
    ink.drawImage(renderer.domElement, 0, 0);
  }
  ink.globalAlpha = 1;
  if (noise) {
    const shift = (time * 7919) % 256;
    ink.fillStyle = ink.createPattern(grain, 'repeat');
    ink.save();
    ink.translate(-shift, -((shift * 3) % 256));
    ink.fillRect(0, 0, W + 256, H + 256);
    ink.restore();
  }
  if (number !== undefined)
    for (let i = 0; i < 10; i++) {
      ink.fillStyle = (number >> i) & 1 ? '#fff' : '#000';
      ink.fillRect(i * 8 * size, 0, 8 * size, 8 * size);
    }
  return page;
};
/** The same as a JPEG, in base64. */
window.picture = (time, number, grip) => window.show(time, { number, grip }).toDataURL('image/jpeg', 0.7).split(',')[1];

/**
 * The right hand alone on black, mirrored as on the page, closing in `steps` pictures side by side; and where its 21
 * joints are in each of them, in hundredths of a hand from the middle of the palm. The first page plays with it.
 */
window.closing = (steps = 8, cell = 200) => {
  const strip = Object.assign(document.createElement('canvas'), { width: cell * steps, height: cell });
  const c = strip.getContext('2d');
  const hand = hands.right;
  const joints = ['wrist', ...CHAINS[0], ...CHAINS.slice(1).flatMap((chain) => chain.slice(1))];
  toy.visible = hands.left.group.visible = false;
  hand.group.visible = true;
  scene.background.set(0x000000);
  const poses = [];
  for (let i = 0; i < steps; i++) {
    pose(hand, { pinch: 0, curl: 0.06 + (0.94 * i) / (steps - 1) });
    place(hand, { x: 0.5, y: 0.52, tilt: -0.1, yaw: 0.35 });
    renderer.render(scene, camera);
    const at = joints.map((name) => {
      const p = hand.bones[name].getWorldPosition(new THREE.Vector3()).project(camera);
      return [((1 - p.x) * W) / 2, ((1 - p.y) * H) / 2]; // mirrored
    });
    const palm = [0, 5, 9, 13, 17].map((k) => at[k]);
    const middle = [0, 1].map((k) => palm.reduce((sum, p) => sum + p[k] / 5, 0));
    const length = Math.hypot(at[9][0] - at[0][0], at[9][1] - at[0][1]);
    poses.push({
      length,
      at: at.flatMap(([x, y]) => [x - middle[0], y - middle[1]].map((v) => Math.round((v / length) * 100))),
    });
    const side = length * 3.4; // the picture shows this much around the palm
    c.save();
    c.translate(cell * (i + 1), 0);
    c.scale(-1, 1);
    c.drawImage(renderer.domElement, W - middle[0] - side / 2, middle[1] - side * 0.56, side, side, 0, 0, cell, cell);
    c.restore();
  }
  return { picture: strip.toDataURL('image/webp', 0.82).split(',')[1], poses: poses.map((p) => p.at) };
};
window.show(3);
document.documentElement.dataset.ready = '';
