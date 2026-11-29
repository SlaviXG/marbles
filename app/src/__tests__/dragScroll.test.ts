import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { attachDragScroll, followElement, type DragScrollState } from '../hooks/useDragScroll';
import { CursorDriver, type HandState } from '../../lib/hand-pointer/src/cursorDriver';
import { VirtualPointer } from '../../lib/hand-pointer/src/virtualPointer';
import { pointerStore, steady } from '../input';

// No DOM in this suite, so a minimal one: nodes with a parent chain and real
// capture -> target -> bubble dispatch, which is what lets the hook's
// window-level move/up listeners see events sent to the pressed element.
type Listener = (event: any) => void;
class FakeNode {
  parent: FakeNode | null = null;
  isConnected = true;
  private listeners: { type: string; fn: Listener; capture: boolean; once: boolean }[] = [];
  constructor(public name = '') {}
  addEventListener(type: string, fn: Listener, opts?: boolean | { capture?: boolean; once?: boolean }) {
    const capture = typeof opts === 'boolean' ? opts : !!opts?.capture;
    this.listeners.push({ type, fn, capture, once: typeof opts === 'object' && !!opts.once });
  }
  removeEventListener(type: string, fn: Listener, opts?: boolean | { capture?: boolean }) {
    const capture = typeof opts === 'boolean' ? opts : !!opts?.capture;
    this.listeners = this.listeners.filter((l) => !(l.type === type && l.fn === fn && l.capture === capture));
  }
  fire(event: any, phase: 'capture' | 'target' | 'bubble') {
    for (const l of [...this.listeners]) {
      if (l.type !== event.type || event.stopped) continue;
      if (phase === 'capture' && !l.capture) continue;
      if (phase === 'bubble' && l.capture) continue;
      if (l.once) this.removeEventListener(l.type, l.fn, l.capture);
      l.fn(event);
    }
  }
  dispatchEvent(event: any) {
    event.target = this;
    const path: FakeNode[] = [];
    for (let n: FakeNode | null = this; n; n = n.parent) path.push(n);
    for (let i = path.length - 1; i > 0; i--) path[i].fire(event, 'capture');
    this.fire(event, 'target');
    if (event.bubbles) for (let i = 1; i < path.length; i++) path[i].fire(event, 'bubble');
    return !event.defaultPrevented;
  }
  closest() { return null; }
  contains(other: FakeNode) {
    for (let n: FakeNode | null = other; n; n = n.parent) if (n === this) return true;
    return false;
  }
}
class FakeScroller extends FakeNode {
  scrollHeight = 3000;
  clientHeight = 600;
  private top = 0;
  classList = { add: vi.fn(), remove: vi.fn() };
  get scrollTop() { return this.top; }
  set scrollTop(v: number) { this.top = Math.max(0, Math.min(this.scrollHeight - this.clientHeight, v)); }
}
class FakePointerEvent {
  type: string; clientX: number; clientY: number; button: number; buttons: number; bubbles: boolean;
  isTrusted = false; target: unknown = null; stopped = false; defaultPrevented = false;
  constructor(type: string, init: any = {}) {
    this.type = type; this.clientX = init.clientX ?? 0; this.clientY = init.clientY ?? 0;
    this.button = init.button ?? 0; this.buttons = init.buttons ?? 0; this.bubbles = !!init.bubbles;
  }
  stopPropagation() { this.stopped = true; }
  preventDefault() { this.defaultPrevented = true; }
}

let win: FakeNode, scroller: FakeScroller, link: FakeNode, under: FakeNode | null;
const state = (): DragScrollState => ({ dragging: false, endedAt: 0 });

beforeEach(() => {
  win = new FakeNode('window');
  scroller = new FakeScroller('scroller');
  scroller.parent = win;
  link = new FakeNode('link'); // something clickable inside the content
  link.parent = scroller;
  under = link;
  const doc = { elementFromPoint: () => under };
  Object.assign(win, { getSelection: () => null, innerWidth: 1280, innerHeight: 800 });
  vi.stubGlobal('window', win);
  vi.stubGlobal('document', doc);
  vi.stubGlobal('PointerEvent', FakePointerEvent);
  vi.stubGlobal('MouseEvent', FakePointerEvent);
  vi.stubGlobal('requestAnimationFrame', () => 0);
  pointerStore.getState().setMode('hand');
});
afterEach(async () => {
  await new Promise((r) => setTimeout(r, 0)); // let the post-drag click trap expire
  steady.drag(false);
  vi.unstubAllGlobals();
});

