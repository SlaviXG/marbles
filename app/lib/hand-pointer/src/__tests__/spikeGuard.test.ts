import { describe, expect, it } from "vitest";
import { SpikeGuard } from "../spikeGuard";

const SIZE = 0.12; // a hand's apparent size, normalised

describe("SpikeGuard", () => {
  it("passes ordinary movement through untouched", () => {
    const g = new SpikeGuard();
    for (let i = 0; i < 20; i++) {
      const x = 0.5 + i * 0.02; // about a sixth of a hand per frame
      expect(g.update(x, 0.5, SIZE)).toEqual({ x, y: 0.5 });
    }
  });

  it("drops a one-frame spike while the hand holds still (the pinch glitch)", () => {
    const g = new SpikeGuard();
    for (let i = 0; i < 5; i++) g.update(0.6, 0.5, SIZE);
    expect(g.update(0.1, 0.5, SIZE)).toEqual({ x: 0.6, y: 0.5 }); // tracker flings it left
    expect(g.update(0.6, 0.5, SIZE)).toEqual({ x: 0.6, y: 0.5 }); // and it is back
    expect(g.dropped).toBe(1);
  });

  it("drops a two-frame spike too", () => {
    const g = new SpikeGuard();
    g.update(0.6, 0.5, SIZE);
    expect(g.update(0.1, 0.5, SIZE).x).toBe(0.6);
    expect(g.update(0.3, 0.7, SIZE).x).toBe(0.6); // still wild, elsewhere
    expect(g.update(0.61, 0.5, SIZE).x).toBe(0.61);
  });

  it("accepts a jump that stays (the hand really moved), one frame late", () => {
    const g = new SpikeGuard();
    g.update(0.6, 0.5, SIZE);
    expect(g.update(0.3, 0.5, SIZE).x).toBe(0.6);
    expect(g.update(0.31, 0.5, SIZE).x).toBe(0.31);
  });

  it("accepts a fast sweep that carries on in the same direction", () => {
    const g = new SpikeGuard();
    g.update(0.8, 0.5, SIZE);
    expect(g.update(0.6, 0.5, SIZE).x).toBe(0.8); // first big step waits a frame
    expect(g.update(0.4, 0.5, SIZE).x).toBe(0.4); // carries on: accepted
    expect(g.update(0.2, 0.5, SIZE).x).toBe(0.2); // and from then on, no delay
  });

  it("drops a spike thrown off a hand that is moving", () => {
    const g = new SpikeGuard();
    for (let i = 0; i < 6; i++) g.update(0.3 + i * 0.02, 0.5, SIZE);
    expect(g.update(0.95, 0.2, SIZE).x).toBeCloseTo(0.4); // flung away mid-move
    expect(g.update(0.44, 0.5, SIZE).x).toBeCloseTo(0.44); // back on course
    expect(g.dropped).toBe(1);
  });

  it("never holds back for more than two samples", () => {
    const g = new SpikeGuard();
    g.update(0.5, 0.5, SIZE);
    g.update(0.1, 0.1, SIZE);
    g.update(0.9, 0.1, SIZE);
    expect(g.update(0.1, 0.9, SIZE)).toEqual({ x: 0.1, y: 0.9 });
  });

  it("judges a spike by the last trusted hand size, not the spike's own", () => {
    const g = new SpikeGuard();
    g.update(0.6, 0.5, SIZE);
    expect(g.update(0.1, 0.5, 0.9).x).toBe(0.6); // glitched landmarks also read as a huge hand
  });

  it("scales with the hand: a far (small) hand has a smaller bar", () => {
    const near = new SpikeGuard(), far = new SpikeGuard();
    near.update(0.5, 0.5, 0.2); far.update(0.5, 0.5, 0.05);
    expect(near.update(0.6, 0.5, 0.2).x).toBe(0.6); // half a hand: fine
    expect(far.update(0.6, 0.5, 0.05).x).toBe(0.5); // two hands: held back
  });
});
