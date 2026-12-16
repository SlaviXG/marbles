import { useEffect, useRef, useState } from "react";
import { VoiceSession, type VoiceStatus } from "../voice/VoiceSession";
import { emptyTranscript, transcriptText, updateTranscript } from "../voice/transcript";
import { CommandBuffer } from "../voice/CommandBuffer";
import { refreshAgents, refreshTasks, refreshSwarms, useAgents } from "../state/agents";
import VoiceConversation from "./VoiceConversation";
import { upsertMessage, type VoiceMessage, type VoiceRequest } from "../voice/messages";
import { ReplySpeaker, type SpeechStatus } from '../voice/ReplySpeaker';
import SpeechStatusIcon from './SpeechStatusIcon';
import { withoutWakePhrase } from '../voice/wakePhrase';
import { canvasCommand } from '../voice/canvasCommand';
import { mediaCommand, slideCommand } from '../voice/mediaCommand';
import { SLIDE_EVENT } from './preview/SlidePager';
import { setDucked } from '../voice/ducking';
import { describeScreen, shareScreen } from '../state/screen';
import { attentionEnabled, attentionTracker, useAttention } from '../attention/AttentionTracker';
import { LookToWake, lookToWakePermitted } from '../attention/LookToWake';
import { useDisplay } from '../state/display';
import { applyDisplayAction, closeWindows, type DisplayAction } from '../state/windows';
import { usePresentation } from '../state/presentation';
import { artifactSelection } from '../core/presentation';
import { useVault } from '../state/store';
import type { AgentTask, SwarmTask } from '../core/agentTypes';
import { useHud, voiceSignal } from '../state/hud';
import VoiceCore from './VoiceCore';

