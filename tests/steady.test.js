import test from 'node:test';
import assert from 'node:assert/strict';
import { makeSteady } from '../steady.js';

const DT = 1 / 60, DEG = Math.PI / 180;
const facing = a => [0, Math.sin(a / 2), 0, Math.cos(a / 2)];
const angle = q => 2 * Math.atan2(q[1], q[3]);
let seed = 7;
const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
const noise = () => (rnd() + rnd() + rnd() + rnd() - 2) * Math.sqrt(3);
const spread = xs => { const m = xs.reduce((a, b) => a + b) / xs.length; return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / xs.length); };

test('a shaking phone held still becomes steady', () => {
  const steady = makeSteady(), before = [], after = [];
  for (let i = 0; i < 900; i++) {
    const a = noise() * 1.5 * DEG, s = angle(steady(facing(a), DT));
    if (i > 120) { before.push(a); after.push(s); }
  }
  const ratio = spread(before) / spread(after);
  console.log('shake cut by', ratio.toFixed(1) + 'x');
  assert.ok(ratio > 4, ratio);
});

test('a real turn is followed closely, also past a full circle', () => {
  const steady = makeSteady();
  let a = 0, worst = 0;
  for (let i = 0; i < 600; i++) {
    a += 2 * DT;
    const s = angle(steady(facing(a), DT));
    if (i > 60) worst = Math.max(worst, Math.abs(Math.atan2(Math.sin(a - s), Math.cos(a - s))));
  }
  console.log('lag while turning', (worst / 2 * 1000).toFixed(0) + ' ms');
  assert.ok(worst / 2 < .04, worst);
});
