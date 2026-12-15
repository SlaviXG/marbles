# Branches

`main` holds only what has been tried with a real camera and microphone.
New behaviour waits on a feature branch until it passes its test below.

| Branch | What it adds | Status |
| --- | --- | --- |
| `main` | The product: voice, pointing and pinching, agents, windows. | Tested |
| `feature/spike-guard` | Drops one-frame tracking spikes from the cursor. | **Untested** |
| `feature/polite-magnet` | The hand cursor leans gently onto buttons. | **Untested** |
| `feature/close-gestures` | Hand-drop and pinch-and-fling close windows. (Its open-palm swish is on `main` since 2026-11-29.) | **Untested** |
| `feature/voice-fallback` | Replies work with no TTS key: browser voice, else text only; a speech icon bottom left. | **Untested** |
| `extra-fun-feature` | Sling-ring portal Easter egg. | Demo only, not for `main` |

To try a branch: `git switch <branch>`, then from `app/` run `npm run client`
(or `npm run dev`). Open `?debug` to record hand data while testing
(`app/lib/hand-pointer/RECORDING.md`).

## Rules

- Merge to `main` only after the branch's test passes, and say in the PR who
  tested it, on what camera, and what happened.
- Keep each branch to one feature, so it can be merged or dropped alone.
- Rebase onto `main` before testing, so the test covers what would be merged.
- When a branch is merged or dropped, update this file.

## Bringing back a feature that was moved off main

`feature/close-gestures` and `extra-fun-feature` were branched from `main`
just before their features were removed from it, so Git already counts them as
merged: merging them back changes nothing. To restore one, revert its removal
commit on a new branch and open a PR:

| Feature | Removal commit to revert |
| --- | --- |
| Sling-ring portal | `ec4c99e` |

```sh
git switch -c restore-portal main
git revert ec4c99e   # resolve any conflicts with later work, then test
```

Hand-drop and pinch-and-fling cannot simply be reverted any more: the swish
came back separately (`src/input/palmSwish.ts`, `src/input/closing.ts`), and
reverting `bfe6f8b` would clash with it. Port the one you want from the code
as it was before the removal (`git show bfe6f8b^:app/src/input/dismissGesture.ts`
for hand-drop, `git show bfe6f8b^:app/src/hooks/useDragMove.ts` for fling), the
same way the swish was brought back in `cf8b8bb`.

`feature/spike-guard` and `feature/polite-magnet` carry new commits, so those
two merge normally.

## Clean-up, 2026-11-27

All branches below were fully contained in `main` and were deleted; their open
PRs (#10, #11, #14, #16, #17) were closed, since their work reached `main`
through #18: `codex/claude-coordinator`, `codex/gesture-fling-and-decks`,
`codex/rich-content-ui` (and `-2`, `-3`, `-4`), `codex/sling-ring-spiderman`,
`codex/voice-hands-canvas-ui`, `pushkar-codex/agent-voting`,
`pushkar-codex/coordinator-elevenlabs`, `pushkar-codex/elevenlabs-voice`,
`pushkar-codex/voice-hand-ui-coordinator` and
`pushkar-codex/wake-responsiveness`. Each of them can be restored from its last
commit, which is still in `main`'s history, except
`pushkar-codex/voice-hand-ui-coordinator`: its last commit, `f7b2d98`, was a
merge later redone by `11cb30d`, so it is not in `main` and GitHub may
eventually discard it.

## feature/spike-guard

**Problem.** Holding a pinch with a still hand sometimes sent the cursor
dashing to the side of the screen and back. Likely cause: a pinched hand hides
its own fingers and the tracker misplaces the landmarks for a frame or two.

**Change.** `SpikeGuard` (`app/lib/hand-pointer/src/spikeGuard.ts`) checks the
driving hand's aim point before smoothing. A sample more than one hand size from
where the hand was heading is held back one frame: if the hand stays there or
carries on, it is accepted; if it is back on course, it is dropped. Never held
for more than two frames. Recordings carry `spikeHeld` per frame.

**Test.**
- Pinch and hold with a still hand, 20 times: no dash.
- Fast sweeps across the screen: no noticeable lag or stutter.
- A `?debug` recording of the session: `spikeHeld` frames line up with glitches,
  not with ordinary movement.
- If the dash still happens, attach the recording: the cause is elsewhere
  (hand-label flip or zone resize).

## feature/polite-magnet

**Change.** A resting hand cursor leans onto nearby buttons, links and tabs
(`app/src/input/domMagnet.ts`). Each control is a Gaussian-blurred box; the
pull is how far the best control leads the runner-up, so there is no pull
between two close controls and the cursor never jumps between them. At most
about 5 px of help, fading out about 45 px from a control, only when the hand
is nearly still (under 50 px/s, none above 200 px/s), eased over 150 ms.
Tune with `DOM_MAGNET`. The hand-pointer magnet now accepts several sources of
targets; graph nodes feel as before.

**Test.**
- Small targets (× buttons, gallery arrows, email chips; the local mock
  windows have many): fewer misses than on `main`, no extra effort.
- Rest between two adjacent buttons, then drift across: no jump, no pull in
  the middle.
- Moving across the screen feels exactly as on `main`.
- Graph nodes still snap as before; the mouse is unaffected.

## feature/close-gestures

**Change.** Two ways to close a window without its × button, from `main`
before 2026-11-27 (the third, the open-palm swish, was tested and merged on
its own on 2026-11-29):
- Hand-drop: hands leave the bottom of the view at speed; clears the stage.
- Pinch-and-fling: drag a window by its title bar and let go while moving fast.

**Known issue.** Earlier versions closed windows by accident: a fast open
hand looks like pointing, and lowering the hands looked like a drop.

**Test.** For each gesture, with `?debug` recording on:
- 10 minutes of ordinary use (pointing, reaching, resting the hands, dragging
  windows): no window closes by accident.
- 10 deliberate attempts: at least 9 work.
- Merge only the gestures that pass; drop the others.

## feature/voice-fallback

**Change.** Text is always shown; speech is an extra. Without `ELEVENLABS_API_KEY`
or `OPENAI_API_KEY`, replies are read by the browser's built-in voice; if
that is missing or blocked, they are text only. A cloud voice that fails for
one reply falls back for that reply and is tried again on the next. Errors no
longer appear in the conversation: a speaker icon in the bottom-left corner
shows the state, and hovering it says why speech is not connected. The app
asks `/api/voice/tts-info` at start and on window focus, so a key added to
`.env` is picked up without a restart. Long replies stay up for reading time.

**Test.**
- No keys: the icon is amber with one wave; hovering says "Speech (TTS) not
  connected". A reply is read in the built-in voice and no error bubble shows.
- With a key: the icon is teal; replies use ElevenLabs or OpenAI as before.
- Add a key while the app is open, switch away and back: the icon turns teal.
- Start speaking during a reply: it stops at once, in either voice.

## extra-fun-feature

The sling-ring portal: draw one large circle with an open hand and a fiery
portal opens on a Spider-Man cameo. Kept apart so the product stays focused on
directing the team. Not for `main`. The cameo is a studio publicity still: do
not use it in a public build without permission.
