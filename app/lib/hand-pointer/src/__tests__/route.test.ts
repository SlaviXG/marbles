import { describe, expect, it } from "vitest";
import { dispatchAction, registerActionHandler, PRIORITY, type Action } from "../actions";
import { GestureLatch, GESTURE_GAP_MS, contains, positionOf, type Box } from "../route";

// An open window in the middle of a 1000x800 screen.
const win: Box = { left: 300, top: 200, right: 700, bottom: 600 };
const inside = { x: 500, y: 400 };
const outside = { x: 100, y: 100 };

const zoom = (at: { x: number; y: number }, gesture?: number): Action => ({
  type: "zoom", delta: -5, x: at.x, y: at.y, pinch: true, gesture,
});
const pan = (at: { x: number; y: number } | null, gesture?: number): Action => ({
  type: "pan", dx: 3, dy: 4, ...(at ?? {}), gesture,
});

describe("contains / positionOf", () => {
  it("tests a point against a box, edges included", () => {
    expect(contains(win, inside.x, inside.y)).toBe(true);
    expect(contains(win, outside.x, outside.y)).toBe(false);
    expect(contains(win, 300, 600)).toBe(true);
  });

  it("reads a position from zoom always and from pan only when given", () => {
    expect(positionOf(zoom(inside))).toEqual(inside);
    expect(positionOf(pan(outside))).toEqual(outside);
    expect(positionOf(pan(null))).toBeNull();
  });
});

describe("GestureLatch", () => {
  it("claims a gesture that starts over the window", () => {
    const l = new GestureLatch();
    expect(l.claims(zoom(inside, 1), win, 0)).toBe(true);
  });

  it("declines a gesture that starts over the background", () => {
    const l = new GestureLatch();
    expect(l.claims(zoom(outside, 1), win, 0)).toBe(false);
  });

  it("keeps a gesture that started inside even when it drifts out", () => {
    const l = new GestureLatch();
    expect(l.claims(zoom(inside, 1), win, 0)).toBe(true);
    expect(l.claims(zoom(outside, 1), win, 50)).toBe(true);
    expect(l.claims(pan(outside, 1), win, 60)).toBe(true);
  });

  it("does not grab a gesture that started outside when it drifts in", () => {
    const l = new GestureLatch();
    expect(l.claims(zoom(outside, 1), win, 0)).toBe(false);
    expect(l.claims(zoom(inside, 1), win, 50)).toBe(false);
    expect(l.claims(pan(inside, 1), win, 60)).toBe(false);
  });

  it("decides afresh for a new gesture id, however soon", () => {
    const l = new GestureLatch();
    expect(l.claims(zoom(outside, 1), win, 0)).toBe(false);
    expect(l.claims(zoom(inside, 2), win, 10)).toBe(true);
  });

  it("holds a numbered gesture across a pause (hands held still)", () => {
    const l = new GestureLatch();
    expect(l.claims(zoom(inside, 3), win, 0)).toBe(true);
    expect(l.claims(zoom(outside, 3), win, 5000)).toBe(true);
  });

  it("splits un-numbered actions (the wheel) on a pause", () => {
    const l = new GestureLatch();
    expect(l.claims(zoom(outside), win, 0)).toBe(false);
    expect(l.claims(zoom(inside), win, GESTURE_GAP_MS - 1)).toBe(false); // same scroll
    expect(l.claims(zoom(inside), win, 2 * GESTURE_GAP_MS + 10)).toBe(true); // new scroll
  });

  it("routes a pan that opens a gesture by its position", () => {
    expect(new GestureLatch().claims(pan(inside, 1), win, 0)).toBe(true);
    expect(new GestureLatch().claims(pan(outside, 1), win, 0)).toBe(false);
  });

  it("gives a position-less action to the surface in front", () => {
    expect(new GestureLatch().claims(pan(null), win, 0)).toBe(true);
  });
});

describe("routing through the action chain", () => {
  // The overlay handler as the views build it (withinSurface minus the DOM):
  // claim only what the latch gives it, otherwise fall through to the graph.
  function setup() {
    const got: string[] = [];
    const latch = new GestureLatch();
    let now = 0;
    const offWorld = registerActionHandler((a) => (got.push(`graph:${a.type}`), true), PRIORITY.world);
    const offOverlay = registerActionHandler((a) => {
      if (!latch.claims(a, win, now)) return false;
      got.push(`note:${a.type}`);
      return true;
    }, PRIORITY.overlay);
    return { got, tick: (ms: number) => (now += ms), off: () => (offWorld(), offOverlay()) };
  }

  it("sends a pinch over the background to the graph while a note is open", () => {
    const s = setup();
    dispatchAction(zoom(outside, 1));
    dispatchAction(pan(outside, 1));
    expect(s.got).toEqual(["graph:zoom", "graph:pan"]);
    s.off();
  });

  it("sends a pinch over the note to the note", () => {
    const s = setup();
    dispatchAction(zoom(inside, 1));
    dispatchAction(pan(inside, 1));
    expect(s.got).toEqual(["note:zoom", "note:pan"]);
    s.off();
  });

  it("sends a wheel over the background to the graph", () => {
    const s = setup();
    dispatchAction(zoom(outside));
    s.tick(16);
    dispatchAction(zoom(outside));
    expect(s.got).toEqual(["graph:zoom", "graph:zoom"]);
    s.off();
  });
});
