// A polite magnet for the interface's buttons: a hand cursor resting just
// beside a small control leans onto it; a moving hand is never bent.
//
// Model. The cursor is the user's aim plus tracking noise, taken as Gaussian
// (sigma px). A control is a box, so the chance the aim lies inside it is a
// Gaussian-blurred box: separable, the difference of two normal CDFs in x
// times the same in y. Normalised to 1 at its own centre, it is flat inside a
// control and falls off smoothly outside, whatever the control's shape.
//
// Several controls close together. Each control's likelihood, plus a constant
// for "aiming at nothing", gives a share of belief (a posterior). The pull is
// the lead of the best control over the runner-up, scaled by `strength`:
//   - alone on a control: full (polite) pull;
//   - between two controls: the lead shrinks to zero, so no help is given
//     where the aim is genuinely ambiguous;
//   - the winner can only change where the lead is zero, so the cursor never
//     jumps from one control to another. That also makes stickiness
//     (hysteresis) unnecessary: at a tie there is no pull to flicker.
// Every change of pull is eased (`tau`), so even a control appearing,
// vanishing or moving under the cursor makes it glide, never jump.
// The pull leans toward the nearest point inside the control (inset from its
// edge), not its centre: a wide chip is not dragged along its length.
//
// Why not a plain Gaussian at each centre: it is round where controls are
// boxes, sized by the control it lets big ones swamp small neighbours, summed
// it cancels or points into the gap, and picking the strongest jumps at the
// boundary. The blurred-box posterior avoids all four.
import { addMagnetProvider, type MagnetTarget } from '../../lib/hand-pointer/src';

export const DOM_MAGNET = {
  sigma: 16, // px: how unsure the aim is (hand tracking noise)
  background: .3, // likelihood of "aiming at nothing"; sets how far the field reaches
  strength: .4, // at most this share of the way to the control (polite: never a snap)
  inset: 8, // px: lean this far inside the edge...
  insetShare: .35, // ...but no more than this share of the control's size
  maxSize: 240, // px: larger controls are easy to hit and get no help
  speedFull: 50, // px/s: full help only when the hand has almost settled
  speedOff: 200, // and none above this
  tau: .15, // s: every change of pull eases in and out over about this long
  rescanMs: 150, // how stale the list of controls may get
};
type Params = typeof DOM_MAGNET;
export type Box = { id: string; left: number; top: number; right: number; bottom: number };

// Logistic approximation of the standard normal CDF (max error < 0.01).
const cdf = (z: number) => 1 / (1 + Math.exp(-1.702 * z));
const span = (v: number, lo: number, hi: number, sigma: number) =>
  (cdf((v - lo) / sigma) - cdf((v - hi) / sigma)) / (cdf((hi - lo) / 2 / sigma) - cdf((lo - hi) / 2 / sigma));
/** Gaussian-blurred box at (x, y), 1 at the box centre. */
export const boxLikelihood = (x: number, y: number, b: Box, sigma: number) =>
  span(x, b.left, b.right, sigma) * span(y, b.top, b.bottom, sigma);

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

/** The pull at cursor (x, y) among `boxes`, or null when there is none. */
export function politeTarget(x: number, y: number, boxes: Box[], p: Params = DOM_MAGNET): MagnetTarget | null {
  const reach = 3 * p.sigma;
  let total = p.background, best: Box | null = null, first = 0, second = 0;
  for (const b of boxes) {
    if (x < b.left - reach || x > b.right + reach || y < b.top - reach || y > b.bottom + reach) continue;
    const l = boxLikelihood(x, y, b, p.sigma);
    total += l;
    if (l > first) { second = first; first = l; best = b; } else if (l > second) second = l;
  }
  if (!best) return null;
  // Lead of the best over the runner-up, rescaled so a lone control's centre gives 1.
  const lead = (first - second) / total * (1 + p.background);
  const weight = p.strength * lead;
  if (weight < .01) return null;
  const ix = Math.min(p.inset, (best.right - best.left) * p.insetShare);
  const iy = Math.min(p.inset, (best.bottom - best.top) * p.insetShare);
  return { id: best.id, x: clamp(x, best.left + ix, best.right - ix), y: clamp(y, best.top + iy, best.bottom - iy),
    capture: 0, lock: 0, weight, speedFull: p.speedFull, speedOff: p.speedOff, tau: p.tau };
}

const SELECTOR = 'button, a[href], [role="button"], [role="tab"], [role="menuitem"], [role="option"], summary, input[type="checkbox"], input[type="radio"], [data-magnet]';
const SKIP = '[data-no-magnet], [aria-hidden="true"], [inert], [data-leaving]';

/** Visible, enabled, unobscured controls on screen, innermost only. */
function scan(ids: WeakMap<Element, string>, p: Params): Box[] {
  let next = 0;
  const found: { el: Element; box: Box }[] = [];
  for (const el of document.querySelectorAll(SELECTOR)) {
    if ((el as HTMLButtonElement).disabled || el.getAttribute('aria-disabled') === 'true' || el.closest(SKIP)) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1 || r.width > p.maxSize || r.height > p.maxSize) continue;
    if (r.right < 0 || r.bottom < 0 || r.left > innerWidth || r.top > innerHeight) continue;
    // Under a window or an overlay: the control cannot be pressed, so no pull.
    const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    if (!top || !(top === el || el.contains(top))) continue;
    let id = ids.get(el);
    if (!id) { id = `dom:${++next}:${Math.random().toString(36).slice(2, 7)}`; ids.set(el, id); }
    found.push({ el, box: { id, left: r.left, top: r.top, right: r.right, bottom: r.bottom } });
  }
  // A control inside another (a × inside a clickable card) is what the hand is after.
  return found.filter(a => !found.some(b => b !== a && a.el.contains(b.el))).map(a => a.box);
}

/** Start pulling the hand cursor onto the interface's controls; returns the stop function. */
export function installDomMagnet(p: Params = DOM_MAGNET): () => void {
  const ids = new WeakMap<Element, string>();
  let boxes: Box[] = [], scannedAt = -Infinity;
  return addMagnetProvider((x, y) => {
    const now = performance.now();
    if (now - scannedAt > p.rescanMs) { boxes = scan(ids, p); scannedAt = now; }
    return politeTarget(x, y, boxes, p);
  });
}
