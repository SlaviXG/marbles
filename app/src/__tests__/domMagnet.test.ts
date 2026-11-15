import { describe, expect, it } from 'vitest';
import { boxLikelihood, DOM_MAGNET, politeTarget, type Box } from '../input/domMagnet';
import { addMagnetProvider, queryMagnet, setMagnetProvider } from '../../lib/hand-pointer/src/magnet';

const box = (id: string, left: number, top: number, width: number, height: number): Box => ({ id, left, top, right: left + width, bottom: top + height });
const close = box('close', 100, 100, 28, 28); // a × button

describe('polite button magnet', () => {
  it('reads a control as a blurred box: flat inside, fading outside', () => {
    const wide = box('wide', 0, 0, 200, 30);
    expect(boxLikelihood(100, 15, wide, 16)).toBeCloseTo(1, 5);
    expect(boxLikelihood(20, 15, wide, 16)).toBeGreaterThan(.85); // near the end of a wide chip, still inside
    expect(boxLikelihood(100, 15 + 40, wide, 16)).toBeLessThan(.1);
  });

  it('leans a resting cursor toward a lone control, never all the way', () => {
    const m = politeTarget(150 - 8, 114, [close])!; // 14 px right of the ×
    expect(m.id).toBe('close');
    expect(m.weight).toBeGreaterThan(0);
    expect(m.weight).toBeLessThanOrEqual(DOM_MAGNET.strength);
    expect(m.x).toBeLessThan(128); // toward a point inside the control
  });

  it('gives nothing far from any control', () => {
    expect(politeTarget(300, 300, [close])).toBeNull();
  });

  it('leans a wide chip toward its nearest edge, not its centre', () => {
    const chip = box('chip', 0, 0, 240, 32);
    const m = politeTarget(30, 44, [chip])!; // just below the left end
    expect(m.x).toBe(30); // no sideways drag along the chip
    expect(m.y).toBeLessThan(32);
  });

  it('gives no pull exactly between two neighbouring controls', () => {
    const a = box('a', 100, 100, 28, 28), b = box('b', 140, 100, 28, 28);
    const middle = politeTarget(134, 114, [a, b]);
    expect(middle?.weight ?? 0).toBeLessThan(.01);
    const onA = politeTarget(110, 114, [a, b])!;
    expect(onA.id).toBe('a');
  });

  it('changes smoothly as the cursor walks from one control to the next (no jump)', () => {
    const a = box('a', 100, 100, 28, 28), b = box('b', 136, 100, 28, 28);
    let previous: { x: number; y: number } | null = null;
    for (let x = 80; x <= 190; x += .5) {
      const m = politeTarget(x, 114, [a, b]);
      // The offset the cursor is moved by: weight times the way to the target.
      const offset = m ? { x: (m.x - x) * m.weight!, y: (m.y - 114) * m.weight! } : { x: 0, y: 0 };
      if (previous) expect(Math.hypot(offset.x - previous.x, offset.y - previous.y)).toBeLessThan(.5);
      previous = offset;
    }
  });

  it('never moves the cursor more than a few pixels', () => {
    let most = 0;
    for (let x = 60; x <= 170; x += 1) for (let y = 60; y <= 170; y += 1) {
      const m = politeTarget(x, y, [close]);
      if (m) most = Math.max(most, Math.hypot(m.x - x, m.y - y) * m.weight!);
    }
    expect(most).toBeGreaterThan(2);
    expect(most).toBeLessThan(12);
  });
});

describe('several magnet providers', () => {
  it('takes the strongest target across providers', () => {
    setMagnetProvider(() => ({ id: 'node', x: 0, y: 0, capture: 40, lock: 10 })); // far: weight 0
    const stop = addMagnetProvider(() => ({ id: 'button', x: 5, y: 5, capture: 0, lock: 0, weight: .3 }));
    expect(queryMagnet(100, 100, null)?.id).toBe('button');
    stop();
    expect(queryMagnet(100, 100, null)?.id).toBe('node');
    setMagnetProvider(null);
  });
});
