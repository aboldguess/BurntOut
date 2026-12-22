// The garage: spend XP on cars, paint, upgrades and places to race. The car
// turns on its plinth behind the panel and wears whatever you point at, so
// you can try things on before paying.
import { CARS, CAR_BY_ID, CLASSES, carParams } from '/shared/cars.js';
import { TRACKS } from '/shared/track.js';
import { SALVAGE_YARDS } from '/shared/modes.js';
import { PAINTS, PATTERNS, FINISHES, FLAMES, UPGRADES, UPGRADE_COST, ITEMS, RANKS, rankOf, owns, upgradeLevel, upgradeCost, resolveLook } from '/shared/progress.js';

const $ = (s) => document.querySelector(s);
const css = (hex) => '#' + hex.toString(16).padStart(6, '0');
export const xpText = (n) => Math.round(n).toLocaleString('en-US') + ' XP';

const TABS = [['cars', 'Cars'], ['paint', 'Paint shop'], ['ups', 'Upgrades'], ['places', 'Tracks']];
const LOOKS = [['paint', 'Body', PAINTS], ['trim', 'Trim', PAINTS], ['pattern', 'Pattern', PATTERNS], ['finish', 'Finish', FINISHES], ['flame', 'Juice flame', FLAMES]];
const KIND = { paint: 'paint', trim: 'paint', pattern: 'pattern', finish: 'finish', flame: 'flame' };

export class Garage {
  // api: { send, show(carId, opts), drive(carId), close(), prof(), car(), key() , useKey(k) }
  constructor(api) {
    this.api = api;
    this.open = false;
    this.tab = 'cars';
    this.car = 'bonesaw';
    this.trial = {};
    $('#garage-tabs').innerHTML = TABS.map(([id, n]) => `<button data-tab="${id}">${n}</button>`).join('');
    $('#garage-tabs').onclick = (e) => { const t = e.target.dataset.tab; if (t) { this.tab = t; this.trial = {}; this.render(); } };
    $('#garage-body').onclick = (e) => { const b = e.target.closest('[data-do]'); if (b && !b.disabled) this.act(b.dataset); };
    $('#garage-foot').onclick = (e) => { const b = e.target.closest('[data-do]'); if (b && !b.disabled) this.act(b.dataset); };
    $('#btn-garage-close').onclick = () => { this.open = false; this.api.close(); };
  }

  enter(car, tab) {
    this.open = true;
    this.car = car;
    if (tab) this.tab = tab;
    this.trial = {};
    this.render();
  }

  look() { return { ...this.api.prof().look[this.car], ...this.trial }; }

  act(d) {
    const p = this.api.prof(), send = this.api.send;
    switch (d.do) {
      case 'car':
        this.car = d.id; this.trial = {};
        if (owns(p, 'car:' + d.id)) this.api.drive(d.id);
        break;
      case 'buy': send({ t: 'buy', key: d.key }); return;
      case 'up': send({ t: 'upgrade', car: this.car, id: d.id }); return;
      case 'try': {
        // owned: wear it now. Locked: just try it on.
        if (d.id === '') { const l = { ...p.look[this.car] }; delete l[d.field]; delete this.trial[d.field]; send({ t: 'look', car: this.car, look: l }); return; }
        if (owns(p, `${KIND[d.field]}:${d.id}`)) { delete this.trial[d.field]; send({ t: 'look', car: this.car, look: { ...p.look[this.car], [d.field]: d.id } }); return; }
        this.trial[d.field] = d.id;
        break;
      }
      case 'buylook': {
        for (const key of this.trialKeys()) send({ t: 'buy', key });
        send({ t: 'look', car: this.car, look: this.look() });
        this.trial = {};
        return;
      }
      case 'drop': this.trial = {}; break;
      case 'key': {
        const box = $('#garage-key'); box.hidden = !box.hidden;
        $('#key-mine').value = this.api.key() || '';
        return;
      }
    }
    this.render();
  }

  trialKeys() { return [...new Set(Object.entries(this.trial).map(([f, id]) => `${KIND[f]}:${id}`))].filter(k => !owns(this.api.prof(), k)); }

  // fresh profile from the server
  refresh() { if (this.open) this.render(); }

  render() {
    const p = this.api.prof(), c = CAR_BY_ID[this.car], mine = owns(p, 'car:' + this.car);
    for (const b of $('#garage-tabs').children) b.classList.toggle('sel', b.dataset.tab === this.tab);
    const r = rankOf(p.total);
    $('#garage-xp').innerHTML = `<b>${xpText(p.xp)}</b> <span>to spend</span>`;
    $('#garage-rank').innerHTML = `<span class="lvl">${r.level}</span> ${r.name}<div class="xpbar"><i style="width:${r.frac * 100}%"></i></div><small>${r.next ? `${xpText(r.next - p.total)} to ${RANKS[r.level][1]}` : 'Top of the heap'}</small>`;
    $('#garage-name').innerHTML = `${c.name} <small>${CLASSES[c.cls].name}</small>`;
    $('#garage-blurb').textContent = c.blurb;
    const body = $('#garage-body'), top = body.scrollTop;
    body.innerHTML = this[this.tab](p, mine);
    body.scrollTop = this.last === this.tab ? top : 0;
    this.last = this.tab;
    this.foot(p, c, mine);
    this.api.show(this.car, resolveLook(this.look()));
  }

