import { describe, expect, it } from 'vitest';
import { PalmSwish, openPalm } from '../input/palmSwish';

const view = { width: 1440, height: 900 };
function sweep({ open = true, dwell = true, pinching = false, speed = 2, target = 'video', reverse = false } = {}) {
  const gesture = new PalmSwish();
  const hand = (x: number, target: string | null) => ({ x, y: 400, target, open, pinching, present: true });
  if (dwell) for (let t = 0; t <= 300; t += 20) gesture.step(t, hand(500, target), view.width);
  let result = null;
  for (let t = 320; t <= 600 && !result; t += 40) result = gesture.step(t,
    hand(500 + (reverse ? -1 : 1) * (t - 300) * speed, t <= 340 ? target : null), view.width);
  return { gesture, result };
}
describe('deliberate open-palm swishes', () => {
  it('closes just the aimed window in either direction, without a grip', () => {
    expect(sweep().result).toEqual({ target: 'video', direction: 1 });
    expect(sweep({ target: 'selection', reverse: true }).result).toEqual({ target: 'selection', direction: -1 });
  });
  it('rejects pointing, slow reaching, an unarmed pass, a pinch, and the empty canvas', () => {
    for (const options of [{ open: false }, { speed: .4 }, { dwell: false }, { pinching: true }, { target: '' }]) expect(sweep(options).result).toBeNull();
  });
  it('disarms on tracking loss and cannot close a second window in the same sweep', () => {
    const { gesture, result } = sweep(); expect(result).not.toBeNull();
    for (let t = 500; t <= 900; t += 40) expect(gesture.step(t, { x: t * 2, y: 400, target: 'media', open: true, present: true, pinching: false }, view.width)).toBeNull();
    const next = new PalmSwish();
    for (let t = 0; t <= 300; t += 20) next.step(t, { x: 400, y: 400, target: 'video', open: true, present: true, pinching: false }, view.width);
    next.step(480, { x: 400, y: 400, present: false, pinching: false }, view.width);
    expect(next.armedTarget).toBeNull();
  });
  it('distinguishes an open palm from a pointing index finger', () => {
    const pts = new Array(42).fill(0);
    for (const tip of [8, 12, 16, 20]) { pts[(tip - 2) * 2 + 1] = .3; pts[tip * 2 + 1] = .55; }
    expect(openPalm(pts)).toBe(true);
    for (const tip of [12, 16, 20]) pts[tip * 2 + 1] = .2;
    expect(openPalm(pts)).toBe(false);
    expect(openPalm([])).toBe(false);
  });
  it('continues a deliberate sweep across a brief blurred frame without inventing movement', () => {
    const gesture = new PalmSwish();
    for (let t = 0; t <= 300; t += 20) gesture.step(t, { x: 500, y: 400, target: 'video', open: true, present: true, pinching: false }, view.width);
    expect(gesture.step(340, { x: 580, y: 400, target: 'video', open: true, present: true, pinching: false }, view.width)).toBeNull();
    expect(gesture.step(380, { x: 580, y: 400, present: false, pinching: false }, view.width)).toBeNull();
    expect(gesture.step(420, { x: 740, y: 400, target: null, open: true, present: true, pinching: false }, view.width)).toEqual({ target: 'video', direction: 1 });
  });
  it('rejects diagonal reaches and small fast tremors even after arming', () => {
    for (const diagonal of [true, false]) {
      const gesture = new PalmSwish();
      for (let t = 0; t <= 300; t += 20) gesture.step(t, { x: 500, y: 400, target: 'video', open: true, present: true, pinching: false }, view.width);
      for (let t = 340; t <= 620; t += 40) expect(gesture.step(t, { x: 500 + (diagonal ? (t - 300) * 2 : Math.sin(t) * 40), y: diagonal ? 400 + (t - 300) * 2 : 400, target: 'video', open: true, present: true, pinching: false }, view.width)).toBeNull();
    }
  });
});
