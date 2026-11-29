import { describe, it, expect, vi } from "vitest";
import { SPRINGS, springDisplacement, springProgress, springSettleTime } from "../motion/springs";
import { SpringValue } from "../motion/SpringValue";

describe("springs (closed-form damped oscillator)", () => {
  it("starts at the initial displacement", () => {
    expect(springDisplacement(SPRINGS.calm, 0, 1, 0)).toBeCloseTo(1, 6);
  });

  it("progress starts at 0 and approaches 1", () => {
    expect(springProgress("calm", 0)).toBeCloseTo(0, 6);
    expect(springProgress("calm", 1)).toBeGreaterThan(0.99);
  });

  it("critically damped never overshoots", () => {
    for (let t = 0; t <= 1; t += 0.05) {
      expect(springProgress("calm", t)).toBeLessThanOrEqual(1 + 1e-9);
    }
  });

  it("underdamped overshoots past the target", () => {
    let max = 0;
    for (let t = 0; t <= 1; t += 0.01) max = Math.max(max, springProgress("lively", t));
    expect(max).toBeGreaterThan(1);
  });

  it("settle time is positive and finite", () => {
    const s = springSettleTime("calm");
    expect(s).toBeGreaterThan(0);
    expect(Number.isFinite(s)).toBe(true);
  });
});

describe('SpringValue retargeted every frame (a carried agent)', () => {
  it('keeps moving on every frame instead of stalling and jumping', () => {
    let clock = 0;
    const spy = vi.spyOn(performance, 'now').mockImplementation(() => clock);
    try {
      const s = new SpringValue({ zeta: 1, omega: 14 }, 0);
      const steps: number[] = [];
      let prev = 0;
      for (let frame = 1; frame <= 90; frame++) {
        clock = frame * 1000 / 60;
        s.setTarget(frame * 4); // the hand carries it 240 px/s
        s.update();
        if (frame > 30) steps.push(s.value - prev);
        prev = s.value;
      }
      const mean = steps.reduce((a, b) => a + b, 0) / steps.length;
      expect(mean).toBeGreaterThan(3); // it keeps up with the hand
      expect(Math.min(...steps)).toBeGreaterThan(mean * 0.5); // and never stalls
    } finally { spy.mockRestore(); }
  });
});
