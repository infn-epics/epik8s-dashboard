import { describe, it, expect } from 'vitest';
import { placeDevices } from '../src/hooks/useLayout.js';

describe('placeDevices', () => {
  const dev = (...ids) => ids.map((id) => ({ id, family: 'mag', type: 'x' }));
  it('gives every device a place on the first render', () => {
    const l = placeDevices(null, dev('a', 'b'), 12);
    expect(l.map((x) => x.i)).toEqual(['a', 'b']);
    expect(l.every((x) => x.w > 1)).toBe(true);
  });
  it('keeps saved places, drops devices not on screen and puts new ones below', () => {
    const l = placeDevices([{ i: 'a', x: 3, y: 0, w: 4, h: 5 }, { i: 'gone', x: 0, y: 90, w: 2, h: 2 }], dev('a', 'new'), 12);
    expect(l).toHaveLength(2);
    expect(l[0]).toMatchObject({ i: 'a', x: 3, h: 5 });
    expect(l[1].y).toBeGreaterThanOrEqual(5);
  });
});
