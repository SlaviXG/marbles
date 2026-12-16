import { useState, type CSSProperties, type ReactNode } from 'react';

// A status glyph in the bottom-left corner. Slot 0 sits on the bottom row, level
// with the camera readout; each further slot stacks one icon above. Hover (mouse
// or hand cursor) or focus shows a title and a short explanation.
export default function CornerIcon({ slot, className, title, detail, children }:
  { slot: number; className: string; title: string; detail: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className={`corner-icon ${className}${open ? ' open' : ''}`} style={{ '--slot': slot } as CSSProperties}
      tabIndex={0} role="img" aria-label={`${title}. ${detail}`}
      onPointerEnter={() => setOpen(true)} onPointerLeave={() => setOpen(false)} onFocus={() => setOpen(true)} onBlur={() => setOpen(false)}>
      <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {children}
      </svg>
      <div className="corner-icon-tip" aria-hidden="true"><strong>{title}</strong><span>{detail}</span></div>
    </div>
  );
}
