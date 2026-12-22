// Menus, lobby, garage showroom and the main loop.
import * as THREE from 'three';
import { Net } from './net.js';
import { Input } from './input.js';
import { Audio } from './audio.js';
import { Radio } from './radio.js';
import './haze.js'; // patches the fog shader, so it has to come before any material
import { makeRenderer } from './world.js';
import { Post, QUALITY, defaultQuality } from './post.js';
import { buildCar } from './models.js';
import { GameSession, envMap, escapeHtml, fmtTime, money } from './game.js';
import { CARS, CAR_BY_ID, CLASSES } from '/shared/cars.js';
import { MODES, SALVAGE_YARDS, GAME_NAME } from '/shared/modes.js';
import { TRACKS } from '/shared/track.js';
import { Garage, affordable, xpText } from './garage.js';
import { freshProfile, owns, rankOf, resolveLook, ITEMS, RANKS } from '/shared/progress.js';

const $ = (s) => document.querySelector(s);
const canvas = $('#view');
const app = {
  renderer: makeRenderer(canvas),
  net: new Net(),
  input: new Input(),
  audio: new Audio(),
  radio: new Radio($('#radio')),
  hud: {
    root: $('#hud'), speed: $('#speed'), juiceWrap: $('#juice'), juiceFill: $('#juice .fill'), heat: $('#heat'), tags: $('#tags'),
    left: $('#hud-left'), right: $('#hud-right'), banner: $('#banner'), pops: $('#pops'), feed: $('#feed'), map: $('#minimap'), title: $('#hud-title'), spectate: $('#spectating'),
  },
};
app.post = new Post(app.renderer);
app.quality = defaultQuality();
app.post.apply(app.quality);
document.title = GAME_NAME;

const state = {
  id: null,
  name: localStorage.getItem('dr.name') || '',
  car: localStorage.getItem('dr.car') || 'bonesaw',
  prof: freshProfile(),
  lobby: null,
  session: null,
  pendingJoin: new URLSearchParams(location.search).get('lobby') || (location.pathname.match(/^\/lobby\/([A-Za-z]{4})/) || [])[1] || null,
};
if (!CAR_BY_ID[state.car]) state.car = 'bonesaw';

// ------------------------------------------------------------ showroom
const show = { scene: new THREE.Scene(), cam: new THREE.PerspectiveCamera(40, innerWidth / innerHeight, 0.1, 500), car: null, a: 0 };
{
  const s = show.scene;
  s.background = new THREE.Color(0x2a1a12);
  s.fog = new THREE.Fog(0x2a1a12, 18, 60);
  s.environment = envMap(app); s.environmentIntensity = 0.55;
  s.add(new THREE.HemisphereLight(0xffd0a0, 0x402010, 0.8));
  const key = new THREE.DirectionalLight(0xffb070, 3); key.position.set(-6, 8, 4); key.castShadow = true; s.add(key);
  const rim = new THREE.DirectionalLight(0x80c0ff, 1.2); rim.position.set(6, 3, -6); s.add(rim);
  const floor = new THREE.Mesh(new THREE.CylinderGeometry(7, 7.5, 0.4, 40), new THREE.MeshStandardMaterial({ color: 0x5a3a24, roughness: 0.9 }));
  floor.position.y = -0.2; floor.receiveShadow = true; s.add(floor);
  for (let k = 0; k < 14; k++) {
    const a = k / 14 * Math.PI * 2;
    const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 1.4, 10), new THREE.MeshStandardMaterial({ color: k % 3 ? 0x6a2a1a : 0x8a7a2a, roughness: 0.8, metalness: 0.4 }));
    drum.position.set(Math.cos(a) * 9, 0.5, Math.sin(a) * 9); s.add(drum);
  }
}
function showCar(id, looks = resolveLook(state.prof.look[id])) {
  const key = id + JSON.stringify(looks);
  if (show.key === key) return;
  show.key = key;
  if (show.car) show.scene.remove(show.car);
  show.car = buildCar(id, looks);
  show.scene.add(show.car);
}
showCar(state.car);

// ------------------------------------------------------------- screens
function screen(name) {
  for (const el of document.querySelectorAll('.screen')) el.hidden = el.id !== name;
}

