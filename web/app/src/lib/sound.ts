// Tiny synthesized sound effects (Web Audio). No audio files, no network. Can be turned off.
let ctx: AudioContext | null = null;
const KEY = 'kd-sound';

export function soundEnabled(): boolean {
  return localStorage.getItem(KEY) !== 'off';
}

export function setSoundEnabled(on: boolean) {
  localStorage.setItem(KEY, on ? 'on' : 'off');
}

function tone(freq: number, start: number, dur: number, type: OscillatorType = 'sine', gain = 0.12) {
  if (!ctx) return;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.value = freq;
  g.gain.setValueAtTime(gain, ctx.currentTime + start);
  g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + start + dur);
  o.connect(g).connect(ctx.destination);
  o.start(ctx.currentTime + start);
  o.stop(ctx.currentTime + start + dur + 0.02);
}

export type SoundName = 'ok' | 'ng' | 'stroke' | 'tap' | 'hit' | 'win' | 'fanfare' | 'egg';

export function play(name: SoundName, enabled = true) {
  if (!enabled || !soundEnabled()) return;
  try {
    ctx ??= new AudioContext();
    if (ctx.state === 'suspended') void ctx.resume();
  } catch {
    return;
  }
  switch (name) {
    case 'ok':
      tone(784, 0, 0.12, 'triangle');
      tone(1047, 0.1, 0.22, 'triangle');
      break;
    case 'ng':
      tone(392, 0, 0.18, 'sine', 0.08);
      tone(349, 0.15, 0.25, 'sine', 0.08);
      break;
    case 'stroke':
      tone(1200, 0, 0.03, 'sine', 0.03);
      break;
    case 'tap':
      tone(660, 0, 0.06, 'square', 0.04);
      break;
    case 'hit':
      tone(220, 0, 0.1, 'sawtooth', 0.08);
      tone(150, 0.05, 0.12, 'square', 0.06);
      break;
    case 'win':
      [523, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.09, 0.18, 'triangle'));
      break;
    case 'fanfare':
      [523, 523, 523, 659, 784, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.11, 0.2, 'triangle', 0.1));
      break;
    case 'egg':
      [880, 988, 1175, 1568].forEach((f, i) => tone(f, i * 0.07, 0.15, 'sine', 0.1));
      break;
  }
}
