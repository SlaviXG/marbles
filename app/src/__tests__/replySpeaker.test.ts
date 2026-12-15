import { afterEach, expect, it, vi } from 'vitest';
import { NO_TTS_KEY, TTS_OFF, ReplySpeaker } from '../voice/ReplySpeaker';
import { messageLifetime, MESSAGE_LIFETIME } from '../voice/messages';
import { speechStatusText } from '../views/SpeechStatusIcon';

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

function setup() {
  const clips: any[] = [];
  vi.stubGlobal('Audio', class {
    onended?: () => void; onerror?: () => void;
    play = vi.fn(async () => {}); pause = vi.fn(); removeAttribute = vi.fn(); load = vi.fn();
    constructor() { clips.push(this); }
  });
  const fetchApi = vi.fn(async (_url: string, _init?: unknown) => ({ ok: true, blob: async () => new Blob(['audio'], { type: 'audio/mpeg' }) }));
  vi.stubGlobal('fetch', fetchApi);
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test');
  const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  const active = vi.fn(), status = vi.fn();
  const speaker = new ReplySpeaker({ active, status });
  return { speaker, clips, fetchApi, revoke, active, status };
}

it('speaks a final reply once and releases the audio URL after playback', async () => {
  const { speaker, clips, fetchApi, revoke, active } = setup();
  speaker.enqueue('reply', 'Done.'); speaker.enqueue('reply', 'Done.');
  await vi.waitFor(() => expect(clips).toHaveLength(1));
  expect(fetchApi).toHaveBeenCalledOnce();
  expect(active).toHaveBeenCalledWith(true);
  clips[0].onended();
  await vi.waitFor(() => expect(revoke).toHaveBeenCalledWith('blob:test'));
  expect(active).toHaveBeenLastCalledWith(false);
  speaker.dispose();
});

it('plays a streamed MP3 after fetch assembles the response blob', async () => {
  const { speaker, clips, fetchApi, status } = setup();
  fetchApi.mockImplementationOnce(async () => new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('first'));
      controller.enqueue(new TextEncoder().encode('second'));
      controller.close();
    },
  }), { headers: { 'Content-Type': 'audio/mpeg' } }));
  speaker.enqueue('streamed', 'Hello');
  await vi.waitFor(() => expect(clips).toHaveLength(1));
  clips[0].onended();
  await vi.waitFor(() => expect(status).toHaveBeenCalledWith({ mode: 'cloud', provider: undefined }));
  speaker.dispose();
});

it('cancels current and queued replies when the user speaks or mutes', async () => {
  const { speaker, clips, fetchApi } = setup();
  speaker.enqueue('a', 'First'); speaker.enqueue('b', 'Second');
  await vi.waitFor(() => expect(clips).toHaveLength(1));
  speaker.setUserSpeaking(true);
  expect(clips[0].pause).toHaveBeenCalled();
  speaker.setEnabled(false); speaker.enqueue('c', 'Muted');
  speaker.setUserSpeaking(false);
  expect(fetchApi).toHaveBeenCalledOnce();
  speaker.dispose();
});

it('keeps written replies usable if autoplay is blocked and allows cached replay', async () => {
  const { speaker, clips, fetchApi, status } = setup();
  vi.stubGlobal('Audio', class {
    play = vi.fn(async () => { throw new Error('NotAllowedError'); });
    pause = vi.fn(); removeAttribute = vi.fn(); load = vi.fn();
    constructor() { clips.push(this); }
  });
  speaker.enqueue('one', 'Done');
  // No built-in voice in the test runner either, so the reply is text only.
  await vi.waitFor(() => expect(status).toHaveBeenCalledWith({ mode: 'text', reason: expect.stringContaining('browser blocked') }));
  speaker.enqueue('replay', 'Done');
  await vi.waitFor(() => expect(clips).toHaveLength(2));
  expect(fetchApi).toHaveBeenCalledOnce();
  speaker.dispose();
});

it('switches voice immediately and keeps cached speech separate for each voice', async () => {
  const { speaker, clips, fetchApi } = setup();
  speaker.enqueue('reply', 'Done');
  await vi.waitFor(() => expect(clips).toHaveLength(1));
  speaker.enqueue('queued', 'Do not play this');
  speaker.setVoice('cedar');
  expect(clips[0].pause).toHaveBeenCalled();
  speaker.enqueue('reply', 'Done');
  await vi.waitFor(() => expect(clips).toHaveLength(2));
  expect(fetchApi.mock.calls.map(call => JSON.parse((call as any)[1].body))).toEqual([
    { text: 'Done', voice: 'marin' }, { text: 'Done', voice: 'cedar' },
  ]);
  speaker.setVoice('marin');
  speaker.enqueue('replay', 'Done');
  await vi.waitFor(() => expect(clips).toHaveLength(3));
  expect(fetchApi).toHaveBeenCalledTimes(2);
  speaker.dispose();
});