function carCards(container, allowRigs) {
  container.innerHTML = '';
  for (const c of CARS) {
    if (c.cls === 'rig' && !allowRigs) continue;
    const el = document.createElement('button');
    el.className = 'car' + (c.id === state.car ? ' sel' : '') + ' cls-' + c.cls;
    el.innerHTML = `<div class="nm">${c.name}</div><div class="cl">${CLASSES[c.cls].name}</div>
      <div class="bar"><span>SPD</span><i style="width:${c.speed * 10}%"></i></div>
      <div class="bar"><span>WGT</span><i style="width:${c.weight * 10}%"></i></div>`;
    el.title = c.blurb;
    if (!owns(state.prof, 'car:' + c.id)) {
      el.classList.add('locked');
      el.insertAdjacentHTML('beforeend', `<div class="price ${state.prof.xp >= ITEMS.get('car:' + c.id).cost ? 'can' : ''}">${xpText(ITEMS.get('car:' + c.id).cost)}</div>`);
      el.onclick = () => openGarage(c.id, 'cars');
      container.appendChild(el);
      continue;
    }
    el.onclick = () => {
      state.car = c.id;
      localStorage.setItem('dr.car', c.id);
      showCar(c.id);
      for (const b of container.querySelectorAll('.car')) b.classList.toggle('sel', b === el);
      $('#car-blurb').textContent = `${c.name}: ${c.blurb}`;
      $('#lobby-car-blurb').textContent = `${c.name}: ${c.blurb}`;
      app.net.send({ t: 'car', car: c.id });
    };
    container.appendChild(el);
  }
}

function fillSelect(sel, items, value) {
  sel.innerHTML = items.map(([v, t]) => `<option value="${v}">${escapeHtml(t)}</option>`).join('');
  sel.value = value;
}

// ------------------------------------------------------------- garage
function drive(id) {
  state.car = id;
  localStorage.setItem('dr.car', id);
  app.net.send({ t: 'car', car: id });
}
const garage = new Garage({
  send: (m) => app.net.send(m),
  show: showCar,
  prof: () => state.prof,
  car: () => state.car,
  key: () => localStorage.getItem('dust.key'),
  drive,
  close: () => { showCar(state.car); refreshMenus(); screen(state.lobby ? 'lobby' : 'title'); },
});
function openGarage(car = state.car, tab) {
  if (state.session) return;
  garage.enter(car, tab);
  screen('garage');
}
$('#btn-garage').onclick = $('#btn-garage2').onclick = () => openGarage();
$('#btn-key').onclick = () => garage.act({ do: 'key' });
$('#btn-key-copy').onclick = async () => {
  try { await navigator.clipboard.writeText($('#key-mine').value); toast('Garage key copied'); } catch { $('#key-mine').select(); toast('Press Ctrl+C or Cmd+C to copy'); }
};
$('#btn-key-use').onclick = () => {
  const k = $('#key-new').value.trim().toLowerCase();
  if (!/^[0-9a-f]{32}$/.test(k)) { toast('That does not look like a garage key.'); return; }
  localStorage.setItem('dust.key', k);
  location.href = '/';
};
function refreshMenus() {
  const p = state.prof, r = rankOf(p.total), can = affordable(p);
  const html = `<span class="lvl">${r.level}</span><span class="who"><b>${r.name}</b><span class="xpbar"><i style="width:${r.frac * 100}%"></i></span></span><span class="bal">${xpText(p.xp)}</span><span class="go">${can.length ? 'New unlocks' : 'Garage'} &#9654;</span>`;
  for (const id of ['#btn-garage', '#btn-garage2']) { $(id).innerHTML = html; $(id).classList.toggle('hot', !!can.length); }
  carCards($('#cars'), false);
  const opts = (kind, list) => list.map(x => `<option value="${x.id}" ${owns(p, `${kind}:${x.id}`) ? '' : 'disabled'}>${escapeHtml(x.name)}${owns(p, `${kind}:${x.id}`) ? '' : ` (locked, ${xpText(ITEMS.get(`${kind}:${x.id}`).cost)})`}</option>`).join('');
  $('#set-track').innerHTML = opts('track', TRACKS);
  $('#set-yard').innerHTML = opts('yard', SALVAGE_YARDS);
  if (state.lobby) renderLobby(state.lobby);
}
app.net.greet = () => ({ t: 'auth', token: localStorage.getItem('dust.key') || '' });
app.net.on('profile', (m) => {
  const first = !!m.token;
  if (m.token) localStorage.setItem('dust.key', m.token);
  state.prof = m.profile;
  if (first && !owns(state.prof, 'car:' + state.car)) drive('bonesaw');
  if (m.bought) {
    app.audio.ding(1200);
    const it = ITEMS.get(m.bought);
    toast(it ? `${it.name} is yours` : 'Upgrade fitted');
    if (it && it.kind === 'car') drive(it.id);
  }
  if (garage.open) garage.refresh(); else if (!state.session) { showCar(state.car); refreshMenus(); }
});

