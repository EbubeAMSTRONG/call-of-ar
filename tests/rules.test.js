import test from 'node:test';
import assert from 'node:assert/strict';
import * as r from '../rules.js';

function playing(n = 2) {
  const room = r.createRoom();
  for (let i = 0; i < n; i++) r.join(room, 'p' + i, 'P' + i);
  r.start(room);
  for (let i = 0; i < n; i++) r.ready(room, 'p' + i, 0);
  return room;
}
const T = r.COUNTDOWN_MS;

test('room takes four players, and none mid-match', () => {
  const room = r.createRoom();
  for (let i = 0; i < 4; i++) assert.equal(r.join(room, 'p' + i, ''), null);
  assert.match(r.join(room, 'p4', 'x'), /full/);
  assert.match(r.join(playing(), 'late', 'x'), /started/);
});

test('match waits for everyone, or for a slow player to leave', () => {
  const room = r.createRoom();
  assert.equal(r.start(room), false);
  ['a', 'b', 'c'].forEach(id => r.join(room, id, id));
  r.start(room);
  r.ready(room, 'a', 0); r.ready(room, 'b', 0);
  assert.equal(room.phase, 'ready');
  r.leave(room, 'c', 0);
  assert.equal(room.phase, 'play');
});

test('ten hits tag a player out, who is then safe for a while', () => {
  const room = playing();
  assert.equal(r.hit(room, 'p0', 'p1', T - 1), null, 'no hits in the countdown');
  let e, t = T;
  for (let i = 0; i < 10; i++) e = r.hit(room, 'p0', 'p1', t += 100);
  assert.equal(e.out, true);
  assert.equal(r.hit(room, 'p1', 'p0', t + 100), null, 'downed players cannot shoot');
  assert.equal(r.hit(room, 'p0', 'p1', t + r.DOWN_MS + 100), null, 'shield after coming back');
  assert.ok(r.hit(room, 'p0', 'p1', t + r.DOWN_MS + r.SHIELD_MS));
});

test('bad hits are ignored', () => {
  const room = playing();
  assert.equal(r.hit(room, 'p0', 'p0', T), null);
  assert.equal(r.hit(room, 'p0', 'ghost', T), null);
});

test('bunched hits count, but not an endless stream', () => {
  const room = playing(3);
  let counted = 0;
  for (let i = 0; i < 40; i++) if (r.hit(room, 'p0', i % 2 ? 'p1' : 'p2', T)) counted++;
  assert.equal(counted, 10);
});

test('match ends on time and can be replayed', () => {
  const room = playing();
  r.tick(room, room.endsAt);
  assert.equal(room.phase, 'over');
  assert.equal(r.start(room), true);
});

test('rival lookup works across the wrap-around', () => {
  const marks = new Map([['a', 3.1], ['b', 0]]);
  assert.equal(r.rivalAt(marks, -3.1), 'a');
  assert.equal(r.rivalAt(marks, 0.2), 'b');
  assert.equal(r.rivalAt(marks, 1.5), null);
});
