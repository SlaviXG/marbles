import { DEFAULT_SPEECH_VOICE, isSpeechVoice, type SpeechVoice } from '../../shared/speechVoices.mjs';

export function spokenText(text: string): string {
  let plain = text.replace(/```[\s\S]*?```/g, ' Code is in the message. ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, 'link in the message')
    .replace(/[*_`#]/g, '')
    .replace(/\s+/g, ' ').trim();
  if (plain.length <= 700) return plain;
  const end = plain.slice(0, 620).lastIndexOf('. ');
  return `${plain.slice(0, end > 250 ? end + 1 : 620)} Details are in the message.`;
}

// How replies are heard. Text is always shown; speech is an extra on top.
//   cloud:   the server's voice (ElevenLabs, else OpenAI)
//   browser: the browser's built-in voice, when the server has no TTS key or
//            the cloud voice failed for this reply
//   text:    no speech at all; replies are text only
export type SpeechMode = 'cloud' | 'browser' | 'text';
export type SpeechStatus = { mode: SpeechMode; provider?: string; reason?: string };
type SpeakerEvents = { active: (value: boolean) => void; status?: (status: SpeechStatus) => void };

export const NO_TTS_KEY = 'No TTS key on the server (ELEVENLABS_API_KEY or OPENAI_API_KEY).';
export const TTS_OFF = 'Cloud speech is turned off (MARBLES_TTS=off).';
const hasBrowserVoice = () => typeof globalThis.speechSynthesis !== 'undefined' && typeof globalThis.SpeechSynthesisUtterance !== 'undefined';
class NoTtsKey extends Error { constructor() { super(NO_TTS_KEY); } }

// A bounded queue reads final replies once. Text remains independent of audio
// failures: a failed reply falls back to the browser's voice, then to silence,
// and is reported through `status`, never as a chat message. Interruption and
// muting cancel synthesis and release audio resources.
export class ReplySpeaker {
  private enabled = true;
  private speaking = false;
  private disposed = false;
  private busy = false;
  private queue: string[] = [];
  private seen = new Set<string>();
  private cache = new Map<string, Blob>();
  private abort?: AbortController;
  private audio?: HTMLAudioElement;
  private url?: string;
  private generation = 0;
  private voice: SpeechVoice = DEFAULT_SPEECH_VOICE;
  private cloud: boolean | undefined; // undefined until checked; false = no key
  private provider?: string;
  private local = false;
  private last?: string;
  private why = NO_TTS_KEY;

  constructor(private events: SpeakerEvents) {}

  // Ask the server which voice it has. Keys are read per request there, so
  // calling this again (on window focus) picks up a key added while running.
  async refresh(fetchApi: typeof fetch = fetch) {
    try {
      const response = await fetchApi('/api/voice/tts-info', { signal: AbortSignal.timeout(5000) });
      if (!response.ok) throw new Error();
      const info = await response.json();
      this.provider = info?.provider && info.provider !== 'none' ? String(info.provider) : undefined;
      this.cloud = !!this.provider;
      this.why = info?.off ? TTS_OFF : NO_TTS_KEY;
    } catch { this.cloud = undefined; this.provider = undefined; }
    if (this.disposed) return;
    if (this.cloud === false) this.report(hasBrowserVoice() ? { mode: 'browser', reason: this.why } : { mode: 'text', reason: this.why });
    else if (this.cloud) this.report({ mode: 'cloud', provider: this.provider });
    else this.report(hasBrowserVoice() ? { mode: 'browser', reason: 'Could not reach the speech server.' } : { mode: 'text', reason: 'Could not reach the speech server.' });
  }

  private report(status: SpeechStatus) {
    const key = JSON.stringify(status);
    if (key === this.last) return;
    this.last = key;
    this.events.status?.(status);
  }

  enqueue(id: string, text: string) {
    const plain = spokenText(text);
    const key = `${this.voice}:${id}:${plain}`;
    if (!plain || !this.enabled || this.disposed || this.seen.has(key)) return;
    this.seen.add(key);
    if (this.seen.size > 200) this.seen.delete(this.seen.values().next().value!);
    this.queue = [...this.queue, plain].slice(-3);
    void this.pump();
  }

  setEnabled(enabled: boolean) {
    this.enabled = enabled;
    if (!enabled) this.interrupt();
  }

  setVoice(voice: SpeechVoice) {
    if (!isSpeechVoice(voice) || voice === this.voice) return;
    this.interrupt();
    this.voice = voice;
  }

  setUserSpeaking(speaking: boolean) {
    if (speaking === this.speaking) return;
    this.speaking = speaking;
    if (speaking) this.interrupt();
    else void this.pump();
  }

  private async pump() {
    if (this.busy || !this.enabled || this.speaking || this.disposed || !this.queue.length) return;
    this.busy = true;
    const text = this.queue.shift()!;
    const voice = this.voice;
    const cacheKey = `${voice}:${text}`;
    const generation = ++this.generation;
    const abort = new AbortController();
    this.abort = abort;
    const timer = setTimeout(() => abort.abort(), 30_000);
    const live = () => generation === this.generation && !abort.signal.aborted && !this.disposed;
    let reason: string | undefined;
    try {
      if (this.cloud !== false) {
        try {
          await this.playCloud(text, voice, cacheKey, abort, live);
          if (live()) this.report({ mode: 'cloud', provider: this.provider });
          return;
        } catch (error) {
          if (!live()) return;
          if (error instanceof NoTtsKey) this.cloud = false;
          reason = error instanceof NoTtsKey ? this.why : error instanceof Error ? error.message : 'Speech playback failed.';
          this.release();
        }
      } else reason = this.why;
      clearTimeout(timer);
      try {
        if (hasBrowserVoice()) this.report({ mode: 'browser', reason });
        await this.playLocal(text, abort);
      } catch (error) {
        if (live()) this.report({ mode: 'text', reason: hasBrowserVoice() && error instanceof Error ? `${reason ?? ''} ${error.message}`.trim() : reason });
      }
    } finally {
      clearTimeout(timer);
      if (generation === this.generation) {
        this.release(); this.busy = false;
        void this.pump();
      }
    }
  }

  private async playCloud(text: string, voice: SpeechVoice, cacheKey: string, abort: AbortController, live: () => boolean) {
    let blob = this.cache.get(cacheKey);
    if (!blob) {
      const response = await fetch('/api/voice/speech', { method: 'POST',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, voice }), signal: abort.signal });
      if (response.status === 503) throw new NoTtsKey();
      if (!response.ok) throw new Error('The speech server could not generate audio.');
      blob = await response.blob();
    }
    if (!live()) return;
    if (!blob.size || !blob.type.startsWith('audio/')) throw new Error('The speech response was not audio.');
    this.cache.set(cacheKey, blob);
    if (this.cache.size > 3) this.cache.delete(this.cache.keys().next().value!);
    this.url = URL.createObjectURL(blob);
    const audio = new Audio(this.url);
    this.audio = audio;
    await new Promise<void>((resolve, reject) => {
      audio.onended = () => resolve();
      audio.onerror = () => reject(new Error('Audio playback failed.'));
      abort.signal.addEventListener('abort', () => resolve(), { once: true });
      this.events.active(true);
      void audio.play().catch(() => reject(new Error('The browser blocked audio.')));
    });
  }

  // The browser's own voice: free, no key, and on a Mac it runs on the device.
  private async playLocal(text: string, abort: AbortController) {
    if (!hasBrowserVoice()) throw new Error('This browser has no built-in voice.');
    if (abort.signal.aborted) return;
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = globalThis.navigator?.language || 'en-GB';
    this.local = true;
    await new Promise<void>((resolve, reject) => {
      utterance.onend = () => resolve();
      utterance.onerror = event => event.error === 'interrupted' || event.error === 'canceled' ? resolve()
        : reject(new Error(event.error === 'not-allowed' ? 'The browser blocked its voice.' : 'The built-in voice failed.'));
      abort.signal.addEventListener('abort', () => resolve(), { once: true });
      this.events.active(true);
      speechSynthesis.speak(utterance);
    });
  }

  private release() {
    if (this.local) { this.local = false; try { speechSynthesis.cancel(); } catch { /* no voice */ } }
    if (this.audio) {
      this.audio.onended = this.audio.onerror = null;
      this.audio.pause(); this.audio.removeAttribute('src'); this.audio.load(); this.audio = undefined;
    }
    if (this.url) { URL.revokeObjectURL(this.url); this.url = undefined; }
    this.events.active(false);
  }

  interrupt() {
    this.generation++;
    this.queue = [];
    this.abort?.abort(); this.abort = undefined;
    this.release(); this.busy = false;
  }

  dispose() { this.disposed = true; this.interrupt(); }
}
