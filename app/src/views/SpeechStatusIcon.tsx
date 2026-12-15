import { useState } from 'react';
import type { SpeechStatus } from '../voice/ReplySpeaker';

const PROVIDERS: Record<string, string> = { elevenlabs: 'ElevenLabs', openai: 'OpenAI' };

export function speechStatusText(status: SpeechStatus): { title: string; detail: string } {
  if (status.mode === 'cloud') {
    const name = status.provider ? PROVIDERS[status.provider] ?? status.provider : 'the server';
    return { title: 'Speech connected', detail: `Replies are read aloud by ${name}.` };
  }
  const why = status.reason ? `${status.reason} ` : '';
  return status.mode === 'browser'
    ? { title: 'Speech (TTS) not connected', detail: `${why}Using the browser’s built-in voice. Replies also show as text.` }
    : { title: 'Speech (TTS) not connected', detail: `${why}Replies show as text only.` };
}

// One small icon in the bottom-left corner. Hover (mouse or hand cursor) or
// focus it to see whether replies are spoken and why not.
export default function SpeechStatusIcon({ status }: { status: SpeechStatus }) {
  const [open, setOpen] = useState(false);
  const { title, detail } = speechStatusText(status);
  return (
    <div className={`speech-status ${status.mode}${open ? ' open' : ''}`} tabIndex={0} role="img" aria-label={`${title}. ${detail}`}
      onPointerEnter={() => setOpen(true)} onPointerLeave={() => setOpen(false)} onFocus={() => setOpen(true)} onBlur={() => setOpen(false)}>
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" />
        {status.mode === 'cloud' && <><path d="M15.5 9a4 4 0 0 1 0 6" /><path d="M18 6.5a7.5 7.5 0 0 1 0 11" /></>}
        {status.mode === 'browser' && <path d="M15.5 9a4 4 0 0 1 0 6" />}
        {status.mode === 'text' && <path d="M16 9.5l5 5M21 9.5l-5 5" />}
      </svg>
      <div className="speech-status-tip" aria-hidden="true"><strong>{title}</strong><span>{detail}</span></div>
    </div>
  );
}
