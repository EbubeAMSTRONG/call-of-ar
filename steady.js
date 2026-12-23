// Steadies the phone's direction: heavy smoothing while it is held still, almost none while it turns.
// Shake cancels itself out in the averaged turning speed, a real turn does not. ("One Euro" filter.)
// Rotations are [x, y, z, w].
const REST_HZ = .6, PER_RADIAN = 2, SPEED_HZ = .5;
const share = (hz, dt) => 1 - Math.exp(-2 * Math.PI * hz * dt);

export function makeSteady() {
  let raw, out, speed = [0, 0, 0];
  return (q, dt) => {
    if (!out || dt > .5) { raw = q; out = q; speed = [0, 0, 0]; return out; }
    if (dt <= 0) return out;
    const [ax, ay, az, aw] = raw, [bx, by, bz, bw] = q;
    const side = ax * bx + ay * by + az * bz + aw * bw < 0 ? -2 : 2;
    const step = [
      aw * bx - ax * bw - ay * bz + az * by,
      aw * by + ax * bz - ay * bw - az * bx,
      aw * bz - ax * by + ay * bx - az * bw,
    ];
    const k = share(SPEED_HZ, dt);
    speed = speed.map((v, i) => v + (side * step[i] / dt - v) * k);
    raw = q;
    const a = share(REST_HZ + PER_RADIAN * Math.hypot(...speed), dt);
    const near = out[0] * bx + out[1] * by + out[2] * bz + out[3] * bw < 0 ? -1 : 1;
    const mix = out.map((v, i) => v + (near * q[i] - v) * a), len = Math.hypot(...mix);
    out = mix.map(v => v / len);
    return out;
  };
}
