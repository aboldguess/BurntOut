// Player profiles: XP, unlocks and paint jobs, kept in data/profiles.json.
// A browser proves who it is with a random token held in its local storage.
// Only a hash of the token is stored, so the file can't be used to log in.
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes, createHash } from 'node:crypto';
import { freshProfile, ITEMS, owns, upgradeCost, upgradeLevel, UPGRADES, cleanLook } from '../shared/progress.js';
import { CARS } from '../shared/cars.js';

const TOKEN = /^[0-9a-f]{32}$/;
const isCar = (id) => CARS.some(c => c.id === id);

export class Profiles {
  constructor(dir, { unlockAll = false } = {}) {
    this.file = path.join(dir, 'profiles.json');
    this.unlockAll = unlockAll;
    this.map = new Map();
    this.timer = null;
    let raw = null;
    try { raw = fs.readFileSync(this.file, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    if (raw !== null) {
      try {
        for (const [k, p] of Object.entries(JSON.parse(raw).players)) this.map.set(k, { ...freshProfile(), ...p });
      } catch (e) {
        // never write over a file we couldn't read
        const bad = `${this.file}.bad-${Date.now()}`;
        fs.renameSync(this.file, bad);
        console.warn(`Could not read ${this.file} (${e.message}). Kept it as ${bad} and started fresh.`);
      }
    }
  }

  // Look a player up by token, or hand out a new token. New profiles aren't
  // saved until they earn something, so passers-by leave nothing behind.
  login(token) {
    if (typeof token !== 'string' || !TOKEN.test(token)) token = randomBytes(16).toString('hex');
    const key = createHash('sha256').update(token).digest('hex');
    return { token, key, prof: this.map.get(key) || freshProfile() };
  }

  save(key, prof) {
    if (!key) return;
    // two tabs can log in before either one has earned anything
    this.map.set(key, prof);
    if (!this.timer) this.timer = setTimeout(() => this.flush(), 1000);
  }

  flush() {
    if (!this.timer) return;
    clearTimeout(this.timer);
    this.timer = null;
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = this.file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify({ v: 1, players: Object.fromEntries(this.map) }));
      fs.renameSync(tmp, this.file); // all or nothing, even if the power goes
    } catch (e) { console.warn('Could not save profiles:', e.message); }
  }

  view(prof) { return this.unlockAll ? { ...prof, all: 1 } : prof; }
  owns(prof, key) { return owns(this.view(prof), key); }
}

// Spend XP. Each returns null when done or a message saying why not.
export function buyItem(prof, key) {
  const it = ITEMS.get(key);
  if (!it) return 'No such item.';
  if (owns(prof, key)) return 'You already own that.';
  if (prof.xp < it.cost) return `${it.name} costs ${it.cost} XP and you have ${prof.xp}.`;
  prof.xp -= it.cost;
  prof.owned.push(key);
  return null;
}

export function buyUpgrade(prof, car, id) {
  if (!isCar(car) || !UPGRADES.some(u => u.id === id)) return 'No such upgrade.';
  if (!owns(prof, `car:${car}`)) return 'Unlock the car first.';
  const lvl = upgradeLevel(prof, car, id), cost = upgradeCost(lvl);
  if (cost === null) return 'That is already maxed out.';
  if (prof.xp < cost) return `That costs ${cost} XP and you have ${prof.xp}.`;
  prof.xp -= cost;
  prof.ups[car] = { ...prof.ups[car], [id]: lvl + 1 };
  return null;
}

export function setLook(prof, car, look) {
  if (!isCar(car)) return false;
  prof.look[car] = cleanLook(prof, look);
  return true;
}