// title
$('#name').value = state.name;
$('#car-blurb').textContent = `${CAR_BY_ID[state.car].name}: ${CAR_BY_ID[state.car].blurb}`;
fillSelect($('#new-mode'), Object.entries(MODES).map(([k, m]) => [k, m.name]), 'run');
$('#new-mode').onchange = () => { $('#mode-blurb').textContent = MODES[$('#new-mode').value].blurb; };
$('#mode-blurb').textContent = MODES.run.blurb;

function hello() {
  const name = $('#name').value.trim() || 'Drifter';
  state.name = name;
  localStorage.setItem('dr.name', name);
  app.audio.unlock();
  app.net.send({ t: 'hello', name, car: state.car });
}
$('#btn-create').onclick = () => { hello(); app.net.send({ t: 'create', settings: { mode: $('#new-mode').value } }); };
$('#btn-solo').onclick = () => { hello(); app.net.send({ t: 'create', settings: { mode: $('#new-mode').value } }); state.autoStart = true; };
$('#btn-join').onclick = () => { const code = $('#join-code').value.trim().toUpperCase(); if (code) { hello(); app.net.send({ t: 'join', code }); } };
$('#join-code').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#btn-join').click(); });

// lobby
$('#btn-leave').onclick = () => { app.net.send({ t: 'leave' }); state.lobby = null; history.replaceState(null, '', '/'); screen('title'); };
$('#btn-copy').onclick = async () => {
  const link = $('#share-link').value;
  try { await navigator.clipboard.writeText(link); $('#btn-copy').textContent = 'Copied'; } catch { $('#share-link').select(); }
  setTimeout(() => { $('#btn-copy').textContent = 'Copy link'; }, 1500);
};
$('#btn-start').onclick = () => { app.audio.unlock(); app.net.send({ t: 'start' }); };
for (const id of ['#set-mode', '#set-track', '#set-yard', '#set-laps', '#set-ai', '#set-ups']) {
  $(id).onchange = () => {
    app.net.send({ t: 'settings', settings: { mode: $('#set-mode').value, track: $('#set-track').value, yard: $('#set-yard').value, laps: Number($('#set-laps').value), ai: Number($('#set-ai').value), ups: $('#set-ups').value === '1' } });
  };
}
fillSelect($('#set-mode'), Object.entries(MODES).map(([k, m]) => [k, m.name]), 'run');
fillSelect($('#set-laps'), [1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => [n, n + (n === 1 ? ' lap' : ' laps')]), 3);
fillSelect($('#set-ai'), [0, 1, 2, 3, 4, 5, 6, 7].map(n => [n, n ? `${n} bots` : 'No bots']), 7);
refreshMenus();