describe('followElement (the hook attaches to a scroller that mounts late)', () => {
  it('attaches when the element appears, keeps it while unchanged, and detaches when it goes', () => {
    const detach = vi.fn();
    const attach = vi.fn(() => detach);
    const a = new FakeScroller() as unknown as HTMLElement;
    let slot = followElement(null, null, attach); // stage closed at mount: nothing to bind
    expect(attach).not.toHaveBeenCalled();
    slot = followElement(slot, a, attach); // stage opened later: this used to be missed
    expect(attach).toHaveBeenCalledWith(a);
    slot = followElement(slot, a, attach); // re-render, same element
    expect(attach).toHaveBeenCalledTimes(1);
    slot = followElement(slot, null, attach); // closed again
    expect(detach).toHaveBeenCalledOnce();
    expect(slot).toBeNull();
  });
  it('moves over to a replacement element', () => {
    const detachA = vi.fn(), detachB = vi.fn();
    const a = new FakeScroller() as unknown as HTMLElement, b = new FakeScroller() as unknown as HTMLElement;
    let slot = followElement(null, a, () => detachA);
    slot = followElement(slot, b, () => detachB);
    expect(detachA).toHaveBeenCalledOnce();
    expect(slot?.el).toBe(b);
  });
});

describe('one-hand pinch over open content', () => {
  // The real chain: hand state -> CursorDriver (press hold, offset drain) ->
  // VirtualPointer (synthetic, untrusted pointer events) -> drag-scroll.
  function hand() {
    const vp = new VirtualPointer();
    const primary: HandState = { x: 640, y: 500, present: true, pinching: false, lastSeen: 0 };
    const secondary: HandState = { x: 0, y: 0, present: false, pinching: false, lastSeen: 0 };
    let now = 0, frame = 0;
    const driver = new CursorDriver({ sink: vp, emit: () => {}, magnet: () => null }, now, primary.x, primary.y);
    const run = (frames: number, dy = 0) => {
      for (let i = 0; i < frames; i++) {
        now += 1000 / 60;
        if (++frame % 4 === 0) primary.y += dy * 4; // samples arrive at ~15fps, the display runs at 60
        primary.lastSeen = now;
        driver.step(now, primary, secondary, true);
      }
    };
    run(20);
    return { primary, run };
  }

  it('scrolls the content when the pinch is dragged up, without clicking what it started on', () => {
    const detach = attachDragScroll(scroller as unknown as HTMLElement, state());
    const click = vi.fn();
    link.addEventListener('click', click);
    scroller.scrollTop = 1000;
    const h = hand();
    h.primary.pinching = true;
    h.run(10);
    h.run(40, -5); // hand moves 200px up: content follows like a touchscreen
    const midDrag = scroller.scrollTop;
    expect(midDrag).toBeGreaterThan(1050); // scrolling while the hand is still moving
    h.run(10);
    expect(scroller.scrollTop).toBeGreaterThan(midDrag);
    h.primary.pinching = false;
    h.run(5);
    expect(click).not.toHaveBeenCalled();
    detach();
  });

  it('still clicks on a pinch-and-release without movement, and does not scroll', () => {
    const detach = attachDragScroll(scroller as unknown as HTMLElement, state());
    const click = vi.fn();
    link.addEventListener('click', click);
    scroller.scrollTop = 500;
    const h = hand();
    h.primary.pinching = true;
    h.run(8, 0.5); // the small wobble of a real pinch
    h.primary.pinching = false;
    h.run(5);
    expect(click).toHaveBeenCalledOnce();
    expect(scroller.scrollTop).toBe(500);
    detach();
  });

  it('lifts the reading deadzone for the length of the drag only', () => {
    const drag = vi.spyOn(steady, 'drag');
    const detach = attachDragScroll(scroller as unknown as HTMLElement, state());
    const h = hand();
    h.primary.pinching = true;
    h.run(10);
    h.run(30, 5);
    expect(drag).toHaveBeenLastCalledWith(true);
    h.primary.pinching = false;
    h.run(3);
    expect(drag).toHaveBeenLastCalledWith(false);
    detach();
    drag.mockRestore();
  });
});
