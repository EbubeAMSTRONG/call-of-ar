// One continuous 3D shot behind the page. Scrolling moves it between sections; clicking fires.
import { THREE, makeBlaster, makeDrone } from '../models.js';
import { wave, MATCH_MS, MAX_PLAYERS } from '../rules.js';

const $ = id => document.getElementById(id);
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const FLARE = 0xff5a1f, INK = 0x15181a, SHELL = 0xeef0ea;
const COLORS = ['#ff5a1f', '#eef0ea', '#15181a', '#ff5a1f', '#eef0ea'], RIMS = ['', '#15181a', '#ff5a1f', '#eef0ea', '#15181a'];
const HERO = 0, PHONE = 1, BOTS = 2, FRIENDS = 3, START = 4;
const sections = [...document.querySelectorAll('section')];
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const smooth = v => (v = clamp(v), v * v * (3 - 2 * v));
const rand = (a, b) => a + Math.random() * (b - a);
const pick = list => list[Math.floor(Math.random() * list.length)];

const renderer = new THREE.WebGLRenderer({ canvas: $('scene'), alpha: true, antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(40, 1, .1, 60);
camera.position.z = 6;
const sun = new THREE.DirectionalLight(0xffffff, 2.8);
sun.position.set(-3, 5, 6);
scene.add(sun, new THREE.HemisphereLight(0xffffff, 0x59493f, 2.2));

const halfH = 6 * Math.tan(Math.PI / 9);
let halfW = 2, fit = 1, W = 1, H = 1;
function resize() {
  W = innerWidth; H = innerHeight;
  renderer.setSize(W, H, false);
  camera.aspect = W / H;
  camera.updateProjectionMatrix();
  halfW = halfH * camera.aspect;
  fit = Math.min(1, halfW / 2.1);
}
addEventListener('resize', resize);
resize();

/* ---------- effects: debris, rings, beams, streaks ---------- */
const dummy = new THREE.Object3D();
const debris = new THREE.InstancedMesh(new THREE.TetrahedronGeometry(.06), new THREE.MeshStandardMaterial({ roughness: .5 }), 420);
debris.frustumCulled = false;
const bits = Array.from({ length: 420 }, () => ({ life: 0, p: new THREE.Vector3(), v: new THREE.Vector3(), r: new THREE.Vector3(), size: 1 }));
bits.forEach((_, i) => debris.setColorAt(i, new THREE.Color([SHELL, INK, FLARE][i % 3])));
scene.add(debris);
let nextBit = 0;

const pool = (n, make) => { const all = Array.from({ length: n }, () => { const m = make(); m.visible = false; scene.add(m); return m; }); let i = 0; return { all, next: () => all[i++ % n] }; };
const rings = pool(8, () => new THREE.Mesh(new THREE.RingGeometry(.93, 1, 8), new THREE.MeshBasicMaterial({ transparent: true, side: THREE.DoubleSide })));
const beams = pool(10, () => new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 6).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ transparent: true })));

function burst(at, count, power = 1) {
  for (let i = 0; i < count; i++) {
    const b = bits[nextBit++ % bits.length];
    b.life = rand(.7, 1.5); b.size = rand(.5, 2.2);
    b.p.copy(at); b.v.randomDirection().multiplyScalar(rand(1, 5) * power); b.r.randomDirection().multiplyScalar(9);
  }
  const ring = rings.next();
  ring.position.copy(at); ring.userData = { life: 1, power }; ring.visible = true;
  ring.material.color.set(stage() === BOTS ? FLARE : SHELL);
}
function beam(from, to) {
  const m = beams.next();
  m.position.lerpVectors(from, to, .5);
  m.lookAt(to);
  m.userData = { life: 1, length: from.distanceTo(to) };
  m.material.color.set(stage() === BOTS ? FLARE : SHELL);
  m.visible = true;
}
const STREAKS = 160;
const streaks = new THREE.InstancedMesh(new THREE.BoxGeometry(.012, .012, 1), new THREE.MeshBasicMaterial({ color: FLARE, transparent: true, opacity: 0 }), STREAKS);
streaks.frustumCulled = false;
const lines = Array.from({ length: STREAKS }, () => { const a = rand(0, 6.28), r = rand(2.2, 8); return { x: Math.cos(a) * r, y: Math.sin(a) * r, z: rand(-40, 6) }; });
scene.add(streaks);