function renderLobby(m) {
  state.lobby = m;
  const isHost = m.host === state.id;
  $('#lobby-code').textContent = m.code;
  const link = `${location.origin}/?lobby=${m.code}`;
  $('#share-link').value = link;
  if (!location.search.includes(m.code)) history.replaceState(null, '', `/?lobby=${m.code}`);
  $('#players').innerHTML = m.players.map(p => `<li class="${p.id === state.id ? 'me' : ''}">${p.id === m.host ? '<span class="crown">HOST</span>' : ''}<span class="lvl" title="${RANKS[(p.rank || 1) - 1][1]}">${p.rank || 1}</span> <b>${escapeHtml(p.name)}</b> <span class="pc">${escapeHtml(CAR_BY_ID[p.car]?.name || '')}</span></li>`).join('');
  const s = m.settings;
  for (const [id, v] of [['#set-mode', s.mode], ['#set-track', s.track], ['#set-yard', s.yard], ['#set-laps', s.laps], ['#set-ai', s.ai], ['#set-ups', s.ups ? '1' : '0']]) { $(id).value = v; $(id).disabled = !isHost; }
  const salvage = s.mode === 'salvage';
  $('#row-track').hidden = salvage;
  $('#row-yard').hidden = !salvage;
  $('#row-laps').hidden = !(s.mode === 'run' || s.mode === 'dustlap' || s.mode === 'showdown');
  $('#row-ai').hidden = !MODES[s.mode].ai || s.mode === 'showdown';
  $('#lobby-mode-blurb').textContent = MODES[s.mode].blurb;
  $('#lobby-track-blurb').textContent = salvage ? SALVAGE_YARDS.find(y => y.id === s.yard).blurb : TRACKS.find(t => t.id === s.track).blurb;
  $('#btn-start').hidden = !isHost;
  $('#btn-start').disabled = m.state !== 'lobby';
  $('#wait-host').hidden = isHost;
  $('#wait-host').textContent = m.state === 'game' ? 'Match in progress - you\'ll join the next one.' : 'Waiting for the host to start...';
  const rigsOk = salvage;
  if (!rigsOk && CAR_BY_ID[state.car].cls === 'rig') { state.car = 'bonesaw'; showCar(state.car); app.net.send({ t: 'car', car: state.car }); }
  carCards($('#lobby-cars'), rigsOk);
  $('#lobby-car-blurb').textContent = `${CAR_BY_ID[state.car].name}: ${CAR_BY_ID[state.car].blurb}`;
}

// ------------------------------------------------------------- network
app.net.on('open', () => {
  if (state.id && state.lobby) { hello(); app.net.send({ t: 'join', code: state.lobby.code }); }
});
app.net.on('welcome', (m) => {
  state.id = m.id;
  if (state.pendingJoin && state.name) {
    hello();
    app.net.send({ t: 'join', code: state.pendingJoin.toUpperCase() });
    state.pendingJoin = null;
  } else if (state.pendingJoin) {
    $('#join-code').value = state.pendingJoin.toUpperCase();
    $('#join-hint').textContent = 'You were invited! Pick a name and a car, then hit Join.';
  }
});
app.net.on('err', (m) => { toast(m.msg); });
app.net.on('lobby', (m) => {
  const wasNull = !state.lobby;
  renderLobby(m);
  if (m.state === 'lobby' && state.session) endSession();
  if (!state.session && m.state !== 'results' && !garage.open) screen('lobby');
  if (state.autoStart && wasNull && m.host === state.id) { state.autoStart = false; app.net.send({ t: 'start' }); }
});
app.net.on('start', (m) => {
  endSession();
  garage.open = false;
  $('#results').hidden = true;
  state.session = new GameSession(app, m);
  screen('none');
  app.audio.duck(false);
});
app.net.on('s', (m) => { if (state.session) state.session.onSnapshot(m); });
app.net.on('results', (m) => {
  showResults(m);
});
app.net.on('close', () => toast('Lost the server. Reconnecting...'));

function endSession() {
  if (document.pointerLockElement) document.exitPointerLock();
  if (state.session) { state.session.dispose(); state.session = null; }
  $('#results').hidden = true;
}

