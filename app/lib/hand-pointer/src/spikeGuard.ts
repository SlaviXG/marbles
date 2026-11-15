// Drops single-frame tracking spikes from the aim point.
//
// The tracker sometimes places a hand's landmarks badly for a frame or two,
// most often during a pinch, when the hand hides its own fingers. The One
// Euro filter is built to let fast movement through, so a spike went straight
// to the cursor and the cursor spring drew it as a dash across the screen and
// back while the hand held still.
//
// A real hand cannot get far in one frame and then be back where it started.
// So a sample landing more than `jump` hand sizes from where the hand was
// heading (its last position plus its last step, so a sweep in progress is
// not a jump) is held back for a frame and judged by the next sample:
//   - it stays near where the jump landed: the hand really is there, accept;
//   - it carries on in the jump's direction: a fast sweep, accept;
//   - it is back near where it was: a spike, and it never reached the cursor.
// Ordinary movement, even quick pointing, stays below the bar and is not
// delayed at all; the first frame of a very fast move waits one frame.
// Distances are in hand sizes (handScale), so the bar is the same near the
// camera or far from it.

export const SPIKE = {
  jump: 1, // hand sizes in one sample: above this a jump is held back for judging
  settle: .6, // hand sizes: the next sample this close to the jump's landing confirms it
  carry: .8, // share of the jump the next sample must carry on along it to count as a sweep
  maxHold: 2, // samples: never hold back longer than this
};
type Point = { x: number; y: number };

export class SpikeGuard {
  private last: Point | null = null;
  private pending: Point | null = null;
  private held = 0;
  private step: Point = { x: 0, y: 0 }; // the last accepted move, to predict the next
  private size = 0; // hand size at the last accepted sample: a spike's own size is not trusted
  /** Samples dropped as spikes so far (for the debug overlay and recordings). */
  dropped = 0;
  /** The last sample was held back for judging: the frame is not trusted. */
  get holding() { return this.pending !== null; }

  constructor(private p = SPIKE) {}

  // (x, y): aim point in normalised frame coordinates. size: the hand's
  // apparent size (handScale, aspect-corrected x units). aspect: frame w / h.
  update(x: number, y: number, size: number, aspect = 1): Point {
    const accept = (spike = false) => {
      // After a spike, motion is taken from where the hand was before it.
      // Per sample: a move accepted after being held spans held + 1 samples.
      const from = this.last, n = this.held + 1;
      this.step = from && !spike ? { x: (x - from.x) / n, y: (y - from.y) / n } : { x: 0, y: 0 };
      this.last = { x, y }; this.size = size; this.pending = null; this.held = 0;
      return this.last;
    };
    const last = this.last;
    if (!last || !(this.size > 1e-6)) return accept();
    const unit = this.size;
    const dist = (a: Point, b: Point) => Math.hypot((a.x - b.x) * aspect, a.y - b.y) / unit;
    const here = { x, y };
    const ahead = { x: last.x + this.step.x, y: last.y + this.step.y }; // where it was heading
    const pending = this.pending;
    if (pending) {
      if (dist(here, pending) <= this.p.settle) return accept(); // it stayed: real
      const jx = (pending.x - last.x) * aspect, jy = pending.y - last.y;
      const along = ((x - last.x) * aspect * jx + (y - last.y) * jy) / Math.hypot(jx, jy) / unit;
      if (along >= dist(pending, last) * this.p.carry) return accept(); // a sweep carrying on
      if (dist(here, ahead) <= this.p.jump) { this.dropped++; return accept(true); } // back on course: it was a spike
      if (this.held >= this.p.maxHold) return accept();
      this.pending = here; this.held++;
      return last;
    }
    if (dist(here, ahead) > this.p.jump) { this.pending = here; this.held = 1; return last; }
    return accept();
  }

  reset() { this.last = null; this.step = { x: 0, y: 0 }; this.size = 0; this.pending = null; this.held = 0; }
}
