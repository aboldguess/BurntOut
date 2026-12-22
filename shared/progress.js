// XP, ranks and everything it buys. Shared so the garage shows exactly the
// prices and effects the server enforces.
import { CARS, CAR_BY_ID } from './cars.js';
import { TRACKS } from './track.js';
import { SALVAGE_YARDS } from './modes.js';

// What a match pays. Bots pay the same as people: a Scrap is a Scrap.
export const XP = {
  scrap: 100, payback: 50, deadstick: 50, // the last two go on top of the Scrap
  near: 10, air: 15,                      // air is per half second off the ground
  lap: 25, rival: 50, win: 150, record: 250,
};
export const airXp = (secs) => Math.max(1, Math.round(secs * 2)) * XP.air;
// Damage bills run from thousands to millions, so the payout flattens out.
export const salvageXp = (score) => Math.round(40 * Math.sqrt(Math.max(0, score) / 1000));

// Rank comes from all the XP you ever earned; spending never costs you rank.
export const RANKS = [
  [0, 'Drifter'], [1000, 'Scavenger'], [3000, 'Road Rat'], [6000, 'Gearhead'], [10000, 'Convoy Breaker'],
  [16000, 'Raider'], [25000, 'Road Captain'], [40000, 'Warlord'], [65000, 'Dust Baron'], [100000, 'Last Rig Rolling'],
];
export function rankOf(total) {
  let k = 0;
  while (k + 1 < RANKS.length && total >= RANKS[k + 1][0]) k++;
  const next = RANKS[k + 1];
  return { level: k + 1, name: RANKS[k][1], next: next ? next[0] : null, frac: next ? (total - RANKS[k][0]) / (next[0] - RANKS[k][0]) : 1 };
}

// ------------------------------------------------------------------ catalogue
const CAR_COST = { coyote: 600, hammerhead: 1200, sidewinder: 1500, kettle: 1800, ironsides: 2400, dustdevil: 3200, furnace: 2500 };
const TRACK_COST = { rustgut: 800, glasswater: 1600 };
const YARD_COST = { tankfarm: 700, busdepot: 1400 };

// Any owned paint can go on the body or the trim.
export const PAINTS = [
  ['rust', 'Rust', 0x8c3a1c, 0], ['sand', 'Sand', 0xc9a066, 0], ['soot', 'Soot', 0x24211e, 0], ['bone', 'Bone', 0xe8e2d0, 0],
  ['army', 'Army Surplus', 0x5b6638, 100], ['oxide', 'Oxide Blue', 0x2f5f7c, 100], ['mustard', 'Mustard', 0xd6a21e, 150], ['oasis', 'Oasis', 0x2f9c92, 150],
  ['ember', 'Ember', 0xe0561b, 200], ['arterial', 'Arterial', 0xb01217, 200], ['venom', 'Venom', 0x86c71f, 300], ['nightshade', 'Nightshade', 0x5b2a86, 300],
  ['hotpink', 'Bad Idea Pink', 0xe0408a, 400], ['ice', 'Mirage', 0x9fd8ea, 400],
].map(([id, name, hex, cost]) => ({ id, name, hex, cost }));
export const PATTERNS = [
  ['none', 'Plain', 0], ['single', 'Single stripe', 0], ['stripes', 'Twin stripes', 100], ['hazard', 'Hazard', 200], ['checker', 'Checker', 250],
  ['camo', 'Camo', 300], ['flames', 'Flames', 400], ['tiger', 'Tiger', 500],
].map(([id, name, cost]) => ({ id, name, cost }));
export const FINISHES = [['worn', 'Sun-worn', 0], ['matte', 'Matte', 200], ['metal', 'Bare metal', 500], ['chrome', 'Chrome', 1500]].map(([id, name, cost]) => ({ id, name, cost }));
export const FLAMES = [
  ['juice', 'Juice green', 0x9dff2a, 0], ['orange', 'Dirty orange', 0xff7a1a, 200], ['blue', 'Blue torch', 0x3aa0ff, 400], ['violet', 'Violet', 0xb04aff, 600], ['white', 'White heat', 0xfff2d0, 800],
].map(([id, name, hex, cost]) => ({ id, name, hex, cost }));