function showResults(m) {
  const r = m.results;
  const el = $('#results');
  const isHost = state.lobby && state.lobby.host === state.id;
  let head, row;
  if (r.mode === 'salvage') {
    head = '<tr><th>#</th><th>Driver</th><th>Car</th><th>Vehicles</th><th>Mult</th><th>Damage bill</th></tr>';
    row = (x) => `<td>${x.rank}</td><td>${escapeHtml(x.name)}</td><td>${CAR_BY_ID[x.car]?.name}</td><td>${x.vehicles}</td><td>x${x.mult}</td><td>${money(x.score)}</td>`;
  } else {
    head = '<tr><th>#</th><th>Driver</th><th>Car</th><th>Scraps</th><th>Wrecks</th><th>Best lap</th><th>Time</th></tr>';
    row = (x) => `<td>${x.rank}</td><td>${escapeHtml(x.name)}${x.human ? '' : ' <i>bot</i>'}</td><td>${CAR_BY_ID[x.car]?.name}</td><td>${x.scraps}</td><td>${x.wrecks}</td><td>${x.best ? fmtTime(x.best) : '-'}</td><td>${x.finishT ? fmtTime(x.finishT) : (x.out ? 'OUT' : '-')}</td>`;
  }
  let xp = '';
  if (m.xp) {
    const a = rankOf(m.xp.before), b = rankOf(m.xp.total), can = affordable(state.prof)[0];
    xp = `<div class="xpbox"><div class="xpsum"><span class="lvl">${b.level}</span><b id="xp-count">+0 XP</b><span class="muted">${b.level > a.level ? `<strong>RANK UP: ${b.name}</strong>` : b.name}</span></div>
      <div class="xpbar big"><i id="xp-fill" style="width:${(b.level > a.level ? 0 : a.frac) * 100}%"></i></div>
      <div class="xplines">${m.xp.lines.map(l => `<span>${l.label}${l.n > 1 ? ` x${l.n}` : ''} <b>+${l.xp}</b></span>`).join('') || '<span>No XP this time. Hit something.</span>'}</div>
      <p class="muted small">${xpText(m.xp.xp)} to spend.${can ? ` Enough for <b>${can.name}</b>, waiting in the Garage.` : ''}</p></div>`;
  }
  let board = '';
  if (r.mode === 'dustlap' && m.board && m.board.length) {
    board = '<h3>Dust Lap board</h3><ol class="lapboard">' + m.board.map(b => `<li>${fmtTime(b.t)} <b>${escapeHtml(b.name)}</b> ${CAR_BY_ID[b.car]?.name || ''}</li>`).join('') + '</ol>';
  }
  el.innerHTML = `<div class="panel"><h2>${MODES[r.mode].name} results</h2><table>${head}${r.rows.map(x => `<tr class="${x.id === state.id ? 'me' : ''}">${row(x)}</tr>`).join('')}</table>${xp}${board}
    <div class="actions">${isHost ? '<button id="btn-back" class="primary">Back to lobby</button>' : '<span class="muted">Back to the lobby shortly...</span>'}</div></div>`;
  el.hidden = false;
  if (m.xp) countUp(m.xp);
  const back = $('#btn-back');
  if (back) back.onclick = () => app.net.send({ t: 'back' });
  app.audio.duck(true);
}

function countUp(x) {
  const t0 = performance.now(), num = $('#xp-count'), up = rankOf(x.total).level > rankOf(x.before).level;
  requestAnimationFrame(() => { const f = $('#xp-fill'); if (f) f.style.width = rankOf(x.total).frac * 100 + '%'; });
  if (up) app.audio.ding(1320);
  const tick = () => {
    if (!num.isConnected) return;
    const k = Math.min(1, (performance.now() - t0) / 1200);
    num.textContent = '+' + xpText(x.gain * (1 - (1 - k) ** 3));
    if (k < 1) requestAnimationFrame(tick);
  };
  tick();
}

let toastT;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('on');
  clearTimeout(toastT);
  toastT = setTimeout(() => t.classList.remove('on'), 3500);
}

// ------------------------------------------------------------ quality
function setQuality(k, remember = true) {
  app.quality = k;
  if (remember) localStorage.setItem('dust.quality', k);
  app.post.apply(k);
  const relight = (scene) => scene && scene.traverse(o => { if (o.material) for (const m of [].concat(o.material)) m.needsUpdate = true; });
  relight(show.scene);
  if (state.session) { state.session.applyQuality(); relight(state.session.scene); }
  $('#quality').value = k;
  toast(`Graphics: ${QUALITY[k].name}`);
}
fillSelect($('#quality'), Object.entries(QUALITY).map(([k, q]) => [k, q.name]), app.quality);
$('#quality').onchange = () => setQuality($('#quality').value);