/* ---------- blaster ---------- */
const gun = makeBlaster(), rig = new THREE.Group();
rig.add(gun);
scene.add(rig);
gun.children[10].visible = false; // the aiming bead only makes sense when looking down the sight
// Where each part drifts to when the blaster comes apart, in the order makeBlaster adds them.
const APART = [[0, .1, 0], [0, -.12, 0], [0, -.17, .12], [0, -.17, -.06], [0, 0, .42], [0, .02, -.3], [0, .02, -.52], [0, .3, .02], [0, .3, .02], [0, .38, .02], [0, .32, -.16]];
const parts = gun.children.filter(m => m !== gun.userData.flash).map((mesh, i) => {
  const cell = gun.userData.cells.indexOf(mesh);
  return { mesh, home: mesh.position.clone(), out: cell < 0 ? new THREE.Vector3(...APART[i]) : new THREE.Vector3(-.3, 0, (5.5 - cell) * .045) };
});
let recoil = 0;
const muzzle = new THREE.Vector3();

/* ---------- drones ---------- */
const drones = Array.from({ length: 7 }, (_, i) => {
  const mesh = makeDrone(i >= 6);
  mesh.visible = false;
  scene.add(mesh);
  return { mesh, on: false, wait: 0, size: 0, at: new THREE.Vector3(), full: i >= 6 ? 2.2 : 1.15, seed: i * 1.7 };
});
let squad = '';
function deploy(key, list) {
  if (key === squad) return;
  const fighting = squad[0] === 'w' && key[0] === 'w';
  squad = key;
  let i = 0;
  for (const d of drones) {
    if (d.on && d.size > .3 && fighting && !calm) { shootAt(d); d.size = 0; }
    d.on = list.includes(d);
    d.slot = d.on ? i++ : 0;
    d.count = list.length;
    if (d.on && (fighting || d.size < .05)) { d.wait = calm ? 0 : .15 + d.slot * .09; d.size = 0; d.at.set(rand(-3, 3), rand(-2, 2), -30); }
  }
}
function droneSpot(d, t, out) {
  if (squad === 'hero') return out.set(Math.sin(t * .5 + d.seed * 2.1) * halfW * .72, Math.cos(t * .7 + d.seed * 3) * halfH * .34 + .45, -.4 + Math.sin(t * .4 + d.seed) * .9);
  const a = d.slot / d.count * Math.PI * 2 + t * .45;
  const boss = d.full > 1.2;
  return out.set(Math.cos(a) * halfW * (boss ? .5 : .66), Math.sin(a) * halfH * (boss ? .16 : .42) + .3, Math.sin(a + 1) * .8 - .4);
}
function shootAt(d) {
  beam(muzzle, d.at);
  burst(d.at, d.full > 1.2 ? 70 : 32, d.full > 1.2 ? 1.5 : 1);
}

/* ---------- phones ---------- */
function screenTexture(i) {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 240;
  const g = c.getContext('2d');
  const fill = (color, ...r) => { g.fillStyle = color; g.fillRect(...r); };
  fill('#eef0ea', 0, 0, 512, 240);
  g.fillStyle = '#ff5a1f'; // a rival, head and shoulders
  g.beginPath(); g.arc(256, 92, 30, 0, 7); g.fill();
  g.beginPath(); g.roundRect(202, 130, 108, 140, 40); g.fill();
  for (const [x, y, w, h] of [[176, 116, 44, 9], [292, 116, 44, 9], [251, 40, 9, 44], [251, 156, 9, 44]]) fill('#15181a', x, y, w, h);
  fill('#15181a', 24, 24, 110, 16); fill('#ff5a1f', 24, 24, 110 - i * 22, 16);
  g.fillStyle = '#15181a'; g.beginPath(); g.arc(452, 184, 34, 0, 7); g.fill();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}