it('ignores an old synthesis response after switching voices', async () => {
  const { speaker, clips, fetchApi } = setup();
  let finishOld!: (value: any) => void;
  fetchApi.mockImplementationOnce(() => new Promise(resolve => { finishOld = resolve; }));
  speaker.enqueue('reply', 'Done');
  const oldSignal = (fetchApi.mock.calls[0] as any)[1].signal;
  speaker.setVoice('cedar');
  expect(oldSignal.aborted).toBe(true);
  speaker.enqueue('reply', 'Done');
  await vi.waitFor(() => expect(clips).toHaveLength(1));
  finishOld({ ok: true, blob: async () => new Blob(['old'], { type: 'audio/mpeg' }) });
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(clips).toHaveLength(1);
  expect(clips[0].pause).not.toHaveBeenCalled();
  speaker.dispose();
});

// A stand-in for the browser's built-in voice.
function browserVoice() {
  const spoken: string[] = [];
  const utterances: any[] = [];
  vi.stubGlobal('SpeechSynthesisUtterance', class { onend?: () => void; onerror?: (e: any) => void; lang = ''; constructor(public text: string) { utterances.push(this); } });
  vi.stubGlobal('speechSynthesis', { speak: vi.fn((u: any) => { spoken.push(u.text); }), cancel: vi.fn() });
  return { spoken, utterances };
}

it('with no TTS key, speaks with the browser voice and stops asking the server', async () => {
  const { speaker, fetchApi, status } = setup();
  const { spoken, utterances } = browserVoice();
  fetchApi.mockImplementation(async (url: string) => url === '/api/voice/tts-info'
    ? { ok: true, json: async () => ({ provider: 'none' }) } as any : { ok: false, status: 503 } as any);
  await speaker.refresh();
  expect(status).toHaveBeenLastCalledWith({ mode: 'browser', reason: NO_TTS_KEY });
  speaker.enqueue('a', 'First reply');
  await vi.waitFor(() => expect(spoken).toEqual(['First reply']));
  utterances[0].onend();
  speaker.enqueue('b', 'Second reply');
  await vi.waitFor(() => expect(spoken).toEqual(['First reply', 'Second reply']));
  expect(fetchApi.mock.calls.map(call => call[0])).toEqual(['/api/voice/tts-info']);
  speaker.dispose();
});

it('learns there is no key from the speech endpoint itself, without a chat error', async () => {
  const { speaker, fetchApi, status } = setup();
  const { spoken } = browserVoice();
  fetchApi.mockImplementation(async () => ({ ok: false, status: 503 }) as any);
  speaker.enqueue('a', 'Hello');
  await vi.waitFor(() => expect(spoken).toEqual(['Hello']));
  expect(status).toHaveBeenLastCalledWith({ mode: 'browser', reason: NO_TTS_KEY });
  speaker.dispose();
});

it('falls back to the browser voice for one reply when the cloud voice fails, then tries the cloud again', async () => {
  const { speaker, clips, fetchApi, status } = setup();
  const { spoken, utterances } = browserVoice();
  fetchApi.mockImplementationOnce(async () => ({ ok: false, status: 502 }) as any);
  speaker.enqueue('a', 'One');
  await vi.waitFor(() => expect(spoken).toEqual(['One']));
  expect(status).toHaveBeenLastCalledWith({ mode: 'browser', reason: expect.stringContaining('could not generate') });
  utterances[0].onend();
  speaker.enqueue('b', 'Two');
  await vi.waitFor(() => expect(clips).toHaveLength(1));
  speaker.dispose();
});

it('stops the browser voice when the user starts speaking', async () => {
  const { speaker, fetchApi } = setup();
  browserVoice();
  fetchApi.mockImplementation(async () => ({ ok: false, status: 503 }) as any);
  speaker.enqueue('a', 'Long reply');
  await vi.waitFor(() => expect(speechSynthesis.speak).toHaveBeenCalled());
  speaker.setUserSpeaking(true);
  expect(speechSynthesis.cancel).toHaveBeenCalled();
  speaker.dispose();
});

it('says why speech is not connected', () => {
  expect(speechStatusText({ mode: 'cloud', provider: 'elevenlabs' }).detail).toContain('ElevenLabs');
  expect(speechStatusText({ mode: 'browser', reason: NO_TTS_KEY })).toEqual({ title: 'Speech (TTS) not connected',
    detail: `${NO_TTS_KEY} Using the browser’s built-in voice. Replies also show as text.` });
  expect(speechStatusText({ mode: 'text', reason: NO_TTS_KEY }).detail).toContain('text only');
});

it('keeps long replies up for reading time', () => {
  expect(messageLifetime('Done.')).toBe(MESSAGE_LIFETIME);
  expect(messageLifetime('x'.repeat(600))).toBeGreaterThan(30_000);
});

it('says when cloud speech was turned off rather than missing', async () => {
  const { speaker, fetchApi, status } = setup();
  browserVoice();
  fetchApi.mockImplementation(async () => ({ ok: true, json: async () => ({ provider: 'none', off: true }) }) as any);
  await speaker.refresh();
  expect(status).toHaveBeenLastCalledWith({ mode: 'browser', reason: TTS_OFF });
  speaker.dispose();
});