export default function VoicePanel({ onActivate, onDeactivate }: { onActivate?: (source: 'tap' | 'look') => void; onDeactivate?: () => void } = {}) {
  const session = useRef<VoiceSession>();
  const startupLook = useRef(new LookToWake());
  const controlsOn = useRef(false);
  const activationSource = useRef<'tap' | 'look'>('tap');
  const watchingForLook = useRef(false);
  const [lookWaiting, setLookWaiting] = useState(false);
  const speaker = useRef<ReplySpeaker>();
  const [voiceReplies] = useState(true);
  const [replyPlaying, setReplyPlaying] = useState(false);
  const [speech, setSpeech] = useState<SpeechStatus>();
  const [wakePulse, setWakePulse] = useState(false);
  const pulseTimer = useRef<ReturnType<typeof setTimeout>>();
  const commands = useRef<CommandBuffer>();
  const mounted = useRef(true);
  const wasSpeaking = useRef(false);
  const thinkingTimer = useRef<ReturnType<typeof setTimeout>>();
  const backlog = useRef<VoiceRequest[]>([]);
  const flying = useRef(false);
  const conversationId = useRef(crypto.randomUUID());
  const [messages, setMessages] = useState<VoiceMessage[]>([]);
  const draft = useRef(emptyTranscript());
  const consumed = useRef(new Set<string>());
  const draftId = useRef('');
  const watching = useRef(new Map<string, string>());
  const watchingSwarms = useRef(new Set<string>());
  const tasks = useAgents(state => state.tasks);
  const swarms = useAgents(state => state.swarms);
  const [status, setStatus] = useState<VoiceStatus>("idle");
  const [detail, setDetail] = useState("Describe the outcome. Marbles plans it and delegates to an idle agent.");
  const active = ["wake", "armed", "loading", "listening", "stopping"].includes(status);
  const caption = replyPlaying ? '' : status === 'wake' ? 'Say “Marbles”' : status === "armed" ? "Go ahead" : status === "listening" ? "Listening"
    : status === "loading" ? detail.startsWith('Downloading local wake model:') ? detail.replace('Downloading local wake model:', 'Wake model') : 'Waking up' : status === "stopping" ? "Standing down"
    : status === "error" ? "Tap to retry" : lookWaiting ? "Look here to wake" : "Tap to wake";
  useEffect(() => { useHud.getState().setVoice(status); }, [status]);
  // Anything the app is playing steps back while you are heard or answered.
  useEffect(() => { setDucked(replyPlaying || status === 'armed' || status === 'listening'); return () => setDucked(false); }, [status, replyPlaying]);
  // Looking away can shorten an idle turn; looking never opens a command turn.
  const attention = useAttention(state => state.status);
  useEffect(() => {
    session.current?.setAttention(attention === 'looking' ? true : attention === 'away' || attention === 'nobody' ? false : null);
  }, [attention, status === 'idle' || status === 'loading']);
  useEffect(() => { useHud.getState().setSpeaking(replyPlaying); }, [replyPlaying]);
  useEffect(() => () => { voiceSignal.level = 0; useHud.getState().setVoice('idle'); useHud.getState().setSpeaking(false); }, []);


  useEffect(() => {
    mounted.current = true;
    speaker.current = new ReplySpeaker({
      active: playing => { setReplyPlaying(playing); session.current?.setReplyPlaying(playing); },
      status: setSpeech,
    });
    speaker.current.setEnabled(voiceReplies);
    // Which voice the server has; checked again on focus, so a key added to
    // .env while the app is open is picked up.
    const check = () => { void speaker.current?.refresh(); };
    check();
    window.addEventListener('focus', check);
    return () => { window.removeEventListener('focus', check); mounted.current = false; clearTimeout(pulseTimer.current); commands.current?.dispose(); session.current?.dispose(); speaker.current?.dispose(); onDeactivate?.(); };
  }, []);
  useEffect(() => {
    let alive = true, revision = 0;
    const prepare = async () => {
      const attempt = ++revision;
      if (document.hidden || !startupLook.current.available || !attentionEnabled()) return;
      if (!await lookToWakePermitted() || !alive || attempt !== revision || document.hidden || !startupLook.current.available) return;
      watchingForLook.current = true; setLookWaiting(true);
      void attentionTracker.start();
    };
    const unsubscribe = useAttention.subscribe(state => {
      if (!watchingForLook.current || !alive) return;
      if (state.status === 'error') {
        startupLook.current.cancel(); watchingForLook.current = false; setLookWaiting(false);
      } else if (startupLook.current.observe(state.observation, performance.now(), !document.hidden)) activate('look');
    });
    const visibility = () => {
      revision++; startupLook.current.resetLook();
      if (document.hidden && watchingForLook.current) {
        watchingForLook.current = false; setLookWaiting(false); attentionTracker.stop();
      } else if (!document.hidden) void prepare();
    };
    document.addEventListener('visibilitychange', visibility);
    void prepare();
    return () => {
      alive = false; revision++; unsubscribe();
      document.removeEventListener('visibilitychange', visibility);
      if (watchingForLook.current) { watchingForLook.current = false; attentionTracker.stop(); }
    };
  }, []);
  useEffect(() => {
    for (const task of tasks) {
      if (['queued', 'running', 'cancelling'].includes(task.status) && task.source === 'voice' && !watching.current.has(task.id)) {
        watching.current.set(task.id, task.title ?? 'your task');
      }
      if (!watching.current.has(task.id) || ['queued', 'running', 'cancelling'].includes(task.status)) continue;
      watching.current.delete(task.id);
      void reportResult(task, 'task');
    }
  }, [tasks]);

  useEffect(() => {
    for (const swarm of swarms) {
      if (['running', 'evaluating'].includes(swarm.status) && swarm.source === 'voice') watchingSwarms.current.add(swarm.id);
      if (!watchingSwarms.current.has(swarm.id) || ['running', 'evaluating'].includes(swarm.status)) continue;
      watchingSwarms.current.delete(swarm.id);
      void reportResult(swarm, 'swarm');
    }
  }, [swarms]);

  async function reportResult(record: AgentTask | SwarmTask, kind: 'task' | 'swarm') {
    let text = record.status === 'cancelled' ? `Stopped: ${(record.title ?? 'your task').slice(0, 100)}.`
      : record.status === 'completed' ? `Finished: ${(record.title ?? 'your task').slice(0, 100)}. Open the task for the result.`
      : `Couldn’t finish: ${(record.title ?? 'your task').slice(0, 100)}. Open the task for details.`;
    try {
      const response = await fetch('/api/voice/result', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: record.id, kind, conversationId: conversationId.current }), signal: AbortSignal.timeout(55_000) });
      if (response.ok) {
        const data = await response.json();
        if (typeof data.reply === 'string' && data.reply.trim()) text = data.reply;
        if (mounted.current && data.display?.kind === 'email') useDisplay.getState().show(data.display);
      }
    } catch { /* A short local notice keeps results usable if synthesis fails. */ }
    if (mounted.current) message({ id: `result:${kind}:${record.id}`, role: 'assistant', label: 'Marbles · Hermes', text,
      ...(kind === 'task' ? { taskId: record.id } : { swarmId: record.id }) });
  }

  function message(item: Omit<VoiceMessage, 'expiresAt'>) {
    // A real answer (or its own "planning" line) replaces the placeholder.
    if (item.role === 'assistant' && item.id !== 'thinking') { clearTimeout(thinkingTimer.current); setMessages(current => current.filter(entry => entry.id !== 'thinking')); }
    const time = Date.now();
    setMessages(current => upsertMessage(current, item, time));
    if (item.role === 'assistant' && !item.pending) speaker.current?.enqueue(item.id, item.text);
  }
  function cancelLook() {
    startupLook.current.cancel(); watchingForLook.current = false; setLookWaiting(false);
    attentionTracker.stop();
  }
  function activate(source: 'tap' | 'look') {
    if (controlsOn.current) return;
    startupLook.current.cancel(); watchingForLook.current = false; setLookWaiting(false);
    controlsOn.current = true; activationSource.current = source;
    start(source);
    if (controlsOn.current) onActivate?.(source);
  }
  function start(source: 'tap' | 'look') {
    commands.current?.dispose();
    speaker.current?.interrupt();
    session.current?.dispose();
    draft.current = emptyTranscript();
    consumed.current.clear();
    draftId.current = crypto.randomUUID();
    commands.current = new CommandBuffer(text => {
      message({ id: draftId.current, role: 'user', text });
      for (const id of Object.keys(draft.current.items)) consumed.current.add(id);
      draft.current = emptyTranscript(); draftId.current = crypto.randomUUID();
      const request = withoutWakePhrase(text);
      if (!request) {
        message({ id: `wake-reply:${crypto.randomUUID()}`, role: 'assistant', text: 'Ready.' });
        return;
      }
      // The request is captured. Wait for another explicit wake while Hermes
      // works, rather than transcribing unrelated speech until its reply lands.
      session.current?.rearm();
      // A deck on screen takes "next" and "back" before anything else does.
      const slide = document.querySelector('.slide-pager') ? slideCommand(request) : null;
      if (slide) { window.dispatchEvent(new CustomEvent(SLIDE_EVENT, { detail: slide })); return; }
      const media = mediaCommand(request, useDisplay.getState().display, !!useDisplay.getState().video);
      if (media) {
        const view = useDisplay.getState();
        if (media.action === 'confirm') void view.confirm();
        else if (media.action === 'close') view.close();
        else if (media.action === 'closeVideo') view.closeVideo();
        else if (media.action === 'closeAll') closeWindows();
        else if (media.action === 'bigger' || media.action === 'smaller') view.resizeVideo(media.action === 'bigger');
        else if (media.action === 'grid') view.focus(null);
        else view.step(media.action === 'next' ? 1 : -1);
        if (media.reply) message({ id: `media:${crypto.randomUUID()}`, role: 'assistant', text: media.reply });
        return;
      }
      const local = canvasCommand(request, useAgents.getState().tasks, useAgents.getState().swarms, useAgents.getState().agents.filter(agent => agent.codingAgent),
        usePresentation.getState().queue[0] ? artifactSelection(usePresentation.getState().queue[0]) : null);
      if (local) {
        if (local.close || local.select) useDisplay.getState().close();
        if (local.close) useVault.getState().clear();
        if (local.select) useVault.getState().select(local.select);
        message({ id: `canvas:${crypto.randomUUID()}`, role: 'assistant', text: local.reply });
        return;
      }
      enqueue({ transcript: request, requestId: crypto.randomUUID(), conversationId: conversationId.current, selectedId: useVault.getState().selectedId });
    });
    const next = new VoiceSession({
      status: (state, detail) => {
        setStatus(state); setDetail(detail ?? "");
        if (state === 'idle' || state === 'error') controlsOn.current = false;
        if (state === 'error') {
          if (activationSource.current === 'look') onDeactivate?.();
          const text = transcriptText(draft.current);
          if (text) message({ id: draftId.current, role: 'user', text });
          message({ id: 'microphone-error', role: 'assistant', text: detail ?? 'Microphone error.' });
          useDisplay.getState().report(`Voice stopped: ${detail ?? 'microphone error'}`);
        }
      },
      transcript: (event) => {
        if (event.item_id && !consumed.current.has(event.item_id)) {
          draft.current = updateTranscript(draft.current, event);
          const text = transcriptText(draft.current);
          if (text) message({ id: draftId.current, role: 'user', text, pending: true });
        }
        commands.current?.event(event);
      },
      activity: (energy, speaking) => {
        // The moment you stop talking, show that it is being thought about. The
        // transcript and the answer take a few seconds; silence in between reads
        // as "it did not hear me".
        if (speaking !== wasSpeaking.current) {
          wasSpeaking.current = speaking;
          clearTimeout(thinkingTimer.current);
          if (speaking) setMessages(current => current.filter(item => item.id !== 'thinking'));
          else {
            message({ id: 'thinking', role: 'assistant', text: 'Thinking…', pending: true });
            thinkingTimer.current = setTimeout(() => setMessages(current => current.filter(item => item.id !== 'thinking')), 9000);
          }
        } voiceSignal.level = energy; commands.current?.activity(speaking); speaker.current?.setUserSpeaking(speaking); },
      awake: () => speaker.current?.interrupt(),
      // What was heard was the room, not a request: take the half-written line away.
      discard: () => {
        const id = draftId.current;
        for (const item of Object.keys(draft.current.items)) consumed.current.add(item);
        draft.current = emptyTranscript(); draftId.current = crypto.randomUUID();
        clearTimeout(thinkingTimer.current);
        setMessages(current => current.filter(item => item.id !== id && item.id !== 'thinking'));
      },
      wakeDetected: () => {
        setWakePulse(false);
        requestAnimationFrame(() => setWakePulse(true));
        clearTimeout(pulseTimer.current);
        pulseTimer.current = setTimeout(() => setWakePulse(false), 600);
      },
    }, { wake: true, automatic: source === 'look' });
    session.current = next;
    void next.start();
  }

  // One request is with Hermes at a time. Anything said meanwhile waits here
  // and goes out together when it returns: the newest as the request, the
  // rest as "earlier", so the latest thing has priority and nothing is lost.
  function enqueue(request: VoiceRequest) {
    backlog.current.push(request);
    if (!flying.current) void flush();
  }
  async function flush() {
    flying.current = true;
    try {
      while (backlog.current.length && mounted.current) {
        const waiting = backlog.current.splice(0);
        const newest = waiting[waiting.length - 1];
        await send({ ...newest, earlier: [...waiting.slice(0, -1).flatMap(item => [...(item.earlier ?? []), item.transcript])].slice(-6) });
      }
    } finally { flying.current = false; }
  }
  async function send(request: VoiceRequest) {
    await (async () => {
      if (!mounted.current) return;
      const id = `reply:${request.requestId}`;
      const replyFirst = (text: string, extra: Partial<VoiceMessage> = {}) => message({ id, role: 'assistant', label: 'Marbles · Hermes', text, ...extra });
      const reply = replyFirst;
      reply('Planning…', { pending: true });
      try {
        // Marbles knows what is on screen: a short description goes with the
        // request, and a picture is left with the local server in case it must look.
        void shareScreen(); // not awaited: it is only needed if Hermes decides to look
        const response = await fetch('/api/voice/tasks', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...request, screen: describeScreen() }), signal: AbortSignal.timeout(150_000),
        });
        const first = await response.json();
        if (!response.ok) throw new Error(first.error || 'Could not delegate the task.');
        if (!mounted.current) return;
        // The reply to the newest request, then to anything picked up from earlier.
        for (const [turn, data] of [first, ...(first.followUp ? [first.followUp] : [])].entries()) {
        const reply = turn ? (text: string, extra: Partial<VoiceMessage> = {}) => message({ id: `${id}:earlier`, role: 'assistant', label: 'Marbles · Hermes', text, ...extra }) : replyFirst;
        if (data.state === 'assigned') {
          // One sentence can hold several tasks; follow every one of them.
          for (const [n, task] of ((data.tasks ?? [data.task]) as AgentTask[]).entries()) watching.current.set(task.id, data.intents?.[n]?.objective ?? data.intent.objective);
          reply(data.reply, { taskId: data.task.id, plan: data.intent });
          await Promise.all([refreshAgents(), refreshTasks()]);
        } else if (data.state === 'swarm') {
          watchingSwarms.current.add(data.swarm.id);
          reply(data.reply, { swarmId: data.swarm.id, plan: data.intent });
          await Promise.all([refreshAgents(), refreshSwarms()]);
        } else if (data.state === 'show' && data.display) {
          // Hermes chose to put something in front of the user.
          applyDisplayAction(data.display as DisplayAction);
          reply(data.reply);
        } else if (data.state === 'ignore') {
          setMessages(current => current.filter(item => item.id !== id));
        } else {
          reply(data.reply);
        }
        }
      } catch (error) {
        if (!mounted.current) return;
        reply(error instanceof Error ? error.message : 'Could not delegate the task.', { retry: request });
        useDisplay.getState().report(`A request failed: ${error instanceof Error ? error.message : 'unknown error'}`);
      }
    })();
  }

  return (
    <>
    <VoiceConversation messages={messages} retry={enqueue} />
    {speech && <SpeechStatusIcon status={speech} />}
    <section className={`voice-dock ${status}${replyPlaying ? ' reply-speaking' : ''}${wakePulse ? ' wake-detected' : ''}`} aria-label="Voice control">
      <button type="button" className="voice-marble" disabled={status === "stopping"}
        aria-label={active ? "Pause voice and hand control" : "Enable voice and hand control"}
        aria-pressed={active} aria-describedby="voice-detail"
        onClick={() => { if (active) { startupLook.current.cancel(); session.current?.stop(); voiceSignal.level = 0; onDeactivate?.(); } else activate('tap'); }}>
        <VoiceCore />
        <svg className="voice-mic" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
          <rect x="9" y="3" width="6" height="12" rx="3" />
          <path d="M6 11v1a6 6 0 0 0 12 0v-1M12 18v3" />
        </svg>
      </button>
      <div className="voice-caption" role="status" key={caption}>{caption}</div>
      {lookWaiting && <div className="look-wake-note"><span>Camera on · microphone off</span><button type="button" onClick={cancelLook}>Cancel look to wake</button></div>}
      <p id="voice-detail" className={status === 'error' ? 'voice-help' : 'voice-sr-only'} role={status === 'error' ? 'alert' : undefined}>{status === 'error' ? detail : 'Touch the orb to enable microphone and camera. With permissions already granted, look here briefly to enable them at startup. Say Marbles before each request, then describe your task. Looking does not open command transcription. Requests start when you finish speaking. Browser-assisted wake recognition may use your browser’s speech service. Command transcription uses OpenAI. Touch again to pause.'}</p>
    </section>
    </>
  );
}
