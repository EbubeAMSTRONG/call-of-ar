import { THREE, makeBlaster, makeDrone } from './models.js';
import * as rules from './rules.js';
import * as net from './net.js';
import { makeSteady } from './steady.js';
import { loadVision, look, personInCrosshair } from './vision.js';

const $ = id => document.getElementById(id);
const cam = $('cam');
const MAG = 24, SHOT_MS = 160, RELOAD_MS = 1300, ZOOM = 1.6;
const store = { get: k => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch {} } };
const show = screen => { document.body.dataset.screen = screen; };
const screenIs = s => document.body.dataset.screen === s;
const text = (id, s) => { const e = $(id); if (e.textContent !== String(s)) e.textContent = s; };

// ---------- 3D ----------
const renderer = new THREE.WebGLRenderer({ canvas: $('gl'), alpha: true, antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
const scene = new THREE.Scene(), eye = new THREE.PerspectiveCamera(62, 1, .05, 60);
eye.rotation.order = 'YXZ';
const sun = new THREE.DirectionalLight(0xffffff, 2.6);
sun.position.set(2, 5, 3);
scene.add(eye, sun, new THREE.HemisphereLight(0xffffff, 0x59493f, 2.2));
const blaster = makeBlaster();
eye.add(blaster);

const LONG_SIDE = Math.tan(THREE.MathUtils.degToRad(31));
function resize() {
  renderer.setSize(innerWidth, innerHeight, false);
  eye.aspect = innerWidth / innerHeight;
  // A phone camera sees about 62 degrees along its long side, whichever way it is held.
  eye.fov = 2 * THREE.MathUtils.radToDeg(Math.atan(LONG_SIDE / Math.max(1, eye.aspect)));
  eye.updateProjectionMatrix();
}
addEventListener('resize', resize);
resize();

// ---------- Where the phone points ----------
const target = new THREE.Quaternion(), euler = new THREE.Euler(), Z = new THREE.Vector3(0, 0, 1);
const lens = new THREE.Quaternion(-Math.SQRT1_2, 0, 0, Math.SQRT1_2), spin = new THREE.Quaternion();
const steady = makeSteady();
let hasMotion = false, movedAt = 0;
addEventListener('deviceorientation', e => {
  if (e.alpha === null || e.beta === null) return;
  hasMotion = true;
  const r = THREE.MathUtils.degToRad;
  euler.set(r(e.beta), r(e.alpha), -r(e.gamma), 'YXZ');
  target.setFromEuler(euler).multiply(lens).multiply(spin.setFromAxisAngle(Z, -r(screen.orientation?.angle ?? 0)));
  target.fromArray(steady(target.toArray(), (e.timeStamp - movedAt) / 1000));
  movedAt = e.timeStamp;
});
// Without motion sensors (a computer), drag to look around.
let dragYaw = 0, dragPitch = 0;
$('gl').addEventListener('pointermove', e => {
  if (hasMotion || !e.buttons) return;
  dragYaw += e.movementX * .005;
  dragPitch = Math.max(-1.4, Math.min(1.4, dragPitch + e.movementY * .005));
  target.setFromEuler(euler.set(dragPitch, dragYaw, 0, 'YXZ'));
});
const forward = new THREE.Vector3();
const yaw = () => Math.atan2(-forward.x, -forward.z);

// ---------- Sound ----------
let audio;
function sound(from, to, secs, type = 'sawtooth', vol = .12) {
  if (!audio) return;
  const t = audio.currentTime, o = audio.createOscillator(), g = audio.createGain();
  o.type = type;
  o.frequency.setValueAtTime(from, t);
  o.frequency.exponentialRampToValueAtTime(to, t + secs);
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(.001, t + secs);
  o.connect(g).connect(audio.destination);
  o.start(t);
  o.stop(t + secs);
}
const buzz = p => navigator.vibrate?.(p);

// ---------- Game state ----------
let mode = null, link = null, state = null, detector = null, wakeLock = null;
let ammo = MAG, reloadUntil = 0, shotAt = 0, firing = false, aiming = false;
let marks = new Map(), sentReady = false, session = 0;
let solo = null;
const drones = [], effects = [];
const now = () => performance.now();
const myName = () => $('name').value.trim();
const me = () => state?.players.find(p => p.id === link?.me);
const rivals = () => state?.players.filter(p => p.id !== link?.me) ?? [];

function banner(s) { text('banner', s); }
function feed(s) {
  const li = document.createElement('li');
  li.textContent = s;
  $('feed').append(li);
  while ($('feed').children.length > 3) $('feed').firstChild.remove();
  setTimeout(() => li.remove(), 3500);
}
function hurt() {
  $('hurt').classList.add('on');
  setTimeout(() => $('hurt').classList.remove('on'), 120);
  buzz(60);
  sound(160, 50, .25, 'square', .1);
}
let hitTimer;
function hitMark() {
  $('cross').classList.add('hit');
  clearTimeout(hitTimer);
  hitTimer = setTimeout(() => $('cross').classList.remove('hit'), 90);
  sound(1400, 900, .06, 'square', .06);
}

// Must run inside a tap: sound, full screen and motion access all need one.
function unlock() {
  audio ??= new AudioContext();
  audio.resume();
  window.DeviceOrientationEvent?.requestPermission?.().catch(() => {});
  goWide().catch(() => {});
}
// Sharing the invite or switching apps ends full screen, and the landscape lock with it.
async function goWide() {
  try { await document.documentElement.requestFullscreen({ navigationUI: 'hide' }); } catch {}
  await screen.orientation.lock('landscape');
}

async function openCamera() {
  if (cam.srcObject) return;
  const mine = session;
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: false, video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } },
  });
  if (mine !== session) return stream.getTracks().forEach(t => t.stop());
  cam.srcObject = stream;
  await cam.play();
}

