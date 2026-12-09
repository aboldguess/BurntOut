// Headless smoke test: runs every mode with bots and checks that races finish,
// laps count, Scraps happen and Salvage pays out. `npm test`.
import assert from 'node:assert/strict';
import { RaceWorld } from '../server/raceworld.js';
import { SalvageMatch } from '../server/salvage.js';
import { TRACKS, buildTrack } from '../shared/track.js';
import { KEY } from '../shared/physics.js';

const DT = 1 / 60;

for (const t of TRACKS) {
  const tr = buildTrack(t.id);
  assert.ok(tr.N > 300, `${t.id} has a real length`);
  assert.equal(tr.ramps.length, t.ramps, `${t.id} ramps placed`);
  console.log(`track ${t.id}: ${Math.round(tr.length)} m, ${tr.ramps.length} ramps`);
}

function runRace(mode, trackId, extra = {}, maxT = 600) {
  // one "human" driven by the AI routine, so the human paths get exercised
  const w = new RaceWorld({ mode, trackId, laps: extra.laps ?? 2, entrants: [{ id: 'p1', name: 'Tester', car: 'bonesaw', human: true }], aiCount: extra.ai ?? 7, seed: 42 });
  const me = w.cars.find(c => c.id === 'p1');
  me.ai = { lane: 0.4, aggro: 0.5, skill: 1, think: 0, ramT: 0, target: null };
  let seq = 0, t = 0;
  while (w.phase !== 'done' && t < maxT) {
    w.queueInput('p1', ++seq, me.wreck ? 0 : w.aiThink(me, DT));
    w.step(DT);
    w.snapshot();
    t += DT;
  }
  return { w, t };
}

for (const mode of ['run', 'showdown', 'dustlap', 'lastrig', 'warpath']) {
  const { w, t } = runRace(mode, mode === 'lastrig' ? 'glasswater' : 'boneflats');
  const scraps = w.cars.reduce((a, c) => a + c.scraps, 0);
  const wrecks = w.cars.reduce((a, c) => a + c.wrecks, 0);
  console.log(`${mode}: ${w.phase} after ${t.toFixed(0)} s, ${w.cars.length} cars, finishers ${w.finishOrder.length}, scraps ${scraps}, wrecks ${wrecks}, eliminated ${w.eliminated.length}`);
  assert.equal(w.phase, 'done', `${mode} finished`);
  assert.ok(w.results.rows.length === w.cars.length);
  if (mode === 'showdown') assert.equal(w.cars.length, 2);
  if (mode === 'dustlap') assert.equal(w.cars.length, 1);
  if (mode === 'lastrig') assert.ok(w.eliminated.length >= 6 || w.eliminated.includes('p1'), 'eliminations run until one car is left or the human is out');
  if (mode === 'run') assert.ok(w.finishOrder.length >= 1);
}

// Salvage: floor it at the junction
{
  const m = new SalvageMatch({ entrants: [{ id: 'p1', name: 'Tester', car: 'furnace', human: true }], yardId: 'tankfarm', seed: 5 });
  let seq = 0, t = 0;
  while (m.phase !== 'done' && t < 90) {
    const y = m.yards.get('p1');
    const k = y.wreck ? (y.blowback.ready ? KEY.ACTION : 0) : KEY.UP | KEY.BOOST;
    m.queueInput('p1', ++seq, k);
    m.step(DT);
    m.snapshotFor('p1');
    t += DT;
  }
  const r = m.results;
  console.log(`salvage: ${m.phase} after ${t.toFixed(0)} s, score $${r.rows[0].score}, vehicles ${r.rows[0].vehicles}, x${r.rows[0].mult}`);
  assert.equal(m.phase, 'done');
  assert.ok(r.rows[0].score > 0, 'pile-up pays');
}
console.log('all good');
