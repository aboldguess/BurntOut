// KRAK 66.6, "the only station left", with your host Static Sally.
// Original lines, shown as captions and optionally read out by the browser's
// built-in speech voice (toggle with V).
const LINES = {
  intro: {
    run: ['Static Sally here on KRAK 66.6. Gates are up, the dust is down. Somebody win this thing.',
      'Morning, wastelanders. Today\'s forecast: grit, with a chance of flying bumpers.',
      'Green light means go. Red light means you were looking at the wrong light.'],
    warpath: ['Warpath on the wire. Forget the finish line. Count the wrecks in your mirror.',
      'Clock\'s ticking, rivals are breeding. Every Scrap buys you time. Go buy some.'],
    lastrig: ['Last Rig Rolling. Every lap the slowest gets the fireworks. Do not be the fireworks.',
      'One lap at a time, one loser at a time. Sally loves a countdown.'],
    dustlap: ['Dust Lap. Just you, the clock, and about forty tonnes of convoy coming the other way.',
      'Hot lap, cold sweat. The board\'s waiting for a new name.'],
    showdown: ['Showdown. Two cars, one road, no excuses after.',
      'Head to head. Sally\'s got a bet on. Don\'t ask which way.'],
    salvage: ['Salvage hour! That junction\'s full of insured metal. Make the adjusters weep.',
      'Point it at the busiest lane and let physics do the paperwork.'],
  },
  scrap: ['Scrapped! Peel that off the road.', 'Somebody fetch a bucket, there\'s a car in pieces back there.',
    'That\'s a Scrap! Somebody owes somebody a fender.', 'Folded them like a road map.', 'Into the wall, out of the race. Lovely.',
    'Heat\'s rising, baby. Keep feeding it.', 'They didn\'t see that coming. Nobody ever does.'],
  scrapWall: ['Pinned to the rock! Textbook.', 'Walled! The canyon says thank you.'],
  scrapConvoy: ['Fed them to the convoy! The truckers won\'t even slow down.', 'Shoved into traffic. Brutal. Sally approves.'],
  scrapDeadstick: ['Deadstick! You took them down WHILE crashing. Show off.', 'Wreck steering a wreck into a car. Poetry in rust.'],
  payback: ['Payback! Grudge settled, ledger closed.', 'Revenge served at two hundred clicks. Delicious.'],
  scrapped: ['Ooh, you got scrapped. Shake it off, get your Deadstick in.', 'Scrapped! Steer the wreckage into something, make it count.',
    'And down you go. Somebody\'s got a new nemesis.'],
  selfWreck: ['That one\'s on you, champ.', 'The road didn\'t move. You did.', 'Traffic: one. You: zero.', 'Pro tip: the trucks are heavier than you.'],
  heatMax: ['Heat four! Your Juice tank\'s bigger than your ego now.', 'Maximum Heat! The whole wasteland can smell your tyres.'],
  near: ['Close shave!', 'Paint-swapping with a tanker. Bold.'],
  oncoming: ['Wrong side of the road, right side of the Juice meter.'],
  lastLap: ['Last lap! Spend that Juice, you can\'t take it with you.', 'Final lap. Whatever you were saving it for, this is it.'],
  win: ['Winner winner, rattlesnake dinner!', 'First across! KRAK 66.6 salutes you. Sort of.', 'That\'s a win. Frame it. Then sell the frame for fuel.'],
  lose: ['Not your day. There\'s always the next dust storm.', 'Middle of the pack. Like a sandwich. A sad sandwich.', 'Back to the garage. Bring a broom.'],
  storm: ['Storm front rolling in! Headlights on, faith up.', 'Dust storm incoming. If you can see the road, you\'re lucky.'],
  elim: ['Off the road and out of the running!', 'Last place goes boom. Them\'s the rules.'],
  elimMe: ['That\'s you gone, darling. Enjoy the view from the ditch.'],
  blowback: ['Blowback! Bit much? No such thing.', 'KA-BLAM. The insurance men are crying.'],
  bbReady: ['Blowback\'s armed. Hit it!', 'Your wreck\'s ticking. Set it off!'],
  totaled: ['Totaled! That car is officially a planter now.'],
  bigSalvage: ['Now THAT is a pile-up.', 'Somebody call every tow truck left on Earth.'],
};

export class Radio {
  constructor(el) {
    this.el = el;
    this.voice = localStorage.getItem('dr.voice') === '1';
    this.last = 0;
    this.recent = [];
    this.hideT = null;
  }

  pick(key, sub) {
    let list = LINES[key];
    if (sub && list && !Array.isArray(list)) list = list[sub];
    if (!list || !list.length) return null;
    const fresh = list.filter(l => !this.recent.includes(l));
    const l = (fresh.length ? fresh : list)[Math.floor(Math.random() * (fresh.length || list.length))];
    this.recent.push(l);
    if (this.recent.length > 12) this.recent.shift();
    return l;
  }

  // priority lines interrupt; chatter respects a cool-down
  say(key, sub, priority = false) {
    const now = performance.now();
    if (!priority && now - this.last < 5000) return;
    const line = this.pick(key, sub);
    if (!line) return;
    this.last = now;
    this.el.innerHTML = `<b>KRAK 66.6</b> <span class="dj">Static Sally:</span> ${line}`;
    this.el.classList.add('on');
    clearTimeout(this.hideT);
    this.hideT = setTimeout(() => this.el.classList.remove('on'), 5200);
    if (this.voice && window.speechSynthesis) {
      try {
        speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(line);
        u.rate = 1.12; u.pitch = 1.15; u.volume = 0.9;
        speechSynthesis.speak(u);
      } catch { /* speech is optional */ }
    }
  }

  toggleVoice() {
    this.voice = !this.voice;
    localStorage.setItem('dr.voice', this.voice ? '1' : '0');
    if (!this.voice && window.speechSynthesis) speechSynthesis.cancel();
    return this.voice;
  }
}
