import CornerIcon from './CornerIcon';
import type { SpeechStatus } from '../voice/ReplySpeaker';

const PROVIDERS: Record<string, string> = { elevenlabs: 'ElevenLabs', openai: 'OpenAI' };

export function speechStatusText(status: SpeechStatus): { title: string; detail: string } {
  if (status.mode === 'cloud') {
    const name = status.provider ? PROVIDERS[status.provider] ?? status.provider : 'the server';
    return { title: 'Voice on', detail: `Replies are read aloud by ${name}.` };
  }
  const why = status.reason ? `${status.reason} ` : '';
  return status.mode === 'browser'
    ? { title: 'Speech not connected', detail: `${why}Using the browser’s built-in voice. Replies also show as text.` }
    : { title: 'Speech not connected', detail: `${why}Replies show as text only.` };
}

// Whether replies are spoken, on the bottom row of the left corner.
export default function SpeechStatusIcon({ status }: { status: SpeechStatus }) {
  const { title, detail } = speechStatusText(status);
  return (
    <CornerIcon slot={0} className={`speech-status ${status.mode}`} title={title} detail={detail}>
      <path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" />
      {status.mode === 'cloud' && <><path d="M15.5 9a4 4 0 0 1 0 6" /><path d="M18 6.5a7.5 7.5 0 0 1 0 11" /></>}
      {status.mode === 'browser' && <path d="M15.5 9a4 4 0 0 1 0 6" />}
      {status.mode === 'text' && <path d="M16 9.5l5 5M21 9.5l-5 5" />}
    </CornerIcon>
  );
}
