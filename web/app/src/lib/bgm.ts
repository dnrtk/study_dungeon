// Background music for the dungeon (fun time only; study screens stay quiet).
// Default: small chiptune loops synthesized with Web Audio (no files, no network).
// If the family puts their own files in DATA_DIR/bgm (dungeon / battle / boss .ogg/.m4a/.mp3),
// the server lists them at /bgm/index.json and those are played instead.
import { audioCtx, noise, soundEnabled } from './sound';

export type TrackName = 'dungeon' | 'battle' | 'boss';

const BGM_KEY = 'kd-bgm';

export function bgmEnabled(): boolean {
  return localStorage.getItem(BGM_KEY) !== 'off';
}

export function setBgmEnabled(on: boolean) {
  localStorage.setItem(BGM_KEY, on ? 'on' : 'off');
}

// ------------------------------------------------------------------ songs
// One step = one 8th note. Tokens: note name (A4, C#5, Bb3), '.' rest, '-' hold the previous note.
// Drums: k kick, s snare, h hat, x kick+hat, . rest.
interface Song {
  bpm: number;
  lead: string;
  bass: string;
  drums: string;
  leadWave: OscillatorType;
  leadGain: number;
}

export const SONG_LIST: Record<TrackName, Song> = {
  dungeon: {
    bpm: 100,
    leadWave: 'triangle',
    leadGain: 0.11,
    lead: `
      A4 - C5 - E5 - D5 C5   A4 - - - F4 - G4 A4   B4 - D5 - G5 - F5 D5   E5 - - - - - . .
      A4 - C5 - E5 - A5 G5   F5 - E5 - C5 - A4 C5  D5 - F5 - E5 - G#4 B4  A4 - - - - - . .`,
    bass: `
      A2 . A3 . A2 . A3 .   F2 . F3 . F2 . F3 .   G2 . G3 . G2 . G3 .   E2 . E3 . E2 . E3 .
      A2 . A3 . A2 . A3 .   F2 . F3 . F2 . F3 .   D2 . D3 . E2 . E3 .   A2 . A3 . A2 . E2 .`,
    drums: 'k . h . k . h .',
  },
  battle: {
    bpm: 152,
    leadWave: 'square',
    leadGain: 0.06,
    lead: `
      E5 E5 . E5 G5 . F#5 E5   C5 - E5 - G5 - E5 C5   D5 D5 . D5 F#5 . A5 F#5   B4 - D#5 - F#5 - B5 -
      E5 - G5 - B5 - A5 G5     C6 - B5 - G5 - E5 G5   A5 - G5 - F#5 - D#5 F#5  E5 - - - B4 - D#5 -`,
    bass: `
      E2 E3 E2 E3 E2 E3 E2 E3   C2 C3 C2 C3 C2 C3 C2 C3   D2 D3 D2 D3 D2 D3 D2 D3   B1 B2 B1 B2 B1 B2 B1 B2
      E2 E3 E2 E3 E2 E3 E2 E3   C2 C3 C2 C3 C2 C3 C2 C3   A1 A2 A1 A2 B1 B2 B1 B2   E2 E3 E2 E3 B1 B2 B1 B2`,
    drums: 'x h s h x x s h',
  },
  boss: {
    bpm: 168,
    leadWave: 'sawtooth',
    leadGain: 0.045,
    lead: `
      D5 . D5 A5 . G5 F5 E5   D5 - F5 - Bb5 - A5 G5   E5 . E5 G5 . C6 Bb5 G5   A5 - C#6 - E6 - A5 -
      D6 - C6 - A5 - F5 A5    Bb5 - A5 - F5 - D5 F5   G5 - Bb5 - A5 - C#6 E6   D6 - - - A5 . C#5 E5`,
    bass: `
      D2 D2 D3 D2 D2 D3 D2 D3   Bb1 Bb1 Bb2 Bb1 Bb1 Bb2 Bb1 Bb2   C2 C2 C3 C2 C2 C3 C2 C3   A1 A1 A2 A1 A1 A2 A1 A2
      D2 D2 D3 D2 D2 D3 D2 D3   Bb1 Bb1 Bb2 Bb1 Bb1 Bb2 Bb1 Bb2   G1 G1 G2 G1 A1 A1 A2 A1   A1 A2 A1 A2 A1 A2 C#2 E2`,
    drums: 'x h s x x h s s',
  },
};

const SEMI: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

