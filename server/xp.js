// Adds up what each human earned in one match.
import { XP, airXp, salvageXp } from '../shared/progress.js';

export class Tally {
  constructor(ids) { this.by = new Map(ids.map(id => [id, new Map()])); }

  add(id, label, xp, n = 1) {
    const lines = this.by.get(id);
    if (!lines || !xp) return;
    const l = lines.get(label) || { label, n: 0, xp: 0 };
    l.n += n; l.xp += xp;
    lines.set(label, l);
  }

  // fed every event the sim emits
  note(e) {
    if (e.e === 'scrap') {
      this.add(e.by, 'Scraps', XP.scrap);
      if (e.pay) this.add(e.by, 'Paybacks', XP.payback);
      if (e.k === 'deadstick') this.add(e.by, 'Deadstick scraps', XP.deadstick);
    } else if (e.e === 'stunt') {
      if (e.k === 'near') this.add(e.id, 'Near misses', XP.near);
      if (e.k === 'air') this.add(e.id, 'Big air', airXp(e.v));
    } else if (e.e === 'lap') this.add(e.id, 'Laps', XP.lap);
  }

  finish(results) {
    for (const r of results.rows) {
      if (!this.by.has(r.id)) continue;
      if (results.mode === 'salvage') this.add(r.id, 'Damage bill', salvageXp(r.score));
      const beaten = results.rows.length - r.rank;
      this.add(r.id, 'Rivals beaten', beaten * XP.rival, beaten);
      if (r.rank === 1 && results.rows.length > 1) this.add(r.id, 'Winner', XP.win);
    }
  }

  // Hand over one player's earnings, once.
  take(id) {
    const lines = [...(this.by.get(id)?.values() || [])];
    this.by.delete(id);
    return { lines, gain: lines.reduce((a, l) => a + l.xp, 0) };
  }
}
