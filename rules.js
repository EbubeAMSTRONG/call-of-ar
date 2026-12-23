// Match rules. No browser code here, so tests can run them in Node.
export const HP = 100, DAMAGE = 10, MAX_PLAYERS = 4;
export const MATCH_MS = 180_000, COUNTDOWN_MS = 3_000, DOWN_MS = 4_000, SHIELD_MS = 1_500;
// Slow networks deliver hits in bunches, so allow a second's worth at once but cap the average rate.
const SHOT_GAP_MS = 100, BURST_MS = 1_000;

export const createRoom = () => ({ phase: 'lobby', startsAt: 0, endsAt: 0, players: [] });
const find = (room, id) => room.players.find(p => p.id === id);

export function join(room, id, name) {
  if (room.phase === 'ready' || room.phase === 'play') return 'That match has already started.';
  if (room.players.length >= MAX_PLAYERS) return 'That room is full.';
  if (find(room, id)) return 'Already in the room.';
  const clean = String(name ?? '').trim().slice(0, 12) || 'Player ' + (room.players.length + 1);
  room.players.push({ id, name: clean, hp: HP, tags: 0, outs: 0, ready: false, downUntil: 0, shotClock: 0 });
  return null;
}

export function leave(room, id, now) {
  room.players = room.players.filter(p => p.id !== id);
  if (room.players.length < 2 && (room.phase === 'ready' || room.phase === 'play')) room.phase = 'over';
  else beginIfReady(room, now);
}

export function start(room) {
  if (room.players.length < 2 || room.phase === 'ready' || room.phase === 'play') return false;
  for (const p of room.players) Object.assign(p, { hp: HP, tags: 0, outs: 0, ready: false, downUntil: 0, shotClock: 0 });
  room.phase = 'ready';
  return true;
}

export function ready(room, id, now) {
  const p = find(room, id);
  if (p && room.phase === 'ready') p.ready = true;
  beginIfReady(room, now);
}

function beginIfReady(room, now) {
  if (room.phase !== 'ready' || !room.players.every(p => p.ready)) return;
  room.phase = 'play';
  room.startsAt = now + COUNTDOWN_MS;
  room.endsAt = room.startsAt + MATCH_MS;
}

// Returns { by, to, out } when the hit counts, otherwise null.
export function hit(room, by, to, now) {
  const a = find(room, by), b = find(room, to);
  if (!a || !b || a === b || room.phase !== 'play' || now < room.startsAt || now >= room.endsAt) return null;
  if (now < a.downUntil || now < b.downUntil + SHIELD_MS) return null;
  const clock = Math.max(a.shotClock, now - BURST_MS) + SHOT_GAP_MS;
  if (clock > now) return null;
  a.shotClock = clock;
  b.hp -= DAMAGE;
  const out = b.hp <= 0;
  if (out) { a.tags++; b.outs++; b.hp = HP; b.downUntil = now + DOWN_MS; }
  return { by, to, out };
}

export function tick(room, now) {
  if (room.phase === 'play' && now >= room.endsAt) room.phase = 'over';
}

// What the phones see. Durations, not clock times: phone clocks disagree.
export const view = (room, now) => ({
  phase: room.phase,
  startsIn: Math.max(0, room.startsAt - now),
  left: Math.max(0, room.endsAt - now),
  players: room.players.map(({ id, name, hp, tags, outs, ready, downUntil }) =>
    ({ id, name, hp, tags, outs, ready, down: Math.max(0, downUntil - now) })),
});

export const ranking = players => [...players].sort((a, b) => b.tags - a.tags || a.outs - b.outs);

// Smallest signed turn from a to b, in radians.
export const turn = (a, b) => Math.atan2(Math.sin(b - a), Math.cos(b - a));

// Which marked rival stands closest to the direction we are aiming?
export function rivalAt(bearings, yaw, maxTurn = 0.7) {
  let best = null, off = maxTurn;
  for (const [id, b] of bearings) {
    const d = Math.abs(turn(b, yaw));
    if (d <= off) { best = id; off = d; }
  }
  return best;
}

export const wave = n => ({
  boss: n % 5 === 0,
  drones: n % 5 === 0 ? 1 + Math.floor(n / 5) : Math.min(2 + n, 12),
  hp: 2 + Math.floor(n / 4),
  chargeMs: Math.max(1400, 3000 - n * 100),
  attackers: 1 + Math.floor(n / 4),
  spread: Math.min(Math.PI, 0.6 + n * 0.35),
});