// --------------------------------------------------------------- keys
app.input.onKey = (code) => {
  app.audio.unlock();
  if (code === 'KeyM') toast(app.audio.toggleMusic() ? 'Radio on' : 'Radio off');
  if (code === 'KeyV') toast(app.radio.toggleVoice() ? 'Static Sally will read her lines aloud' : 'Sally\'s voice off (captions only)');
  if (code === 'KeyC' && state.session) state.session.camMode = (state.session.camMode + 1) % 2;
  if (code === 'Escape' && state.session) $('#pause').hidden = !$('#pause').hidden;
  if (code === 'KeyG') setQuality(Object.keys(QUALITY)[(Object.keys(QUALITY).indexOf(app.quality) + 1) % 3]);
  if (code === 'KeyH') $('#help').hidden = !$('#help').hidden;
};
$('#btn-quit').onclick = () => { $('#pause').hidden = true; app.net.send({ t: 'leave' }); endSession(); state.lobby = null; history.replaceState(null, '', '/'); screen('title'); };
$('#btn-resume').onclick = () => { $('#pause').hidden = true; };
// mouse look: click the game to grab the mouse (Esc lets go), or just drag
canvas.addEventListener('click', () => { if (state.session && !document.pointerLockElement && $('#pause').hidden && canvas.requestPointerLock) canvas.requestPointerLock(); });
addEventListener('mousemove', (e) => {
  if (!state.session) return;
  if (document.pointerLockElement === canvas || (e.buttons & 1 && e.target === canvas)) state.session.mouseLook(e.movementX, e.movementY);
});
if ('ontouchstart' in window) { document.body.classList.add('touch'); app.input.bindTouch($('#touch')); }
document.addEventListener('pointerdown', () => app.audio.unlock(), { once: true });

// --------------------------------------------------------------- loop
addEventListener('resize', () => {
  app.post.resize();
  show.cam.aspect = innerWidth / innerHeight; show.cam.updateProjectionMatrix();
  if (state.session) state.session.resize();
});
// If nobody has picked a quality and the machine is struggling, step it down.
const fps = { n: 0, t: 0 };
function watchFps(now) {
  if (localStorage.getItem('dust.quality') || document.hidden) { fps.n = 0; return; }
  if (!fps.n || now - fps.last > 500) { fps.n = 1; fps.t = fps.last = now; return; }
  fps.last = now;
  if (++fps.n && now - fps.t > 5000) {
    const rate = fps.n * 1000 / (now - fps.t);
    fps.n = 0;
    const keys = Object.keys(QUALITY), k = keys.indexOf(app.quality);
    if (rate < 38 && k > 0) { setQuality(keys[k - 1], false); toast(`Graphics set to ${QUALITY[keys[k - 1]].name} to keep things smooth (G to change)`); }
  }
}
let lastT = performance.now();
function frame(now) {
  const dt = Math.min(0.1, (now - lastT) / 1000);
  lastT = now;
  if (state.session) { state.session.update(dt); watchFps(now); }
  else {
    show.a += dt * 0.35;
    const far = garage.open && innerWidth < innerHeight ? 17 : 9; // stand back on tall screens
    show.cam.position.set(Math.cos(show.a) * far, far * 0.35, Math.sin(show.a) * far);
    show.cam.lookAt(0, 0.8, 0);
    if (show.car) show.car.rotation.y = 0;
    // in the garage, slide the car clear of the panel
    const wide = innerWidth > 800;
    if (garage.open) show.cam.setViewOffset(innerWidth, innerHeight, wide ? innerWidth * 0.2 : 0, wide ? 0 : innerHeight * 0.28, innerWidth, innerHeight);
    else if (show.cam.view) show.cam.clearViewOffset();
    app.post.render(show.scene, show.cam, { sun: false });
  }
  requestAnimationFrame(frame);
}
show.cam.aspect = innerWidth / innerHeight; show.cam.updateProjectionMatrix();
screen('title');
requestAnimationFrame(frame);
window.__dr = { app, state }; // handy for debugging in the console