async function keepAwake() {
  try { wakeLock = await navigator.wakeLock?.request('screen'); } catch {}
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) firing = false;
  else if (screenIs('play')) keepAwake();
});

function enterPlay() {
  ammo = MAG; reloadUntil = 0; firing = false; setAim(false);
  $('feed').replaceChildren();
  $('radar').hidden = mode !== 'bots';
  banner('');
  keepAwake();
  document.body.classList.remove('upright');
  screen.orientation?.lock?.('landscape').catch(() => {}); // no tap needed while still full screen
  show('play');
}

function clearField() {
  for (const d of drones) scene.remove(d.mesh);
  for (const e of effects) e.end();
  drones.length = effects.length = 0;
}

function quit(message = '') {
  session++;
  link?.close();
  link = state = solo = mode = null;
  cam.srcObject?.getTracks().forEach(t => t.stop());
  cam.srcObject = null;
  wakeLock?.release().catch(() => {});
  wakeLock = null;
  firing = false;
  setAim(false);
  clearField();
  text('homeMsg', message);
  showBest();
  show('home');
}

// ---------- Fight bots ----------
function showBest() {
  const best = Number(store.get('best')) || 0;
  text('best', best ? `Alone. Your best is wave ${best}` : 'Alone, wave after wave');
}

async function startBots() {
  mode = 'bots';
  clearField();
  solo = { n: 0, hp: rules.HP, downed: 0, nextAt: now() + 2500 };
  enterPlay();
  banner('Get ready');
  const mine = session;
  try { await openCamera(); }
  catch { if (mine === session) feed('No camera. Playing on a dark background.'); }
}

function spawnWave() {
  const w = solo.wave = rules.wave(++solo.n);
  solo.nextAt = 0;
  banner(w.boss ? `Wave ${solo.n}\nHeavy drone` : `Wave ${solo.n}`);
  setTimeout(() => solo && screenIs('play') && banner(''), 1500);
  for (let i = 0; i < w.drones; i++) {
    const boss = w.boss && i === 0;
    const mesh = makeDrone(boss);
    drones.push({
      mesh, boss, hp: boss ? 14 + solo.n * 2 : w.hp, radius: boss ? .75 : .42,
      angle: yaw() + (Math.random() * 2 - 1) * w.spread, drift: (Math.random() < .5 ? -1 : 1) * (.08 + Math.random() * .14),
      height: -.5 + Math.random() * 1.2, dist: 16 + i * 1.5, stop: boss ? 7 : 4 + Math.random() * 3,
      phase: Math.random() * 9, charge: 0, restUntil: now() + 1500 + Math.random() * 2500,
    });
    scene.add(mesh);
  }
}

function endBots() {
  const reached = solo.n;
  if (reached > (Number(store.get('best')) || 0)) store.set('best', reached);
  text('overTitle', `Wave ${reached}`);
  fillList('podium', [['Drones downed', solo.downed], ['Best wave', store.get('best') ?? reached]]);
  text('overMsg', '');
  $('again').disabled = false;
  solo = null;
  firing = false;
  clearField();
  show('over');
}

