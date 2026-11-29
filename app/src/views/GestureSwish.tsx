import { useEffect } from 'react';
import { GONE_MS, handDebug, handCursorPosition, pointerTarget, secondaryHand, steady, usePointerStore } from '../input';
import { PalmSwish, openPalm } from '../input/palmSwish';
import { throwAway } from '../input/closing';
import { subscribeFrame } from '../motion/ticker';

// Rest an open palm on a window until its outline lights, then swish sideways:
// that one window flies off the way it was swept and closes (video included).
export default function GestureSwish() {
  const tracking = usePointerStore(s => s.status === 'tracking');
  useEffect(() => {
    if (!tracking) return;
    const gesture = new PalmSwish();
    const visibleWindow = (kind: string) => Array.from(document.querySelectorAll<HTMLElement>(`[data-closable="${kind}"]`)).find(element => element.getClientRects().length > 0 && !element.closest('[hidden], [inert]')) ?? null;
    let highlighted: HTMLElement | null = null;
    const stop = subscribeFrame(now => {
      const primary = handDebug.hands.find(hand => hand.active && hand.primary);
      const present = !!primary && usePointerStore.getState().mode === 'hand' && pointerTarget.present && now - pointerTarget.lastSeen <= GONE_MS;
      const hit = document.elementFromPoint(handCursorPosition.x, handCursorPosition.y)?.closest<HTMLElement>('[data-closable]');
      const swish = gesture.step(now, { x: pointerTarget.x, y: pointerTarget.y, present,
        pinching: pointerTarget.pinching || (secondaryHand.present && now - secondaryHand.lastSeen <= GONE_MS && secondaryHand.pinching) || steady.dragging,
        open: !!primary && openPalm(primary.pts), target: hit?.dataset.closable }, innerWidth);
      const armed = gesture.armedTarget ? visibleWindow(gesture.armedTarget) : null;
      if (armed !== highlighted) { highlighted?.classList.remove('swish-ready'); armed?.classList.add('swish-ready'); highlighted = armed; }
      if (!swish) return;
      const element = visibleWindow(swish.target);
      if (element) throwAway(element, swish.direction * innerWidth * .9, 0);
    });
    return () => { stop(); highlighted?.classList.remove('swish-ready'); };
  }, [tracking]);
  return null;
}
