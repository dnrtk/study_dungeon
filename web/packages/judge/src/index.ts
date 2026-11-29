export * from './types.ts';
export * from './judge.ts';
export { synthesize, type SynthOptions } from './synth.ts';
export { resample, hungarian, mulberry32, polylineLength, bbox } from './geometry.ts';
import cfg from '../judge-config.json' with { type: 'json' };
import type { JudgeConfig } from './types.ts';
export const defaultConfig: JudgeConfig = cfg as JudgeConfig;