function makePhone(i) {
  const s = new THREE.Shape(), w = .78, h = .39, r = .09;
  s.moveTo(-w + r, -h).lineTo(w - r, -h).quadraticCurveTo(w, -h, w, -h + r).lineTo(w, h - r).quadraticCurveTo(w, h, w - r, h).lineTo(-w + r, h).quadraticCurveTo(-w, h, -w, h - r).lineTo(-w, -h + r).quadraticCurveTo(-w, -h, -w + r, -h);
  const body = new THREE.Mesh(new THREE.ExtrudeGeometry(s, { depth: .06, bevelThickness: .015, bevelSize: .015, bevelSegments: 2 }), new THREE.MeshStandardMaterial({ color: INK, roughness: .4, metalness: .3 }));
  body.position.z = -.06;
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(1.46, .69), new THREE.MeshBasicMaterial({ map: screenTexture(i) }));
  screen.position.z = .018;
  const lens = new THREE.Mesh(new THREE.CylinderGeometry(.075, .075, .05, 20).rotateX(Math.PI / 2), new THREE.MeshStandardMaterial({ color: SHELL, roughness: .3 }));
  lens.position.set(-.58, .2, -.09);
  const lens2 = lens.clone();
  lens2.position.x = -.36;
  const g = new THREE.Group();
  g.add(body, screen, lens, lens2);
  g.visible = false;
  scene.add(g);
  return { mesh: g, size: 0, kick: 0 };
}
const phones = Array.from({ length: MAX_PLAYERS }, (_, i) => makePhone(i));
let players = 0, nextShot = 0;

/* ---------- giant letters: they widen near the crosshair and get knocked by shots ---------- */
const letters = [];
for (const line of document.querySelectorAll('h1 span')) {
  const text = line.textContent;
  line.textContent = '';
  for (const ch of text) {
    const el = document.createElement('i');
    el.textContent = ch;
    line.append(el);
    letters.push({ el, x: 0, y: 0, r: 0, vx: 0, vy: 0, vr: 0, w: 125 });
  }
}
// Rest positions, measured without the moving widths, so the swell cannot chase itself.
function measure() {
  for (const l of letters) { l.el.style.cssText = ''; }
  for (const l of letters) { const b = l.el.getBoundingClientRect(); l.cx = b.left + b.width / 2; l.cy = b.top + scrollY + b.height / 2; }
}
measure();
document.fonts.ready.then(measure);
addEventListener('resize', measure);

/* ---------- aiming and firing ---------- */
const mouse = { x: 0, y: 0, used: -9 }, aim = new THREE.Vector2(.2, .2), aim3 = new THREE.Vector3();
let now = 0, downed = 0;
const setMouse = e => { mouse.x = e.clientX / W * 2 - 1; mouse.y = 1 - e.clientY / H * 2; mouse.used = now; };
addEventListener('pointermove', e => { if (e.pointerType === 'mouse') { setMouse(e); $('cross').style.opacity = 1; } });
document.documentElement.addEventListener('pointerleave', () => { $('cross').style.opacity = 0; });
addEventListener('click', e => { if (!e.target.closest('a')) { setMouse(e); fire(mouse.x, mouse.y); } });

const probe = new THREE.Vector3();
function droneUnder(x, y) {
  let best = null, near = .17;
  for (const d of drones) if (d.on && d.size > .5) {
    probe.copy(d.at).project(camera);
    const gap = Math.hypot((probe.x - x) * camera.aspect, probe.y - y) / (d.full > 1.2 ? 2 : 1);
    if (gap < near) { near = gap; best = d; }
  }
  return best;
}
const worldAt = (x, y, z, out) => { out.set(x, y, .5).unproject(camera).sub(camera.position); return out.multiplyScalar((z - camera.position.z) / out.z).add(camera.position); };
function fire(x, y) {
  if (stage() !== HERO && stage() !== BOTS) return;
  aim.set(x, y);
  poseRig(pos);
  recoil = 1;
  const d = droneUnder(x, y);
  if (d) {
    shootAt(d);
    d.size = 0; d.wait = 1.3; d.at.set(rand(-6, 6), 4, -30);
    $('downed').hidden = false;
    $('downed').textContent = `${++downed} ${downed === 1 ? 'drone' : 'drones'} down`;
  } else { const p = worldAt(x, y, -2, new THREE.Vector3()); beam(muzzle, p); burst(p, 7, .5); }
  if (calm) return;
  const px = (x + 1) / 2 * W, py = (1 - y) / 2 * H;
  for (const l of letters) {
    const dx = l.cx - px, dy = l.cy - scrollY - py, f = Math.exp(-(dx * dx + dy * dy) / (W * W * .02));
    l.vx += Math.sign(dx) * f * 900; l.vy += (dy > 0 ? 1 : -1) * f * 700; l.vr += rand(-1, 1) * f * 420;
  }
}

