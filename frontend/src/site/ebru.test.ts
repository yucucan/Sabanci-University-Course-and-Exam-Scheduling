import { describe, expect, test } from 'vitest';
import { coverOf, marble } from './ebru.ts';

describe('the marbled covers', () => {
  const { seed, palette } = coverOf('a semester', 'Fall 2026');
  test('can be drawn by a worker: the code uses nothing from outside itself', () => {
    const alone = new Function(`return (${marble})`)() as typeof marble;
    expect(alone(40, 60, seed, palette, { big: 10, small: 10, whirl: 2 })).toEqual(marble(40, 60, seed, palette, { big: 10, small: 10, whirl: 2 }));
  });
  test('a strip is a part of the whole cover', () => {
    const whole = marble(40, 60, seed, palette, { big: 10, small: 10, whirl: 2 }), strip = marble(40, 60, seed, palette, { big: 10, small: 10, whirl: 2, strip: [12, 5] });
    expect(strip.length).toBe(5 * 60 * 4);
    // The paper's grain is random, at most 4.5 either way.
    for (let y = 0; y < 60; y++) for (let k = 0; k < 20; k++) expect(Math.abs(strip[y * 20 + k] - whole[(y * 40 + 12) * 4 + k])).toBeLessThanOrEqual(10);
  });
});
