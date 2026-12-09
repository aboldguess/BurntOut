// Game modes and the house vocabulary. All original to Dust Riot.

export const GAME_NAME = 'Dust Riot';

export const TERMS = {
  boost: 'Juice',
  multiplier: 'Heat',
  takedown: 'Scrap',
  aftertouch: 'Deadstick',
  detonate: 'Blowback',
};

export const MODES = {
  run: { name: 'Run', blurb: 'Straight race. First across the line after the last lap wins. Scrap anyone in the way.',
    laps: 3, ai: true, traffic: true, maxCars: 8 },
  warpath: { name: 'Warpath', blurb: 'Two and a half minutes to scrap as many rivals as you can. Each Scrap buys more time. Three wrecks and you are totaled.',
    time: 150, ai: true, traffic: true, maxCars: 8 },
  salvage: { name: 'Salvage', blurb: 'Fire yourself into a busy junction and cause the costliest pile-up. Hit the Blowback to set off your wreck.',
    ai: false, traffic: true, maxCars: 8 },
  lastrig: { name: 'Last Rig Rolling', blurb: 'Every lap, whoever is in last place gets blown off the road. Be the last one moving.',
    ai: true, traffic: true, maxCars: 8 },
  dustlap: { name: 'Dust Lap', blurb: 'Flying laps against the clock and the convoys. No rivals. Best lap goes on the board.',
    laps: 3, ai: false, traffic: true, maxCars: 8 },
  showdown: { name: 'Showdown', blurb: 'One on one, two laps. Beat them and they owe you a story.',
    laps: 2, ai: true, traffic: true, maxCars: 2 },
};

export const SALVAGE_YARDS = [
  { id: 'cattlegrid', name: 'Cattle Grid', blurb: 'A four-way where the scrap convoys never stop.', seed: 3, ramp: false, queue: 4, x2: [0, 6], x4: [-46, -5] },
  { id: 'tankfarm', name: 'Tank Farm Turnoff', blurb: 'Tanker-heavy crossing. Light one, light them all.', seed: 9, ramp: true, queue: 3, x2: [20, 5], x4: [62, -6], tankers: true },
  { id: 'busdepot', name: 'Crawler Depot', blurb: 'Buses queue both ways. Go big over the ramp.', seed: 17, ramp: true, queue: 6, x2: [-12, 14], x4: [0, 52], buses: true },
];
export const YARD_BY_ID = Object.fromEntries(SALVAGE_YARDS.map(y => [y.id, y]));

// Car flag bits in snapshots
export const F = { BOOST: 1, DRIFT: 2, AIR: 4, ONCOMING: 8, DRAFT: 16, WRECK: 32, GHOST: 64, OUT: 128, DONE: 256, BRAKE: 512 };
