// Rooms run over free public message relays, so phones never need a direct path to each other.
// One phone hosts and decides every hit.
// shortcut: public relays have no privacy or uptime promise, move to an own relay if this goes beyond friends.
import * as rules from './rules.js';
const RELAYS = ['wss://broker.hivemq.com:8884/mqtt', 'wss://broker.emqx.io:8084/mqtt'];
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const SILENCE_MS = 15_000, JOIN_MS = 12_000;
const topic = (code, way) => `call-of-ar/v2/${code}/${way}`;
const newId = () => crypto.randomUUID();

// Every message goes out on all relays. Receivers keep the first copy and drop late ones.
async function openLine(me, listenOn, sendOn, onMessage) {
  const { default: mqtt } = await import('https://cdn.jsdelivr.net/npm/mqtt@5.18.1/+esm');
  const seen = new Map();
  let count = 0;
  const lines = RELAYS.map(url => mqtt.connect(url, { reconnectPeriod: 2000, connectTimeout: 8000, keepalive: 20, queueQoSZero: false }));
  for (const line of lines) {
    line.on('error', () => {}); // it retries by itself
    line.on('message', (_, bytes) => {
      let m;
      try { m = JSON.parse(bytes.toString()); } catch { return; }
      if (typeof m?.from !== 'string' || !Number.isInteger(m.n) || m.n <= (seen.get(m.from) ?? 0)) return;
      seen.set(m.from, m.n);
      onMessage(m);
    });
  }
  const send = msg => {
    const text = JSON.stringify({ ...msg, from: me, n: ++count });
    for (const line of lines) if (line.connected) line.publish(sendOn, text);
  };
  const close = () => lines.forEach(line => line.end());
  try {
    await Promise.any(lines.map(line => new Promise((ok, fail) => {
      line.on('connect', () => line.subscribe(listenOn, e => e ? fail(e) : ok()));
      setTimeout(fail, 10_000);
    })));
  } catch {
    close();
    throw new Error('Could not reach the game relay. Check your internet and try again.');
  }
  return { send, close };
}

// Calls check() every 2 seconds. Skips once after the phone slept, so nobody is dropped for our own nap.
function watch(check) {
  let last = performance.now();
  return setInterval(() => {
    const now = performance.now(), slept = now - last > 5000;
    last = now;
    check(now, slept);
  }, 2000);
}

// handlers: state(view), event({by,to,out}), closed(message)
export async function host(name, handlers) {
  const me = newId(), room = rules.createRoom(), heard = new Map();
  const code = Array.from({ length: 4 }, () => LETTERS[Math.floor(Math.random() * LETTERS.length)]).join('');
  rules.join(room, me, name);

  const publish = () => {
    const now = performance.now();
    rules.tick(room, now);
    const state = { ...rules.view(room, now), host: me };
    line.send({ t: 'state', state });
    handlers.state(state);
  };
  const drop = id => {
    if (!heard.delete(id)) return;
    rules.leave(room, id, performance.now());
    publish();
  };
  const act = (id, msg) => {
    const now = performance.now();
    if (msg.t === 'ready') rules.ready(room, id, now);
    else if (msg.t === 'hit') {
      const event = rules.hit(room, id, msg.to, now);
      if (!event) return;
      line.send({ t: 'event', event });
      handlers.event(event);
    } else return;
    publish();
  };

  const line = await openLine(me, topic(code, 'up'), topic(code, 'down'), msg => {
    const id = msg.from;
    if (heard.has(id)) {
      heard.set(id, performance.now());
      return msg.t === 'bye' ? drop(id) : act(id, msg);
    }
    if (msg.t !== 'join') return;
    const why = rules.join(room, id, msg.name);
    if (why) return line.send({ t: 'no', to: id, why });
    heard.set(id, performance.now());
    publish();
  });

  const timer = setInterval(publish, 250);
  const watcher = watch((now, slept) => {
    for (const [id, at] of [...heard]) slept ? heard.set(id, now) : now - at > SILENCE_MS && drop(id);
  });
  setTimeout(publish); // after the caller holds the link
  return {
    code, me, isHost: true,
    send: msg => act(me, msg),
    start: () => { rules.start(room); publish(); },
    close: () => { clearInterval(timer); clearInterval(watcher); line.send({ t: 'bye' }); line.close(); },
  };
}

export async function join(code, name, handlers) {
  const me = newId();
  let joined = false, over = false, heardAt = 0, settle;
  const answer = new Promise((ok, fail) => { settle = { ok, fail }; });
  const finish = () => { over = true; clearInterval(knock); clearInterval(watcher); clearTimeout(timer); line.close(); };
  const stop = why => {
    if (over) return;
    finish();
    joined ? handlers.closed(why) : settle.fail(new Error(why));
  };

  const line = await openLine(me, topic(code, 'down'), topic(code, 'up'), msg => {
    if (over) return;
    if (msg.t === 'no') return msg.to === me && !joined && stop(msg.why);
    if (msg.t === 'bye') return stop('The host left, so the room closed.');
    if (msg.t === 'event') return joined && handlers.event(msg.event);
    if (msg.t !== 'state') return;
    heardAt = performance.now();
    const inside = msg.state.players.some(p => p.id === me);
    if (!inside) return joined && stop('You lost connection to the room. Join again.');
    if (!joined) {
      joined = true;
      clearTimeout(timer);
      settle.ok({ code, me, isHost: false, send: line.send, close: () => { if (over) return; line.send({ t: 'bye' }); finish(); } });
    }
    // Wait a tick so the caller holds the link before the first state arrives.
    setTimeout(() => over || handlers.state(msg.state));
  });
  // Keeps asking until let in, then doubles as the sign of life.
  const greet = () => line.send(joined ? { t: 'here' } : { t: 'join', name });
  const knock = setInterval(greet, 1500);
  const timer = setTimeout(() => stop('No room answered. Check the code, and that the host still has the game open.'), JOIN_MS);
  const watcher = watch((now, slept) => {
    if (slept) heardAt = now;
    else if (joined && now - heardAt > SILENCE_MS) stop('Lost the connection to the host.');
  });
  greet();
  return answer;
}
