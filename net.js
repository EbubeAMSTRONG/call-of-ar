// Phones talk directly to each other. One phone hosts and decides every hit.
import * as rules from './rules.js';
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const roomId = code => 'call-of-ar-room-' + code;
const lib = () => import('https://cdn.jsdelivr.net/npm/peerjs@1.5.5/+esm');
const NO_LINK = 'Could not connect. Check the internet on both phones and try again.';

// handlers: state(view), event({by,to,out}), closed(message)
export async function host(name, handlers) {
  const { Peer } = await lib();
  const room = rules.createRoom(), conns = new Map();
  rules.join(room, 'host', name);

  const open = tries => new Promise((ok, fail) => {
    const code = Array.from({ length: 4 }, () => LETTERS[Math.floor(Math.random() * LETTERS.length)]).join('');
    const peer = new Peer(roomId(code));
    peer.on('open', () => ok([peer, code]));
    peer.on('error', e => {
      if (e.type === 'unavailable-id' && tries) ok(open(tries - 1));
      else fail(new Error(NO_LINK));
    });
  });
  const [peer, code] = await open(3);

  const send = msg => { for (const c of conns.values()) if (c.open) c.send(msg); };
  const publish = () => {
    const now = performance.now();
    rules.tick(room, now);
    const state = rules.view(room, now);
    send({ t: 'state', state });
    handlers.state(state);
  };
  const act = (id, msg) => {
    const now = performance.now();
    if (msg?.t === 'ready') rules.ready(room, id, now);
    else if (msg?.t === 'hit') {
      const event = rules.hit(room, id, msg.to, now);
      if (!event) return;
      send({ t: 'event', event });
      handlers.event(event);
    } else return;
    publish();
  };

  peer.on('connection', c => {
    c.on('data', msg => {
      if (conns.has(c.peer)) return act(c.peer, msg);
      if (msg?.t !== 'join') return;
      const why = rules.join(room, c.peer, msg.name);
      if (why) { c.send({ t: 'no', why }); setTimeout(() => c.close(), 500); return; }
      conns.set(c.peer, c);
      publish();
    });
    c.on('close', () => {
      if (conns.get(c.peer) !== c) return;
      conns.delete(c.peer);
      rules.leave(room, c.peer, performance.now());
      publish();
    });
  });
  // The matchmaking server can drop an idle phone; reconnect so the code keeps working.
  peer.on('disconnected', () => { if (!peer.destroyed) setTimeout(() => peer.destroyed || peer.reconnect(), 1000); });

  const timer = setInterval(publish, 250);
  setTimeout(publish); // after the caller holds the link
  return {
    code, me: 'host', isHost: true,
    send: msg => act('host', msg),
    start: () => { rules.start(room); publish(); },
    close: () => { clearInterval(timer); peer.destroy(); },
  };
}

export async function join(code, name, handlers) {
  const { Peer } = await lib();
  return new Promise((ok, fail) => {
    const peer = new Peer();
    let joined = false, left = false;
    const stop = why => {
      if (left) return;
      left = true;
      clearTimeout(timer);
      peer.destroy();
      joined ? handlers.closed(why) : fail(new Error(why));
    };
    const timer = setTimeout(() => stop(NO_LINK), 20_000);
    peer.on('error', e => {
      if (e.type === 'peer-unavailable') stop('No room has that code.');
      else if (!joined) stop(NO_LINK);
    });
    peer.on('open', id => {
      if (joined) return;
      const c = peer.connect(roomId(code), { reliable: true });
      c.on('open', () => c.send({ t: 'join', name }));
      c.on('close', () => stop('The host left, so the room closed.'));
      c.on('data', msg => {
        if (msg.t === 'no') return stop(msg.why);
        if (msg.t === 'event') return handlers.event(msg.event);
        if (!joined) {
          joined = true;
          clearTimeout(timer);
          ok({ code, me: id, isHost: false, send: m => c.open && c.send(m), close: () => { left = true; peer.destroy(); } });
        }
        // Wait a tick so the caller holds the link before the first state arrives.
        setTimeout(() => left || handlers.state(msg.state));
      });
    });
  });
}