/* ---------- scroll position ---------- */
let pos = 0; // 0 = hero ... 4 = start, fractions are transitions
const stage = () => Math.round(pos);
let rects = [];
function readScroll() {
  rects = sections.map(s => s.getBoundingClientRect());
  let p = 0;
  for (let i = 1; i < rects.length; i++) p += clamp((H - rects[i].top) / (H * .62));
  return p;
}
const through = i => clamp(-rects[i].top / Math.max(1, rects[i].height - H));

const eyeM = new THREE.Matrix4(), UP = new THREE.Vector3(0, 1, 0), e = new THREE.Euler();
const poses = sections.map(() => ({ p: new THREE.Vector3(), q: new THREE.Quaternion(), s: 1 }));
function poseRig(at) {
  worldAt(aim.x, aim.y, -2.5, aim3);
  const wide = W > 760, short = H < 520, set = (i, x, y, z, s) => { poses[i].p.set(x, y, z); poses[i].s = s; };
  const point = i => poses[i].q.setFromRotationMatrix(eyeM.lookAt(poses[i].p, aim3, UP));
  const turnTo = (i, x, y, z) => poses[i].q.setFromEuler(e.set(x, y, z));
  const p1 = through(PHONE), sway = calm ? 0 : Math.sin(now * .8);
  set(HERO, halfW * (wide ? .52 : .3), -halfH * (wide ? .42 : .36) + sway * .04, 1.3, 1.9 * Math.max(fit, .62)); point(HERO);
  set(PHONE, wide ? halfW * .12 : 0, short ? .35 : wide ? .02 : .3, .6, (wide ? 1.75 : 1.9) * fit); turnTo(PHONE, .12 + (p1 - .5) * .5, Math.PI / 2 + (p1 - .5) * 1.7, 0);
  set(BOTS, halfW * .16, -halfH * (wide ? .44 : .3), wide ? 2.4 : 1.4, wide ? 1.1 : .75); point(BOTS);
  set(FRIENDS, 0, -halfH * 2.4, 2, 1); turnTo(FRIENDS, .6, 0, 0);
  const low = wide && H <= 760; // the QR code sits beside the button here, so the blaster moves up
  set(START, halfW * (low ? .56 : wide ? .42 : .3), low ? .7 : wide ? -.35 : .75, .4, (low ? 1.8 : 2.5) * fit); turnTo(START, .16 + sway * .04, Math.PI * .72 + aim.x * .35, -.08);
  const i = Math.min(Math.floor(at), 3), f = smooth(at - i), a = poses[i], b = poses[i + 1];
  rig.position.lerpVectors(a.p, b.p, f);
  rig.quaternion.slerpQuaternions(a.q, b.q, f);
  rig.scale.setScalar(a.s + (b.s - a.s) * f);
  rig.updateMatrixWorld(true);
  gun.localToWorld(muzzle.set(0, .02, -.8));
}

const diamond = r => `polygon(50% calc(50% - ${r}px), calc(50% + ${r}px) 50%, 50% calc(50% + ${r}px), calc(50% - ${r}px) 50%)`;
let shownWave = 0, velocity = 0, introShot = calm, last = 0;
const spot = new THREE.Vector3(), mid = new THREE.Vector3(), tail = new THREE.Vector3();