export function noteFreq(n: string): number | null {
  const m = /^([A-G])([#b]?)(-?\d)$/.exec(n);
  if (!m) return null;
  const semi = SEMI[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0) + (Number(m[3]) + 1) * 12;
  return 440 * Math.pow(2, (semi - 69) / 12);
}

/** Parses a voice into [freq | null, lengthInSteps] per step (null = rest or hold). */
export function parseVoice(src: string): ({ f: number; len: number } | null)[] {
  const toks = src.trim().split(/\s+/);
  return toks.map((t, i) => {
    const f = noteFreq(t);
    if (f === null) return null;
    let len = 1;
    while (toks[i + len] === '-') len++;
    return { f, len };
  });
}

// ------------------------------------------------------------------ player
class SynthPlayer {
  private timer: number | null = null;
  private master: GainNode | null = null;
  private step = 0;
  private next = 0;
  private lead: ReturnType<typeof parseVoice> = [];
  private bass: ReturnType<typeof parseVoice> = [];
  private drums: string[] = [];

  private song: Song;

  constructor(song: Song) {
    this.song = song;
  }

  start(c: AudioContext) {
    this.lead = parseVoice(this.song.lead);
    this.bass = parseVoice(this.song.bass);
    this.drums = this.song.drums.trim().split(/\s+/);
    this.master = c.createGain();
    this.master.gain.setValueAtTime(0.0001, c.currentTime);
    this.master.gain.exponentialRampToValueAtTime(0.9, c.currentTime + 0.6);
    this.master.connect(c.destination);
    this.next = c.currentTime + 0.08;
    this.step = 0;
    const tick = () => {
      while (this.next < c.currentTime + 0.15) {
        this.schedule(c, this.step, this.next);
        this.next += 60 / this.song.bpm / 2;
        this.step++;
      }
    };
    tick();
    this.timer = window.setInterval(tick, 30);
  }

  stop(c: AudioContext | null) {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    const m = this.master;
    if (m && c) {
      m.gain.cancelScheduledValues(c.currentTime);
      m.gain.setValueAtTime(Math.max(0.0001, m.gain.value), c.currentTime);
      m.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + 0.4);
      setTimeout(() => m.disconnect(), 600);
    }
    this.master = null;
  }

  private schedule(c: AudioContext, step: number, t: number) {
    const dur = 60 / this.song.bpm / 2;
    const l = this.lead[step % this.lead.length];
    if (l) this.voice(c, t, l.f, l.len * dur * 0.95, this.song.leadWave, this.song.leadGain, true);
    const b = this.bass[step % this.bass.length];
    if (b) this.voice(c, t, b.f, b.len * dur * 0.9, 'triangle', 0.16, false);
    const d = this.drums[step % this.drums.length];
    if (d === 'k' || d === 'x') this.kick(c, t);
    if (d === 's') this.snare(c, t);
    if (d === 'h' || d === 'x') this.hat(c, t);
  }

  private voice(c: AudioContext, t: number, f: number, len: number, wave: OscillatorType, gain: number, vibrato: boolean) {
    if (!this.master) return;
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = wave;
    o.frequency.setValueAtTime(f, t);
    if (vibrato && len > 0.3) {
      const lfo = c.createOscillator();
      const lg = c.createGain();
      lfo.frequency.value = 5.5;
      lg.gain.setValueAtTime(0, t);
      lg.gain.linearRampToValueAtTime(f * 0.008, t + len);
      lfo.connect(lg).connect(o.frequency);
      lfo.start(t);
      lfo.stop(t + len + 0.05);
    }
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.01);
    g.gain.setValueAtTime(gain, t + Math.max(0.02, len - 0.05));
    g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + len + 0.02);
  }

  private kick(c: AudioContext, t: number) {
    if (!this.master) return;
    const o = c.createOscillator();
    const g = c.createGain();
    o.frequency.setValueAtTime(150, t);
    o.frequency.exponentialRampToValueAtTime(45, t + 0.12);
    g.gain.setValueAtTime(0.35, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.15);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + 0.17);
  }

  private noiseHit(c: AudioContext, t: number, len: number, gain: number, type: BiquadFilterType, freq: number) {
    if (!this.master) return;
    const s = c.createBufferSource();
    s.buffer = noise(c);
    const f = c.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    const g = c.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    s.connect(f).connect(g).connect(this.master);
    s.start(t, Math.random() * 0.5);
    s.stop(t + len + 0.02);
  }

  private snare(c: AudioContext, t: number) {
    this.noiseHit(c, t, 0.12, 0.18, 'bandpass', 1800);
  }

  private hat(c: AudioContext, t: number) {
    this.noiseHit(c, t, 0.04, 0.06, 'highpass', 7000);
  }
}

let files: Partial<Record<TrackName, string>> | null = null;
let filesLoading: Promise<void> | null = null;

function loadFiles(): Promise<void> {
  filesLoading ??= fetch('/bgm/index.json')
    .then((r) => (r.ok ? (r.json() as Promise<Partial<Record<TrackName, string>>>) : {}))
    .then((j) => {
      files = j;
    })
    .catch(() => {
      files = {};
    });
  return filesLoading;
}

let current: { name: TrackName; synth?: SynthPlayer; audio?: HTMLAudioElement } | null = null;
let wanted: TrackName | null = null;

function stopCurrent() {
  if (!current) return;
  current.synth?.stop(audioCtx());
  if (current.audio) {
    const a = current.audio;
    const fade = setInterval(() => {
      a.volume = Math.max(0, a.volume - 0.1);
      if (a.volume <= 0.01) {
        clearInterval(fade);
        a.pause();
      }
    }, 40);
  }
  current = null;
}

function startSynth(name: TrackName) {
  const c = audioCtx();
  if (!c) return;
  const synth = new SynthPlayer(SONG_LIST[name]);
  synth.start(c);
  current = { name, synth };
}

/** Switch to a track (null = silence). Safe to call on every render. */
export function setBgm(name: TrackName | null) {
  if (!soundEnabled() || !bgmEnabled()) name = null;
  wanted = name;
  if (current?.name === name) return;
  stopCurrent();
  if (!name) return;
  void loadFiles().then(() => {
    if (wanted !== name || current) return;
    const url = files?.[name];
    if (!url) return startSynth(name);
    const a = new Audio(url);
    a.loop = true;
    a.volume = 0.5;
    current = { name, audio: a };
    a.play().catch(() => {
      // autoplay refused or the file cannot be played → fall back to the synth
      if (current?.audio === a) {
        current = null;
        startSynth(name);
      }
    });
  });
}
