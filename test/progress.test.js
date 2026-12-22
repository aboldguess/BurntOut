// XP, unlocks and the profile store: the rules, the file on disk, and a real
// lobby driven through fake sockets. `npm test`.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { Profiles, buyItem, buyUpgrade, setLook } from '../server/profiles.js';
import { Tally } from '../server/xp.js';
import { LobbyHub } from '../server/lobby.js';
import { freshProfile, rankOf, resolveLook, randomLook, ITEMS, XP } from '../shared/progress.js';
import { carParams, CARS } from '../shared/cars.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dust-'));
const file = path.join(dir, 'profiles.json');
try {
  // buying
  const p = freshProfile();
  assert.match(buyItem(p, 'car:sidewinder'), /costs/);
  p.xp = p.total = 2000;
  assert.equal(buyItem(p, 'car:sidewinder'), null);
  assert.equal(p.xp, 500);
  assert.equal(p.total, 2000, 'spending keeps your rank');
  assert.match(buyItem(p, 'car:sidewinder'), /already/);
  for (const bad of ['constructor', '__proto__', undefined, 'car:nope']) assert.ok(buyItem(p, bad));
  assert.ok(buyUpgrade(p, 'dustdevil', 'engine'), 'no upgrades on a locked car');
  assert.ok(buyUpgrade(p, '__proto__', 'engine'));
  assert.equal(buyUpgrade(p, 'bonesaw', 'engine'), null);
  assert.equal(p.ups.bonesaw.engine, 1);
  assert.equal(p.xp, 200);
  setLook(p, 'bonesaw', { paint: 'soot', pattern: 'tiger', trim: 'nope', junk: 1 });
  assert.deepEqual(p.look.bonesaw, { paint: 'soot' }, 'locked and made-up parts are dropped');
  p.xp = 1e6;
  assert.equal(buyUpgrade(p, 'bonesaw', 'engine'), null);
  assert.equal(buyUpgrade(p, 'bonesaw', 'engine'), null);
  assert.match(buyUpgrade(p, 'bonesaw', 'engine'), /maxed/);
  for (const c of CARS) {
    const a = carParams(c.id), b = carParams(c.id, { engine: 3, tyres: 3, plating: 3, injector: 3 });
    for (const k of ['maxSpeed', 'boostSpeed', 'accel', 'turn', 'grip', 'mass']) assert.ok(b[k] > a[k] && b[k] < a[k] * 1.4, `${c.id} ${k} upgrade is a nudge`);
  }
  assert.equal(rankOf(0).level, 1);
  assert.equal(rankOf(1e9).next, null);
  for (let k = 0; k < 50; k++) assert.ok(Object.values(resolveLook(randomLook())).every(v => v !== undefined));

  // the file
  const a = new Profiles(dir);
  const L = a.login(undefined);
  assert.match(L.token, /^[0-9a-f]{32}$/);
  assert.equal(fs.existsSync(file), false, 'visitors leave nothing behind');
  L.prof.xp = L.prof.total = 321;
  a.save(L.key, L.prof); a.flush();
  assert.ok(!fs.readFileSync(file, 'utf8').includes(L.token), 'the token itself is never stored');
  assert.equal(new Profiles(dir).login(L.token).prof.xp, 321);
  assert.equal(new Profiles(dir).login('0'.repeat(32)).prof.xp, 0);
  fs.writeFileSync(file, '{ broken');
  const warn = console.warn; console.warn = () => {};
  assert.equal(new Profiles(dir).login(L.token).prof.xp, 0);
  console.warn = warn;
  assert.ok(fs.readdirSync(dir).some(f => f.includes('.bad-')), 'a damaged file is kept');

  // tally
  const t = new Tally(['p1']);
  t.note({ e: 'scrap', by: 'p1', id: 'ai1', k: 'deadstick', pay: 1 });
  t.note({ e: 'scrap', by: 'ai1', id: 'p1', k: 'slam', pay: 0 });
  t.note({ e: 'stunt', id: 'p1', k: 'near' });
  t.note({ e: 'stunt', id: 'p1', k: 'air', v: 1.0 });
  t.finish({ mode: 'run', rows: [{ id: 'p1', rank: 1 }, { id: 'ai1', rank: 2 }] });
  assert.equal(t.take('p1').gain, XP.scrap + XP.payback + XP.deadstick + XP.near + 2 * XP.air + XP.rival + XP.win);
  assert.equal(t.take('p1').gain, 0, 'paid once');

  // a lobby end to end
  const hub = new LobbyHub({ dataDir: dir });
  clearInterval(hub.timer);
  const join = () => {
    const ws = new EventEmitter();
    ws.readyState = 1; ws.got = [];
    ws.send = (s) => ws.got.push(JSON.parse(s));
    ws.say = (m) => ws.emit('message', JSON.stringify(m));
    ws.last = (k) => ws.got.filter(m => m.t === k).at(-1);
    hub.connect(ws);
    return ws;
  };
  const w = join(), g = join();
  w.say({ t: 'auth', token: 'junk' }); g.say({ t: 'auth' });
  const token = w.last('profile').token;
  w.say({ t: 'hello', name: 'Host', car: 'dustdevil' });
  w.say({ t: 'create', settings: { mode: 'salvage', yard: 'busdepot', track: 'constructor' } });
  assert.equal(w.last('lobby').settings.yard, 'cattlegrid', 'locked junction refused');
  assert.ok(w.last('err'));
  g.say({ t: 'hello', name: 'Guest', car: 'constructor' });
  g.say({ t: 'join', code: w.last('lobby').code });
  w.say({ t: 'look', car: 'bonesaw', look: { paint: 'soot' } });
  w.say({ t: 'start' });
  const cars = w.last('start').cars;
  assert.equal(cars[0].car, 'bonesaw', 'a locked car falls back to the loaner');
  assert.deepEqual(cars[0].look, { paint: 'soot' });
  const lob = [...hub.lobbies.values()][0];
  let q = 0;
  for (let k = 0; k < 60 * 90 && lob.state === 'game'; k++) {
    w.say({ t: 'i', q: ++q, k: 17 | (k > 720 && k % 60 === 0 ? 32 : 0) }); g.say({ t: 'i', q, k: 0 });
    hub.tick();
  }
  const x = w.last('results').xp;
  assert.ok(x.gain > 0 && x.total === x.gain, 'the pile-up paid');
  assert.equal(w.last('profile').profile.xp, x.gain);
  hub.close();
  assert.equal(new Profiles(dir).login(token).prof.total, x.gain, 'and it is on disk');
  console.log(`progress: ${ITEMS.size} items, salvage pile-up paid ${x.gain} XP: ${x.lines.map(l => `${l.label} ${l.xp}`).join(', ')}`);
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log('progress all good');
