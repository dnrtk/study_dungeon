// Tiny synthesized sound effects (Web Audio). No audio files, no network. Can be turned off.
let ctx: AudioContext | null = null;
let noiseBuf: AudioBuffer | null = null;
const KEY = 'kd-sound';

export function soundEnabled(): boolean {
  return localStorage.getItem(KEY) !== 'off';
}

export function setSoundEnabled(on: boolean) {
  localStorage.setItem(KEY, on ? 'on' : 'off');
  window.dispatchEvent(new Event('kd-sound-change'));
}

/** The shared AudioContext (also used by the BGM). null when Web Audio is unavailable. */
export function audioCtx(): AudioContext | null {
  try {
    ctx ??= new AudioContext();
    if (ctx.state === 'suspended') void ctx.resume();
  } catch {
    return null;
  }
  return ctx;
}

/** White noise (1 s), shared by the effects and the drums. */
export function noise(c: AudioContext): AudioBuffer {
  if (!noiseBuf || noiseBuf.sampleRate !== c.sampleRate) {
    noiseBuf = c.createBuffer(1, c.sampleRate, c.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  return noiseBuf;
}

function tone(freq: number, start: number, dur: number, type: OscillatorType = 'sine', gain = 0.12, slideTo?: number) {
  if (!ctx) return;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  const t0 = ctx.currentTime + start;
  o.type = type;
  o.frequency.setValueAtTime(freq, t0);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
  g.gain.setValueAtTime(gain, t0);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  o.connect(g).connect(ctx.destination);
  o.start(t0);
  o.stop(t0 + dur + 0.02);
}

function hiss(start: number, dur: number, gain: number, filter: BiquadFilterType, freq: number, freqTo?: number) {
  if (!ctx) return;
  const src = ctx.createBufferSource();
  src.buffer = noise(ctx);
  const f = ctx.createBiquadFilter();
  const g = ctx.createGain();
  const t0 = ctx.currentTime + start;
  f.type = filter;
  f.frequency.setValueAtTime(freq, t0);
  if (freqTo) f.frequency.exponentialRampToValueAtTime(freqTo, t0 + dur);
  g.gain.setValueAtTime(gain, t0);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  src.connect(f).connect(g).connect(ctx.destination);
  src.start(t0);
  src.stop(t0 + dur + 0.02);
}

/** Short piano-like notes (MIDI numbers) for the music questions. Several notes = a chord. */
export function playNotes(midis: number[], enabled = true) {
  if (!enabled || !soundEnabled() || !audioCtx()) return;
  const gain = 0.2 / Math.sqrt(midis.length);
  for (const m of midis) {
    const f = 440 * 2 ** ((m - 69) / 12);
    tone(f, 0, 1.3, 'triangle', gain);
    tone(f * 2, 0, 0.6, 'sine', gain * 0.35);
    tone(f * 3, 0, 0.25, 'sine', gain * 0.15);
  }
}

export type SoundName =
  | 'ok'
  | 'ng'
  | 'stroke'
  | 'tap'
  | 'hit'
  | 'win'
  | 'fanfare'
  | 'egg'
  | 'slash'
  | 'crit'
  | 'skill'
  | 'magic'
  | 'miss'
  | 'faint'
  | 'appear'
  | 'boss'
  | 'switch'
  | 'lose';

export function play(name: SoundName, enabled = true) {
  if (!enabled || !soundEnabled()) return;
  if (!audioCtx()) return;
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
    case 'slash':
      hiss(0, 0.16, 0.22, 'bandpass', 3000, 800);
      tone(180, 0.04, 0.14, 'square', 0.08, 70);
      break;
    case 'crit':
      hiss(0, 0.3, 0.3, 'lowpass', 4000, 300);
      tone(120, 0, 0.35, 'sawtooth', 0.12, 40);
      tone(1568, 0.02, 0.12, 'square', 0.05);
      break;
    case 'skill':
      tone(300, 0, 0.25, 'sawtooth', 0.07, 1200);
      hiss(0.18, 0.35, 0.25, 'lowpass', 2500, 200);
      tone(90, 0.2, 0.35, 'square', 0.1, 40);
      break;
    case 'magic':
      [523, 659, 784, 1047, 1319, 1568].forEach((f, i) => tone(f, i * 0.05, 0.3, 'triangle', 0.07));
      hiss(0.35, 0.6, 0.22, 'highpass', 1500, 6000);
      tone(60, 0.35, 0.6, 'sine', 0.2, 30);
      break;
    case 'miss':
      tone(900, 0, 0.18, 'sine', 0.06, 300);
      break;
    case 'faint':
      tone(600, 0, 0.5, 'square', 0.06, 80);
      hiss(0.1, 0.4, 0.12, 'lowpass', 1200, 200);
      break;
    case 'appear':
      tone(220, 0, 0.12, 'square', 0.06);
      tone(330, 0.1, 0.12, 'square', 0.06);
      tone(440, 0.2, 0.2, 'square', 0.06);
      break;
    case 'boss':
      [110, 104, 98, 92].forEach((f, i) => tone(f, i * 0.22, 0.3, 'sawtooth', 0.11));
      hiss(0.9, 0.6, 0.25, 'lowpass', 600, 80);
      break;
    case 'switch':
      tone(400, 0, 0.15, 'triangle', 0.08, 900);
      hiss(0, 0.2, 0.08, 'highpass', 2000);
      break;
    case 'lose':
      [392, 370, 349, 330].forEach((f, i) => tone(f, i * 0.25, 0.35, 'triangle', 0.08));
      break;
    case 'win':
      [523, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.09, 0.18, 'triangle'));
      [784, 1047, 1319].forEach((f) => tone(f, 0.4, 0.5, 'square', 0.04));
      break;
    case 'fanfare':
      [523, 523, 523, 659, 784, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.11, 0.2, 'triangle', 0.1));
      break;
    case 'egg':
      [880, 988, 1175, 1568].forEach((f, i) => tone(f, i * 0.07, 0.15, 'sine', 0.1));
      break;
  }
}