  foot(p, c, mine) {
    let h = '';
    const keys = this.tab === 'paint' ? this.trialKeys() : [];
    if (!mine) h = this.buyBtn(p, 'car:' + c.id, `Unlock ${c.name}`);
    else if (keys.length) {
      const cost = keys.reduce((a, k) => a + ITEMS.get(k).cost, 0);
      h = `<button class="primary" data-do="buylook" ${p.xp < cost ? 'disabled' : ''}>Buy ${keys.map(k => ITEMS.get(k).name).join(' + ')} · ${xpText(cost)}</button><button data-do="drop">Put it back</button>`;
      if (p.xp < cost) h += `<p class="muted small">You need ${xpText(cost - p.xp)} more. Trying on is free.</p>`;
    } else h = this.api.car() === c.id ? '<p class="driving">This is your ride</p>' : `<button class="primary" data-do="car" data-id="${c.id}">Drive this one</button>`;
    $('#garage-foot').innerHTML = h;
  }

  buyBtn(p, key, label) {
    const it = ITEMS.get(key), short = it.cost - p.xp;
    return `<button class="primary" data-do="buy" data-key="${key}" ${short > 0 ? 'disabled' : ''}>${label} · ${xpText(it.cost)}</button>${short > 0 ? `<p class="muted small">${xpText(short)} to go.</p>` : ''}`;
  }

  cars(p) {
    return '<div class="cars">' + CARS.map(c => {
      const key = 'car:' + c.id, has = owns(p, key);
      return `<button class="car cls-${c.cls} ${c.id === this.car ? 'sel' : ''} ${has ? '' : 'locked'}" data-do="car" data-id="${c.id}"><div class="nm">${c.name}</div>
        <div class="cl">${CLASSES[c.cls].name}${c.cls === 'rig' ? ' · Salvage only' : ''}</div>
        <div class="bar"><span>SPD</span><i style="width:${c.speed * 10}%"></i></div><div class="bar"><span>WGT</span><i style="width:${c.weight * 10}%"></i></div>
        ${has ? '' : `<div class="price ${p.xp >= ITEMS.get(key).cost ? 'can' : ''}">${xpText(ITEMS.get(key).cost)}</div>`}</button>`;
    }).join('') + '</div>';
  }

  paint(p) {
    const look = this.look();
    return LOOKS.map(([field, name, list]) => {
      const chips = [`<button class="chip ${look[field] ? '' : 'sel'}" data-do="try" data-field="${field}" data-id="">Factory</button>`].concat(list.map(x => {
        const key = `${KIND[field]}:${x.id}`, has = owns(p, key);
        const sw = x.hex === undefined ? '' : `<i class="sw" style="background:${css(x.hex)}"></i>`;
        return `<button class="chip ${look[field] === x.id ? 'sel' : ''} ${has ? '' : 'locked'}" data-do="try" data-field="${field}" data-id="${x.id}">${sw}${x.name}${has ? '' : ` <em>${x.cost}</em>`}</button>`;
      }));
      return `<h3>${name}</h3><div class="chips">${chips.join('')}</div>`;
    }).join('');
  }

  ups(p, mine) {
    const u = p.ups[this.car] || {}, P = carParams(this.car, u), P0 = carParams(this.car);
    const kmh = (v) => Math.round(v * 3.6);
    const stat = { engine: `Top speed ${kmh(P.maxSpeed)} km/h`, tyres: `Turning +${Math.round((P.turn / P0.turn - 1) * 100)}%, grip +${Math.round((P.grip / P0.grip - 1) * 100)}%`,
      plating: `Ramming weight +${Math.round((P.mass / P0.mass - 1) * 100)}%`, injector: `On Juice ${kmh(P.maxSpeed + P.boostSpeed)} km/h` };
    return `<p class="muted small">Upgrades belong to this car. A host can switch them off for a level race.</p>` + UPGRADES.map(x => {
      const lvl = upgradeLevel(p, this.car, x.id), cost = upgradeCost(lvl);
      return `<div class="up"><div><b>${x.name}</b> <span class="pips">${UPGRADE_COST.map((_, k) => `<i class="${k < lvl ? 'on' : ''}"></i>`).join('')}</span><br><span class="muted small">${x.blurb} ${stat[x.id]}.</span></div>
        ${cost === null ? '<span class="maxed">MAXED</span>' : `<button data-do="up" data-id="${x.id}" ${!mine || p.xp < cost ? 'disabled' : ''}>${xpText(cost)}</button>`}</div>`;
    }).join('');
  }

  places(p) {
    const list = (kind, items) => items.map(t => {
      const key = `${kind}:${t.id}`, has = owns(p, key), cost = ITEMS.get(key).cost;
      return `<div class="up"><div><b>${t.name}</b><br><span class="muted small">${t.blurb}</span></div>${has ? '<span class="maxed">OPEN</span>' : `<button data-do="buy" data-key="${key}" ${p.xp < cost ? 'disabled' : ''}>${xpText(cost)}</button>`}</div>`;
    }).join('');
    return `<p class="muted small">Only the host needs a track unlocked. Friends can join anywhere.</p><h3>Tracks</h3>${list('track', TRACKS)}<h3>Salvage junctions</h3>${list('yard', SALVAGE_YARDS)}`;
  }
}

// What the player could buy right now, dearest first.
export function affordable(prof) {
  return [...ITEMS.values()].filter(i => (i.kind === 'car' || i.kind === 'track' || i.kind === 'yard') && !owns(prof, i.key) && i.cost <= prof.xp).sort((a, b) => b.cost - a.cost);
}
