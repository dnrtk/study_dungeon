import { describe, expect, it } from 'vitest';
import { parentBack } from './backRoute';

describe('parentBack', () => {
  it.each([
    ['/parent', '/'],
    ['/parent/', '/'],
    ['/parent/c/3', '/parent'],
    ['/parent/c/3/map', '/parent/c/3'],
    ['/parent/c/3/settings', '/parent/c/3'],
    ['/parent/c/3/scope', '/parent/c/3'],
    ['/parent/c/3/theme', '/parent/c/3'],
    ['/parent/c/3/music', '/parent/c/3'],
    ['/parent/c/3/tests', '/parent/c/3'],
    ['/parent/c/3/skill/kanji%3A%E6%B9%AF', '/parent/c/3/map'],
    ['/parent/c/3/skill/music%3At%3AG4', '/parent/c/3/music'],
    ['/parent/children', '/parent'],
    ['/parent/lab', '/parent'],
    ['/about', '/parent'],
  ])('%s -> %s', (from, to) => {
    expect(parentBack(from).to).toBe(to);
  });
});
