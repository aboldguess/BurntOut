// Dust vehicle roster. Every name, class and design here is original to
// this game. Stats are 1..10: speed (top speed) and weight (ram power and
// resistance to being shoved, at the cost of acceleration and turning).

export const CLASSES = {
  runner: { name: 'Runner', blurb: 'Light and quick. Wins races, loses fights.' },
  brawler: { name: 'Brawler', blurb: 'Balanced bruisers built to trade paint.' },
  hauler: { name: 'Hauler', blurb: 'Slow to wind up, impossible to push around.' },
  rig: { name: 'Rig', blurb: 'Salvage-only heavy iron with a huge Blowback.' },
};

// shape: which body the client builds. paint/trim: hex colours.
export const CARS = [
  { id: 'jackrabbit', name: 'Jackrabbit', cls: 'runner', speed: 7, weight: 2, shape: 'buggy', paint: 0xd9a441, trim: 0x2b2b2b,
    blurb: 'Tube-frame dune hopper. Lands jumps like a cat.' },
  { id: 'sidewinder', name: 'Sidewinder', cls: 'runner', speed: 9, weight: 2, shape: 'wedge', paint: 0x3fa7a0, trim: 0x1d1d1d,
    blurb: 'Low wedge with tail fins. Fast, twitchy, fragile.' },
  { id: 'dustdevil', name: 'Dust Devil', cls: 'runner', speed: 10, weight: 1, shape: 'openwheel', paint: 0xe8e2d0, trim: 0xc23b22,
    blurb: 'Salt-flat speed sled with exposed wheels. Pure pace.' },
  { id: 'bonesaw', name: 'Bonesaw', cls: 'brawler', speed: 7, weight: 6, shape: 'muscle', paint: 0x8c2f1c, trim: 0xb8b8b0,
    blurb: 'Long-hood V8 with a sawtooth cow-catcher.' },
  { id: 'coyote', name: 'Coyote', cls: 'brawler', speed: 6, weight: 6, shape: 'pickup', paint: 0x6b7a3a, trim: 0x2a2a2a,
    blurb: 'Lifted scav pickup with a cargo cage.' },
  { id: 'hammerhead', name: 'Hammerhead', cls: 'brawler', speed: 8, weight: 5, shape: 'sedan', paint: 0x4a5560, trim: 0xd47a1c,
    blurb: 'Plated four-door with a wide ram plate.' },
  { id: 'kettle', name: 'Kettle', cls: 'hauler', speed: 6, weight: 8, shape: 'rod', paint: 0x5c3a24, trim: 0xc9a227,
    blurb: 'Boiler-tank hot rod. Whistles when it boosts.' },
  { id: 'mule', name: 'Mule', cls: 'hauler', speed: 5, weight: 9, shape: 'flatbed', paint: 0x9b6b3d, trim: 0x333333,
    blurb: 'Stake-bed hauler with a spare-tyre bumper.' },
  { id: 'ironsides', name: 'Ironsides', cls: 'hauler', speed: 5, weight: 10, shape: 'van', paint: 0x3d3f36, trim: 0x9a8f6a,
    blurb: 'Riveted box van. Rolling fortress.' },
  // Salvage-only rigs
  { id: 'behemoth', name: 'Behemoth', cls: 'rig', speed: 4, weight: 10, shape: 'cab', paint: 0xa03b1e, trim: 0x222222, blast: 1.4,
    blurb: 'Tractor cab with a plough. Plows deep into traffic.' },
  { id: 'furnace', name: 'Furnace', cls: 'rig', speed: 4, weight: 10, shape: 'tanker', paint: 0xc8b89a, trim: 0x8a1c1c, blast: 2.0,
    blurb: 'Fuel tanker. Biggest Blowback in the wastes.' },
];

export const CAR_BY_ID = Object.fromEntries(CARS.map(c => [c.id, c]));

// Physics parameters derived from the two published stats, plus garage
// upgrades: up = { engine, tyres, plating, injector }, each 0..3.
export function carParams(id, up = {}) {
  const c = CAR_BY_ID[id] || CARS[0];
  const w = c.weight, s = c.speed;
  const rig = c.cls === 'rig';
  const eng = up.engine || 0, tyr = up.tyres || 0, pla = up.plating || 0, inj = up.injector || 0;
  return {
    id: c.id,
    maxSpeed: 46 + s * 3.2 + eng * 1.2,          // m/s on throttle
    boostSpeed: 17 + s * 0.6 + inj * 1.5,        // extra top speed on Juice
    accel: 26 - w * 1.2 + eng * 0.7,             // m/s^2 near standstill
    turn: 2.3 - w * 0.07 + tyr * 0.06,            // rad/s steering at speed
    grip: 9 - w * 0.25 + tyr * 0.35,              // lateral slip decay
    mass: (1 + w * 0.32) * (1 + pla * 0.07),
    halfLen: rig ? 4.2 : (w >= 8 ? 2.7 : 2.3),
    radius: rig ? 1.5 : (w >= 8 ? 1.25 : 1.05),
    blast: c.blast || (0.8 + w * 0.05),
  };
}

// Ambient traffic of the wastes: convoys, not commuters.
export const TRAFFIC_TYPES = [
  { id: 'runabout', name: 'Runabout', len: 4.4, wid: 1.9, mass: 3, value: 900, color: 0x9a8c74 },
  { id: 'scrapper', name: 'Scrap Hauler', len: 8.5, wid: 2.5, mass: 8, value: 4200, color: 0x6e5b45 },
  { id: 'tanker', name: 'Guzzle Tanker', len: 10.5, wid: 2.6, mass: 10, value: 9000, color: 0xb9ab8a, explosive: true },
  { id: 'crawler', name: 'Crawler Bus', len: 11.5, wid: 2.7, mass: 11, value: 7500, color: 0x7d8a6a },
  { id: 'trike', name: 'Sand Trike', len: 2.6, wid: 1.4, mass: 1.2, value: 400, color: 0x8a3a2a },
];
export const TRAFFIC_BY_ID = Object.fromEntries(TRAFFIC_TYPES.map(t => [t.id, t]));