function updateBots(t, dt) {
  if (solo.nextAt && t >= solo.nextAt) spawnWave();
  let attackers = drones.filter(d => d.charge > 0).length;
  for (const d of drones) {
    d.angle += d.drift * dt;
    d.dist += (d.stop - d.dist) * Math.min(1, dt * 1.4);
    d.mesh.position.set(-Math.sin(d.angle) * d.dist, d.height + Math.sin(t / 600 + d.phase) * .25, -Math.cos(d.angle) * d.dist);
    d.mesh.lookAt(eye.position);
    for (const r of d.mesh.userData.rotors) r.rotation.y += dt * 30;
    if (d.charge) {
      d.charge += dt * 1000;
      if (d.charge >= solo.wave.chargeMs) {
        d.charge = 0;
        d.restUntil = t + 1500 + Math.random() * 2500;
        attackers--;
        beam(d.mesh.position.clone(), new THREE.Vector3(0, -.25, 0));
        solo.hp -= d.boss ? 18 : 9;
        hurt();
        if (solo.hp <= 0) return endBots();
      }
    } else if (t > d.restUntil && attackers < solo.wave.attackers) {
      d.charge = 1;
      attackers++;
      sound(300, 900, .5, 'sine', .08);
    }
    // The eye swells while it charges: hit it in time and the shot is lost.
    d.mesh.userData.eye.scale.setScalar(1 + 1.6 * d.charge / solo.wave.chargeMs);
  }
}

function shootDrones() {
  let best = null, bestDist = Infinity;
  for (const d of drones) {
    const dist = d.mesh.position.length();
    if (forward.angleTo(d.mesh.position) < Math.atan(d.radius / dist) * 1.2 && dist < bestDist) { best = d; bestDist = dist; }
  }
  return best;
}

function hitDrone(d) {
  hitMark();
  d.hp--;
  if (!d.boss && d.charge) { d.charge = 0; d.restUntil = now() + 1500; }
  if (d.hp > 0) return;
  burst(d.mesh.position, d.boss ? 26 : 12);
  sound(220, 40, .4, 'sawtooth', .16);
  scene.remove(d.mesh);
  drones.splice(drones.indexOf(d), 1);
  solo.downed++;
  if (!drones.length) {
    solo.hp = Math.min(rules.HP, solo.hp + 25);
    solo.nextAt = now() + 2500;
    banner('Wave clear\n+25 health');
  }
}

// ---------- Effects ----------
const beamGeo = new THREE.CylinderGeometry(.012, .012, 1, 6).rotateX(Math.PI / 2);
const beamMat = new THREE.MeshBasicMaterial({ color: 0xff7a3d });
const bitGeo = new THREE.TetrahedronGeometry(.07), bitMats = [0xff5a1f, 0xeef0ea, 0x1d2225].map(color => new THREE.MeshBasicMaterial({ color }));

function beam(from, to) {
  const m = new THREE.Mesh(beamGeo, beamMat);
  m.position.lerpVectors(from, to, .5);
  m.lookAt(to);
  m.scale.z = from.distanceTo(to);
  scene.add(m);
  effects.push({ until: now() + 70, step() {}, end: () => scene.remove(m) });
}
function burst(at, count) {
  const g = new THREE.Group();
  g.position.copy(at);
  for (let i = 0; i < count; i++) {
    const m = new THREE.Mesh(bitGeo, bitMats[i % 3]);
    m.userData.v = new THREE.Vector3().randomDirection().multiplyScalar(1 + Math.random() * 2.5);
    g.add(m);
  }
  scene.add(g);
  effects.push({
    until: now() + 700, end: () => scene.remove(g),
    step(dt) { for (const m of g.children) { m.userData.v.y -= 5 * dt; m.position.addScaledVector(m.userData.v, dt); m.rotation.x += 9 * dt; } },
  });
}

// ---------- Fight friends ----------
const handlers = { state: onState, event: onEvent, closed: why => quit(why) };