function frame(ms) {
  const dt = Math.min(.05, (ms - last) / 1000 || .016), t = calm ? 2 : ms / 1000;
  last = ms; now = ms / 1000;
  const goal = readScroll(), before = pos;
  pos = calm ? goal : pos + (goal - pos) * (1 - Math.exp(-dt * 9));
  velocity += ((pos - before) / dt - velocity) * .12;
  const st = stage();

  // Colour change: a diamond, the shape in the middle of the game's icon, opens over the old colour.
  const from = Math.min(Math.floor(pos + .0005), 4), to = Math.min(from + 1, 4), open = clamp(pos - from), full = (W + H) / 2 + 2;
  $('bg').style.background = COLORS[from];
  $('iris').style.background = COLORS[to]; $('rim').style.background = RIMS[to];
  $('iris').style.clipPath = diamond(from === to ? 0 : calm ? Math.round(open) * full : smooth(open) * full);
  $('rim').style.clipPath = diamond(from === to || calm ? 0 : smooth(open * 1.35) * full);
  document.body.classList.toggle('dark', st === BOTS);
  document.body.classList.toggle('firing', st === HERO || st === BOTS);
  document.body.classList.toggle('last', st === START);

  // Aim: the mouse, or the nearest drone while nobody is steering.
  const manual = now - mouse.used < 4, prey = drones.find(d => d.on && d.size > .5);
  let ax = mouse.x, ay = mouse.y;
  if (!manual) { if (prey) { probe.copy(prey.at).project(camera); ax = probe.x; ay = probe.y; } else ax = Math.sin(t * .6) * .4, ay = 0; }
  const ease = 1 - Math.exp(-dt * (manual ? 14 : 4));
  aim.x += (ax - aim.x) * ease; aim.y += (ay - aim.y) * ease;
  $('cross').style.transform = `translate(${(mouse.x + 1) / 2 * W}px, ${(1 - mouse.y) / 2 * H}px)`;
  $('cross').classList.toggle('locked', !!droneUnder(mouse.x, mouse.y));
  if (!introShot && now > 2.6 && st === HERO && prey) { introShot = true; if (!manual) { probe.copy(prey.at).project(camera); fire(probe.x, probe.y); $('downed').hidden = true; downed = 0; } }

  // Letters
  if (rects[HERO].bottom > 0) {
    const px = (aim.x + 1) / 2 * W, py = (1 - aim.y) / 2 * H;
    for (const l of letters) {
      const dx = l.cx - px, dy = l.cy - scrollY - py;
      const want = calm ? 50 : 50 + 62 * Math.exp(-(dx * dx) / (W * W * .012) - (dy * dy) / (H * H * .05));
      l.w += (want - l.w) * (1 - Math.exp(-dt * 6));
      l.vx += (-l.x * 130 - l.vx * 9) * dt; l.vy += (-l.y * 130 - l.vy * 9) * dt; l.vr += (-l.r * 130 - l.vr * 9) * dt;
      l.x += l.vx * dt; l.y += l.vy * dt; l.r += l.vr * dt;
      l.el.style.fontStretch = l.w.toFixed(1) + '%';
      l.el.style.transform = `translate(${l.x.toFixed(1)}px, ${l.y.toFixed(1)}px) rotate(${l.r.toFixed(1)}deg)`;
    }
  }
  const p1 = through(PHONE);
  document.querySelector('#phone h2 span:last-child').style.fontStretch = 50 + smooth(Math.sin(p1 * Math.PI)) * (W > 760 ? 75 : 40) + '%';

  // Blaster
  recoil *= Math.exp(-dt * 11);
  poseRig(pos);
  gun.position.z = recoil * .14; gun.rotation.x = recoil * .16;
  gun.userData.flash.visible = recoil > .55;
  gun.userData.flash.scale.setScalar(1 + recoil);
  const apart = smooth(Math.min(p1 / .35, (1 - p1) / .2)) * (1 - clamp(Math.abs(pos - PHONE)));
  for (const p of parts) p.mesh.position.copy(p.home).addScaledVector(p.out, apart);

  // Drones: the same wave sizes the game uses.
  if (st === HERO) deploy('hero', drones.slice(0, 3));
  else if (st === BOTS) {
    const n = Math.min(5, Math.floor(through(BOTS) * 5) + 1), w = wave(n);
    deploy('w' + n, w.boss ? [drones[6], ...drones.slice(0, w.drones - 1)] : drones.slice(0, w.drones));
    if (n !== shownWave) {
      shownWave = n;
      $('waveNum').textContent = n;
      $('waveInfo').textContent = w.boss ? 'Heavy drone' : `${w.drones} drones`;
      if (!calm) $('waveNum').animate([{ fontStretch: '125%', transform: 'translateY(-18%) rotate(-7deg)' }, { fontStretch: '50%', transform: 'none' }], { duration: 650, easing: 'cubic-bezier(.2,1.5,.4,1)' });
    }
  } else deploy('', []);
  for (const d of drones) {
    if (d.on && (d.wait -= dt) <= 0) {
      d.at.lerp(droneSpot(d, t, spot), calm ? 1 : 1 - Math.exp(-dt * 4));
      d.size += (1 - d.size) * (1 - Math.exp(-dt * 5));
    } else if (!d.on) { d.size *= Math.exp(-dt * 9); d.at.z -= dt * 14; }
    d.mesh.visible = d.size > .02;
    d.mesh.position.copy(d.at);
    d.mesh.scale.setScalar(d.size * d.full * Math.max(fit, .6));
    d.mesh.rotation.set(-aim.y * .4, aim.x * .5, Math.sin(t * 1.3 + d.seed) * .22);
    for (const r of d.mesh.userData.rotors) r.rotation.y = t * 38;
  }

  // Phones gather, circle and trade shots; the clock runs down with the scroll.
  const p3 = through(FRIENDS), here = st === FRIENDS;
  const joined = here ? Math.min(MAX_PLAYERS, 2 + Math.floor(p3 * 5)) : 0;
  if (joined && joined !== players) $('roomInfo').textContent = `${joined} players`;
  players = joined;
  const left = Math.round(MATCH_MS / 1000 * (1 - smooth(p3)));
  $('clock').textContent = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
  const rx = Math.min(halfW * (W > 760 ? .66 : .45), 2.5);
  phones.forEach((f, i) => {
    f.size += ((i < joined ? 1 : 0) - f.size) * (1 - Math.exp(-dt * 6));
    f.kick *= Math.exp(-dt * 7);
    const a = i / MAX_PLAYERS * 6.283 * (joined === 2 ? 2 : joined === 3 ? 4 / 3 : 1);
    f.a = f.a === undefined || f.size < .02 ? a : f.a + (a - f.a) * (1 - Math.exp(-dt * 5));
    const o = f.a + t * .32 + p3 * 3.2 + .5;
    f.mesh.visible = f.size > .02;
    f.mesh.position.set(Math.cos(o) * rx, Math.sin(o) * -.6 + (W > 760 ? .5 : .1) + (1 - f.size) * -3 + Math.sin(t * 1.6 + i) * .05, Math.sin(o) * 1.7 - .3);
    mid.set(f.mesh.position.x * 2, f.mesh.position.y * 1.6, f.mesh.position.z * 2 + 1.2); // screens face the players, outside the circle
    f.mesh.lookAt(mid);
    f.mesh.rotateZ(f.kick * .5);
    f.mesh.scale.setScalar(Math.max(.001, f.size) * (1 + f.kick * .15) * Math.max(fit, .58));
  });
  if (here && !calm && now > nextShot && p3 > .02 && p3 < 1) {
    nextShot = now + rand(.45, .8);
    const live = phones.filter(f => f.size > .8), a = pick(live), b = pick(live.filter(f => f !== a));
    if (a && b) { beam(a.mesh.position, b.mesh.position); burst(b.mesh.position, 9, .55); b.kick = pick([-1, 1]); }
  }

  // Effects
  bits.forEach((b, i) => {
    if (b.life > 0) { b.life -= dt; b.v.multiplyScalar(Math.exp(-dt * 1.4)); b.v.y -= dt * 3.5; b.p.addScaledVector(b.v, dt); }
    dummy.position.copy(b.p);
    dummy.rotation.set(b.r.x * b.life, b.r.y * b.life, b.r.z * b.life);
    dummy.scale.setScalar(b.life > 0 ? b.size * fit * Math.min(1, b.life * 2) : 0);
    dummy.updateMatrix();
    debris.setMatrixAt(i, dummy.matrix);
  });
  debris.instanceMatrix.needsUpdate = true;
  for (const r of rings.all) if (r.visible) {
    r.userData.life -= dt * 2.4;
    r.visible = r.userData.life > 0;
    r.scale.setScalar((1 - r.userData.life ** 3) * 1.5 * r.userData.power * fit + .05);
    r.rotation.z += dt * 2;
    r.material.opacity = Math.max(0, r.userData.life);
  }
  for (const b of beams.all) if (b.visible) {
    b.userData.life -= dt * 5;
    b.visible = b.userData.life > 0;
    b.scale.set(.028 * b.userData.life, .028 * b.userData.life, b.userData.length);
  }
  const rush = clamp(1 - Math.abs(pos - BOTS) * 1.3);
  streaks.visible = rush > 0 && !calm;
  if (streaks.visible) {
    streaks.material.opacity = rush * .75;
    const speed = 9 + Math.abs(velocity) * 40;
    dummy.rotation.set(0, 0, 0);
    lines.forEach((l, i) => {
      l.z += speed * dt;
      if (l.z > 7) l.z -= 47;
      dummy.position.set(l.x, l.y, l.z); dummy.scale.set(1, 1, speed * .09);
      dummy.updateMatrix();
      streaks.setMatrixAt(i, dummy.matrix);
    });
    streaks.instanceMatrix.needsUpdate = true;
  }
  camera.position.x = calm ? 0 : aim.x * .22; camera.position.y = calm ? 0 : aim.y * .12;
  camera.lookAt(tail.set(0, 0, 0));
  camera.rotation.z += clamp(velocity * .05, -.12, .12);
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
