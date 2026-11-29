// Open-palm swish: close one window with a sideways sweep of an open hand.
//
// An open hand moving fast is also what pointing looks like, so the swish is
// gated three ways before a sweep counts:
//   1. the hand is open (at least three fingers extended, see openPalm);
//   2. it has rested over one window for SWISH.armMs (the window's outline
//      lights: it is armed);
//   3. the sweep is fast, long, straight and mostly sideways.
// A pinch, a drag or a second hand pinching disarms it, and a closed window is
// followed by a cooldown. Only the armed window closes.
export type SwishSample = { x: number; y: number; present: boolean; pinching: boolean; open?: boolean; target?: string | null };
export type Swish = { target: string; direction: -1 | 1 };

// Pointing is not a slap: at least three fingers must be extended.
export function openPalm(pts: number[]): boolean {
  if (pts.length < 42 || pts.some(value => !Number.isFinite(value))) return false;
  const distance = (i: number) => Math.hypot(pts[i * 2] - pts[0], pts[i * 2 + 1] - pts[1]);
  return [8, 12, 16, 20].filter(tip => distance(tip) > distance(tip - 2) * 1.12).length >= 3;
}

export const SWISH = { armMs: 220, restPx: 32, windowMs: 420, cooldownMs: 1100, pinchReleaseMs: 300,
  travelPx: 160, travelShare: .12, speed: 850, speedShare: .8, straightness: 1.8, directness: .86 };

type Point = { t: number; x: number; y: number };

export class PalmSwish {
  private quietUntil = 0;
  private candidate: string | null = null;
  private candidateAt = 0;
  private rest: Point = { t: 0, x: 0, y: 0 };
  private swipeTarget: string | null = null;
  private swipeUntil = 0;
  private swipePoints: Point[] = [];
  private lastOpen = -Infinity;
  private lastPresent = -Infinity;
  /** The window that is armed (outline lit), if any. */
  get armedTarget() { return this.swipeTarget; }

  step(now: number, hand: SwishSample, width: number): Swish | null {
    const reset = () => { this.candidate = this.swipeTarget = null; this.swipePoints = []; };
    if (hand.present) this.lastPresent = now;
    if (hand.pinching) { reset(); this.quietUntil = Math.max(this.quietUntil, now + SWISH.pinchReleaseMs); return null; }
    if (hand.open && hand.present) this.lastOpen = now;
    if (!hand.present) { if (now - this.lastPresent > 140) reset(); return null; }
    if (now - this.lastOpen > 120 || now < this.quietUntil) { reset(); return null; }
    if (this.swipeTarget && now > this.swipeUntil) reset();
    if (!this.swipeTarget) {
      if (!hand.open || !hand.target) { reset(); return null; }
      if (this.candidate !== hand.target || Math.hypot(hand.x - this.rest.x, hand.y - this.rest.y) > SWISH.restPx) {
        this.candidate = hand.target; this.candidateAt = now; this.rest = { t: now, x: hand.x, y: hand.y };
      }
      if (now - this.candidateAt < SWISH.armMs) return null;
      this.swipeTarget = this.candidate;
      this.swipePoints = [{ t: now, x: hand.x, y: hand.y }];
      this.swipeUntil = now + SWISH.windowMs;
    }
    const first = this.swipePoints[0];
    if (hand.target === this.swipeTarget && Math.hypot(hand.x - first.x, hand.y - first.y) <= SWISH.restPx) {
      this.swipePoints = [{ t: now, x: hand.x, y: hand.y }]; this.swipeUntil = now + SWISH.windowMs;
      return null;
    }
    const last = this.swipePoints[this.swipePoints.length - 1];
    if (Math.hypot(hand.x - last.x, hand.y - last.y) < 2 || now - last.t < 18) return null;
    this.swipePoints.push({ t: now, x: hand.x, y: hand.y });
    const dx = hand.x - first.x, dy = hand.y - first.y, dt = now - first.t;
    const travel = this.swipePoints.slice(1).reduce((sum, p, i) => sum + Math.hypot(p.x - this.swipePoints[i].x, p.y - this.swipePoints[i].y), 0);
    if (this.swipePoints.length < 3 || dt < 70 || dt > SWISH.windowMs
      || Math.abs(dx) < Math.max(SWISH.travelPx, width * SWISH.travelShare)
      || Math.abs(dx) < Math.abs(dy) * SWISH.straightness
      || Math.abs(dx) / (dt / 1000) < Math.max(SWISH.speed, width * SWISH.speedShare)
      || Math.hypot(dx, dy) / travel < SWISH.directness) return null;
    const event: Swish = { target: this.swipeTarget!, direction: dx > 0 ? 1 : -1 };
    reset(); this.quietUntil = now + SWISH.cooldownMs;
    return event;
  }
}