async function enterRoom(open) {
  const mine = session;
  const buttons = [$('bots'), $('host'), $('joinForm').lastElementChild];
  buttons.forEach(b => { b.disabled = true; });
  text('homeMsg', 'Connecting…');
  try {
    const opened = await open();
    if (mine !== session) return opened.close();
    link = opened;
    mode = 'friends';
    text('homeMsg', '');
    text('roomCode', link.code);
    text('lobbyMsg', '');
    $('start').hidden = !link.isHost;
    show('lobby');
    // Fetch the detector early, while people are still joining.
    loadVision().catch(() => {});
  } catch (e) {
    text('homeMsg', e.message);
  } finally {
    buttons.forEach(b => { b.disabled = false; });
  }
}

function fillList(id, rows) {
  $(id).replaceChildren(...rows.map(row => {
    const li = document.createElement('li');
    li.append(...row.map(s => Object.assign(document.createElement('span'), { textContent: s })));
    return li;
  }));
}

function onState(next) {
  if (!link) return;
  const before = state;
  state = next;
  state.at = now();
  if (state.phase === 'ready' && before?.phase !== 'ready') return prepare();
  if (state.phase === 'over' && screenIs('play')) return endFriends();
  if (screenIs('lobby')) {
    fillList('roster', state.players.map(p => [p.name, p.id === link.me ? 'You' : p.id === state.host ? 'Host' : 'Joined']));
    $('start').disabled = state.players.length < 2;
    text('lobbyMsg', !link.isHost ? 'Waiting for the host to start.'
      : state.players.length < 2 ? 'Send the code to a friend.' : state.players.length > 2 ? 'Stand apart. You will each mark where the others are.' : '');
  }
  if (screenIs('over')) canReplay();
  if (state.phase === 'play' && before && me() && before.phase === 'play') {
    const was = before.players.find(p => p.id === link.me);
    if (was?.down && !me().down) { ammo = MAG; feed('Back in'); }
  }
}

function canReplay() {
  $('again').disabled = !link.isHost || state.players.length < 2;
  text('overMsg', state.players.length < 2 ? 'Everyone else has left.' : link.isHost ? '' : 'Waiting for the host to play again.');
}

// Loading and marking happen before the countdown; the host waits for every phone.
async function prepare() {
  const mine = session;
  marks = new Map();
  sentReady = false;
  detector = null;
  enterPlay();
  banner('Loading people finder…\nThe first time takes a while');
  try {
    if (!navigator.mediaDevices) throw new Error('camera');
    await openCamera();
  } catch { if (mine === session) quit('Fighting friends needs the camera. Allow it in your browser settings, then rejoin.'); return; }
  try {
    const d = await loadVision();
    if (mine === session) detector = d;
  } catch { if (mine === session) quit('The people finder did not load. Check your internet and rejoin.'); }
}

const nextToMark = () => rivals().find(p => !marks.has(p.id));

function fireAtRival(t) {
  if (!personInCrosshair(cam, t)) return;
  const others = rivals();
  const id = others.length === 1 ? others[0].id : rules.rivalAt(marks, yaw());
  if (!id) return;
  const p = others.find(o => o.id === id);
  if (!p || p.down) return;
  marks.set(id, yaw()); // follows small steps and sensor drift
  link.send({ t: 'hit', to: id });
}

function onEvent({ by, to, out }) {
  if (!link || !state) return;
  const name = id => state.players.find(p => p.id === id)?.name ?? 'Someone';
  if (by === link.me) {
    hitMark();
    if (out) { feed(`You tagged ${name(to)}`); buzz([40, 40, 40]); sound(500, 1200, .3, 'triangle', .15); }
  } else if (to === link.me) {
    hurt();
    if (out) { feed(`${name(by)} tagged you`); firing = false; }
  } else if (out) feed(`${name(by)} tagged ${name(to)}`);
}

function endFriends() {
  const list = rules.ranking(state.players);
  const [a, b] = list;
  const draw = b && a.tags === b.tags && a.outs === b.outs;
  text('overTitle', draw ? 'Draw' : a.id === link.me ? 'You win' : `${a.name} wins`);
  fillList('podium', list.map(p => [p.name, `Tags ${p.tags}, outs ${p.outs}`]));
  firing = false;
  setAim(false);
  show('over');
  canReplay();
}

