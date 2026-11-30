import { describe, expect, it } from 'vitest';
import { inputVerdict } from '@kd/item-types';

describe('inputVerdict', () => {
  const o = { allowFinger: false, allowMouse: true, penSeen: false };
  it('an active pen always draws', () => {
    expect(inputVerdict('pen', 1, 1, o)).toBe('pen');
    expect(inputVerdict('pen', 1, 1, { ...o, penSeen: true })).toBe('pen');
  });
  it('passive styluses and fingers draw until an active pen has been used', () => {
    expect(inputVerdict('touch', 12, 12, o)).toBe('touch');
    expect(inputVerdict('touch', 90, 70, o)).toBe('too-large');
    expect(inputVerdict('touch', 12, 12, { ...o, penSeen: true })).toBe('palm-rejected');
  });
  it('the parent setting always allows fingers', () => {
    expect(inputVerdict('touch', 90, 90, { ...o, allowFinger: true, penSeen: true })).toBe('finger-allowed');
  });
});
