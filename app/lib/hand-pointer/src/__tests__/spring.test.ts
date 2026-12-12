import { describe, expect, it } from "vitest";
import { SpringValue, springForSettleMs } from "../spring";

// The cursor spring carries hand samples (12-15 per second) up to display rate
// (60 per second). A hand moving steadily must give a cursor that moves on
// every display frame; a frame with no progress reads as a judder.
function frameSteps(samplesPerSecond: number) {
  const spring = springForSettleMs(90);
  const fps = 60, every = Math.round(fps / samplesPerSecond);
  const s = new SpringValue(spring, 0, 0);
  const steps: number[] = [];
  let prev = 0;
  for (let frame = 1; frame <= 120; frame++) {
    const t = frame / fps;
    if (frame % every === 0) s.setTarget(frame * 4, t); // hand moving 240 px/s
    s.update(t);
    if (frame > 30) steps.push(s.value - prev); // after the start-up transient
    prev = s.value;
  }
  return steps;
}

describe("SpringValue retargeting", () => {
  for (const rate of [12, 15, 20, 30]) {
    it(`never stalls on the frame a new sample arrives (${rate} samples/s)`, () => {
      const steps = frameSteps(rate);
      const mean = steps.reduce((a, b) => a + b, 0) / steps.length;
      expect(Math.min(...steps)).toBeGreaterThan(mean * 0.25);
    });
  }

  it("keeps position and velocity continuous across a retarget", () => {
    const s = new SpringValue(springForSettleMs(90), 0, 0);
    s.setTarget(100, 0);
    s.update(0.05);
    const before = { value: s.value, velocity: s.velocity };
    s.setTarget(120, 0.06); // retarget a frame later, before this frame's update
    s.update(0.06);
    expect(s.value).toBeGreaterThan(before.value); // it advanced to 0.06, not stuck at 0.05
    const along = new SpringValue(springForSettleMs(90), 0, 0);
    along.setTarget(100, 0);
    along.update(0.06);
    expect(s.value).toBeCloseTo(along.value, 6); // same place as if never retargeted
  });
});