function updateFriends(t) {
  if (!state || !me()) return;
  if (detector) look(detector, cam, t);
  const locked = !!detector && personInCrosshair(cam, t);
  $('cross').classList.toggle('locked', locked);
  const since = t - state.at;
  if (state.phase === 'ready') {
    if (!detector) return;
    if (rivals().length > 1 && nextToMark()) banner(`Aim at ${nextToMark().name}\nand press Fire`);
    else {
      if (!sentReady) { sentReady = true; link.send({ t: 'ready' }); }
      banner('Waiting for the others');
    }
  } else if (state.phase === 'play') {
    const startsIn = state.startsIn - since, down = me().down - since;
    banner(startsIn > 0 ? Math.ceil(startsIn / 1000) : down > 0 ? `Tagged out\nBack in ${Math.ceil(down / 1000)}` : '');
  }
}

// ---------- Blaster ----------
function setAim(on) {
  aiming = on;
  document.body.classList.toggle('aiming', on);
}
function reload() {
  if (ammo === MAG || reloadUntil) return;
  reloadUntil = now() + RELOAD_MS;
  sound(200, 700, RELOAD_MS / 1000, 'triangle', .07);
}
function canShoot(t) {
  if (mode === 'bots') return !!solo;
  if (state?.phase !== 'play' || !me()) return false;
  const since = t - state.at;
  return state.startsIn - since <= 0 && me().down - since <= 0;
}
const muzzle = new THREE.Vector3();
function shoot(t) {
  shotAt = t;
  ammo--;
  sound(900, 180, .11, 'sawtooth', .09);
  buzz(12);
  blaster.localToWorld(muzzle.set(0, .02, -.8));
  const drone = mode === 'bots' ? shootDrones() : null;
  beam(muzzle.clone(), drone ? drone.mesh.position.clone() : forward.clone().multiplyScalar(18));
  if (drone) hitDrone(drone);
  if (mode === 'friends') fireAtRival(t);
  if (!ammo) reload();
}

function pressFire() {
  if (mode === 'friends' && state?.phase === 'ready' && detector) {
    const p = nextToMark();
    if (!p || rivals().length < 2) return;
    marks.set(p.id, yaw());
    feed(`${p.name} marked`);
    sound(600, 1200, .12, 'triangle');
    return;
  }
  firing = true;
}
function hold(id, down, up) {
  const b = $(id);
  b.addEventListener('pointerdown', e => { e.preventDefault(); b.setPointerCapture(e.pointerId); down(); });
  for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) b.addEventListener(ev, up);
  b.addEventListener('keydown', e => { if (!e.repeat && (e.key === ' ' || e.key === 'Enter')) down(); });
  b.addEventListener('keyup', up);
  b.addEventListener('contextmenu', e => e.preventDefault());
}
hold('fire', pressFire, () => { firing = false; });
hold('aim', () => setAim(true), () => setAim(false));
$('reload').addEventListener('click', reload);

// ---------- Drawing ----------
const radar = $('radar').getContext('2d');
function drawRadar() {
  const half = Math.atan(LONG_SIDE * Math.min(1, eye.aspect));
  radar.clearRect(0, 0, 176, 176);
  radar.save();
  radar.translate(88, 88);
  radar.fillStyle = 'rgb(238 240 234 / .22)';
  radar.beginPath(); radar.moveTo(0, 0); radar.arc(0, 0, 84, -Math.PI / 2 - half, -Math.PI / 2 + half); radar.fill();
  for (const d of drones) {
    const a = rules.turn(yaw(), d.angle), r = Math.min(78, d.dist * 9);
    radar.fillStyle = d.charge ? '#ff5a1f' : '#eef0ea';
    radar.beginPath(); radar.arc(-Math.sin(a) * r, -Math.cos(a) * r, d.boss ? 13 : 8, 0, 7); radar.fill();
  }
  radar.restore();
}

function drawHud(t) {
  const hp = Math.max(0, mode === 'bots' ? solo.hp : me()?.down ? 0 : me()?.hp ?? 0);
  text('hpNum', hp);
  $('hpBar').firstElementChild.style.transform = `scaleX(${hp / rules.HP})`;
  $('hpBar').classList.toggle('low', hp <= 30);
  text('ammo', reloadUntil ? '…' : ammo);
  blaster.userData.cells.forEach((c, i) => { c.visible = i < ammo / 2; });
  if (mode === 'bots') {
    text('clock', `Wave ${Math.max(1, solo.n)}`);
    text('score', `${solo.downed} downed`);
    drawRadar();
    $('cross').classList.toggle('locked', !!shootDrones());
  } else if (state) {
    const s = state.phase === 'play' ? Math.min(rules.MATCH_MS, Math.max(0, state.left - (t - state.at))) / 1000 : rules.MATCH_MS / 1000;
    text('clock', `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`);
    text('score', `Tags: ${me()?.tags ?? 0}`);
  }
}

