import { BUTTONS } from './words.js';

// Three quiet sounds, made here from noise: a paper put down, a stamp, an envelope pushed across the table.
// Nothing is heard before the first tap, and the button at the top turns it off for good.

const toggle = document.getElementById('sound');
const remember = { get: () => { try { return localStorage.getItem('sound'); } catch { return null; } }, set: (v) => { try { localStorage.setItem('sound', v); } catch {} } };
let ctx = null;
let on = false;
toggle.hidden = false;

function turn(now) {
  on = now;
  toggle.textContent = on ? BUTTONS.soundOn : BUTTONS.soundOff;
  if (on) {
    ctx ??= new AudioContext();
    ctx.resume().catch(() => {});
  }
}

toggle.addEventListener('click', () => {
  turn(!on);
  remember.set(on ? 'on' : 'off');
});
addEventListener('click', (e) => {
  if (e.isTrusted && remember.get() !== 'off' && !toggle.contains(e.target)) turn(true);
}, { capture: true, once: true });

function noise(seconds) {
  const buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * seconds), ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  return source;
}

let playing = [];
function rustle(at, seconds, loud, from, to, rise = .006) {
  const source = noise(seconds);
  const filter = ctx.createBiquadFilter();
  const level = ctx.createGain();
  filter.type = 'bandpass';
  filter.Q.value = .7;
  filter.frequency.setValueAtTime(from, at);
  filter.frequency.exponentialRampToValueAtTime(to, at + seconds);
  level.gain.setValueAtTime(.0001, at);
  level.gain.exponentialRampToValueAtTime(loud, at + rise);
  level.gain.exponentialRampToValueAtTime(.0001, at + seconds);
  source.connect(filter).connect(level).connect(ctx.destination);
  source.start(at);
  playing.push(source);
}

function thump(at) {
  const tone = ctx.createOscillator();
  const level = ctx.createGain();
  tone.frequency.setValueAtTime(130, at);
  tone.frequency.exponentialRampToValueAtTime(48, at + .12);
  level.gain.setValueAtTime(.0001, at);
  level.gain.exponentialRampToValueAtTime(.22, at + .005);
  level.gain.exponentialRampToValueAtTime(.0001, at + .16);
  tone.connect(level).connect(ctx.destination);
  tone.start(at);
  tone.stop(at + .18);
  playing.push(tone);
}

const SOUNDS = {
  drop: (at) => { rustle(at, .16, .09, 2600, 700); rustle(at + .05, .1, .05, 900, 300); },
  stamp: (at) => { thump(at); rustle(at, .07, .1, 900, 250); },
  slide: (at) => rustle(at, .42, .06, 1100, 2800, .16),
};

export function sound(name, after = 0) {
  if (!on || !ctx) return;
  playing = [];
  SOUNDS[name](ctx.currentTime + after + .01);
}

// Not over a voice.
export function hush() {
  for (const one of playing) try { one.stop(); } catch {}
  playing = [];
}
