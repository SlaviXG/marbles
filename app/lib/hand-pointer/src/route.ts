// Which surface a zoom or pan belongs to.
//
// The action chain (actions.ts) asks surfaces in front-to-back order, and an
// overlay used to claim everything while it was open. That sent a two-handed
// pinch over the graph into the open note instead. The rule now is the one a
// touchscreen follows: the gesture goes to the surface under it. An overlay
// claims only a gesture that starts inside its own window and lets the rest
// fall through to the graph behind it.
//
// The decision is made once per gesture and then held (latched): hands that
// start over the note keep zooming the note even if their midpoint drifts off
// its edge, and hands that start over the graph do not grab the note when they
// cross it. Without the latch a gesture near the edge would flip between the
// two surfaces frame to frame.

import type { Action, ZoomAction } from "./actions";

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export function contains(box: Box, x: number, y: number): boolean {
  return x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
}

// Where an action happened, or null if its producer did not say.
export function positionOf(a: Action): { x: number; y: number } | null {
  if (a.type === "zoom") return { x: a.x, y: a.y };
  if (a.x != null && a.y != null) return { x: a.x, y: a.y };
  return null;
}

// Actions without a gesture id (the wheel) are one gesture while they keep
// coming; a pause this long (ms) starts a new one. A wheel or trackpad streams
// at display rate, so this only splits genuinely separate scrolls.
export const GESTURE_GAP_MS = 300;

// One surface's per-gesture decision. Pure: give it the action, the surface's
// on-screen box and the time, and it says whether the surface owns the action.
export class GestureLatch {
  private owned: boolean | null = null;
  private gesture: number | undefined;
  private last = -Infinity;

  constructor(private readonly gapMs: number = GESTURE_GAP_MS) {}

  claims(a: Action, box: Box, now: number): boolean {
    const id = a.gesture;
    const fresh = id != null ? id !== this.gesture : now - this.last > this.gapMs;
    this.gesture = id;
    this.last = now;
    if (fresh || this.owned == null) {
      const at = positionOf(a);
      // No position to go on: the surface in front takes it, as before routing
      // existed. Every producer in this library supplies one.
      this.owned = at ? contains(box, at.x, at.y) : true;
    }
    return this.owned;
  }
}

// Wrap a surface's action handler so it only sees gestures that start over
// `getEl()`'s on-screen rect (getBoundingClientRect, so a dragged or scaled
// window is measured where it actually is). Declined actions fall through the
// chain to whatever is behind.
export function withinSurface(
  getEl: () => Element | null,
  handle: (a: Action) => boolean,
  latch: GestureLatch = new GestureLatch(),
): (a: Action) => boolean {
  return (a) => {
    const el = getEl();
    if (!el) return false;
    if (!latch.claims(a, el.getBoundingClientRect(), performance.now())) return false;
    return handle(a);
  };
}

// A wheel or trackpad event as a zoom action at the cursor. ctrlKey is how the
// browser reports a trackpad pinch, so that counts as a pinch.
export function zoomFromWheel(e: WheelEvent): ZoomAction {
  let dy = e.deltaY;
  if (e.deltaMode === 1) dy *= 16; // lines -> px
  else if (e.deltaMode === 2) dy *= 100; // pages -> px
  return { type: "zoom", delta: dy, x: e.clientX, y: e.clientY, pinch: e.ctrlKey };
}
