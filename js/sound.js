// Small synthesized sound effects (no audio files). Off when the setting is off.
import { settings } from './store.js';

let ctx = null;
function audio() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
  }
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}

function noiseBurst(a, t, dur, freq, gain) {
  const len = Math.floor(a.sampleRate * dur);
  const buf = a.createBuffer(1, len, a.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 2;
  const src = a.createBufferSource();
  src.buffer = buf;
  const f = a.createBiquadFilter();
  f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = 0.9;
  const g = a.createGain();
  g.gain.value = gain;
  src.connect(f).connect(g).connect(a.destination);
  src.start(t);
}

function tone(a, t, freq, dur, gain, type = 'sine') {
  const o = a.createOscillator();
  const g = a.createGain();
  o.type = type; o.frequency.value = freq;
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(gain, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(a.destination);
  o.start(t); o.stop(t + dur + 0.05);
}

const SOUNDS = {
  draw: (a, t) => noiseBurst(a, t, 0.09, 2400, 0.35),
  discard: (a, t) => { noiseBurst(a, t, 0.06, 1500, 0.45); noiseBurst(a, t + 0.03, 0.05, 900, 0.25); },
  select: (a, t) => tone(a, t, 880, 0.06, 0.05, 'triangle'),
  knock: (a, t) => { tone(a, t, 180, 0.12, 0.4, 'square'); tone(a, t + 0.14, 180, 0.12, 0.4, 'square'); },
  win: (a, t) => [523, 659, 784, 1047].forEach((f, i) => tone(a, t + i * 0.09, f, 0.35, 0.12, 'triangle')),
  lose: (a, t) => [392, 330, 262].forEach((f, i) => tone(a, t + i * 0.12, f, 0.4, 0.1, 'sine')),
  gin: (a, t) => [523, 784, 1047, 1319, 1568].forEach((f, i) => tone(a, t + i * 0.07, f, 0.5, 0.11, 'triangle')),
};

export function play(name) {
  if (!settings.get('sound')) return;
  const a = audio();
  if (!a || !SOUNDS[name]) return;
  try { SOUNDS[name](a, a.currentTime + 0.01); } catch { /* ignore */ }
}
