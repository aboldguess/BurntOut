# DUST

An original multiplayer arcade racer for the browser: scrap-built cars, wasteland highways full of convoy traffic, and a game built around wrecking your rivals. Up to 8 drivers per lobby, bots fill the empty seats, friends join with a link.

> The `takedawn/` folder holds the TakeDawn fork this repo started from. It's kept for reference only: DUST uses none of its code, assets, names, tracks, cars or audio.

## Run it

You need [Node.js](https://nodejs.org/) 18 or newer. Then:

| System | How |
| --- | --- |
| Linux, Raspberry Pi 4/5 | `./start.sh` |
| macOS (Apple silicon or Intel) | `./start.sh`, or double-click `start.command` |
| Windows 10/11 | double-click `start.cmd`, or run `start.cmd` in a terminal |
| Anywhere | `npm install` then `npm start` |

The server prints the addresses to open. Point a browser at it (Chrome, Edge, Firefox or Safari) and hit **Play now**.

### Server options

```
node server/server.js [options]      (or ./start.sh [options], start.cmd [options])

  --port, -p <n>    port to try first (default 8080, or the PORT environment variable)
  --localhost       only this computer can connect
  --lan             only your local network can connect
  --internet        all interfaces, ready for port-forwarded online play (the default)
  --host <addr>     bind to one specific address
  --port-tries <n>  how many ports upward to try if the port is busy (default 50)
  --unlock-all      every car, track and paint is free for everyone
```

If the port is in use the server moves up to the next free one and tells you which.

**Playing over the internet:** run with the default (`--internet`), forward the TCP port it reports on your router to the machine running the server, and send friends `http://<your-public-ip>:<port>/?lobby=CODE`. It's plain HTTP and WebSockets on one port, so only that one port needs forwarding.

## How to play

| Key | Does |
| --- | --- |
| W / Up | Throttle |
| S / Down | Brake and reverse. Hold it while steering at speed to power-slide |
| A D / Left Right | Steer. While wrecked: **Deadstick** your wreck into rivals |
| Space / Shift | Burn **Juice** (boost) |
| E / Enter | Salvage: set off your **Blowback** (or bail out early) |
| Mouse | Look around: click the game to grab the mouse (Esc lets go), or drag |
| C | Chase or bonnet camera |
| M | Radio music on/off |
| G | Graphics quality: Low, Medium or High (Low suits phones and older machines) |
| V | Let the radio host read her lines aloud (browser speech) |
| H | Controls · Esc: pause menu |

Gamepads work (triggers for gas and brake, stick to steer, A for Juice, B for Blowback). Phones and tablets get on-screen buttons.

### The rules of the road

- **Juice** is your boost. You earn it by driving like a lunatic: in the oncoming lane, scraping past traffic (near misses), tucked in behind a rival (drafting), power-sliding and catching air.
- **Scrap** a rival by slamming them hard enough, shunting them from behind, or shoving them into a wall or the convoy in the seconds after you hit them. A Scrap fills your Juice and raises your **Heat** by one, up to x4. Higher Heat means a bigger Juice tank and bigger rewards for every stunt.
- Crash on your own and you drop a Heat level and some Juice. Scrap whoever got you last for a **Payback**.
- **Deadstick:** when you're wrecked, keep steering. If your tumbling wreck hits a rival, they're scrapped too.
- Cars are rated on **speed** and **weight**. Runners are quick and fragile, Brawlers are balanced, Haulers hit like freight trains but take a while to get going. Rigs are heavy trucks for Salvage only, with the biggest Blowback.
- Bodywork dents where you get hit and panels break off, but damage is cosmetic, except in Warpath where it adds up.
- Some tracks have dust storms that cut visibility and push cars around.

### XP and the Garage

Scraps (100 XP, more for a Payback or a Deadstick), near misses, big air, laps, rivals beaten, wins, track records and Salvage damage bills all pay **XP**. Everything you ever earn counts towards your rank. Spend it in the **Garage** on:

- **Cars.** Jackrabbit, Bonesaw, Mule and the Behemoth rig are free from the start.
- **Paint shop.** Body and trim colours, patterns, finishes and Juice flame colours. You can try anything on before buying.
- **Upgrades.** Engine, tyres, plating and injector, three levels each, per car. The host can turn upgrades off for a level race.
- **Tracks and junctions.** Only the host needs one unlocked, so friends can join anywhere.

There are no accounts. Your garage belongs to your browser; use **Garage key** to open it on another device.

### Modes

| Mode | What happens |
| --- | --- |
| **Run** | A straight race over 1 to 9 laps. |
| **Warpath** | 150 seconds to Scrap as many rivals as you can. Each Scrap adds 4 seconds. Three wrecks and you're out. |
| **Salvage** | Fire yourself into a busy junction and cause the costliest pile-up. Grab the x2 and x4 tokens, then trigger your Blowback once it's armed. Everyone plays their own copy of the junction at the same time, and the damage bills go on one board. |
| **Last Rig Rolling** | Every time the leader finishes a lap, whoever is last gets blown off the road. Last car moving wins. |
| **Dust Lap** | Time trial against the clock and the traffic. Best laps go on a per-track board saved by the server. |
| **Showdown** | One on one over two laps, against a friend or a bot. |

Tracks: **Bone Flats**, **Rustgut Canyon** and **Glasswater Salt**. Salvage junctions: **Cattle Grid**, **Tank Farm Turnoff** and **Crawler Depot**.

The radio station is KRAK 66.6, hosted by Static Sally. Its music is generated live in the browser, so there are no audio files.

## How it's built

```
server/server.js     HTTP + WebSocket server, CLI options, port fallback
server/lobby.js      lobbies, join links, 60 Hz game loop, 20 Hz snapshots
server/raceworld.js  authoritative sim for Run, Warpath, Last Rig Rolling, Dust Lap, Showdown; bots; traffic
server/salvage.js    Salvage junction sim
server/profiles.js   XP and unlocks, saved to data/profiles.json
server/xp.js         adds up what each match pays
shared/progress.js   XP rates, ranks, prices and paint
shared/              code used by both sides: car physics, track generator, roster, modes
client/              the browser game (Three.js): models, world, ground haze, effects, synth audio, radio, HUD, menus
test/                headless run of every mode with bots, plus XP and unlock checks (npm test)
```

Graphics quality scales the lot: **High** has sun shafts, radial blur, drifting ground haze and the full spark and debris counts, **Medium** trims them, and **Low** drops post-processing, shadows and most particles. If you haven't picked one and the frame rate sags, the game steps down by itself.

The server simulates everything. Each browser predicts its own car with the same physics code and smoothly corrects to the server, so steering feels immediate even with a bit of lag. Every car, track and sound is generated in code, so there are no asset files.

The server needs only Node and two npm packages (`three` and `ws`). It runs on Linux (including Raspberry Pi), macOS and Windows. Dust Lap records are saved to `data/laps.json` and players' garages to `data/profiles.json`. Git ignores both, so updating keeps them. Back up the `data` folder if you care about them.