const rest = new THREE.Vector3(), calm = matchMedia('(prefers-reduced-motion: reduce)');
let last = now();
function frame() {
  requestAnimationFrame(frame);
  const t = now(), dt = Math.min(.1, (t - last) / 1000);
  last = t;
  const playing = screenIs('play');
  blaster.visible = playing || screenIs('home');
  if (playing) {
    eye.quaternion.slerp(target, 1 - Math.exp(-dt * 28));
    eye.updateMatrixWorld();
    eye.getWorldDirection(forward);
    if (reloadUntil && t >= reloadUntil) { reloadUntil = 0; ammo = MAG; }
    if (firing && ammo > 0 && !reloadUntil && t - shotAt >= SHOT_MS && canShoot(t)) shoot(t);
    if (mode === 'bots' && solo) updateBots(t, dt);
    if (mode === 'friends') updateFriends(t);
    if (screenIs('play')) drawHud(t);
    const kick = Math.max(0, 1 - (t - shotAt) / 130), dip = reloadUntil ? Math.sin(Math.PI * (1 - (reloadUntil - t) / RELOAD_MS)) : 0;
    const wide = eye.aspect > 1;
    rest.set(aiming ? 0 : wide ? .32 : .15, (aiming ? -.18 : wide ? -.36 : -.4) - dip * .12, (aiming ? -1.3 : wide ? -1.7 : -1.5) + kick * .07);
    blaster.position.lerp(rest, Math.min(1, dt * 22));
    blaster.rotation.set(kick * .06 - dip * .5, aiming ? 0 : .13, 0);
    blaster.userData.flash.visible = kick > .55;
    blaster.userData.flash.rotation.z = shotAt;
  } else {
    eye.quaternion.identity();
    blaster.userData.flash.visible = false;
    blaster.userData.cells.forEach(c => { c.visible = true; });
    if (eye.aspect > 1) blaster.position.set(-1, -.62, -3.8); else blaster.position.set(.02, .24, -2.4);
    blaster.rotation.set(.12, -Math.PI / 2 + .35 + (calm.matches ? 0 : Math.sin(t / 1800) * .3), 0);
  }
  const zoom = playing && aiming ? ZOOM : 1;
  if (eye.zoom !== zoom) { eye.zoom += (zoom - eye.zoom) * Math.min(1, dt * 20); if (Math.abs(eye.zoom - zoom) < .01) eye.zoom = zoom; eye.updateProjectionMatrix(); }
  for (let i = effects.length - 1; i >= 0; i--) {
    if (t > effects[i].until) { effects[i].end(); effects.splice(i, 1); } else effects[i].step(dt);
  }
  renderer.render(scene, eye);
}
frame();

// ---------- Buttons ----------
$('name').value = store.get('name') ?? '';
$('name').addEventListener('change', () => store.set('name', myName()));
$('bots').addEventListener('click', () => { unlock(); startBots(); });
$('host').addEventListener('click', () => { unlock(); enterRoom(() => net.host(myName(), handlers)); });
$('joinForm').addEventListener('submit', e => {
  e.preventDefault();
  const code = $('code').value.trim().toUpperCase();
  if (!/^[A-Z]{4}$/.test(code)) return text('homeMsg', 'Room codes are 4 letters.');
  unlock();
  enterRoom(() => net.join(code, myName(), handlers));
});
$('start').addEventListener('click', () => { unlock(); link?.start(); });
// Phones that cannot be turned by a page play upright.
$('turn').addEventListener('click', () => goWide().catch(() => document.body.classList.add('upright')));
$('again').addEventListener('click', () => { unlock(); if (mode === 'bots') startBots(); else link?.start(); });
$('share').addEventListener('click', async () => {
  const url = `${location.origin}${location.pathname}?join=${link.code}`;
  try {
    if (navigator.share) await navigator.share({ title: 'Call of AR', text: `Join my room: ${link.code}`, url });
    else { await navigator.clipboard.writeText(url); text('lobbyMsg', 'Link copied.'); }
  } catch {}
});
document.querySelectorAll('.leave').forEach(b => b.addEventListener('click', () => quit()));
addEventListener('pagehide', () => link?.close());

const invited = new URLSearchParams(location.search).get('join');
if (invited) $('code').value = invited.slice(0, 4).toUpperCase();
showBest();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