export const UPGRADES = [
  { id: 'engine', name: 'Engine', blurb: 'More top speed and pull.' },
  { id: 'tyres', name: 'Tyres', blurb: 'Sharper turning, more grip.' },
  { id: 'plating', name: 'Plating', blurb: 'Hit harder, take harder hits.' },
  { id: 'injector', name: 'Injector', blurb: 'Juice kicks harder.' },
];
export const UPGRADE_COST = [300, 700, 1500]; // per car, one level at a time

// key -> { key, kind, id, name, cost }. A Map, so odd keys off the wire find nothing.
export const ITEMS = new Map();
const add = (kind, id, name, cost) => ITEMS.set(`${kind}:${id}`, { key: `${kind}:${id}`, kind, id, name, cost: cost || 0 });
for (const c of CARS) add('car', c.id, c.name, CAR_COST[c.id]);
for (const t of TRACKS) add('track', t.id, t.name, TRACK_COST[t.id]);
for (const y of SALVAGE_YARDS) add('yard', y.id, y.name, YARD_COST[y.id]);
for (const p of PAINTS) add('paint', p.id, p.name, p.cost);
for (const p of PATTERNS) add('pattern', p.id, p.name, p.cost);
for (const p of FINISHES) add('finish', p.id, p.name, p.cost);
for (const p of FLAMES) add('flame', p.id, p.name, p.cost);

export function owns(prof, key) {
  const it = ITEMS.get(key);
  return !!it && (it.cost === 0 || !!prof.all || prof.owned.includes(key));
}
export const upgradeLevel = (prof, car, id) => (prof.ups[car] && prof.ups[car][id]) || 0;
export const upgradeCost = (level) => UPGRADE_COST[level] ?? null; // null: maxed out

// ---------------------------------------------------------------------- looks
// Saved as ids ({ paint: 'ember', pattern: 'flames' }); a missing field means
// the car's factory look.
export const LOOK_FIELDS = { paint: 'paint', trim: 'paint', pattern: 'pattern', finish: 'finish', flame: 'flame' };
export function cleanLook(prof, look) {
  const out = {};
  for (const [f, kind] of Object.entries(LOOK_FIELDS)) {
    const v = look && look[f];
    if (typeof v === 'string' && owns(prof, `${kind}:${v}`)) out[f] = v;
  }
  return out;
}
const hexOf = (list, id) => (list.find(x => x.id === id) || {}).hex;
// ids -> the options buildCar takes
export function resolveLook(look) {
  const o = {};
  if (!look) return o;
  if (look.paint) o.paint = hexOf(PAINTS, look.paint);
  if (look.trim) o.trim = hexOf(PAINTS, look.trim);
  if (look.pattern) o.pattern = look.pattern;
  if (look.finish) o.finish = look.finish;
  if (look.flame) o.flame = hexOf(FLAMES, look.flame);
  return o;
}
export function randomLook(rand = Math.random) {
  const pick = (a) => a[Math.floor(rand() * a.length)].id;
  if (rand() < 0.3) return {};
  const paint = pick(PAINTS);
  let trim = pick(PAINTS);
  while (trim === paint) trim = pick(PAINTS);
  return { paint, trim, pattern: pick(PATTERNS), finish: rand() < 0.3 ? pick(FINISHES) : 'worn', flame: rand() < 0.3 ? pick(FLAMES) : 'juice' };
}

export const freshProfile = () => ({ xp: 0, total: 0, matches: 0, scraps: 0, wins: 0, owned: [], ups: {}, look: {} });
export { CAR_BY_ID };
